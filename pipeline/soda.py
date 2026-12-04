"""
A polite client for NYC Open Data (Socrata), shared by every fetch script in this folder.
Taken from Crash Mapper's pipeline/fetch_boundaries.py (BetaNYC/crash-mapper-nyc), which
follows BoardStat's `Soda` (BetaNYC/BoardStat#128) and the workspace rule on Socrata pacing:

- one request at a time, at least MIN_GAP (2 s) apart;
- an app token when SOCRATA_APP_TOKEN is set (https://dev.socrata.com/docs/app-tokens),
  never printed or logged;
- Retry-After honored on 429 and 503 (a delay or an HTTP date, RFC 9110 10.2.3), capped;
- otherwise capped exponential backoff, TRIES attempts, then the run stops;
- any other 4xx stops at once (a wrong field name is a defect, not a retry).

HTTP goes through curl, as in Crash Mapper: uv's Python failed certificate checks on one of
the team's Macs (urllib, CERTIFICATE_VERIFY_FAILED), and curl uses the system's certificates.

Endpoints used (https://dev.socrata.com/docs/endpoints, /docs/queries):
  /api/views/<id>.json        dataset metadata: name, columns, rowsUpdatedAt, attachments
  /resource/<id>.csv|.geojson SODA 2.1 rows, with $select, $where, $order, $limit, $offset
"""
import datetime as dt
import email.utils
import json
import os
import pathlib
import random
import re
import subprocess
import sys
import tempfile
import time
import urllib.parse

PORTAL = "https://data.cityofnewyork.us"
MIN_GAP = 2.0
RETRY_AFTER_CAP = 300.0
TRIES = 6


def log(script: str, event: str, **kw) -> None:
    """One JSON line on stderr: script, event, timestamp. Never pass a secret in kw."""
    rec = {"ts": dt.datetime.now(dt.UTC).isoformat(timespec="seconds"), "script": script, "event": event, **kw}
    print(json.dumps(rec), file=sys.stderr, flush=True)


def retry_after(headers) -> float | None:
    """Seconds asked for by Retry-After (a delay or an HTTP date), or None."""
    raw = (headers.get("Retry-After") or "").strip() if headers else ""
    if not raw:
        return None
    if raw.isdigit():
        return float(raw)
    try:
        when = email.utils.parsedate_to_datetime(raw)
    except (TypeError, ValueError):
        return None
    if when.tzinfo is None:
        when = when.replace(tzinfo=dt.UTC)
    return max(0.0, (when - dt.datetime.now(dt.UTC)).total_seconds())


def parse_headers(text: str) -> dict:
    """The last response's headers from curl -D (after redirects)."""
    blocks = [b for b in re.split(r"\r?\n\r?\n", text) if b.strip()]
    out = {}
    for line in (blocks[-1].splitlines()[1:] if blocks else []):
        k, _, v = line.partition(":")
        out[k.strip().title()] = v.strip()
    return out


def token_from_env() -> str | None:
    return (os.environ.get("SOCRATA_APP_TOKEN") or "").strip() or None


class Portal:
    """GET through curl with pacing and retries. Retries 429, 5xx and network errors (curl exit
    codes 5-7, 18, 28, 35, 52, 55, 56); any other HTTP status, or a certificate error, stops."""

    NET_RETRY = frozenset({5, 6, 7, 18, 28, 35, 52, 55, 56})

    def __init__(self, token: str | None, script: str = "soda", sleep=time.sleep, clock=time.monotonic, run=subprocess.run):
        self.headers = ["-H", "User-Agent: BetaNYC-bikestat"]
        if token:
            self.headers += ["-H", f"X-App-Token: {token}"]
        self.script = script
        self.last = -1e9
        self.sleep, self.clock, self.run = sleep, clock, run
        self.requests = 0

    @staticmethod
    def url(path: str, params: dict | None = None) -> str:
        q = urllib.parse.urlencode(params or {}, safe="$(),:'*", quote_via=urllib.parse.quote)
        return PORTAL + path + (("?" + q) if q else "")

    def get(self, path: str, params: dict | None = None) -> bytes:
        url = self.url(path, params)
        with tempfile.TemporaryDirectory() as tmp:
            body, head = pathlib.Path(tmp) / "body", pathlib.Path(tmp) / "head"
            for attempt in range(1, TRIES + 1):
                wait = self.last + MIN_GAP - self.clock()
                if wait > 0:
                    self.sleep(wait)
                self.last = self.clock()
                self.requests += 1
                r = self.run(["curl", "-sS", "-L", "--compressed", "--max-time", "600", *self.headers, "-o", str(body),
                              "-D", str(head), "-w", "%{http_code}", url], capture_output=True, text=True, check=False)
                asked = None
                if r.returncode == 0:
                    code = int((r.stdout or "0").strip() or 0)
                    if code == 200:
                        return body.read_bytes()
                    if code != 429 and code < 500:
                        snippet = body.read_bytes()[:300] if body.exists() else b""
                        raise SystemExit(f"{url} returned HTTP {code}: {snippet!r}")
                    if code in (429, 503) and head.exists():
                        asked = retry_after(parse_headers(head.read_text(errors="replace")))
                    err = f"HTTP {code}"
                elif r.returncode in self.NET_RETRY:
                    err = f"curl exit {r.returncode}: {(r.stderr or '').strip()[:200]}"
                else:
                    raise SystemExit(f"{url}: curl exit {r.returncode}: {(r.stderr or '').strip()[:300]}")
                if attempt == TRIES:
                    raise SystemExit(f"giving up on {url} after {TRIES} tries: {err}")
                pause = min(RETRY_AFTER_CAP, asked) if asked is not None else min(120, 2**attempt) + random.uniform(0, 1)
                log(self.script, "retry", url=url, attempt=attempt, error=err, wait_s=round(pause, 1))
                self.sleep(pause)
        raise AssertionError("unreachable")

    def meta(self, dataset: str) -> dict:
        return json.loads(self.get(f"/api/views/{dataset}.json"))


def columns(meta: dict) -> list[str]:
    """The dataset's own columns (not Socrata's :@computed_region_* columns), in its order."""
    return [c["fieldName"] for c in meta.get("columns", []) if not c["fieldName"].startswith(":")]
