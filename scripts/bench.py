"""Detailed load, repeat-visit cache, phase, and user-action benchmark for BikeStat.

Uses the same network & CPU throttling model as the shared BetaNYC map benchmark script
(phone: 390x844, 1.6 Mbps, 150 ms RTT, 4x slower CPU; desktop: 1440x900, unthrottled),
plus CDP Network inspection (showing exact bytes per URL and cache hit/miss on first vs
repeat visit) and timed user interactions from click until new numbers are on screen.

Supports both https:// (CONNECT) and http:// (plain HTTP) through the throttling proxy,
so live sites and local builds are measured identically.
"""
import argparse
import asyncio
import functools
import gzip
import http.server
import json
import mimetypes
import pathlib
import socketserver
import statistics as st
import threading
import time
from urllib.parse import urlsplit
from playwright.async_api import async_playwright


def start_gzip_server(root_dir: str):
    """Serve a static directory with gzip encoding and Cache-Control: max-age=600 (matching GitHub Pages)."""
    root = pathlib.Path(root_dir).resolve()
    gz_cache = {}

    class GzipHandler(http.server.BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt, *args):
            pass

        def do_GET(self):
            path = urlsplit(self.path).path
            if path.endswith("/"):
                path += "index.html"
            fp = (root / path.lstrip("/")).resolve()
            if not str(fp).startswith(str(root)) or not fp.is_file():
                if fp.is_dir() and (fp / "index.html").is_file():
                    fp = fp / "index.html"
                else:
                    self.send_error(404)
                    return
            ctype, _ = mimetypes.guess_type(str(fp))
            if fp.suffix == ".wasm":
                ctype = "application/wasm"
            elif fp.suffix == ".geojson":
                ctype = "application/geo+json"
            elif fp.suffix == ".mjs":
                ctype = "application/javascript"
            ctype = ctype or "application/octet-stream"
            raw = fp.read_bytes()
            ae = self.headers.get("Accept-Encoding", "")
            # GitHub Pages gzips almost everything except already-compressed images/woff2
            compressible = fp.suffix not in (".png", ".jpg", ".jpeg", ".webp", ".woff2", ".gif")
            if "gzip" in ae and compressible:
                key = (str(fp), fp.stat().st_mtime_ns)
                body = gz_cache.get(key)
                if body is None:
                    body = gzip.compress(raw, compresslevel=6)
                    gz_cache[key] = body
                self.send_response(200)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Encoding", "gzip")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "max-age=600")
                self.send_header("Vary", "Accept-Encoding")
                self.send_header("Connection", "close")
                self.end_headers()
                self.wfile.write(body)
            else:
                self.send_response(200)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("Cache-Control", "max-age=600")
                self.send_header("Connection", "close")
                self.end_headers()
                self.wfile.write(raw)

    class ThreadedServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
        daemon_threads = True
        allow_reuse_address = True

    srv = ThreadedServer(("127.0.0.1", 0), GzipHandler)
    port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv, port


