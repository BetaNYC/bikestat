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
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "2020-09-07" -> "September 7, 2020". */
export const longDate = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d ?? '') ? `${LONG[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}, ${d.slice(0, 4)}` : String(d ?? ''));

/** The sentence a crash's popup gives about its linked ghost bike. */
export function crashLinkText(l, ghostTags) {
	if (!l) return '';
	const where = `about ${l.distance_m} m away`;
	const when = l.days_apart != null ? `, placed ${plural(l.days_apart, 'day', 'days')} after this crash`
		: ghostTags?.start_date ? `, placed ${ghostTags.start_date} (OpenStreetMap start_date)` : '';
	const more = l.crash_candidates > 1 ? ` ${l.crash_candidates} ghost bikes were candidates; the nearest is shown.` : '';
	if (l.method === 'tag') return `Linked ghost bike ${where}${when}: its text gives this crash's date. A match on place and date, not proof.${more}`;
	return `Possible match: a ghost bike ${where}${when}. A match on place and time only, not proof.${more}`;
}

/** The sentence a ghost bike's popup gives about its linked crash. */
export function ghostLinkText(l) {
	if (!l) return '';
	const where = `about ${l.distance_m} m away, on ${longDate(l.crash_date)}`;
	const when = l.days_apart != null ? `, ${plural(l.days_apart, 'day', 'days')} before this ghost bike was placed` : '';
	const more = l.ghost_candidates > 1 ? ` ${l.ghost_candidates} crashes were candidates; the nearest is shown.` : '';
	if (l.method === 'tag') return `Linked crash record ${where}${when}: this memorial's text gives that date. A match on place and date, not proof.${more}`;
	return `Possible match: a crash record ${where}${when}. A match on place and time only, not proof.${more}`;
}

const PEOPLE = [['pedestrians', 'Pedestrians'], ['cyclist', 'Cyclists'], ['motorist', 'Motorists (vehicle occupants)']];

/** Popup for one crash: date, time, location as published, people killed and injured by type. */
export function deathPopup(p, linkedGhostTags = null, areaText = '') {
	return `<div class="pop ctx">${deathBody(p, linkedGhostTags, areaText)}</div>`;
}

function deathBody(p, linkedGhostTags, areaText, h = 'h4') {
	const place = [p.on_street_name, p.cross_street_name && `at ${p.cross_street_name}`, p.off_street_name].filter(Boolean).join(' ');
	const rows = PEOPLE.map(([k, label]) => `<tr><th scope="row">${label}</th><td>${p[`number_of_${k}_killed`] ?? 0}</td><td>${p[`number_of_${k}_injured`] ?? 0}</td></tr>`).join('');
	return `<${h}>Crash in which a cyclist was killed</${h}>
		<p>${esc(longDate(p.crash_date))}${p.crash_time ? `, ${esc(p.crash_time)}` : ''}</p>
		<p>${esc(place || 'No street given')}${p.borough ? `, ${esc(p.borough)}` : ''}${p.zip_code ? ` ${esc(p.zip_code)}` : ''}</p>
		<table class="ppl"><thead><tr><th scope="col">People</th><th scope="col">Killed</th><th scope="col">Injured</th></tr></thead>
		<tbody>${rows}<tr><th scope="row">All persons</th><td>${p.number_of_persons_killed ?? 0}</td><td>${p.number_of_persons_injured ?? 0}</td></tr></tbody></table>
		${p.ghost_link ? `<p class="link">${esc(crashLinkText(p.ghost_link, linkedGhostTags))}</p>` : ''}
		${areaText ? `<p class="muted">${esc(areaText)}</p>` : ''}
		<p class="muted">NYPD crash record (h9gi-nx95), preliminary. A crash record is not a summons.</p>`;
}

/** Popup for one ghost bike: name, start_date and inscription if any, and a link to the OSM object. */
export function ghostPopup(p, areaText = '') {
	return `<div class="pop ctx">${ghostBody(p, areaText)}</div>`;
}

function ghostBody(p, areaText, h = 'h4') {
	const t = p.tags ?? {};
	const removed = Object.keys(t).filter((k) => /^(removed|was|demolished|disused):/.test(k));
	const url = `https://www.openstreetmap.org/${encodeURIComponent(p.osm_type)}/${encodeURIComponent(p.osm_id)}`;
	return `<${h}>${t.name ? esc(t.name) : 'Ghost bike'}</${h}>
		${t.name ? '<p class="muted">Ghost bike (name as tagged in OpenStreetMap)</p>' : ''}
		${t.start_date ? `<p>Placed: ${esc(t.start_date)}</p>` : ''}
		${t.inscription ? `<p>Inscription: “${esc(t.inscription)}”</p>` : ''}
		${removed.length ? `<p>OpenStreetMap marks this memorial as removed (${removed.map((k) => esc(`${k}=${t[k]}`)).join(', ')}).</p>` : ''}
		${p.crash_link ? `<p class="link">${esc(ghostLinkText(p.crash_link))}</p>` : ''}
		${areaText ? `<p class="muted">${esc(areaText)}</p>` : ''}
		<p class="muted"><a href="${url}" target="_blank" rel="noopener">See it on OpenStreetMap</a>.
		© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>, ODbL.</p>`;
}

/**
 * One popup for a linked crash and ghost bike, read as one place: a heading that says how they
 * were matched (never as fact), then the crash record, then the ghost bike.
 */
export function pairPopup(death, ghost, areaText = '') {
	const l = death.ghost_link;
	const how = l.method === 'tag' ? 'Linked: the memorial’s text gives the crash date' : 'Possible match by place and time';
	return `<div class="pop ctx pair"><h4>One place: a crash record and a ghost bike</h4>
		<p class="link">${esc(how)}, about ${l.distance_m} m apart. A match, not proof.</p>
		${deathBody(death, ghost.tags, '', 'h5')}
		${ghostBody({ ...ghost, crash_link: null }, areaText, 'h5')}</div>`;
}

/** Map attribution for the ghost-bike source (MapLibre shows it while the layer is drawn). */
export const OSM_ATTRIBUTION = '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>';
