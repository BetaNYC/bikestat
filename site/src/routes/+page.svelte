<script>
	import { onMount } from 'svelte';
	import * as maplibregl from 'maplibre-gl';
	import 'maplibre-gl/dist/maplibre-gl.css';
	// MapLibre 6 runs its worker as a separate module (same fix as Crash Mapper and SLAM v2).
	import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
	import { asset } from '$app/paths';
	import { query, loadYears, yearsBetween } from '#lib/db.js';
	import * as S from '#lib/sql.js';
	import { readHash, writeHash } from '#lib/state.js';
	import { areaLabel, GEO_LABEL, FACILITY, categoryLabel, codeLabel, fmt, monthSpan } from '#lib/labels.js';
	import { chooseBasemap, basemapSwitcher, carryOverlays, FALLBACK_STYLE_URL, SWITCH_NOTE } from '#lib/basemap.js';
	import Filters from '#lib/Filters.svelte';
	import Stats from '#lib/Stats.svelte';
	import About from '#lib/About.svelte';

	maplibregl.setWorkerUrl(workerUrl);

	const DATA = asset('/data/');
	const LOGO = asset('/img/betanyc-logo.svg');
	const POINT_COLOR = '#c2185b';
	const POINT_EDGE = '#5c0a2b';
	const EMPTY = { type: 'FeatureCollection', features: [] };

	let meta = $state(/** @type {any} */ (null));
	let f = $state(/** @type {any} */ (null));
	let areas = $state(/** @type {{ id: string, label: string }[]} */ ([]));
	let codes = $state(/** @type {any[]} */ ([]));
	let stats = $state(/** @type {any} */ (null));
	let status = $state('Loading…');
	let drawNote = $state('');
	let mapNote = $state('');
	let about = $state(false);
	let phone = $state(false);
	let sheet = $state(false);
	let failed = $state('');

	/** @type {maplibregl.Map} */
	let map;
	let mapEl;
	let ready = false;
	let areaFC = /** @type {any} */ (null);
	let seq = 0;
	let maxCache = { key: '', grid: /** @type {Record<number, number>} */ ({}), points: 0 };
	let last = { key: '', mode: '', zb: -1, box: /** @type {any} */ (null) };
	let popup = /** @type {maplibregl.Popup | null} */ (null);
	let retiredLoaded = false;

	const params = () => $state.snapshot(f);
	const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
	let place = $derived(f ? (f.geo === 'citywide' || !f.identifier ? (f.geo === 'citywide' ? 'Citywide' : `All ${GEO_LABEL[f.geo]}s`)
		: areaLabel(f.geo, f.identifier, meta?.boundaries?.jia_names)) : '');

	function hash() {
		if (!ready) return;
		const c = map.getCenter();
		history.replaceState(null, '', writeHash(params(), { center: [c.lng, c.lat], zoom: map.getZoom() }));
	}

	/** Filters changed: load years, recount, redraw. */
	async function refresh() {
		if (!ready) return;
		const my = ++seq;
		const p = params();
		status = 'Loading…';
		try {
			await loadYears(DATA, yearsBetween(p.startDate, p.endDate, meta.years));
			const [totals, cats, top, years, months, commands, list] = await Promise.all([
				query(S.totalsSQL(p)), query(S.byCategorySQL(p)), query(S.topCodesSQL(p)), query(S.byYearSQL(p)),
				query(S.byMonthSQL(p)), query(S.topCommandsSQL(p)), query(S.codeListSQL(p))
			]);
			if (my !== seq) return;
			stats = { totals: totals[0], cats, codes: top, years, months, commands };
			codes = list;
			status = `${fmt(totals[0].n)} summonses`;
			await draw(true);
			hash();
		} catch (e) {
			failed = `The data could not load (${/** @type {Error} */ (e).message}). Try reloading the page.`;
		}
	}

	/** Draw the summonses: grid zoomed out, one circle per NYPD point zoomed in. */
	async function draw(force = false) {
		if (!ready || !f) return;
		const p = params();
		const zoom = map.getZoom();
		const areaPicked = p.geo !== 'citywide' && !!p.identifier;
		const mode = S.usePoints(zoom, areaPicked) ? 'points' : 'grid';
		const b = map.getBounds();
		const viewBox = [[b.getWest(), b.getSouth()], [b.getEast(), b.getNorth()]];
		const zb = Math.floor(zoom);
		const key = S.where(p);
		if (!force && key === last.key && mode === last.mode && (mode === 'points' || zb === last.zb) && last.box && S.boxInside(viewBox, last.box)) return;
		const box = S.padBox(viewBox);
		const my = ++seq;
		if (maxCache.key !== key) maxCache = { key, grid: {}, points: 0 };
		let fc;
		if (mode === 'grid') {
			const size = S.cellSize(zoom);
			if (maxCache.grid[zb] == null) maxCache.grid[zb] = (await query(S.gridMaxSQL(p, size)))[0].max ?? 0;
			fc = S.circleFeatures(await query(S.gridSQL(p, size, box)), maxCache.grid[zb]);
			drawNote = 'Circles add up the summonses nearby. Zoom in to see each NYPD point.';
		} else {
			if (!maxCache.points) maxCache.points = (await query(S.pointsMaxSQL(p)))[0].max ?? 0;
			fc = S.circleFeatures(await query(S.pointsSQL(p, box)), maxCache.points);
			drawNote = 'Each circle is one NYPD midblock point, sized by its summonses. Click one for details.';
		}
		if (my !== seq && !force) return;
		/** @type {maplibregl.GeoJSONSource} */ (map.getSource('summons')).setData(/** @type {any} */ (fc));
		map.setPaintProperty('summons', 'circle-opacity', mode === 'grid' ? 0.55 : 0.85);
		last = { key, mode, zb, box };
	}

	/** Boundary type, and optionally one area of it. */
	async function setArea(geo, id = '') {
		const src = /** @type {maplibregl.GeoJSONSource} */ (map.getSource('area'));
		if (geo !== f.geo || !areas.length) {
			f.geo = geo;
			if (geo === 'citywide') {
				areas = []; areaFC = null;
				src.setData(/** @type {any} */ (EMPTY));
			} else {
				const fc = await (await fetch(`${DATA}boundaries/${geo}.geojson`)).json();
				const jia = meta.boundaries.jia_names ?? {};
				areas = fc.features.map((x) => ({ id: String(x.properties.identifier), label: areaLabel(geo, x.properties.identifier, jia) }))
					.sort((a, b) => (isNaN(+a.id) || isNaN(+b.id) ? a.label.localeCompare(b.label) : +a.id - +b.id));
				src.setData(fc);
				areaFC = fc;
			}
		}
		f.identifier = id;
		map.setFilter('area-selected', ['==', ['get', 'identifier'], id || '__none__']);
		const feat = id && areaFC?.features.find((x) => String(x.properties.identifier) === id);
		if (feat) map.fitBounds(bbox(feat.geometry), { padding: phone ? 24 : { top: 90, left: 40, right: 400, bottom: 40 }, maxZoom: 15, duration: 500 });
		if (phone && id) sheet = false;
		refresh();
	}

	function bbox(g) {
		let w = 180, so = 90, e = -180, no = -90;
		const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
		for (const p of polys) for (const ring of p) for (const [x, y] of ring) {
			if (x < w) w = x; if (x > e) e = x; if (y < so) so = y; if (y > no) no = y;
		}
		return /** @type {[[number, number], [number, number]]} */ ([[w, so], [e, no]]);
	}

	async function pointPopup(props, lngLat) {
		const d = S.pointDetailSQL(params(), props.lat5, props.lon5);
		const [cats, cds, span] = await Promise.all([query(d.cats), query(d.codes), query(d.span)]);
		const s = span[0];
		const html = `<div class="pop"><h4>${fmt(s.n)} summons${s.n === 1 ? '' : 'es'} at this NYPD point</h4>
			<p class="muted">${esc(s.first)}${s.first !== s.last ? ` to ${esc(s.last)}` : ''} · midblock of the street segment, not the exact spot</p>
			<h5>Vehicle type</h5><ul>${cats.map((r) => `<li>${esc(categoryLabel(r.k))}: ${fmt(r.n)}</li>`).join('')}</ul>
			<h5>Violation code</h5><ul>${cds.map((r) => `<li>${esc(codeLabel(r.law, r.code))}: ${fmt(r.n)}</li>`).join('')}</ul>
			<p class="muted">${[s.community_board && areaLabel('community_board', s.community_board, meta.boundaries.jia_names),
				s.city_council && `Council District ${s.city_council}`, s.nypd_precinct && `Precinct ${s.nypd_precinct}`].filter(Boolean).map(esc).join(' · ')}</p></div>`;
		popup?.remove();
		popup = new maplibregl.Popup({ maxWidth: '280px' }).setLngLat(lngLat).setHTML(html).addTo(map);
	}

	function routePopup(p, lngLat) {
		const cls = FACILITY[p.facilitycl]?.name ?? p.facilitycl ?? '';
		const dirs = [p.ft_facilit, p.tf_facilit].filter(Boolean);
		const html = `<div class="pop"><h4>${esc(p.street ?? 'Bike route')}</h4>
			${p.fromstreet || p.tostreet ? `<p class="muted">${esc(p.fromstreet ?? '')} to ${esc(p.tostreet ?? '')}</p>` : ''}
			<p>Class ${esc(p.facilitycl ?? '')}: ${esc(cls)}${dirs.length ? `<br>Facility: ${esc([...new Set(dirs)].join(' / '))}` : ''}
			${p.grnwy ? `<br>Greenway${p.gwsystem ? `: ${esc(p.gwsystem)}` : ''}` : ''}
			${p.instdate ? `<br>Installed or changed: ${esc(String(p.instdate).slice(0, 10))}` : ''}
			${p.ret_date ? `<br>Retired: ${esc(String(p.ret_date).slice(0, 10))}` : ''}</p>
			<p class="muted">NYC DOT bike routes (mzxg-pwib)</p></div>`;
		popup?.remove();
		popup = new maplibregl.Popup({ maxWidth: '260px' }).setLngLat(lngLat).setHTML(html).addTo(map);
	}

	function toggleRetired() {
		f.retired = !f.retired;
		if (f.retired && !retiredLoaded) {
			retiredLoaded = true; // loaded only when first switched on
			/** @type {maplibregl.GeoJSONSource} */ (map.getSource('routes-retired-data')).setData(`${DATA}routes/retired.geojson`);
		}
		map.setLayoutProperty('routes-retired', 'visibility', f.retired ? 'visible' : 'none');
		hash();
	}

	async function download() {
		const rows = await query(S.downloadSQL(params()));
		if (!rows.length) return;
		const cols = Object.keys(rows[0]);
		const cell = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v);
		const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n');
		const a = document.createElement('a');
		a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
		a.download = `bikestat_${f.startDate}_${f.endDate}.csv`;
		a.click();
	}

	function addOverlays() {
		map.addSource('routes', { type: 'geojson', data: `${DATA}routes/current.geojson` });
		map.addSource('routes-retired-data', { type: 'geojson', data: /** @type {any} */ (EMPTY) });
		map.addLayer({ id: 'routes-retired', type: 'line', source: 'routes-retired-data', layout: { visibility: f.retired ? 'visible' : 'none' },
			paint: { 'line-color': '#8a8a8a', 'line-width': 1.4, 'line-dasharray': [1, 1.5] } });
		map.addLayer({ id: 'routes-greenway', type: 'line', source: 'routes', filter: ['==', ['get', 'grnwy'], 'Greenway'],
			layout: { 'line-cap': 'round', 'line-join': 'round' },
			paint: { 'line-color': '#9fd8b0', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4, 16, 10], 'line-opacity': 0.75 } });
		for (const [k, s] of Object.entries(FACILITY)) {
			map.addLayer({ id: `routes-${k}`, type: 'line', source: 'routes', filter: ['==', ['get', 'facilitycl'], k],
				layout: { 'line-join': 'round' },
				paint: { 'line-color': s.color, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, s.width * 0.6, 16, s.width * 1.6],
					...(s.dash ? { 'line-dasharray': s.dash } : {}) } });
		}
		map.addSource('area', { type: 'geojson', data: /** @type {any} */ (EMPTY) });
		map.addLayer({ id: 'area-fill', type: 'fill', source: 'area', paint: { 'fill-color': '#000', 'fill-opacity': 0.02 } });
		map.addSource('summons', { type: 'geojson', data: /** @type {any} */ (EMPTY) });
		map.addLayer({ id: 'summons', type: 'circle', source: 'summons',
			paint: { 'circle-radius': ['get', 'r'], 'circle-color': POINT_COLOR, 'circle-opacity': 0.8,
				'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1 } });
		map.addLayer({ id: 'area-line', type: 'line', source: 'area', paint: { 'line-color': '#333', 'line-width': 1, 'line-opacity': 0.7 } });
		map.addLayer({ id: 'area-selected', type: 'line', source: 'area', filter: ['==', ['get', 'identifier'], '__none__'],
			paint: { 'line-color': '#111', 'line-width': 3 } });
	}

	onMount(() => {
		const mq = matchMedia('(max-width: 767px)');
		phone = mq.matches;
		mq.addEventListener('change', (e) => (phone = e.matches));
		addEventListener('hashchange', () => location.reload());
		(async () => {
			try {
				meta = await (await fetch(`${DATA}meta.json`)).json();
			} catch {
				failed = 'The data could not load. Try reloading the page.';
				return;
			}
			const h = readHash(location.hash, meta);
			f = h.f;
			const base = await chooseBasemap();
			mapNote = base.kind === 'city' ? '' : 'The City street map did not load, so a backup map is shown.';
			map = new maplibregl.Map({
				container: mapEl, style: base.style, center: h.view?.center ?? [-73.94, 40.71], zoom: h.view?.zoom ?? (phone ? 9.6 : 10.4),
				attributionControl: { compact: true }, maxBounds: [[-74.6, 40.3], [-73.3, 41.1]]
			});
			map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
			/** @type {any} */ (window).__bikestat_map = map; // for the browser smoke test
			const baseSources = new Set();
			const sw = basemapSwitcher(base.kind, () => {
				mapNote = SWITCH_NOTE;
				map.setStyle(FALLBACK_STYLE_URL, { diff: false, transformStyle: carryOverlays(baseSources) });
			});
			map.on('error', (e) => sw.handle(e));
			map.on('load', async () => {
				for (const id of Object.keys(map.getStyle().sources)) baseSources.add(id);
				addOverlays();
				map.on('click', (e) => {
					const pad = phone ? 10 : 4;
					const box = /** @type {any} */ ([[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]]);
					const area = f.geo !== 'citywide' ? map.queryRenderedFeatures(e.point, { layers: ['area-fill'] })[0] : null;
					const id = area ? String(area.properties.identifier) : '';
					if (area && id !== f.identifier) { popup?.remove(); setArea(f.geo, id); return; }
					const hit = map.queryRenderedFeatures(box, { layers: ['summons'] })[0];
					if (hit) {
						if (last.mode === 'grid') map.easeTo({ center: e.lngLat, zoom: Math.min(map.getZoom() + 2, 17) });
						else pointPopup(hit.properties, /** @type {any} */ (hit.geometry).coordinates);
						return;
					}
					const route = map.queryRenderedFeatures(box, { layers: [...Object.keys(FACILITY).map((k) => `routes-${k}`), 'routes-retired'] })[0];
					if (route) routePopup(route.properties, e.lngLat);
				});
				for (const l of ['summons', 'area-fill']) {
					map.on('mouseenter', l, () => (map.getCanvas().style.cursor = 'pointer'));
					map.on('mouseleave', l, () => (map.getCanvas().style.cursor = ''));
				}
				ready = true;
				if (f.retired) { f.retired = false; toggleRetired(); }
				map.on('moveend', () => { draw(false); hash(); });
				if (f.geo !== 'citywide') {
					const id = f.identifier;
					await setArea(f.geo, id);
				} else refresh();
			});
		})();
	});
</script>

<svelte:head><title>BikeStat: NYPD summonses to bikes, e-bikes, e-scooters and mopeds (prototype)</title></svelte:head>

<a class="skip" href="#panel">Skip to filters and totals</a>
<div class="app" class:phone>
	<header class="top">
		<a class="brand" href="https://beta.nyc" aria-label="BetaNYC"><img src={LOGO} alt="BetaNYC" width="88" height="30" /></a>
		<div class="titles">
			<h1>BikeStat</h1>
			<p class="tag">A BetaNYC prototype</p>
		</div>
		<button class="about-btn" onclick={() => (about = true)}>About the data</button>
	</header>

	<main class="body">
		<div class="mapwrap">
			<div class="map" bind:this={mapEl} role="region" aria-label="Map of summonses and bike routes"></div>
			{#if f}
				<details class="legend" open={!phone}>
					<summary>Legend</summary>
					<p class="lh">Summonses</p>
					<p class="row"><i class="dot" style:background={POINT_COLOR} style:border-color={POINT_EDGE} aria-hidden="true"></i>NYPD summonses (size = count)</p>
					<p class="lh">NYC DOT bike routes</p>
					{#each Object.entries(FACILITY) as [k, s]}
						<p class="row"><i class="ln" class:dash={!!s.dash} style:border-color={s.color} style:border-top-width={`${Math.max(2, s.width)}px`} aria-hidden="true"></i>{s.name}</p>
					{/each}
					<p class="row"><i class="ln gw" aria-hidden="true"></i>Greenway</p>
					<label class="row ret"><input type="checkbox" checked={f.retired} onchange={toggleRetired} />Retired routes</label>
				</details>
			{/if}
			<p class="note" role="status">{drawNote}{mapNote ? ` ${mapNote}` : ''}</p>
		</div>

		{#if phone && f}
			<button class="phonebar" aria-expanded={sheet} aria-controls="panel" onclick={() => (sheet = !sheet)}>
				<span><strong>{status}</strong><br /><small>{place} · {monthSpan(f.startDate, f.endDate)}</small></span>
				<span class="pb-btn">{sheet ? 'Show map' : 'Filters and totals'}</span>
			</button>
		{/if}

		<aside id="panel" class="panel" class:open={sheet} aria-label="Filters and totals" tabindex="-1">
			{#if failed}<p class="error" role="alert">{failed}</p>{/if}
			{#if f && meta}
				<Filters {f} {meta} {areas} {codes} onchange={refresh} onarea={(g, id) => setArea(g, id ?? '')} ondownload={download} />
				<hr />
				{#if stats}<Stats s={stats} {f} {place} />{:else}<p>{status}</p>{/if}
				<hr />
				<p class="src">Sources: <a href="https://data.cityofnewyork.us/d/57p3-pdcj">57p3-pdcj</a> and
					<a href="https://data.cityofnewyork.us/d/bme5-7ty4">bme5-7ty4</a> (NYPD), <a href="https://data.cityofnewyork.us/d/mzxg-pwib">mzxg-pwib</a>
					(NYC DOT), district lines release {meta.boundaries.release} (NYC Planning), all on NYC Open Data. BetaNYC modified this data:
					five vehicle categories only, plates removed, points placed in districts, routes simplified.
					Points are NYPD's midblock of the street segment, not the exact spot. A summons is an enforcement record, not a record of a crash.
					Data {meta.min_date} to {meta.max_date}. <button class="linkish" onclick={() => (about = true)}>More about the data</button></p>
			{:else if !failed}
				<p>Loading…</p>
			{/if}
		</aside>
	</main>
	{#if about && meta}<About {meta} onclose={() => (about = false)} />{/if}
</div>

<style>
	.skip { position: absolute; left: 8px; top: -60px; background: var(--nys-color-theme); color: #fff; padding: 8px 14px; z-index: 100; }
	.skip:focus { top: 8px; }
	.app { position: fixed; inset: 0; display: flex; flex-direction: column; }
	.top { display: flex; align-items: center; gap: 12px; padding: 8px 16px; border-bottom: 4px solid var(--nys-color-theme); background: #fff; z-index: 5; }
	.brand { line-height: 0; }
	.brand img { height: 30px; width: auto; display: block; }
	.titles { display: flex; align-items: baseline; gap: 10px; min-width: 0; flex-wrap: wrap; }
	h1 { margin: 0; font: 700 1.35rem/1.2 var(--nys-font-family-heading); color: var(--nys-color-theme-strong); }
	.tag { margin: 0; font-size: 13px; color: var(--nys-color-text-weak); }
	.about-btn { margin-left: auto; min-height: 44px; padding: 0 14px; border: 1px solid var(--nys-color-theme); border-radius: var(--nys-radius-md, 4px);
		background: #fff; color: var(--nys-color-theme-strong); font: 600 15px var(--nys-font-family-ui); cursor: pointer; white-space: nowrap; }
	.body { flex: 1; min-height: 0; display: flex; position: relative; }
	.mapwrap { flex: 1; position: relative; min-width: 0; }
	.map { position: absolute; inset: 0; }
	.panel { width: 380px; flex: 0 0 380px; overflow-y: auto; padding: 16px; border-left: 1px solid var(--nys-color-neutral-100, #d0d0ce); background: #fff; }
	hr { border: 0; border-top: 1px solid var(--nys-color-neutral-100, #d0d0ce); margin: 20px 0; }
	.src { font-size: 13px; line-height: 1.5; color: var(--nys-color-text-weak); }
	.src a, .linkish { color: var(--nys-color-link); }
	.linkish { border: 0; background: none; padding: 0; font: inherit; text-decoration: underline; cursor: pointer; }
	.error { color: #9b1c2c; font-weight: 600; }
	.legend { position: absolute; left: 10px; top: 10px; z-index: 2; background: rgba(255, 255, 255, .95); border-radius: var(--nys-radius-md, 4px);
		box-shadow: 0 1px 4px rgba(0, 0, 0, .25); padding: 8px 12px; font-size: 13px; max-width: 240px; }
	.legend p { margin: 0; }
	.legend summary { cursor: pointer; font-weight: 700; min-height: 28px; display: flex; align-items: center; }
	.legend[open] summary { margin-bottom: 2px; }
	.lh { font-weight: 700; margin-top: 4px !important; }
	.row { display: flex; align-items: center; gap: 8px; min-height: 22px; }
	.dot { width: 12px; height: 12px; border-radius: 50%; border: 1px solid; flex: 0 0 12px; }
	.ln { width: 24px; flex: 0 0 24px; border-top: 3px solid; }
	.ln.dash { border-top-style: dashed; }
	.ln.gw { border-top: 8px solid #9fd8b0; }
	.ret { cursor: pointer; min-height: 32px; }
	.ret input { width: 18px; height: 18px; margin: 0; accent-color: var(--nys-color-theme); }
	.note { position: absolute; left: 10px; bottom: 28px; z-index: 2; margin: 0; max-width: min(520px, calc(100% - 20px)); font-size: 12.5px;
		background: rgba(255, 255, 255, .92); padding: 4px 8px; border-radius: 4px; }
	:global(.maplibregl-popup-content) { font-family: var(--nys-font-family-body); font-size: 13px; line-height: 1.4; }
	:global(.pop h4) { margin: 0 0 4px; font-size: 14px; }
	:global(.pop h5) { margin: 8px 0 2px; font-size: 13px; }
	:global(.pop ul) { margin: 0; padding-left: 16px; }
	:global(.pop p) { margin: 4px 0; }
	:global(.pop .muted) { color: #4a4d4f; font-size: 12px; }

	/* phone: map on top, a bar with the total, and the panel as a sheet over the map */
	.phone .top { padding: 6px 12px; gap: 8px; }
	.phone h1 { font-size: 1.15rem; }
	.phone .tag { font-size: 12px; }
	.phone .about-btn { padding: 0 10px; font-size: 14px; }
	.phone .brand img { height: 24px; }
	.phone .body { flex-direction: column; }
	.phone .panel { position: absolute; inset: 0 0 64px 0; width: auto; flex: none; border-left: 0; z-index: 6; display: none; padding: 16px; }
	.phone .panel.open { display: block; }
	.phonebar { order: 2; height: 64px; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 12px; border: 0;
		border-top: 1px solid var(--nys-color-neutral-100, #d0d0ce); background: #fff; color: var(--nys-color-ink); font: 14px var(--nys-font-family-ui);
		text-align: left; cursor: pointer; }
	.phonebar small { color: var(--nys-color-text-weak); }
	.pb-btn { flex: 0 0 auto; min-height: 44px; display: grid; place-items: center; padding: 0 12px; border-radius: var(--nys-radius-md, 4px);
		background: var(--nys-color-theme); color: #fff; font-weight: 600; }
	.phone .legend { font-size: 12px; max-width: 190px; padding: 6px 8px; }
	.phone .note { bottom: 40px; font-size: 12px; }
</style>