class Proxy:
    def __init__(self, bps, rtt):
        self.bps, self.rtt, self.free = bps, rtt, 0
        self.reset()

    def reset(self):
        self.down = 0
        self.last = time.monotonic()
        self.hosts = {}

    async def start(self):
        self.srv = await asyncio.start_server(self.client, "127.0.0.1", 0)
        return self.srv.sockets[0].getsockname()[1]

    async def client(self, r, w):
        try:
            raw = await r.readuntil(b"\r\n\r\n")
            first_line = raw.split(b"\r\n", 1)[0].split()
            if len(first_line) < 3:
                w.close()
                return
            method, target = first_line[0], first_line[1].decode()
            if method == b"CONNECT":
                host, port = target.rsplit(":", 1)
                if self.rtt:
                    await asyncio.sleep(self.rtt)
                ur, uw = await asyncio.open_connection(host, int(port))
                w.write(b"HTTP/1.1 200 OK\r\n\r\n")
                await w.drain()
                await asyncio.gather(self.pipe(r, uw), self.pipe(ur, w, host), return_exceptions=True)
            else:
                # Plain HTTP proxy (for local http://127.0.0.1 builds)
                u = urlsplit(target)
                host = u.hostname or "127.0.0.1"
                port = u.port or 80
                path = (u.path or "/") + (f"?{u.query}" if u.query else "")
                rest = raw.split(b"\r\n", 1)[1]
                # Rewrite proxy-style absolute URI to origin-form and force Connection: close
                lines = [
                    l for l in rest.split(b"\r\n")
                    if not l.lower().startswith((b"proxy-connection:", b"connection:"))
                ]
                rebuilt = f"{method.decode()} {path} HTTP/1.1\r\n".encode() + b"Connection: close\r\n" + b"\r\n".join(lines)
                if self.rtt:
                    await asyncio.sleep(self.rtt)
                ur, uw = await asyncio.open_connection(host, port)
                uw.write(rebuilt)
                await uw.drain()
                await asyncio.gather(self.pipe(r, uw), self.pipe(ur, w, host), return_exceptions=True)
        except Exception:
            pass
        finally:
            try:
                w.close()
            except Exception:
                pass

    async def pipe(self, r, w, host=None):
        q = asyncio.Queue(64)

        async def out():
            while (x := await q.get()):
                t, d = x
                await asyncio.sleep(max(0, t - time.monotonic()))
                w.write(d)
                await w.drain()
                if host:
                    self.last = time.monotonic()
            try:
                w.close()
            except Exception:
                pass

        task = asyncio.create_task(out())
        try:
            while (d := await r.read(8192)):
                t = time.monotonic() + (self.rtt if host else 0)
                if host:
                    self.down += len(d)
                    self.hosts[host] = self.hosts.get(host, 0) + len(d)
                    if self.bps:
                        self.free = max(self.free, t) + len(d) / self.bps
                        t = self.free
                await q.put((t, d))
        finally:
            await q.put(None)
            await task


OBS = """window.__m={lcp:0,tbt:0};
new PerformanceObserver(l=>{for(const e of l.getEntries())__m.lcp=e.startTime}).observe({type:'largest-contentful-paint',buffered:true});
new PerformanceObserver(l=>{for(const e of l.getEntries())__m.tbt+=Math.max(0,e.duration-50)}).observe({type:'longtask',buffered:true});"""


async def attach_net_log(cdp):
    await cdp.send("Network.enable")
    try:
        await cdp.send("Target.setAutoAttach", {"autoAttach": True, "waitForDebuggerOnStart": False, "flatten": True})
    except Exception:
        pass
    reqs = {}

    def on_req(ev, session_id="page"):
        key = f"{session_id}:{ev['requestId']}"
        reqs[key] = {
            "url": ev["request"]["url"],
            "type": ev.get("type", ""),
            "t0": ev.get("timestamp", 0),
            "wire_bytes": 0,
            "body_bytes": 0,
            "status": None,
            "from_disk_cache": False,
            "from_sw": False,
            "cache_control": "",
            "content_encoding": "",
            "content_length": "",
            "done_t": 0,
            "worker": session_id != "page",
        }

    def on_resp(ev, session_id="page"):
        r = reqs.get(f"{session_id}:{ev['requestId']}")
        if not r:
            return
        resp = ev["response"]
        hdrs = {k.lower(): v for k, v in (resp.get("headers") or {}).items()}
        r["status"] = resp.get("status")
        r["from_disk_cache"] = bool(resp.get("fromDiskCache"))
        r["from_sw"] = bool(resp.get("fromServiceWorker"))
        r["cache_control"] = hdrs.get("cache-control", "")
        r["content_encoding"] = hdrs.get("content-encoding", "")
        r["content_length"] = hdrs.get("content-length", "")
        r["mime"] = resp.get("mimeType", "")

    def on_fin(ev, session_id="page"):
        r = reqs.get(f"{session_id}:{ev['requestId']}")
        if not r:
            return
        r["wire_bytes"] = ev.get("encodedDataLength", 0)
        r["done_t"] = ev.get("timestamp", 0)

    def on_chunk(ev, session_id="page"):
        r = reqs.get(f"{session_id}:{ev['requestId']}")
        if r:
            r["body_bytes"] += ev.get("dataLength", 0)

    cdp.on("Network.requestWillBeSent", on_req)
    cdp.on("Network.responseReceived", on_resp)
    cdp.on("Network.loadingFinished", on_fin)
    cdp.on("Network.dataReceived", on_chunk)

    # Also capture network events from dedicated Web Workers (DuckDB, MapLibre)
    async def on_attached(ev):
        sid = ev.get("sessionId")
        if not sid:
            return
        try:
            await cdp.send("Network.enable", {}, session_id=sid)
        except Exception:
            pass

    # Note: Playwright's CDPSession doesn't expose raw session_id dispatch directly,
    # so we also inspect worker requests via context.on('requestfinished') below.
    return reqs


