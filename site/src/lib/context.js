// The context layer (epic #5): cyclist deaths (#2) and ghost bikes (#3) as one layer, drawn over the
// summonses to compare by eye. No correlation numbers (#4, as Crash Mapper's "Illegal parking (311)"
// layer). Noel, 2026-12-04: one switch and one legend entry; a linked crash and ghost bike read as
// one place; the layer is independent of the summons filters (dates, vehicle types, codes) and
// shows every death from 2012 on and every ghost bike. It follows the area filter only.
// Pure functions, tested in tests/context.test.mjs; the page (+page.svelte) draws what they return.
//
// Data (pipeline/context.py, written by build.py):
//   data/context/cyclist_deaths.geojson   NYPD crashes (h9gi-nx95) with number_of_cyclist_killed > 0,
//     every published field kept (location aside), plus `ym` (year * 100 + month), the 26c district
//     ids the summonses use, and `ghost_link` when a ghost bike was linked to it
//   data/context/ghost_bikes.geojson      OpenStreetMap nodes and ways tagged memorial=ghost_bike,
//     tags as published under `tags`, osm_type, osm_id, the district ids, and `crash_link`
//   (c) OpenStreetMap contributors, ODbL (ghost_bikes.LICENSE.txt beside it).
import { GEOS } from './sql.js';

/** The two kinds of point in the one layer. */
export const KINDS = /** @type {const} */ (['deaths', 'ghosts']);
export const LAYER_LABEL = 'Cyclist deaths and ghost bikes';
/** What the layer follows, said the same way in the switch hint, legend and About. */
export const LAYER_SCOPE = 'Shows every record (crashes from 2012 on), whatever the dates, vehicle types and codes set for the summonses. Only the area filter applies.';

/**
 * Red is for the context layers only (Noel, 2026-12-04): no summons category uses it
 * (tests/chips.test.mjs). The two layers are told apart by shape, not color: a ring with an "x"
 * for a death, a pin with a bicycle for a ghost bike. Each marker has a white body and a dark
 * outer line, so it reads on the basemap, the chips and the 3D columns (tests/context.test.mjs).
 */
export const RED = '#c8102e';
export const OUTLINE = '#1b1b1b';
export const LINK_COLOR = '#8a0a1f';

/** Marker images as SVG, drawn at twice their CSS size (map.addImage with pixelRatio 2). */
export function markerSVG(kind, scale = 2) {
	if (kind === 'deaths') {
		const s = 24 * scale;
		return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 24 24">`
			+ `<circle cx="12" cy="12" r="10.6" fill="#fff" stroke="${OUTLINE}" stroke-width="1.2"/>`
			+ `<circle cx="12" cy="12" r="8.2" fill="#fff" stroke="${RED}" stroke-width="3"/>`
			+ `<path d="M8.6 8.6 15.4 15.4M15.4 8.6 8.6 15.4" stroke="${RED}" stroke-width="2.6" stroke-linecap="round"/></svg>`;
	}
	const w = 24 * scale, h = 30 * scale;
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 24 30">`
		+ `<path d="M12 29C12 29 2.5 18.6 2.5 11.6a9.5 9.5 0 0 1 19 0C21.5 18.6 12 29 12 29Z" fill="${RED}" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/>`
		+ `<path d="M12 29.9C12 29.9 1.4 18.9 1.4 11.6a10.6 10.6 0 0 1 21.2 0C22.6 18.9 12 29.9 12 29.9Z" fill="none" stroke="${OUTLINE}" stroke-width="0.9"/>`
		+ `<g fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">`
		+ `<circle cx="8" cy="13.4" r="2.9"/><circle cx="16" cy="13.4" r="2.9"/>`
		+ `<path d="M8 13.4 10.6 8.8h4.2L16 13.4M10.6 8.8 12.4 13.4h-4.4M10 7.3h1.8M14.8 8.8l-.6-1.6"/></g></svg>`;
}

/** Whether a link turns the layer on: `ctx=1`. Links made before it was one layer
 * (`ctx=deaths`, `ctx=ghosts`, `ctx=deaths,ghosts`) turn it on too. */
export function readLayer(value) {
	const v = String(value ?? '').trim().toLowerCase();
	return v === '1' || v.split(',').some((s) => KINDS.includes(/** @type {any} */ (s.trim())));
}
/** The `ctx` value: '1' when on, '' when off. */
export const writeLayer = (on) => (on ? '1' : '');

/** True when a feature's district ids put it in the picked area (sql.js areaWhere, in JS). */
export function inArea(p, geo, id) {
	if (!id || geo === 'citywide' || !GEOS.includes(geo)) return true;
	if (geo === 'borough') return Math.floor(+p.community_board / 100) === +id;
	if (geo === 'neighborhood') return p.neighborhood === id;
	return p[geo] != null && +p[geo] === +id;
}

/**
 * The features to draw under the filter `f` (state.js): the area only; dates, vehicle types and
 * codes are the summonses' and do not apply. Each feature gets `k`, its place in the full
 * collection, so a click finds the original.
 */
export function visible(fc, kind, f) {
	const out = [];
	(fc?.features ?? []).forEach((x, k) => {
		const p = x.properties;
		if (!inArea(p, f.geo, f.identifier)) return;
		out.push({ type: 'Feature', geometry: x.geometry, properties: { k, kind } });
	});
	return { type: 'FeatureCollection', features: out };
}

/** The OSM key a ghost bike is linked by ("node/123"). */
export const ghostKey = (p) => `${p.osm_type}/${p.osm_id}`;

