// NYPD station houses (#8, epic #5): one small blue shield per precinct house, on its own switch.
// Noel, 2026-12-04: the tallest summons piles may sit at station houses (NYPD puts each summons at
// one point for its block or corner, not the exact spot), so the map shows where the houses are, to compare by
// eye. No correlation numbers on the site. The layer ignores every filter (dates, vehicle types,
// codes and areas) and always shows every house.
// Pure functions, tested in tests/stations.test.mjs; the page (+page.svelte) draws what they return.
//
// Data (pipeline/fetch_station_houses.py, written by build.py):
//   data/context/station_houses.geojson   one point per station house: precinct, name, address,
//     borough, label ("19th Precinct"), page_url, source_url (NYPD's precincts page), checked
//     (the date the page was read), geocode (how BetaNYC placed it with the City's PAD file).
export const LAYER_LABEL = 'NYPD station houses';
export const LAYER_SCOPE = 'Always shows every station house: the layer ignores every filter, areas included.';

/**
 * The site's blue: the NYS Design System theme color in BetaNYC's theme (src/app.css,
 * --nys-color-theme). Never red: red is for the cyclist deaths and ghost bikes (context.js).
 * The shield has a white edge and a dark outer line, so it reads on the basemap, the chips and
 * the 3D columns, like the context markers.
 */
export const BLUE = '#2359a8';
export const OUTLINE = '#1b1b1b';
export const IMAGE = 'sh-shield';

/** The shield as SVG, drawn at `scale` times its CSS size (map.addImage with pixelRatio 2). */
export function shieldSVG(scale = 2) {
	const w = 20 * scale, h = 23 * scale;
	const shape = 'M10 1.4 17.6 4.2V10.6C17.6 15.6 14.3 19.4 10 21.6 5.7 19.4 2.4 15.6 2.4 10.6V4.2Z';
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 20 23">`
		+ `<path d="${shape}" fill="${BLUE}" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/>`
		+ `<path d="M10 0.3 18.7 3.5V10.6C18.7 16.2 15 20.4 10 22.8 5 20.4 1.3 16.2 1.3 10.6V3.5Z" fill="none" stroke="${OUTLINE}" stroke-width="0.8" stroke-linejoin="round"/>`
		+ `<path d="M10 6.2 11.2 8.9 14.1 9.1 11.9 11 12.6 13.9 10 12.3 7.4 13.9 8.1 11 5.9 9.1 8.8 8.9Z" fill="#fff"/></svg>`;
}

/** Whether a link turns the layer on: `sh=1`. */
export const readLayer = (value) => String(value ?? '').trim() === '1';
/** The `sh` value. Off is said too: a link without `sh` is an old one (state.js). */
export const writeLayer = (on) => (on ? '1' : '0');

/** The features to draw: all of them, whatever the filters. `k` is each one's place in the file. */
export function visible(fc) {
	return { type: 'FeatureCollection', features: (fc?.features ?? []).map((x, k) => ({ type: 'Feature', geometry: x.geometry, properties: { k } })) };
}

const NAMED = { 14: 'Midtown South', 18: 'Midtown North', 22: 'Central Park' };
const ordinal = (n) => {
	const t = n % 100;
	return `${n}${t >= 11 && t <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] ?? 'th'}`;
};

/** "NYPD 19th Precinct station house"; NYPD's own names for 14, 18 and 22 come first:
 * "NYPD Midtown South Precinct (14th) station house". */
export function title(p) {
	const n = Number(p.precinct);
	return NAMED[n] ? `NYPD ${NAMED[n]} Precinct (${ordinal(n)}) station house` : `NYPD ${ordinal(n)} Precinct station house`;
}

const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const safeUrl = (u) => (/^https:\/\/www\.nyc\.gov\//.test(u ?? '') ? u : 'https://www.nyc.gov/site/nypd/bureaus/patrol/precincts-landing.page');

/** Card: the house, its address, one source line. Nothing else (Noel, 2026-12-04). */
export function popup(p) {
	return `<div class="pop sh"><h4>${esc(title(p))}</h4>
		<p>${esc(p.address)}${p.borough ? `, ${esc(p.borough)}` : ''}</p>
		<p class="muted">Source: <a href="${esc(safeUrl(p.source_url))}" target="_blank" rel="noopener">NYPD's precincts page</a>, read ${esc(p.checked)}; placed on the map by BetaNYC.</p></div>`;
}
