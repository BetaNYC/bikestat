<script>
	import { onMount, tick } from 'svelte';
	import * as maplibregl from 'maplibre-gl';
	import 'maplibre-gl/dist/maplibre-gl.css';
	// MapLibre 6 runs its worker as a separate module (same fix as Crash Mapper and SLAM v2).
	import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
	import { asset, resolve } from '$app/paths';
	import * as N from '#lib/data/summons.js';
	import { dataFiles, latest } from '#lib/data/files.js';
	import { makeCSV } from '#lib/data/csv.js';
	import { CATEGORIES } from '#lib/filters.js';
	import * as G from '#lib/grid.js';
	import * as C from '#lib/chips.js';
	import { readHash, writeHash, MAP_HASH_KEY } from '#lib/state.js';
	import * as D from '#lib/drill.js';
	import * as X from '#lib/context.js';
	import * as SH from '#lib/stations.js';
	import { areaLabel, GEO_LABEL, FACILITY, CATEGORY, categoryLabel, codeLabel, fmt, monthSpan } from '#lib/labels.js';
	import { chooseBasemap, basemapSwitcher, carryOverlays, FALLBACK_STYLE_URL, SWITCH_NOTE } from '#lib/basemap.js';
	import Filters from '#lib/Filters.svelte';
	import Stats from '#lib/Stats.svelte';

	maplibregl.setWorkerUrl(workerUrl);

	const files = dataFiles(asset('/data/'));
	const LOGO = asset('/img/betanyc-logo.svg');
	const ABOUT = resolve('/about/');
	/** Save the map's view for this tab, so the About page's "Back to the map" returns to it. */
	function saveView() { try { sessionStorage.setItem(MAP_HASH_KEY, location.hash); } catch { /* back goes to the default view */ } }
	const EMPTY = { type: 'FeatureCollection', features: [] };

	let meta = $state(/** @type {any} */ (null));
	let f = $state(/** @type {any} */ (null));
	let areas = $state(/** @type {{ id: string, label: string }[]} */ ([]));
	let stats = $state(/** @type {any} */ (null));
	let status = $state('Loading…');
	let said = $state(''); // the new total, for screen readers, whether the panel is open or not
	let drawNote = $state('');
	let mapNote = $state('');
	let phone = $state(false);
	let sheet = $state(false);
	/** What did not load, by kind: the words, and what "Try again" does. @type {Record<string, { text: string, again: () => any }>} */
	let failed = $state.raw({});
	let failures = $derived(Object.entries(failed));
	/** @param {string} kind @param {string} what @param {any} e @param {() => any} again */
	const fail = (kind, what, e, again) => { failed = { ...failed, [kind]: { text: `${what} could not load (${e?.status ? `HTTP ${e.status}` : 'no answer'}).`, again } }; };
	const works = (kind) => {
		if (!failed[kind]) return;
		const { [kind]: _, ...rest } = failed;
		failed = rest;
		keepFocus(phone ? (sheet ? '#panel' : '.phonebar') : filtersOpen ? '#panel' : '.panel-show'); // "Try again" is gone
	};
	let loading = $state(''); // said in place of the total while a new one waits for data
	const wait = ({ done, total }) => (total ? `Loading… ${Math.floor((100 * done) / total)}%` : 'Loading…');
	let saving = $state(''); // said on the download button while the file is made
	let legendOpen = $state(true);
	let datePrev = /** @type {[string, string] | null} */ (null); // the months before a year or month was clicked
	const LEGEND_KEY = 'bikestat.legend';
	let filtersOpen = $state(true); // desktop only; the phone has its own sheet
	const FILTERS_KEY = 'bikestat.filters';
	// Context layers (#4): loaded the first time one is switched on; counts for the legend
	const CTX_IMAGE = { deaths: 'ctx-death', ghosts: 'ctx-ghost' };
	const CTX_LAYERS = ['ctx-deaths', 'ctx-ghosts', 'ctx-places'];
	/** @type {{ deaths: any, ghosts: any }} */
	const ctxData = { deaths: null, ghosts: null };
	/** @type {Record<string, HTMLImageElement>} */
	const ctxImages = {};
	let ctxShown = $state({ deaths: 0, ghosts: 0, links: 0 });
	// NYPD station houses (#8): loaded the first time the switch is turned on
	/** @type {any} */
	let shData = null;
	let shShown = $state(0);
	let tipsOpen = $state(true); // the map note at the bottom left
	const TIPS_KEY = 'bikestat.tips';

	/** Hide or show the map tips, remembered on this device; focus moves to the button that replaces the one pressed. */
	function setTips(open) {
		tipsOpen = open;
		try { localStorage.setItem(TIPS_KEY, open ? 'open' : 'closed'); } catch { /* not remembered */ }
		tick().then(() => /** @type {HTMLElement | null} */ (document.querySelector(open ? '.note-close' : '.note-pill'))?.focus());
	}

	/** Close the phone's panel and put focus back on its button, so the keyboard keeps its place. */
	function closeSheet() {
		sheet = false;
		/** @type {HTMLElement | null} */ (document.querySelector('.phonebar'))?.focus();
	}

	/** Escape closes the phone's panel. In the search box, Escape clears the typed words first. */
	function onEscape(e) {
		if (e.key !== 'Escape' || !phone || !sheet || (e.target.type === 'search' && e.target.value)) return;
		closeSheet();
	}

	/** Hide or show the filters panel (desktop), remembered on this device; the link is not changed. */
	function setFilters(open) {
		filtersOpen = open;
		try { localStorage.setItem(FILTERS_KEY, open ? 'open' : 'closed'); } catch { /* not remembered */ }
		tick().then(() => {
			map?.resize(); // the map's box changed size
			/** @type {HTMLElement | null} */ (document.querySelector(open ? '.panel-hide' : '.panel-show'))?.focus();
		});
	}

	/** The skip link: open the panel if it is closed and move focus into it. Following the link itself
	 * would put #panel where the filters are kept in the URL, and the page would reload without them. */
	function skipToPanel(e) {
		e.preventDefault();
		if (phone) sheet = true;
		else if (!filtersOpen) setFilters(true);
		tick().then(() => document.getElementById('panel')?.focus());
	}

	/** When the thing just pressed is gone from the page, move focus close by, not back to the top. */
	function keepFocus(sel) {
		tick().then(() => { if (document.activeElement === document.body) /** @type {HTMLElement | null} */ (document.querySelector(sel))?.focus(); });
	}

	/** Clear one applied filter (or 'all'), from the totals or the floating summary. */
	function clearChip(k) {
		D.clearApplied(f, meta, k);
		if (k !== 'veh' && k !== 'code') datePrev = null;
		refresh();
		keepFocus(phone || filtersOpen ? '.lede' : '.panel-show');
	}

	/** Open or close the legend and remember it on this device (storage can be blocked: then it is not remembered). */
	function setLegend(open) {
		legendOpen = open;
		try { localStorage.setItem(LEGEND_KEY, open ? 'open' : 'closed'); } catch { /* not remembered */ }
		// keep keyboard focus on the button that replaced the one just pressed
		tick().then(() => /** @type {HTMLElement | null} */ (document.querySelector(open ? '.lg-toggle' : '.legend-pill'))?.focus());
	}

	/** @type {maplibregl.Map} */
	let map;
	let mapEl;
	let ready = false;
	let areaFC = /** @type {any} */ (null);
	const totalsTurn = latest(), drawTurn = latest(); // apart, so a map move never cancels the totals
	let maxCache = { key: '', grid: /** @type {Record<number, number>} */ ({}), points: 0 };
	let last = { key: '', mode: '', zb: -1, box: /** @type {any} */ (null), near: false };
	let popup = /** @type {maplibregl.Popup | null} */ (null);
	let cardOpen = $state(false); // a map card (popup) is open; on phones the map tips step aside for it

	/** Open one map card, closing the one before. */
	function showPopup(html, lngLat, maxWidth) {
		popup?.remove();
		const p = new maplibregl.Popup({ maxWidth }).setLngLat(lngLat).setHTML(html);
		p.on('close', () => { if (popup === p) { popup = null; cardOpen = false; keepFocus('.maplibregl-canvas'); } });
		popup = p.addTo(map);
		cardOpen = true;
	}
	// Chips (src/lib/chips.js): grid zoomed out, flat stacks zoomed in, 3D discs when tilted.
	const STACKS = Array.from({ length: C.STACK_CAP }, (_, i) => `chip-${i}`);
	// dots on the marked types' chips (palettes.js `marks`), one layer per level, drawn just above it
	const STACK_DOTS = C.MARKED.length ? STACKS.map((id) => `${id}-dot`) : [];
	const FLAT = [...STACKS, ...STACK_DOTS, 'chip-label'];
	const DISC_LAYERS = [...(C.MARKED.length ? ['discs', 'discs-marked'] : ['discs']), ...(C.RIM_3D ? ['disc-rims'] : [])];
	const DISCS = [...DISC_LAYERS, 'disc-label'];
	const GRID = ['summons'];
	const LABELS = ['chip-label', 'disc-label'];
	let mode = 'grid'; // 'grid', 'stacks' or 'dense' (drawn as the grid)
	let view = $state('flat'); // 'flat' or '3d', from the map's tilt (C.chipView)
	let rows = /** @type {any[]} */ ([]); // the points drawn as stacks; a chip's `k` is its place here
	let counted = { chips: /** @type {number | null} */ (null), points: /** @type {number | null} */ (null), areaPicked: false }; // the last draw's counts
	let discZoom = -1; // the zoom the discs on the map were built for
	let tilted = false; // the 3D button's state
	let baseKind = 'city';
	const drawStats = { mode: '', view: '', points: 0, drawn: 0, query_ms: 0, draw_ms: 0, zoom: 0, pitch: 0 };

	const params = () => $state.snapshot(f);
	const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
	let place = $derived(f ? (f.geo === 'citywide' || !f.identifier ? (f.geo === 'citywide' ? 'Citywide' : `All ${GEO_LABEL[f.geo]}s`)
		: areaLabel(f.geo, f.identifier, meta?.boundaries)) : '');

	function hash() {
		if (!ready) return;
		const c = map.getCenter();
		history.replaceState(null, '', writeHash(params(), { center: [c.lng, c.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() }));
	}

	/** The years the filter covers: at once when they are here, else from the server. */
	const summons = (p, onProgress) => files.summons(p, meta.years, onProgress);

	/** Filters changed: load years, recount, redraw. */
	async function refresh() {
		if (!ready) return;
		const turn = totalsTurn.next();
		const p = params();
		const slow = setTimeout(() => { if (totalsTurn.isLatest(turn)) status = loading = 'Loading…'; }, 100); // years already here never flash
		let years;
		try {
			years = await summons(p, (at) => { if (loading && totalsTurn.isLatest(turn)) status = loading = wait(at); });
		} catch (e) {
			if (!totalsTurn.isLatest(turn)) return;
			loading = status = 'No total: the data could not load';
			fail('summons', 'The data', e, refresh);
			return;
		} finally { clearTimeout(slow); }
		if (!totalsTurn.isLatest(turn)) return;
		works('summons');
		loading = '';
		stats = N.stats(years, p);
		status = `${fmt(stats.totals.n)} summonses`;
		said = `${status}, ${place}, ${monthSpan(f.startDate, f.endDate)}`;
		await draw(true);
		drawContext();
		drawStations();
		hash();
	}

	const setData = (id, fc) => /** @type {maplibregl.GeoJSONSource} */ (map.getSource(id)).setData(/** @type {any} */ (fc));

	/** Draw the summonses: grid zoomed out, stacked chips zoomed in (3D discs when tilted). */
	async function draw(force = false) {
		if (!ready || !f) return;
		const p = params();
		// a move can end before the years are here (the camera flies to a picked area while they load)
		const years = await summons(p).catch(() => null);
		if (!years) return; // refresh() says so
		const zoom = map.getZoom();
		const areaPicked = p.geo !== 'citywide' && !!p.identifier;
		const viewBox = queryBox();
		const zb = Math.floor(zoom);
		const key = JSON.stringify(p);
		const near = C.needsChipCount(zoom, areaPicked);
		// A pan inside what is already drawn needs nothing new.
		if (!force && key === last.key && near === last.near && (near || zb === last.zb) && last.box && G.boxInside(viewBox, last.box)) return;
		const box = G.padBox(viewBox);
		const turn = drawTurn.next();
		const t1 = performance.now();
		if (maxCache.key !== key) maxCache = { key, grid: {}, points: 0 };
		const found = near ? N.points(years, p, box) : [];
		const shown = found.length;
		const chips = near ? found.reduce((n, r) => n + Math.min(r.n, C.STACK_CAP), 0) : null;
		const tiltView = C.chipView(map.getPitch(), view);
		const m = C.chooseMode({ zoom, areaPicked, chips, points: near ? shown : null, view: tiltView });
		counted = { chips, points: near ? shown : null, areaPicked };
		let fc = null;
		if (m !== 'stacks') {
			const size = G.cellSize(zoom);
			if (maxCache.grid[zb] == null) maxCache.grid[zb] = N.gridMax(years, p, size);
			fc = G.circleFeatures(N.grid(years, p, size, box), maxCache.grid[zb]);
		}
		if (!drawTurn.isLatest(turn) && !force) return;
		drawStats.query_ms = Math.round(performance.now() - t1);
		const t2 = performance.now();
		mode = m;
		if (m === 'stacks') {
			rows = found;
			setData('summons', EMPTY);
			drawStats.drawn = drawStacks();
		} else {
			rows = [];
			setData('summons', fc);
			for (const id of ['chips', 'discs', 'chip-points']) setData(id, EMPTY);
			drawStats.drawn = fc.features.length;
			view = C.chipView(map.getPitch(), view);
		}
		show();
		drawNote = C.drawNote(m, view, shown);
		last = { key, mode: m, zb, box, near };
		map.once('idle', () => { drawStats.draw_ms = Math.round(performance.now() - t2); });
		Object.assign(drawStats, { mode: m, view, points: shown, zoom: Math.round(zoom * 100) / 100, pitch: Math.round(map.getPitch()) });
	}

	/** What to count and draw: the map's bounds, or on a tilted map the near part of the screen
	 * (the top of a tilted view reaches toward the horizon, far more ground than anyone can read). */
	function queryBox() {
		const pitch = map.getPitch();
		if (pitch <= C.TILT_OFF) {
			const b = map.getBounds();
			return [[b.getWest(), b.getSouth()], [b.getEast(), b.getNorth()]];
		}
		const { clientWidth: w, clientHeight: h } = map.getCanvas();
		const top = h * (pitch > 45 ? 0.2 : 0.1);
		const pts = [[0, top], [w, top], [0, h], [w, h]].map(([x, y]) => map.unproject([x, y]));
		const xs = pts.map((q) => q.lng), ys = pts.map((q) => q.lat);
		return [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]];
	}

	/** The layers for what is drawn now: grid circles, flat stacks, or 3D stacks. */
	function show() {
		const on = mode !== 'stacks' ? GRID : view === '3d' ? DISCS : FLAT;
		for (const id of [...GRID, ...FLAT, ...DISCS]) map.setLayoutProperty(id, 'visibility', on.includes(id) ? 'visible' : 'none');
	}

	/** Draw `rows` as flat chips, or as discs sized for this zoom when tilted. Returns how many. */
	function drawStacks() {
		view = C.chipView(map.getPitch(), view);
		if (view === '3d') {
			const zoom = map.getZoom();
			const { fc, tops } = C.stackColumns(rows, zoom);
			setData('discs', fc); setData('chips', EMPTY);
			setData('chip-points', C.pointFeatures(rows, tops));
			discZoom = zoom;
			return fc.features.length;
		}
		setData('chip-points', C.pointFeatures(rows));
		const chips = C.stackChips(rows);
		setData('chips', chips); setData('discs', EMPTY);
		discZoom = -1;
		return chips.features.length;
	}

	/** The map tilted or zoomed: stand the chips up, lay them down, or resize the discs. No query. */
	function onTilt() {
		const t = map.getPitch() > C.TILT_OFF;
		if (t !== tilted) { tilted = t; tiltCtl.set(t); }
		const v = C.chipView(map.getPitch(), view);
		// flat and 3D have different limits, so tilting can change whether piles fit: redraw then
		if (v !== view && mode !== 'grid' && C.chooseMode({ zoom: map.getZoom(), ...counted, view: v }) !== mode) { view = v; draw(true); return; }
		if (mode !== 'stacks') { view = v; return; }
		const resize = v === '3d' && Math.abs(map.getZoom() - discZoom) >= C.DISC_REBUILD_ZOOM;
		if (v === view && !resize) return;
		view = v;
		drawStats.drawn = drawStacks();
		drawStats.view = v;
		show();
		drawNote = C.drawNote(mode, view);
	}

	/** The 3D button: tilt to C.TILT_3D, or back to a flat, north-up map. */
	function toggle3d() {
		if (map.getPitch() > C.TILT_OFF) map.easeTo({ pitch: 0, bearing: 0, duration: 600 });
		else map.easeTo({ pitch: C.TILT_3D, duration: 600 });
	}

	/** A MapLibre control under the zoom buttons (IControl: onAdd returns the element, onRemove takes it away). */
	class TiltControl {
		onAdd() {
			this.el = document.createElement('div');
			this.el.className = 'maplibregl-ctrl maplibregl-ctrl-group';
			this.btn = document.createElement('button');
			this.btn.type = 'button';
			this.btn.className = 'tilt-btn';
			this.btn.onclick = toggle3d;
			this.el.append(this.btn);
			this.set(false);
			return this.el;
		}
		/** @param {boolean} on */
		set(on) {
			this.btn.textContent = on ? '2D' : '3D';
			this.btn.title = on ? 'Back to a flat map' : 'Tilt the map to see the piles in 3D';
			this.btn.setAttribute('aria-label', `${this.btn.textContent}: ${this.btn.title}`);
			this.btn.classList.toggle('on', on);
		}
		onRemove() { this.el.remove(); }
	}
	const tiltCtl = new TiltControl();

	/** Boundary type, and optionally one area of it. */
	async function setArea(geo, id = '') {
		const src = /** @type {maplibregl.GeoJSONSource} */ (map.getSource('area'));
		if (geo !== f.geo || !areas.length) {
			if (geo !== f.geo) f.identifier = ''; // the old area is not one of the new kind; a filter can be pressed while the lines load
			f.geo = geo;
			if (geo === 'citywide') {
				areas = []; areaFC = null;
				src.setData(/** @type {any} */ (EMPTY));
			} else {
				let fc;
				try { fc = await files.areas(geo); } catch (e) {
					if (f.geo !== geo) return; // another kind was picked meanwhile
					areas = []; areaFC = null;
					src.setData(/** @type {any} */ (EMPTY));
					f.identifier = id; // the totals do not need the lines
					fail('areas', 'The district lines', e, () => setArea(geo, f.identifier));
					refresh();
					return;
				}
				if (f.geo !== geo) return;
				works('areas');
				areas = fc.features.map((x) => ({ id: String(x.properties.identifier), label: areaLabel(geo, x.properties.identifier, meta.boundaries) }))
					.sort((a, b) => (isNaN(+a.id) || isNaN(+b.id) ? a.label.localeCompare(b.label) : +a.id - +b.id));
				src.setData(fc);
				areaFC = fc;
			}
		}
		f.identifier = id;
		const sel = ['==', ['get', 'identifier'], id || '__none__'];
		for (const l of ['area-halo', 'area-selected']) map.setFilter(l, sel);
		const feat = id && areaFC?.features.find((x) => String(x.properties.identifier) === id);
		setData('area-dim', feat ? dimOutside(feat.geometry) : EMPTY);
		/** @type {any} */ (window).__bikestat_area = feat ? feat.geometry : null; // for the browser check
		// on a phone the open legend covers most of the map, so picking an area folds it away (not
		// remembered: the next visit opens it as the person left it)
		if (feat && phone && legendOpen) legendOpen = false;
		if (feat) fitArea(feat.geometry);
		if (phone && sheet && id) closeSheet();
		refresh();
	}

	/** Room the area leaves for what sits over the map: the legend (top left), the zoom and 3D
	 * buttons (top right), the note (bottom). The filters panel is beside the map, not over it. */
	function areaPadding() {
		const note = /** @type {HTMLElement | null} */ (document.querySelector('.mapwrap .note, .mapwrap .note-min'));
		const bottom = note ? mapEl.clientHeight - note.offsetTop + 8 : 40;
		if (phone) return { top: 64, left: 16, right: 56, bottom };
		const lg = /** @type {HTMLElement | null} */ (document.querySelector('section.legend'));
		return { top: 56, left: lg ? lg.offsetLeft + lg.offsetWidth + 24 : 40, right: 64, bottom };
	}

	/**
	 * Fly to the picked area, keeping the map's tilt and turn. MapLibre's cameraForBounds fits the
	 * area as if the map were flat (it takes `bearing` but not `pitch`; see maplibre-gl 6.21
	 * cameraForBoxAndBearing), and on a tilted map the near side then spills off the screen. So on
	 * a tilted map the fit is checked with map.project at the target camera (jumped to and back in
	 * the same task, so nothing is drawn and the moves are marked `probe`) and corrected.
	 */
	function fitArea(g) {
		const padding = areaPadding();
		const pitch = map.getPitch(), bearing = map.getBearing();
		const MAX = 16;
		let cam = map.cameraForBounds(bbox(g), { padding, bearing, maxZoom: MAX });
		if (!cam) return;
		if (pitch > 1) {
			const start = { center: map.getCenter(), zoom: map.getZoom(), bearing, pitch };
			const pts = outline(g);
			const { clientWidth: w, clientHeight: h } = map.getCanvas();
			const aw = w - padding.left - padding.right, ah = h - padding.top - padding.bottom;
			const ax = padding.left + aw / 2, ay = padding.top + ah / 2;
			for (let i = 0; i < 4; i++) {
				map.jumpTo({ ...cam, pitch }, { probe: true });
				const xy = pts.map((q) => map.project(q));
				const xs = xy.map((q) => q.x), ys = xy.map((q) => q.y);
				const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
				const k = Math.min(aw / (x1 - x0), ah / (y1 - y0));
				const dx = (x0 + x1) / 2 - ax, dy = (y0 + y1) / 2 - ay;
				const zoom = Math.min(cam.zoom + Math.log2(k), MAX);
				cam = { center: map.unproject([w / 2 + dx, h / 2 + dy]), zoom, bearing };
				if (Math.abs(Math.log2(k)) < 0.02 && Math.abs(dx) < 2 && Math.abs(dy) < 2) break;
			}
			map.jumpTo(start, { probe: true });
		}
		map.easeTo({ ...cam, pitch, bearing, duration: 600 });
	}

	/** The vertices of an area's outer rings. */
	function outline(g) {
		const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
		return polys.flatMap((p) => p[0]);
	}

	/** A sheet over the map with the picked area cut out of it, to dim what is outside. Holes wind
	 * the other way from the sheet, which is how MapLibre tells a hole from a second polygon. */
	function dimOutside(g) {
		const area = (r) => r.reduce((a, [x, y], i) => { const [u, v] = r[(i + 1) % r.length]; return a + (x * v - u * y); }, 0);
		const sheet = [[-75.5, 39.8], [-72.4, 39.8], [-72.4, 41.6], [-75.5, 41.6], [-75.5, 39.8]];
		const sign = Math.sign(area(sheet));
		const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
		const holes = polys.map((p) => (Math.sign(area(p[0])) === sign ? [...p[0]].reverse() : p[0]));
		return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [sheet, ...holes] } }] };
	}

	function bbox(g) {
		let w = 180, so = 90, e = -180, no = -90;
		const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
		for (const p of polys) for (const ring of p) for (const [x, y] of ring) {
			if (x < w) w = x; if (x > e) e = x; if (y < so) so = y; if (y > no) no = y;
		}
		return /** @type {[[number, number], [number, number]]} */ ([[w, so], [e, no]]);
	}

	async function pointPopup(point, lngLat) {
		const p = params();
		const s = N.pointDetail(await summons(p), p, point.lat5, point.lon5);
		const html = `<div class="pop"><h4>${fmt(s.n)} summons${s.n === 1 ? '' : 'es'} at this NYPD point</h4>
			<p class="muted">${esc(s.first)}${s.first !== s.last ? ` to ${esc(s.last)}` : ''} · NYPD's point for the block or corner, not the exact spot</p>
			<h5>Vehicle type</h5><ul>${s.cats.map((r) => `<li>${esc(categoryLabel(r.k))}: ${fmt(r.n)}</li>`).join('')}</ul>
			<h5>Violation code</h5><ul>${s.codes.map((r) => `<li>${esc(codeLabel(r.law, r.code))}: ${fmt(r.n)}</li>`).join('')}</ul>
			<p class="muted">${[s.neighborhood && areaLabel('neighborhood', s.neighborhood, meta.boundaries),
				s.community_board && areaLabel('community_board', s.community_board, meta.boundaries),
				s.city_council && `Council District ${s.city_council}`, s.nypd_precinct && `Precinct ${s.nypd_precinct}`].filter(Boolean).map(esc).join(' · ')}</p></div>`;
		showPopup(html, lngLat, '280px');
	}

	/** @param {'current' | 'retired'} kind @param {any} hit the line that was tapped */
	async function routePopup(kind, hit, lngLat) {
		let p;
		try { p = { ...hit, ...(await files.routeWords(kind))(hit.i) }; } catch (e) { fail('routeWords', 'The words about this bike route', e, () => routePopup(kind, hit, lngLat)); return; }
		works('routeWords');
		const cls = FACILITY[p.facilitycl]?.name ?? p.facilitycl ?? '';
		const dirs = [p.ft_facilit, p.tf_facilit].filter(Boolean);
		const html = `<div class="pop"><h4>${esc(p.street ?? 'Bike route')}</h4>
			${p.fromstreet || p.tostreet ? `<p class="muted">${esc(p.fromstreet ?? '')} to ${esc(p.tostreet ?? '')}</p>` : ''}
			<p>Class ${esc(p.facilitycl ?? '')}: ${esc(cls)}${dirs.length ? `<br>Facility: ${esc([...new Set(dirs)].join(' / '))}` : ''}
			${p.grnwy ? `<br>Greenway${p.gwsystem ? `: ${esc(p.gwsystem)}` : ''}` : ''}
			${p.instdate ? `<br>Installed or changed: ${esc(String(p.instdate).slice(0, 10))}` : ''}
			${p.ret_date ? `<br>Retired: ${esc(String(p.ret_date).slice(0, 10))}` : ''}</p>
			<p class="muted">NYC DOT bike routes (mzxg-pwib)</p></div>`;
		showPopup(html, lngLat, '260px');
	}

	/** Both context files (a death's popup names its ghost bike, and the other way). */
	async function loadContext() {
		[ctxData.deaths, ctxData.ghosts] = await Promise.all([files.deaths(), files.ghosts()]);
	}

	/** Draw the context layer when it is on: every located death and every ghost bike, whatever
	 * filters are set (X.visible), and each linked pair as one place, a soft circle and a line
	 * between them (X.linkedPlaces). */
	async function drawContext() {
		if (!ready || !f) return;
		if (!f.ctx) {
			for (const id of ['ctx-deaths', 'ctx-ghosts', 'ctx-links', 'ctx-places']) setData(id, EMPTY);
			ctxShown = { deaths: 0, ghosts: 0, links: 0 };
			return;
		}
		try { await loadContext(); } catch (e) {
			fail('context', 'The context layer', e, drawContext);
			return;
		}
		works('context');
		if (!f.ctx) return; // switched off while it loaded
		const d = X.visible(ctxData.deaths, 'deaths');
		const g = X.visible(ctxData.ghosts, 'ghosts');
		const { lines, places } = X.linkedPlaces(ctxData.deaths, ctxData.ghosts, d, g);
		setData('ctx-deaths', d); setData('ctx-ghosts', g); setData('ctx-links', lines); setData('ctx-places', places);
		ctxShown = { deaths: d.features.length, ghosts: g.features.length, links: lines.features.length };
	}

	function toggleLayer() {
		f.ctx = !f.ctx;
		drawContext();
		hash();
	}

	/** Draw the station houses when the switch is on: every house, whatever filters are set. */
	async function drawStations() {
		if (!ready || !f) return;
		if (!f.sh) { setData('sh-houses', EMPTY); shShown = 0; return; }
		try { shData = await files.stations(); } catch (e) { fail('stations', 'The station houses', e, drawStations); return; }
		works('stations');
		if (!f.sh) return; // switched off while it loaded
		const v = SH.visible(shData);
		setData('sh-houses', v);
		shShown = v.features.length;
	}

	function toggleStations() {
		f.sh = !f.sh;
		drawStations();
		hash();
	}

	function stationPopup(hit) {
		const x = shData?.features[hit.properties.k];
		if (x) showPopup(SH.popup(x.properties), /** @type {any} */ (x.geometry.coordinates), '260px');
	}

	function contextPopup(hit) {
		const kind = hit.properties.kind;
		const x = ctxData[kind]?.features[hit.properties.k];
		if (!x) return;
		const p = x.properties;
		// a linked crash and ghost bike are one place: one popup with both
		const death = kind === 'deaths' ? x : p.crash_link && ctxData.deaths?.features.find((c) => c.properties.collision_id === p.crash_link.crash);
		const ghost = kind === 'ghosts' ? x : p.ghost_link && ctxData.ghosts?.features.find((g) => X.ghostKey(g.properties) === p.ghost_link.ghost);
		const html = death?.properties.ghost_link && ghost ? X.pairPopup(death.properties, ghost.properties)
			: kind === 'deaths' ? X.deathPopup(p) : X.ghostPopup(p);
		showPopup(html, /** @type {any} */ (x.geometry.coordinates), '280px');
	}

	/** The marker images (the two context markers and the station house shield), drawn at twice their size. */
	async function loadMarkers() {
		await Promise.all([...Object.entries(CTX_IMAGE), ['shield', SH.IMAGE]].map(async ([kind, id]) => {
			const img = new Image();
			const svg = kind === 'shield' ? SH.shieldSVG() : X.markerSVG(kind);
			img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
			await img.decode();
			ctxImages[id] = img;
			if (!map.hasImage(id)) map.addImage(id, img, { pixelRatio: 2 });
		}));
	}

	/** Draw the bike routes, or the retired ones the first time they are switched on. @param {'current' | 'retired'} kind */
	async function drawRoutes(kind) {
		try { setData(kind === 'current' ? 'routes' : 'routes-retired-data', await files.routeLines(kind)); } catch (e) {
			fail(`routes-${kind}`, kind === 'current' ? 'The bike routes' : 'The retired bike routes', e, () => drawRoutes(kind));
			return;
		}
		works(`routes-${kind}`);
		files.routeWords(kind).catch(() => {}); // for a tap later; a tap asks again if this fails
	}

	function toggleRetired() {
		f.retired = !f.retired;
		if (f.retired) drawRoutes('retired');
		map.setLayoutProperty('routes-retired', 'visibility', f.retired ? 'visible' : 'none');
		hash();
	}

	async function download() {
		if (saving) return;
		saving = 'Loading…';
		let csv;
		try { csv = await makeCSV(files.csv(params(), meta.years), params(), (nta) => areaLabel('neighborhood', nta, meta.boundaries), (at) => { saving = wait(at); }); } catch (e) {
			fail('csv', 'The CSV file', e, download);
			return;
		} finally { saving = ''; }
		works('csv');
		if (!csv) return;
		const a = document.createElement('a');
		a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
		a.download = `bikestat_${f.startDate}_${f.endDate}.csv`;
		a.click();
	}

	function addOverlays() {
		// A light dim outside the picked area, over the basemap and under everything of ours
		map.addSource('area-dim', { type: 'geojson', data: /** @type {any} */ (EMPTY) });
		map.addLayer({ id: 'area-dim', type: 'fill', source: 'area-dim', paint: { 'fill-color': '#1b1b1b', 'fill-opacity': 0.12 } });
		map.addSource('routes', { type: 'geojson', data: /** @type {any} */ (EMPTY) });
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
		for (const id of ['summons', 'chips', 'chip-points', 'discs']) map.addSource(id, { type: 'geojson', data: /** @type {any} */ (EMPTY) });
		// Grid circles, zoomed out
		map.addLayer({ id: 'summons', type: 'circle', source: 'summons',
			paint: { 'circle-radius': ['get', 'r'], 'circle-color': C.GRID_COLOR, 'circle-opacity': C.GRID_OPACITY,
				'circle-stroke-color': C.GRID_EDGE, 'circle-stroke-width': 1 } });
		// Flat stacks (SLAM's): one circle layer per level, each nudged up a fixed number of screen
		// pixels, so a stack keeps its height at every zoom.
		const marked = ['in', ['get', 'c'], ['literal', C.MARKED]];
		STACKS.forEach((id, i) => {
			map.addLayer({ id, type: 'circle', source: 'chips', filter: ['==', ['get', 'i'], i],
				layout: { visibility: 'none' },
				paint: { 'circle-radius': C.CHIP_RADIUS, 'circle-color': C.colorExpr(), 'circle-stroke-color': C.CHIP_EDGE,
					'circle-stroke-width': C.CHIP_EDGE_WIDTH, 'circle-translate': [0, -i * C.STACK_STEP_PX], 'circle-translate-anchor': 'viewport' } });
			if (C.MARKED.length) map.addLayer({ id: `${id}-dot`, type: 'circle', source: 'chips', filter: ['all', ['==', ['get', 'i'], i], marked],
				layout: { visibility: 'none' },
				paint: { 'circle-radius': C.MARK_RADIUS, 'circle-color': C.MARK_COLOR,
					'circle-translate': [0, -i * C.STACK_STEP_PX], 'circle-translate-anchor': 'viewport' } });
		});
		map.addLayer({ id: 'chip-label', type: 'symbol', source: 'chip-points', filter: ['>', ['get', 'n'], C.STACK_CAP],
			layout: { visibility: 'none', 'text-field': ['number-format', ['get', 'n'], { locale: 'en-US' }], 'text-font': C.labelFont(baseKind),
				'text-size': 11, 'text-overlap': 'never', 'symbol-sort-key': ['get', 's'] },
			paint: { 'text-color': C.LABEL_COLOR, 'text-halo-color': '#fff', 'text-halo-width': 1.5,
				'text-translate': [0, -(C.STACK_CAP * C.STACK_STEP_PX + 8)], 'text-translate-anchor': 'viewport' } });
		// Tilted map: a column per point, as tall as its count (C.stackColumns: base and top in meters
		// per feature).
		// A little see-through, so a bike route behind a column still shows.
		map.addLayer({ id: 'discs', type: 'fill-extrusion', source: 'discs', layout: { visibility: 'none' },
			filter: ['all', ['!', ['has', 'rim']], ...(C.MARKED.length ? [['!', marked]] : [])],
			paint: { 'fill-extrusion-color': C.colorExpr(), 'fill-extrusion-base': ['get', 'b'], 'fill-extrusion-height': ['get', 'h'],
				'fill-extrusion-opacity': 0.92 } });
		// the marked types' columns: the same discs, painted with the dotted pattern instead of a color
		if (C.MARKED.length) {
			const m = C.MARK_3D;
			const tile = m ? C.markTile(m.fill, C.MARK_COLOR, m.size, m.r) : C.markTile(CATEGORY[C.MARKED[0]].color, C.MARK_COLOR);
			if (!map.hasImage(C.MARK_IMAGE)) map.addImage(C.MARK_IMAGE, tile, { pixelRatio: 2 });
			map.addLayer({ id: 'discs-marked', type: 'fill-extrusion', source: 'discs', layout: { visibility: 'none' }, filter: ['all', ['!', ['has', 'rim']], marked],
				paint: { 'fill-extrusion-pattern': C.MARK_IMAGE, 'fill-extrusion-base': ['get', 'b'], 'fill-extrusion-height': ['get', 'h'],
					'fill-extrusion-opacity': 0.92 } });
		}
		// 3D has no outlines, so a set with rim3d draws a dark ring over each disc's top edge
		if (C.RIM_3D) map.addLayer({ id: 'disc-rims', type: 'fill-extrusion', source: 'discs', layout: { visibility: 'none' }, filter: ['has', 'rim'],
			paint: { 'fill-extrusion-color': C.CHIP_EDGE, 'fill-extrusion-base': ['get', 'b'], 'fill-extrusion-height': ['get', 'h'] } });
		map.addLayer({ id: 'disc-label', type: 'symbol', source: 'chip-points', filter: ['>', ['get', 'n'], C.STACK_CAP],
			layout: { visibility: 'none', 'text-field': ['number-format', ['get', 'n'], { locale: 'en-US' }], 'text-font': C.labelFont(baseKind),
				'text-size': 11, 'text-overlap': 'never', 'symbol-sort-key': ['get', 's'], 'symbol-height-offset': ['get', 'top'] },
			paint: { 'text-color': C.LABEL_COLOR, 'text-halo-color': '#fff', 'text-halo-width': 1.5 } });
		map.addLayer({ id: 'area-line', type: 'line', source: 'area', paint: { 'line-color': '#333', 'line-width': 1, 'line-opacity': 0.7 } });
		// The picked area: a dark line with a white halo, so it reads on the map, the dim and the
		// columns (it is drawn after them, so a column never hides it)
		map.addLayer({ id: 'area-halo', type: 'line', source: 'area', filter: ['==', ['get', 'identifier'], '__none__'],
			layout: { 'line-join': 'round' }, paint: { 'line-color': '#fff', 'line-width': 7, 'line-opacity': 0.9 } });
		map.addLayer({ id: 'area-selected', type: 'line', source: 'area', filter: ['==', ['get', 'identifier'], '__none__'],
			layout: { 'line-join': 'round' }, paint: { 'line-color': '#111', 'line-width': 3 } });
		// Context layers (#4), last so they draw over the chips, the 3D columns and the area line.
		// Symbols: drawn in screen space, always on top and the same size flat or tilted; every
		// marker shows (no collision hiding), and a ghost bike's pin stands on its point.
		map.addSource('ctx-links', { type: 'geojson', data: /** @type {any} */ (EMPTY) });
		map.addSource('ctx-places', { type: 'geojson', data: /** @type {any} */ (EMPTY) });
		// a linked pair reads as one place: a soft red circle around both markers
		map.addLayer({ id: 'ctx-places', type: 'circle', source: 'ctx-places',
			paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 9, 16, 22], 'circle-color': X.RED, 'circle-opacity': 0.14,
				'circle-stroke-color': X.LINK_COLOR, 'circle-stroke-width': 1.2, 'circle-stroke-opacity': 0.7, 'circle-pitch-alignment': 'viewport' } });
		map.addSource('ctx-deaths', { type: 'geojson', data: /** @type {any} */ (EMPTY) });
		map.addSource('ctx-ghosts', { type: 'geojson', data: /** @type {any} */ (EMPTY), attribution: X.OSM_ATTRIBUTION });
		map.addLayer({ id: 'ctx-links-casing', type: 'line', source: 'ctx-links', layout: { 'line-cap': 'round' },
			paint: { 'line-color': '#fff', 'line-width': 4, 'line-opacity': 0.9 } });
		map.addLayer({ id: 'ctx-links', type: 'line', source: 'ctx-links', layout: { 'line-cap': 'round' },
			paint: { 'line-color': X.LINK_COLOR, 'line-width': 1.8, 'line-dasharray': [2, 1.5] } });
		const marker = { 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-pitch-alignment': 'viewport' };
		// ghost bikes under the deaths: a pin stands above its point, so a death's ring next to it stays whole
		map.addLayer({ id: 'ctx-ghosts', type: 'symbol', source: 'ctx-ghosts', layout: { ...marker, 'icon-image': CTX_IMAGE.ghosts, 'icon-size': 0.9, 'icon-anchor': 'bottom' } });
		map.addLayer({ id: 'ctx-deaths', type: 'symbol', source: 'ctx-deaths', layout: { ...marker, 'icon-image': CTX_IMAGE.deaths, 'icon-size': 0.9 } });
		// NYPD station houses (#8): over the chips, columns and area line, under the context markers
		// (a death's ring next to a house stays whole). Screen-space symbols, flat or tilted.
		map.addSource('sh-houses', { type: 'geojson', data: /** @type {any} */ (EMPTY) });
		map.addLayer({ id: 'sh-houses', type: 'symbol', source: 'sh-houses', layout: { ...marker, 'icon-image': SH.IMAGE, 'icon-size': 0.9 } }, 'ctx-places');
	}

	onMount(() => {
		const mq = matchMedia('(max-width: 767px)');
		phone = mq.matches;
		// open on a desktop, closed on a phone, unless this device chose otherwise
		let saved = null;
		try { saved = localStorage.getItem(LEGEND_KEY); } catch { /* storage blocked */ }
		legendOpen = saved === 'open' ? true : saved === 'closed' ? false : !phone;
		try { filtersOpen = localStorage.getItem(FILTERS_KEY) !== 'closed'; } catch { /* storage blocked */ }
		try { tipsOpen = localStorage.getItem(TIPS_KEY) !== 'closed'; } catch { /* storage blocked */ }
		mq.addEventListener('change', (e) => (phone = e.matches));
		addEventListener('hashchange', () => location.reload());
		start();
	});

	/** Open the page: the notes about the data, then the numbers and the map. */
	async function start() {
			try { meta = await files.meta(); } catch (e) { fail('meta', 'The data', e, start); return; }
			works('meta');
			const h = readHash(location.hash, meta);
			f = h.f;
			// Start fetching the active years immediately in parallel with basemap probing and map init
			const first = summons(params()).catch(() => {}); // refresh() asks again and says what went wrong
			const base = await chooseBasemap();
			baseKind = base.kind;
			mapNote = base.kind === 'city' ? '' : 'The City street map did not load, so a backup map is shown.';
			map = new maplibregl.Map({
				container: mapEl, style: base.style, center: h.view?.center ?? [-73.94, 40.71], zoom: h.view?.zoom ?? (phone ? 9.6 : 10.4),
				pitch: h.view?.pitch ?? 0, bearing: h.view?.bearing ?? 0,
				attributionControl: { compact: true }, maxBounds: [[-74.6, 40.3], [-73.3, 41.1]]
			});
			// The compass shows the turn and tilt, and resets both when pressed.
			map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), 'top-right');
			map.addControl(tiltCtl, 'top-right');
			/** @type {any} */ (window).__bikestat_map = map; // for the browser smoke test
			const baseSources = new Set();
			const sw = basemapSwitcher(base.kind, () => {
				mapNote = SWITCH_NOTE;
				baseKind = 'fallback';
				const carry = carryOverlays(baseSources);
				// the chip totals need a font the backup map's glyph server has
				map.setStyle(FALLBACK_STYLE_URL, { diff: false, transformStyle: (prev, next) => {
					const out = carry(prev, next);
					for (const l of out.layers) if (LABELS.includes(l.id)) l.layout = { ...l.layout, 'text-font': C.labelFont('fallback') };
					return out;
				} });
			});
			map.on('error', (e) => sw.handle(e));
			map.on('load', async () => {
				for (const id of Object.keys(map.getStyle().sources)) baseSources.add(id);
				// the backup street map drops images added by hand: put the markers back when asked
				map.on('styleimagemissing', (e) => { if (ctxImages[e.id] && !map.hasImage(e.id)) map.addImage(e.id, ctxImages[e.id], { pixelRatio: 2 }); });
				await loadMarkers();
				addOverlays();
				first.then(() => drawRoutes('current')); // the numbers come first on a slow line
				map.on('click', (e) => {
					const pad = phone ? 10 : 4;
					const box = /** @type {any} */ ([[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]]);
					// a ghost bike's pin stands above its point: pick the marker whose drawn center is nearest the click
					const ctxHit = map.queryRenderedFeatures(/** @type {any} */ ([[e.point.x - 12, e.point.y - 12], [e.point.x + 12, e.point.y + 12]]), { layers: CTX_LAYERS })
						.map((h) => { const q = map.project(/** @type {any} */ (h.geometry).coordinates); const dy = h.layer.id === 'ctx-ghosts' ? -15 : 0;
							return { h, d: Math.hypot(q.x - e.point.x, q.y + dy - e.point.y) }; })
						.filter((x) => x.d <= 14).sort((a, b) => a.d - b.d)[0]?.h;
					if (ctxHit) { contextPopup(ctxHit); return; }
					const shHit = map.queryRenderedFeatures(/** @type {any} */ ([[e.point.x - 10, e.point.y - 10], [e.point.x + 10, e.point.y + 10]]), { layers: ['sh-houses'] })[0];
					if (shHit) { stationPopup(shHit); return; }
					const area = f.geo !== 'citywide' ? map.queryRenderedFeatures(e.point, { layers: ['area-fill'] })[0] : null;
					const id = area ? String(area.properties.identifier) : '';
					if (area && id !== f.identifier) { popup?.remove(); setArea(f.geo, id); return; }
					// A grid circle zooms in toward the chips; a chip or disc opens its point's popup.
					const layers = mode !== 'stacks' ? GRID : view === '3d' ? DISC_LAYERS : STACKS;
					const hit = map.queryRenderedFeatures(box, { layers })[0];
					if (hit) {
						if (mode !== 'stacks') {
							const from = f.geo !== 'citywide' && f.identifier ? C.AREA_CHIP_ZOOM : C.CHIP_ZOOM;
							map.easeTo({ center: e.lngLat, zoom: Math.min(Math.max(map.getZoom() + 2, from), 18) });
							return;
						}
						const r = rows[hit.properties.k];
						if (r) { pointPopup(r, [r.lon, r.lat]); return; }
					}
					const route = map.queryRenderedFeatures(box, { layers: [...Object.keys(FACILITY).map((k) => `routes-${k}`), 'routes-retired'] })[0];
					if (route) routePopup(route.layer.id === 'routes-retired' ? 'retired' : 'current', route.properties, e.lngLat);
				});
				for (const l of ['summons', ...STACKS, ...DISC_LAYERS, 'area-fill', ...CTX_LAYERS, 'sh-houses']) {
					map.on('mouseenter', l, () => (map.getCanvas().style.cursor = 'pointer'));
					map.on('mouseleave', l, () => (map.getCanvas().style.cursor = ''));
				}
				ready = true;
				if (f.retired) { f.retired = false; toggleRetired(); }
				map.on('moveend', (e) => { if (!e.probe) { draw(false); hash(); } });
				// pitch fires all through a tilt, so the chips stand up as soon as it passes C.TILT_ON;
				// zoomend resizes the discs (onTilt rebuilds only when the zoom moved enough)
				map.on('pitch', (e) => { if (!e.probe) onTilt(); });
				map.on('zoomend', (e) => { if (!e.probe) onTilt(); });
				onTilt(); // a link can open tilted
				/** @type {any} */ (window).__bikestat_draw = drawStats; // for the browser check
				if (f.geo !== 'citywide') {
					const id = f.identifier;
					await setArea(f.geo, id);
				} else refresh();
			});
	}