/**
 * Each linked pair whose two ends are both drawn, as one place: a thin line between them
 * (`lines`) and one soft circle at their middle (`places`, with `k` the crash's place in `deaths`).
 * `deaths` and `ghosts` are the full collections; `shown` the visible() results.
 */
export function linkedPlaces(deaths, ghosts, shownDeaths, shownGhosts) {
	const lines = linkLines(deaths, ghosts, shownDeaths, shownGhosts);
	const places = lines.features.map((l) => {
		const [[x1, y1], [x2, y2]] = l.geometry.coordinates;
		return { type: 'Feature', properties: { k: l.properties.k, kind: 'deaths', method: l.properties.method },
			geometry: { type: 'Point', coordinates: [(x1 + x2) / 2, (y1 + y2) / 2] } };
	});
	return { lines, places: { type: 'FeatureCollection', features: places } };
}

export function linkLines(deaths, ghosts, shownDeaths, shownGhosts) {
	const g = new Map();
	for (const x of shownGhosts?.features ?? []) {
		const full = ghosts.features[x.properties.k];
		g.set(ghostKey(full.properties), full);
	}
	const out = [];
	for (const x of shownDeaths?.features ?? []) {
		const d = deaths.features[x.properties.k];
		const l = d.properties.ghost_link;
		const other = l && g.get(l.ghost);
		if (!other) continue;
		out.push({ type: 'Feature', properties: { method: l.method, k: x.properties.k },
			geometry: { type: 'LineString', coordinates: [d.geometry.coordinates, other.geometry.coordinates] } });
	}
	return { type: 'FeatureCollection', features: out };
}

const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "2020-09-07" -> "September 7, 2020". */
export const longDate = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d ?? '') ? `${LONG[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}, ${d.slice(0, 4)}` : String(d ?? ''));

/**
 * The one line a card gives about a linked pair: how they were matched and how far apart.
 * Never stated as fact (Noel, 2026-12-04: "Possible match" or "Matched by the date on the ghost bike").
 */
export function matchText(l) {
	if (!l) return '';
	return l.method === 'tag' ? `Matched by the date on the ghost bike, about ${l.distance_m} m away.`
		: `Possible match by place and time, about ${l.distance_m} m away. Not proof.`;
}

const CRASH_SRC = `<p class="muted">Source: <a href="https://data.cityofnewyork.us/d/h9gi-nx95" target="_blank" rel="noopener">NYPD crash record (h9gi-nx95)</a>, preliminary.</p>`;
const osmSrc = (p) => `<p class="muted">Source: <a href="https://www.openstreetmap.org/${encodeURIComponent(p.osm_type)}/${encodeURIComponent(p.osm_id)}" target="_blank" rel="noopener">OpenStreetMap</a>,
		© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>, ODbL.</p>`;

/** "A cyclist was killed here", or "2 cyclists were killed here". */
export function killedText(p) {
	const n = Number(p.number_of_cyclist_killed) || 1;
	return n === 1 ? 'A cyclist was killed here' : `${n} cyclists were killed here`;
}

/** Street address as NYPD published it. */
const address = (p) => {
	const street = [p.on_street_name, p.cross_street_name && `at ${p.cross_street_name}`, p.off_street_name].filter(Boolean).join(' ');
	return `${street || 'No street given'}${p.borough ? `, ${p.borough}` : ''}${p.zip_code ? ` ${p.zip_code}` : ''}`;
};

/** Ghost bike name and placed date, in one line. */
const ghostLine = (t) => [t.name ? `Ghost bike for ${t.name}` : 'Ghost bike', t.start_date && `placed ${t.start_date}`].filter(Boolean).join(', ');
const removedLine = (t) => (Object.keys(t).some((k) => /^(removed|was|demolished|disused):/.test(k)) ? '<p>OpenStreetMap marks it as removed.</p>' : '');

/** Card for one crash: killed, date, address, the match if any, the source. Nothing else (Noel, 2026-12-04). */
export function deathPopup(p) {
	return `<div class="pop ctx"><h4>${killedText(p)}</h4>
		<p>${esc(longDate(p.crash_date))}</p>
		<p>${esc(address(p))}</p>
		${p.ghost_link ? `<p class="link">${esc(matchText(p.ghost_link))}</p>` : ''}
		${CRASH_SRC}</div>`;
}

/** Card for one ghost bike: name and placed date, removed if so, the match if any, the source. */
export function ghostPopup(p) {
	const t = p.tags ?? {};
	return `<div class="pop ctx"><h4>${esc(ghostLine(t))}</h4>
		${removedLine(t)}
		${p.crash_link ? `<p class="link">${esc(matchText(p.crash_link))} Crash on ${esc(longDate(p.crash_link.crash_date))}.</p>` : ''}
		${osmSrc(p)}</div>`;
}

/** One card for a linked crash and ghost bike, read as one place. */
export function pairPopup(death, ghost) {
	const t = ghost.tags ?? {};
	return `<div class="pop ctx pair"><h4>${killedText(death)}</h4>
		<p>${esc(longDate(death.crash_date))}</p>
		<p>${esc(address(death))}</p>
		<p>${esc(ghostLine(t))}.</p>
		${removedLine(t)}
		<p class="link">${esc(matchText(death.ghost_link))}</p>
		${CRASH_SRC}
		${osmSrc(ghost)}</div>`;
}

/** Map attribution for the ghost-bike source (MapLibre shows it while the layer is drawn). */
export const OSM_ATTRIBUTION = '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>';