async def wait_usable(pg, t0, limit):
    """Wait until totals show a real number and map tips are visible (person can use the map).
    Also notes when the total was first there: `total_s`."""
    total_s = None
    while time.monotonic() - t0 < limit:
        ok = await pg.evaluate("""() => {
            const big = document.querySelector('.stats .big')?.textContent || '';
            const tips = document.querySelector('#map-tips');
            const ds = window.__bikestat_draw;
            return {
                has_total: /\\d/.test(big),
                total_text: big.trim(),
                tips_vis: !!tips,
                draw_stats: ds ? { ...ds } : null,
            };
        }""")
        bar = await pg.evaluate("/^[\\d,]+ summonses/.test(document.querySelector('.strip strong')?.textContent || '')")
        if total_s is None and (ok["has_total"] or bar):
            total_s = time.monotonic() - t0
        if ok["has_total"] and ok["tips_vis"]:
            return time.monotonic() - t0, {**ok, "total_s": round(total_s, 2)}
        await asyncio.sleep(0.05)
    return limit, None


async def wait_drawn(pg, t0, limit):
    """Wait until the summonses are really on the map, and the bike routes too."""
    got = {}
    while time.monotonic() - t0 < limit and len(got) < 2:
        n = await pg.evaluate("""() => {
            const m = window.__bikestat_map, on = (l) => { try { return m.queryRenderedFeatures({ layers: [l] }).length; } catch { return 0; } };
            return m ? { circles_s: on('summons'), routes_s: on('routes-I') } : {};
        }""")
        for k, v in n.items():
            if v and k not in got:
                got[k] = round(time.monotonic() - t0, 2)
        await asyncio.sleep(0.1)
    return got


async def run_visit(pg, ctx, px, cdp, url, limit):
    reqs = await attach_net_log(cdp)
    all_reqs = []

    async def on_rf(req):
        try:
            resp = await req.response()
            sz = await req.sizes()
            hdrs = await resp.all_headers() if resp else {}
            all_reqs.append({
                "url": req.url.split("?")[0],
                "status": resp.status if resp else 0,
                "wire_kb": round((sz.get("responseBodySize", 0) + sz.get("responseHeadersSize", 0)) / 1e3, 1),
                "body_kb": round(sz.get("responseBodySize", 0) / 1e3, 1),
                "cc": hdrs.get("cache-control", ""),
                "enc": hdrs.get("content-encoding", ""),
                "cl": hdrs.get("content-length", ""),
                "from_sw": resp.from_service_worker if resp else False,
            })
        except Exception:
            pass

    ctx.on("requestfinished", on_rf)
    px.reset()
    t0 = time.monotonic()
    await pg.goto(url, wait_until="commit", timeout=limit * 1000)
    usable_s, usable_info = await wait_usable(pg, t0, limit)
    drawn = await wait_drawn(pg, t0, limit)
    while time.monotonic() - t0 < limit and (time.monotonic() - px.last < 3 or time.monotonic() - t0 < 4):
        await asyncio.sleep(0.1)
    ctx.remove_listener("requestfinished", on_rf)
    m = await pg.evaluate("({fcp:performance.getEntriesByName('first-contentful-paint')[0]?.startTime||0,...window.__m})")
    res_entries = await pg.evaluate("""() => performance.getEntriesByType('resource').map(e => ({
        name: e.name, start: Math.round(e.startTime), dur: Math.round(e.duration),
        transfer: e.transferSize, encoded: e.encodedBodySize, decoded: e.decodedBodySize
    }))""")
    # Summarize top resources by wire_bytes (from both CDP main thread + Playwright context for workers)
    items = sorted(reqs.values(), key=lambda x: -x["wire_bytes"])
    ctx_items = sorted(all_reqs, key=lambda x: -x["wire_kb"])
    return {
        "fcp_s": round(m["fcp"] / 1e3, 2),
        "lcp_s": round(m["lcp"] / 1e3, 2),
        "total_s": usable_info["total_s"] if usable_info else limit,
        "usable_s": round(usable_s, 2),
        "circles_s": drawn.get("circles_s", limit),
        "routes_s": drawn.get("routes_s", limit),
        "last_byte_s": round(px.last - t0, 2),
        "blocked_s": round(m["tbt"] / 1e3, 2),
        "mb": round(px.down / 1e6, 2),
        "hosts_mb": {k: round(v / 1e6, 2) for k, v in sorted(px.hosts.items(), key=lambda x: -x[1])[:6]},
        "draw_stats": usable_info["draw_stats"] if usable_info else None,
        "total_text": usable_info["total_text"] if usable_info else "",
        "top_page_reqs": [
            {
                "url": r["url"].split("?")[0],
                "kb": round(r["wire_bytes"] / 1e3, 1),
                "body_kb": round(r["body_bytes"] / 1e3, 1),
                "disk_cache": r["from_disk_cache"],
                "cc": r["cache_control"],
                "enc": r["content_encoding"],
                "status": r["status"],
            }
            for r in items[:15]
        ],
        "top_all_reqs": ctx_items[:20],
        "cached_count": sum(1 for r in items if r["from_disk_cache"]),
        "uncached_count": sum(1 for r in items if not r["from_disk_cache"] and r["wire_bytes"] > 0),
        "res_timing": [e for e in res_entries if any(k in e["name"] for k in ("meta.json", ".wasm", ".parquet", "summons", "routes", "route-words", "root.json", "worker", ".bin"))],
    }