</script>

<svelte:window onkeydown={onEscape} />

{#snippet problems()}
	{#each failures as [kind, { text, again }] (kind)}
		<p class="error" role="alert">{text} <button type="button" onclick={again}>Try again</button></p>
	{/each}
{/snippet}
<svelte:head><title>BikeStat - a prototype visualizing moving violations &amp; maybe other things</title></svelte:head>

<a class="skip" href="#panel" onclick={skipToPanel}>Skip to filters and totals</a>
<div class="app" class:phone>
	<header class="top">
		<a class="brand" href="https://beta.nyc" aria-label="BetaNYC"><img src={LOGO} alt="BetaNYC" width="88" height="30" /></a>
		<div class="titles">
			<h1>BikeStat</h1>
			<p class="tag">a prototype visualizing moving violations &amp; maybe other things</p>
		</div>
		<a class="about-btn" href={ABOUT} data-sveltekit-reload onclick={saveView}>About the data</a>
	</header>

	<main class="body">
		<p class="vh" role="status">{said}</p>
		<!-- the open phone panel covers the map, so the keyboard skips the map until it closes -->
		<div class="mapwrap" inert={phone && sheet}>
			<div class="map" bind:this={mapEl} role="region" aria-label="Map of summonses and bike routes"></div>
			{#if f}
				{#if legendOpen}
					<section class="legend" aria-labelledby="legend-title">
						<div class="lg-head">
							<h2 id="legend-title">Legend</h2>
							<button type="button" class="lg-toggle" aria-expanded="true" aria-controls="legend-body" onclick={() => setLegend(false)}>
								Hide legend <svg class="chev" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 7.5 6 4l3.5 3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
							</button>
						</div>
						<div id="legend-body">
							<p class="lh">Summonses</p>
							<p class="row"><i class="dot grid" style:background={C.GRID_COLOR} style:border-color={C.GRID_EDGE} aria-hidden="true"></i>Zoomed out: summonses nearby (size = count)</p>
							<p class="sub">Zoomed in: one chip per summons, piled at its point</p>
							{#each CATEGORIES as c}
								<p class="row"><i class="chip" style:background={C.MARKED.includes(c) ? `radial-gradient(circle, ${C.MARK_COLOR} 0 1.6px, ${CATEGORY[c].color} 1.8px)` : CATEGORY[c].color} style:box-shadow={`0 0 0 1px ${C.CHIP_EDGE}, 0 0 0 2px rgba(0, 0, 0, .25)`} aria-hidden="true"></i>{categoryLabel(c)}</p>
							{/each}
							<p class="sub">Flat: a pile stops at {C.STACK_CAP} chips, its total written above.</p>
							<p class="sub">3D button (or tilt): each pile is a column, height = number of summonses (scaled to the tallest in view), total on top.</p>
							<p class="lh">NYC DOT bike routes</p>
							{#each Object.entries(FACILITY) as [k, s]}
								<p class="row"><i class="ln" class:dash={!!s.dash} style:border-color={s.color} style:border-top-width={`${Math.max(2, s.width)}px`} aria-hidden="true"></i>{s.name}</p>
							{/each}
							<p class="row"><i class="ln gw" aria-hidden="true"></i>Greenway</p>
							<label class="row ret"><input type="checkbox" checked={f.retired} onchange={toggleRetired} />Retired routes</label>
							{#if f.ctx}
								<p class="lh">{X.LAYER_LABEL}</p>
								<p class="row ctxrow"><span class="mk" aria-hidden="true">{@html X.markerSVG('deaths', 0.75)}</span>Crash in which a cyclist was killed ({fmt(ctxShown.deaths)}; NYPD crash records, 2012 on)</p>
								<p class="row ctxrow"><span class="mk" aria-hidden="true">{@html X.markerSVG('ghosts', 0.75)}</span>Ghost bike ({fmt(ctxShown.ghosts)}; OpenStreetMap)</p>
								<p class="row ctxrow"><i class="pl" aria-hidden="true"></i>One place: a crash and a ghost bike matched by place and date, a possible match, not proof ({fmt(ctxShown.links)})</p>
								<p class="sub">{X.LAYER_SCOPE} A crash record is not a summons. Neither one alone explains the other.</p>
							{/if}
							{#if f.sh}
								<p class="lh">{SH.LAYER_LABEL}</p>
								<p class="row ctxrow"><span class="mk" aria-hidden="true">{@html SH.shieldSVG(0.8)}</span>NYPD precinct station house ({fmt(shShown)}; addresses from NYPD, placed by BetaNYC)</p>
							{/if}
						</div>
					</section>
				{:else}
					<button type="button" class="legend-pill" aria-expanded="false" onclick={() => setLegend(true)}>
						Show legend <svg class="chev" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
					</button>
				{/if}
			{/if}
			<!-- with the panel closed, a problem is said on the map -->
			{#if failures.length && (phone ? !sheet : !filtersOpen)}<div class="fail">{@render problems()}</div>{/if}
			{#if !phone && !filtersOpen && f}
				<div class="fsum">
					<button type="button" class="panel-show" aria-expanded="false" aria-controls="panel" onclick={() => setFilters(true)}>
						<svg class="chev" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M7.5 2.5 4 6l3.5 3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg> Show filters
					</button>
					<p class="fs-total"><strong>{status}</strong><br /><small>{place} · {monthSpan(f.startDate, f.endDate)}</small></p>
					{#if meta}
						{@const chips = D.applied(f, meta)}
						{#if chips.length}
							<div class="fs-chips" role="group" aria-label="Filters applied">
								{#each chips as c (c.key)}
									<button type="button" class="fs-chip" onclick={() => clearChip(c.key)} aria-label={`Clear ${c.label}`}>{c.label} <span aria-hidden="true">×</span></button>
								{/each}
								<button type="button" class="fs-chip clear" onclick={() => clearChip('all')}>Clear all</button>
							</div>
						{/if}
					{/if}
				</div>
			{/if}
			<!-- On phones an open card would sit under the tips, so they step aside until it closes (Noel, 2026-12-04). -->
			{#if phone && cardOpen}
			{:else if tipsOpen}
				<!-- No box until there is a tip to show: while the data loads it was an empty box with only its × (2026-12-04). -->
				{#if drawNote || mapNote}
				<div class="note" id="map-tips">
					<p role="status">{drawNote}{mapNote ? ` ${mapNote}` : ''}</p>
					<button type="button" class="note-close" aria-label="Hide map tips" title="Hide map tips" onclick={() => setTips(false)}>
						<span aria-hidden="true">×</span>
					</button>
				</div>
				{/if}
			{:else}
				<div class="note-min">
					{#if mapNote}<p class="note-alert" role="status">{mapNote}</p>{/if}
					<button type="button" class="note-pill" aria-expanded="false" onclick={() => setTips(true)}>
						<span class="i" aria-hidden="true">i</span> Map tips
					</button>
				</div>
			{/if}
		</div>

		{#if phone && f}
			<button class="phonebar" aria-expanded={sheet} aria-controls="panel" onclick={() => (sheet = !sheet)}>
				<span><strong>{status}</strong><br /><small>{place} · {monthSpan(f.startDate, f.endDate)}</small></span>
				<span class="pb-btn">{sheet ? 'Show map' : 'Filters and totals'}</span>
			</button>
		{/if}

		<aside id="panel" class="panel" class:open={sheet} class:hidden={!phone && !filtersOpen} aria-label="Filters and totals" tabindex="-1">
			{#if !phone}
				<button type="button" class="panel-hide" aria-expanded="true" aria-controls="panel" onclick={() => setFilters(false)}>
					Hide filters <svg class="chev" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
				</button>
			{/if}
			{#if !phone || sheet}{@render problems()}{/if}
			{#if f && meta}
				<Filters {f} {meta} {areas} onlayer={toggleLayer} onstations={toggleStations} onchange={() => { datePrev = null; refresh(); }} onarea={(g, id) => setArea(g, id ?? '')} ondownload={download} {saving} />
				<hr />
				{#if stats}<Stats s={stats} {loading} {f} {meta} {place} chips={D.applied(f, meta)} about={ABOUT} onabout={saveView}
					onveh={(k) => { D.pickVehicle(f, k); refresh(); }}
					oncode={(k) => { D.pickCode(f, k); refresh(); }}
					onyear={(y) => { datePrev = D.pickYear(f, y, meta, datePrev); refresh(); }}
					onmonth={(y, m) => { datePrev = D.pickMonth(f, y, m, meta, datePrev); refresh(); keepFocus('#h-month'); }}
					onclear={clearChip} />{:else}<p>{status}</p>{/if}
				<hr />
				<!-- The long sources note moved to the About page (Noel, 2026-12-04). -->
				<p class="src"><a href={`${ABOUT}#sources`} data-sveltekit-reload onclick={saveView}>Sources and what BetaNYC changed</a></p>
			{:else if !failures.length}
				<p>Loading…</p>
			{/if}
		</aside>
	</main>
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
	.about-btn { display: inline-flex; align-items: center; text-decoration: none; margin-left: auto; min-height: 44px; padding: 0 14px; border: 1px solid var(--nys-color-theme); border-radius: var(--nys-radius-md, 4px);
		background: #fff; color: var(--nys-color-theme-strong); font: 600 15px var(--nys-font-family-ui); cursor: pointer; white-space: nowrap; }
	.body { flex: 1; min-height: 0; display: flex; position: relative; }
	.mapwrap { flex: 1; position: relative; min-width: 0; }
	.map { position: absolute; inset: 0; }
	.panel { width: 380px; flex: 0 0 380px; overflow-y: auto; padding: 16px; border-left: 1px solid var(--nys-color-neutral-100, #d0d0ce); background: #fff; }
	.panel.hidden { display: none; }
	.panel-hide, .panel-show, .fs-chip { display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 0 12px; cursor: pointer;
		border: 1px solid var(--nys-color-theme); border-radius: 18px; background: #fff; color: var(--nys-color-theme-strong);
		font: 600 14px var(--nys-font-family-ui); }
	.panel-hide { margin: -4px 0 12px auto; display: flex; }
	.panel-hide:hover, .panel-show:hover { background: #eef4f8; }
	.panel-hide:focus-visible, .panel-show:focus-visible, .fs-chip:focus-visible { outline: 3px solid var(--nys-color-focus, #004dd1); outline-offset: 2px; }
	/* hidden panel: a small summary on the map, left of MapLibre's zoom, compass and 3D buttons */
	.fsum { position: absolute; top: 10px; right: 56px; z-index: 3; max-width: 300px; display: flex; flex-direction: column; align-items: flex-end;
		gap: 6px; }
	.panel-show { box-shadow: 0 1px 4px rgba(0, 0, 0, .25); }
	.fs-total { margin: 0; background: rgba(255, 255, 255, .95); padding: 6px 10px; border-radius: 4px; box-shadow: 0 1px 4px rgba(0, 0, 0, .25);
		font-size: 13px; line-height: 1.35; text-align: right; }
	.fs-total small { color: #4a4d4f; }
	.fs-chips { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px; }
	.fs-chip { min-height: 30px; padding: 0 10px; font-size: 12.5px; background: #e5eef5; box-shadow: 0 1px 3px rgba(0, 0, 0, .2); }
	.fs-chip.clear { background: var(--nys-color-theme); color: #fff; }
	hr { border: 0; border-top: 1px solid var(--nys-color-neutral-100, #d0d0ce); margin: 20px 0; }
	.src { font-size: 13px; line-height: 1.5; color: var(--nys-color-text-weak); }
	.src a { color: var(--nys-color-link); }
	.error { color: #9b1c2c; font-weight: 600; }
	.error button { min-height: 32px; margin-left: 4px; padding: 0 12px; border: 1px solid currentColor; border-radius: 16px; background: #fff; color: inherit;
		font: 600 14px var(--nys-font-family-ui); cursor: pointer; }
	.error button:focus-visible { outline: 3px solid var(--nys-color-focus, #004dd1); outline-offset: 2px; }
	.fail { position: absolute; left: 50%; top: 40%; transform: translate(-50%, -50%); z-index: 4; width: max-content; max-width: min(340px, calc(100% - 32px)); padding: 4px 16px;
		background: #fff; border-radius: 4px; box-shadow: 0 1px 6px rgba(0, 0, 0, .35); }
	.legend { position: absolute; left: 10px; top: 10px; z-index: 2; background: rgba(255, 255, 255, .95); border-radius: var(--nys-radius-md, 4px);
		box-shadow: 0 1px 4px rgba(0, 0, 0, .25); padding: 8px 12px; font-size: 13px; max-width: 240px;
		max-height: calc(100% - 70px); overflow-y: auto; }
	.legend p { margin: 0; }
	.lg-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 2px; }
	.lg-head h2 { margin: 0; font: 700 14px var(--nys-font-family-ui); }
	.lg-toggle, .legend-pill { display: inline-flex; align-items: center; gap: 6px; min-height: 32px; padding: 0 10px; cursor: pointer;
		border: 1px solid var(--nys-color-theme); border-radius: 16px; background: #fff; color: var(--nys-color-theme-strong);
		font: 600 13px var(--nys-font-family-ui); }
	.lg-toggle:hover, .legend-pill:hover { background: #eef4f8; }
	.lg-toggle:focus-visible, .legend-pill:focus-visible { outline: 3px solid var(--nys-color-focus, #004dd1); outline-offset: 2px; }
	.legend-pill { position: absolute; left: 10px; top: 10px; z-index: 2; min-height: 40px; padding: 0 14px; box-shadow: 0 1px 4px rgba(0, 0, 0, .25); }
	.chev { flex: 0 0 12px; }
	.lh { font-weight: 700; margin-top: 4px !important; }
	.row { display: flex; align-items: center; gap: 8px; min-height: 22px; }
	.dot { width: 12px; height: 12px; border-radius: 50%; border: 1px solid; flex: 0 0 12px; }
	.dot.grid { opacity: .75; }
	.chip { width: 9px; height: 9px; border-radius: 50%; flex: 0 0 9px; margin: 0 1.5px; box-shadow: 0 0 0 1px #fff, 0 0 0 2px rgba(0, 0, 0, .25); }
	.legend .sub { font-size: 12px; color: #4a4d4f; margin: 2px 0 !important; line-height: 1.3; }
	:global(.tilt-btn) { font: 700 12px var(--nys-font-family-ui) !important; color: #1f1f1f; }
	:global(.tilt-btn.on) { background: var(--nys-color-theme) !important; color: #fff; }
	.ln { width: 24px; flex: 0 0 24px; border-top: 3px solid; }
	.ln.dash { border-top-style: dashed; }
	.ln.gw { border-top: 8px solid #9fd8b0; }
	.pl { flex: 0 0 18px; width: 18px; height: 18px; border-radius: 50%; background: rgba(200, 16, 46, .14); border: 1.2px solid rgba(138, 10, 31, .7); }
	.ctxrow { align-items: flex-start; line-height: 1.3; padding: 2px 0; }
	.mk { flex: 0 0 18px; display: inline-flex; justify-content: center; line-height: 0; }
	.mk :global(svg) { width: 18px; height: auto; max-height: 22px; }
	:global(.pop.ctx) { max-height: min(46vh, 420px); overflow-y: auto; }
	:global(.pop.ctx .link) { background: #fbeaec; border-left: 3px solid #c8102e; padding: 4px 6px; }
	.ret { cursor: pointer; min-height: 32px; }
	.ret input { width: 18px; height: 18px; margin: 0; accent-color: var(--nys-color-theme); }
	.note { position: absolute; left: 10px; bottom: 28px; z-index: 2; margin: 0; max-width: min(520px, calc(100% - 20px)); font-size: 12.5px;
		background: rgba(255, 255, 255, .92); padding: 4px 8px; border-radius: 4px; }
	.note { display: flex; align-items: flex-start; gap: 6px; padding-right: 2px !important; }
	.note p { margin: 0; }
	.note-close { flex: 0 0 28px; width: 28px; height: 28px; margin: -2px 0 -2px 0; padding: 0; border: 0; border-radius: 4px; background: none;
		color: #1f1f1f; font: 700 18px/1 var(--nys-font-family-ui); cursor: pointer; }
	.note-close:hover { background: #e9edf0; }
	.note-min { position: absolute; left: 10px; bottom: 28px; z-index: 2; display: flex; flex-direction: column; align-items: flex-start; gap: 6px;
		max-width: min(520px, calc(100% - 20px)); }
	.note-alert { margin: 0; font-size: 12.5px; background: rgba(255, 255, 255, .92); padding: 4px 8px; border-radius: 4px; }
	.note-pill { display: inline-flex; align-items: center; gap: 6px; min-height: 32px; padding: 0 12px 0 8px; cursor: pointer;
		border: 1px solid var(--nys-color-theme); border-radius: 16px; background: #fff; color: var(--nys-color-theme-strong);
		font: 600 13px var(--nys-font-family-ui); box-shadow: 0 1px 4px rgba(0, 0, 0, .25); }
	.note-pill:hover { background: #eef4f8; }
	.note-pill .i { display: inline-grid; place-items: center; width: 18px; height: 18px; border-radius: 50%; background: var(--nys-color-theme);
		color: #fff; font: 700 12px/1 Georgia, serif; font-style: italic; }
	.note-close:focus-visible, .note-pill:focus-visible { outline: 3px solid var(--nys-color-focus, #004dd1); outline-offset: 2px; }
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
	.phone .body { display: grid; grid-template: minmax(0, 1fr) auto / minmax(0, 1fr); }
	.phone .mapwrap, .phone .panel { grid-area: 1 / 1; }
	.phone .panel { width: auto; border-left: 0; z-index: 6; display: none; padding: 16px; }
	.phone .panel.open { display: block; }
	.phonebar { grid-area: 2 / 1; min-height: 64px; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 12px; border: 0;
		border-top: 1px solid var(--nys-color-neutral-100, #d0d0ce); background: #fff; color: var(--nys-color-ink); font: 14px var(--nys-font-family-ui);
		text-align: left; cursor: pointer; }
	.phonebar small { color: var(--nys-color-text-weak); }
	.pb-btn { flex: 0 0 auto; min-height: 44px; display: grid; place-items: center; padding: 0 12px; border-radius: var(--nys-radius-md, 4px);
		background: var(--nys-color-theme); color: #fff; font-weight: 600; }
	.phone .legend { font-size: 12px; max-width: 190px; padding: 6px 8px; }
	.phone .note { font-size: 12px; }
	/* phones and small tablets: the map credit wraps to two lines (10px up, 44px tall), so the tips sit above it */
	@media (max-width: 820px) { .note, .note-min { bottom: 62px; } }
</style>
