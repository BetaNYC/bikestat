// The page's state in the URL hash, so a link opens the same view:
// #/?start=2026-01&end=2026-09&geo=city_council&id=9&veh=BIKE,EBIKE&code=NYC%20406B1&retired=1&ctx=1&sh=1&lat=&lng=&zoom=
// Pure functions, tested in tests/state.test.mjs.
import { CATEGORIES, GEOS, codeKey } from './filters.js';
import { readLayer, writeLayer } from './context.js';
import * as SH from './stations.js';
import { ACTIVE, DEFAULT_PALETTE } from './palettes.js';

const YM = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * The notes about the data, once the year has turned (#56). NYPD posts a new year months after it starts, so until then
 * the notes end in the old year. From January 1, New York time, that year is a full one and the new one can be picked:
 * the months since then count as not posted yet (`gaps`, which the page names wherever it gives a total).
 * At most one year on, so a computer with its clock far ahead does not add years.
 * @param {any} meta meta.json @param {number} [now]
 */
export function yearTurned(meta, now = Date.now()) {
	const today = new Date(now).toLocaleDateString('sv-SE', { timeZone: 'America/New_York' }).slice(0, 7); // 2027-01
	const last = +meta.max_month.slice(0, 4);
	if (+today.slice(0, 4) <= last) return meta;
	const end = +today.slice(0, 4) === last + 1 ? today : `${last + 1}-12`, gaps = [...(meta.gaps ?? [])];
	for (let y = last, m = +meta.max_month.slice(5) + 1; ; m++) {
		if (m > 12) { m = 1; y++; }
		const month = `${y}-${String(m).padStart(2, '0')}`;
		if (month > end) return { ...meta, max_month: end, gaps };
		gaps.push(month);
	}
}

/** The starting filter: every vehicle type, the newest year NYPD has posted, citywide. */
export function defaults(meta) {
	const year = meta.max_date?.slice(0, 4) ?? meta.max_month.slice(0, 4);
	return {
		startDate: `${year}-01` < meta.min_month ? meta.min_month : `${year}-01`,
		endDate: `${year}-12` < meta.max_month ? `${year}-12` : meta.max_month,
		geo: 'citywide',
		identifier: '',
		vehicles: Object.fromEntries(CATEGORIES.map((c) => [c, true])),
		code: '',
		retired: false,
		// the context layer (#4): off by default, kept in the link as ctx=1
		ctx: false,
		// NYPD station houses (#8): on by default (#56), kept in the link as sh=1 or sh=0
		sh: true
	};
}

/** Read a hash into a filter, keeping only valid values and clamping dates to the data. */
export function readHash(hash, meta) {
	const f = defaults(meta);
	const q = new URLSearchParams(String(hash || '').replace(/^#\/?\??/, ''));
	const clamp = (v) => (v < meta.min_month ? meta.min_month : v > meta.max_month ? meta.max_month : v);
	if (YM.test(q.get('start') ?? '')) f.startDate = clamp(q.get('start'));
	if (YM.test(q.get('end') ?? '')) f.endDate = clamp(q.get('end'));
	else if (f.startDate > f.endDate) f.endDate = meta.max_month; // only a start, after the year the page opens on
	if (f.startDate > f.endDate) [f.startDate, f.endDate] = [f.endDate, f.startDate];
	const geo = q.get('geo') ?? '';
	if (GEOS.includes(geo)) {
		f.geo = geo;
		const id = (q.get('id') ?? '').trim();
		if (geo !== 'citywide' && (geo === 'neighborhood' ? id.length > 0 && id.length < 80 : /^\d{1,3}$/.test(id))) f.identifier = id;
	}
	if (q.has('veh')) {
		const on = new Set((q.get('veh') ?? '').split(',').map((s) => s.trim().toUpperCase()));
		for (const c of CATEGORIES) f.vehicles[c] = on.has(c);
	}
	const code = (q.get('code') ?? '').trim();
	// "NYCTRR 406B1" and "NYC 406B1" are one key ("NYC 406B1"), so older links keep working
	if (/^[A-Z]{2,8} [A-Z0-9-]{1,20}$/i.test(code)) {
		const [law, c] = code.toUpperCase().split(' ');
		f.code = codeKey(law, c);
	}
	f.retired = q.get('retired') === '1';
	f.ctx = readLayer(q.get('ctx'));
	// a link from before #56 says nothing when they are off: it opens as it was sent
	if (q.size) f.sh = SH.readLayer(q.get('sh'));
	const lat = +q.get('lat'), lng = +q.get('lng'), zoom = +q.get('zoom');
	const pitch = Math.min(Math.max(+q.get('pitch') || 0, 0), 60), bearing = (((+q.get('bearing') || 0) % 360) + 360) % 360;
	const view = lat > 40 && lat < 41.2 && lng > -74.6 && lng < -73.4 && zoom > 0 && zoom < 22 ? { center: [lng, lat], zoom, pitch, bearing } : null;
	return { f, view };
}

/** Write a filter (and the map's view) as a hash. */
export function writeHash(f, view, pal = ACTIVE.id) {
	const q = new URLSearchParams({ start: f.startDate, end: f.endDate, geo: f.geo });
	if (f.geo !== 'citywide' && f.identifier) q.set('id', f.identifier);
	const on = CATEGORIES.filter((c) => f.vehicles[c]);
	if (on.length !== CATEGORIES.length) q.set('veh', on.join(','));
	if (f.code) q.set('code', f.code);
	if (f.retired) q.set('retired', '1');
	if (f.ctx) q.set('ctx', writeLayer(true));
	q.set('sh', SH.writeLayer(f.sh));
	// a color set tried from a link (pal=<n>) stays in the link (palettes.js)
	if (pal !== DEFAULT_PALETTE) q.set('pal', String(pal));
	if (view) {
		q.set('lat', view.center[1].toFixed(5));
		q.set('lng', view.center[0].toFixed(5));
		q.set('zoom', String(Math.round(view.zoom * 10) / 10));
		// a tilted or turned map keeps its tilt and turn in the link (3D chips)
		if (Math.round(view.pitch ?? 0)) q.set('pitch', String(Math.round(view.pitch)));
		if (Math.round(view.bearing ?? 0)) q.set('bearing', String(Math.round(view.bearing)));
	}
	return `#/?${q}`;
}

/** Where the map saves its view (the URL hash) for this tab when the About page opens, so the
 * About page's "Back to the map" returns to the same view. */
export const MAP_HASH_KEY = 'bikestat.mapHash';