async def time_actions(pg, px, phone):
    """Time the 5 most common user actions from click until the new numbers/layers are on screen."""
    out = {}

    async def open_panel_if_phone():
        if phone:
            vis = await pg.locator("#panel").is_visible()
            if not vis:
                await pg.locator(".panel-show, .phonebar").click()
                await pg.locator("#panel").wait_for(state="visible")

    async def current_total():
        return (await pg.locator(".stats .big").text_content() or "").strip()

    # 1. Pick an area: Community Board -> Manhattan 11 (111)
    await open_panel_if_phone()
    before = await current_total()
    px.reset()
    t0 = time.monotonic()
    await pg.get_by_role("button", name="Community Board", exact=True).click()
    sel = pg.get_by_label("Community Board")
    await sel.wait_for(state="visible")
    # Wait for options to populate
    await pg.wait_for_function("() => document.querySelectorAll('select option[value=\"111\"]').length > 0")
    t_geo_list = time.monotonic() - t0
    await sel.select_option("111")
    await pg.wait_for_function("(prev) => { const t = (document.querySelector('.stats .big')?.textContent || '').trim(); return /\\d/.test(t) && t !== prev; }", arg=before)
    t_area = time.monotonic() - t0
    out["pick_area_cb111"] = {
        "list_s": round(t_geo_list, 2),
        "total_s": round(t_area, 2),
        "new_total": await current_total(),
        "kb": round(px.down / 1e3, 1),
    }

    # 2. Click a vehicle type bar in totals (drill-down: E-bike)
    await open_panel_if_phone()
    before = await current_total()
    px.reset()
    t0 = time.monotonic()
    await pg.locator(".stats .pick").filter(has_text="E-bike").first.click()
    await pg.wait_for_function("(prev) => { const t = (document.querySelector('.stats .big')?.textContent || '').trim(); return /\\d/.test(t) && t !== prev; }", arg=before)
    t_drill = time.monotonic() - t0
    out["drill_ebike"] = {
        "total_s": round(t_drill, 2),
        "new_total": await current_total(),
        "kb": round(px.down / 1e3, 1),
    }
    # Reset vehicle filter
    await pg.locator(".stats .pick").filter(has_text="E-bike").first.click()
    await pg.wait_for_function("(prev) => { const t = (document.querySelector('.stats .big')?.textContent || '').trim(); return /\\d/.test(t) && t !== prev; }", arg=out["drill_ebike"]["new_total"])

    # 3. Change dates to All years (loads 2018-2025)
    before = await current_total()
    px.reset()
    t0 = time.monotonic()
    await pg.get_by_role("button", name="All years", exact=True).click()
    await pg.wait_for_function("(prev) => { const t = (document.querySelector('.stats .big')?.textContent || '').trim(); return /\\d/.test(t) && t !== prev; }", arg=before, timeout=90000)
    t_all = time.monotonic() - t0
    out["dates_all_years"] = {
        "total_s": round(t_all, 2),
        "new_total": await current_total(),
        "kb": round(px.down / 1e3, 1),
    }

    # 4. Turn on Context layer (Cyclist deaths and ghost bikes)
    px.reset()
    t0 = time.monotonic()
    await pg.get_by_role("switch", name="Cyclist deaths and ghost bikes").click()
    await pg.wait_for_function("""() => {
        const m = window.__bikestat_map;
        const s = m?.getSource('ctx-deaths');
        const ser = s?.serialize?.();
        return ser && ser.data && Array.isArray(ser.data.features) && ser.data.features.length > 0;
    }""", timeout=30000)
    t_ctx = time.monotonic() - t0
    out["toggle_context_layer"] = {
        "total_s": round(t_ctx, 2),
        "kb": round(px.down / 1e3, 1),
    }

    # 5. Switch to 3D columns (close phone sheet first if open)
    if phone and await pg.locator("#panel").is_visible():
        await pg.locator(".panel-show, .phonebar").click()
        await pg.locator("#panel").wait_for(state="hidden")
    # Ensure zoomed in to chips (>= 12.6) on CB 111
    await pg.evaluate("() => { window.__bikestat_map.jumpTo({ center: [-73.942, 40.796], zoom: 14 }); }")
    await pg.wait_for_function("() => window.__bikestat_draw?.mode === 'stacks'", timeout=30000)
    t0 = time.monotonic()
    await pg.get_by_role("button", name="3D: Tilt the map to see the piles in 3D").click()
    await pg.wait_for_function("() => window.__bikestat_draw?.view === '3d' && window.__bikestat_map.getPitch() >= 55", timeout=30000)
    t_3d = time.monotonic() - t0
    ds = await pg.evaluate("() => ({ ...window.__bikestat_draw })")
    out["toggle_3d"] = {
        "total_s": round(t_3d, 2),
        "draw_stats": ds,
    }
    return out


async def main(a):
    srv = None
    url = a.url
    if a.serve_dir:
        srv, srv_port = start_gzip_server(a.serve_dir)
        url = f"http://127.0.0.1:{srv_port}{a.url if a.url.startswith('/') else '/'}"
    px = Proxy(1.6e6 / 8 if a.phone else 0, 0.15 if a.phone else 0)
    port = await px.start()
    firsts, repeats, acts = [], [], []
    async with async_playwright() as p:
        b = await p.chromium.launch(
            channel="chromium",
            args=["--use-angle=metal", "--disable-quic", "--proxy-bypass-list=<-loopback>"],
            proxy={"server": f"http://127.0.0.1:{port}"},
        )
        for i in range(a.runs):
            c = await b.new_context(
                viewport={"width": 390, "height": 844} if a.phone else {"width": 1440, "height": 900},
                is_mobile=a.phone,
                has_touch=a.phone,
                device_scale_factor=2,
            )
            await c.add_init_script(OBS)
            g = await c.new_page()
            cdp = await c.new_cdp_session(g)
            if a.phone:
                await cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})
            firsts.append(await run_visit(g, c, px, cdp, url, a.limit))
            if a.repeat:
                await g.goto("about:blank")
                repeats.append(await run_visit(g, c, px, cdp, url, a.limit))
            if a.actions:
                acts.append(await time_actions(g, px, a.phone))
            await c.close()
        await b.close()
    if srv:
        srv.shutdown()

    def med_dict(rows, keys):
        return {k: round(st.median(r[k] for r in rows), 2) for k in keys}

    summary = {
        "url": a.url,
        "device": "phone" if a.phone else "desktop",
        "runs": a.runs,
        "first": med_dict(firsts, ["fcp_s", "lcp_s", "total_s", "usable_s", "circles_s", "routes_s", "last_byte_s", "blocked_s", "mb"]),
        "first_detail": firsts[-1],
    }
    if repeats:
        summary["again"] = med_dict(repeats, ["fcp_s", "lcp_s", "total_s", "usable_s", "circles_s", "routes_s", "last_byte_s", "blocked_s", "mb"])
        summary["again_detail"] = repeats[-1]
    if acts:
        summary["actions_median"] = {
            act: {
                k: round(st.median(r[act][k] for r in acts), 2)
                for k in acts[0][act]
                if isinstance(acts[0][act][k], (int, float))
            }
            for act in acts[0]
        }
        summary["actions_last"] = acts[-1]
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("url")
    ap.add_argument("--serve-dir", default="")
    ap.add_argument("--phone", action="store_true")
    ap.add_argument("--repeat", action="store_true")
    ap.add_argument("--actions", action="store_true")
    ap.add_argument("--runs", type=int, default=1)
    ap.add_argument("--limit", type=int, default=120)
    asyncio.run(main(ap.parse_args()))
