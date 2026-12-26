// Counts summonses in memory. A year comes from data/packed/summons-<year>.bin (pipeline/pack_summons.py): a list of
// places, and rows that say "this many, at this place, in this month, for this vehicle, code and command".
// Every function takes the loaded years and a filter `p` (state.js) and is checked against version 1.0's SQL on
// real data (scripts/parity.mjs).
import { unpack } from '../../../../map-core/packed.js';
import { CATEGORIES, GEOS, lawGroup } from '../filters.js';

/** One year, ready to count. @param {Uint8Array} bytes */
export function readYear(bytes) {
	const { meta, columns } = unpack(bytes);
	return { ...meta, ...columns };
}
/** @typedef {any} Year what readYear gives back */
/** @typedef {[[number, number], [number, number]]} Box [[west, south], [east, north]] in degrees */

/** The years from "YYYY-MM" to "YYYY-MM" that the data has. */
export const yearsBetween = (start, end, have) => have.filter((y) => y >= +start.slice(0, 4) && y <= +end.slice(0, 4));

const DISTRICT = { community_board: 'cb', city_council: 'cc', assembly: 'asm', senate: 'sen', nypd_precinct: 'pct' };

/**
 * Which places of a year count: 1 for each one in the picked area and, when only what is on the map counts,
 * with a location inside the box. Null means every place.
 * @param {Year} y @param {any} p @param {{mapped?: boolean, box?: Box}} on
 */
function placesIn(y, p, { mapped = false, box }) {
	const picked = !!p.identifier && p.geo !== 'citywide' && GEOS.includes(p.geo);
	if (!picked && !mapped && !box) return null;
	const { lat5, lon5 } = y;
	const [[w, s], [e, n]] = box ? [[Math.floor(box[0][0] * 1e5), Math.floor(box[0][1] * 1e5)], [Math.ceil(box[1][0] * 1e5), Math.ceil(box[1][1] * 1e5)]]
		: [[-Infinity, -Infinity], [Infinity, Infinity]];
	// a borough is the community district's first digit: 164 (Central Park) is Manhattan
	const [col, want] = p.geo === 'borough' ? [y.cb, +p.identifier] : p.geo === 'neighborhood' ? [y.nta, y.ntas.indexOf(p.identifier) + 1] : [y[DISTRICT[p.geo]], +p.identifier];
	const part = p.geo === 'borough' ? 100 : 1;
	const ok = new Uint8Array(lat5.length);
	for (let i = 0; i < ok.length; i++) {
		if (picked && !(want > 0 && Math.floor(col[i] / part) === want)) continue; // 0 is "in none"
		if ((mapped || box) && (lat5[i] === 0 || lat5[i] < s || lat5[i] > n || lon5[i] < w || lon5[i] > e)) continue;
		ok[i] = 1;
	}
	return ok;
}

/** Which of a year's codes count. Null means every code. */
function codesIn(y, key) {
	if (!key) return null;
	const i = key.indexOf(' ');
	const law = i < 0 ? null : lawGroup(key.slice(0, i)), code = key.slice(i + 1); // no law given: the code in any law
	return Uint8Array.from(y.codes, ([l, c]) => (c === code && (law === null || l === law) ? 1 : 0));
}

/**
 * Call `visit(year, row, place)` for every row that counts.
 * @param {Year[]} years @param {any} p @param {(y: Year, row: number, place: number) => void} visit @param {{mapped?: boolean, box?: Box}} [on]
 */
function scan(years, p, visit, on = {}) {
	const [sy, sm] = p.startDate.split('-').map(Number), [ey, em] = p.endDate.split('-').map(Number);
	const vehicles = CATEGORIES.map((c) => (p.vehicles[c] ? 1 : 0));
	for (const y of years) {
		if (y.year < sy || y.year > ey) continue;
		const first = y.year === sy ? sm : 1, last = y.year === ey ? em : 12;
		const places = placesIn(y, p, on), codes = codesIn(y, p.code);
		const { place, code, month, veh } = y;
		for (let i = 0; i < place.length; i++) {
			if (month[i] < first || month[i] > last || !vehicles[veh[i]]) continue;
			if ((codes && !codes[code[i]]) || (places && !places[place[i]])) continue;
			visit(y, i, place[i]);
		}
	}
}

const add = (map, key, n) => map.set(key, (map.get(key) ?? 0) + n);
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const vehicleRows = (n) => CATEGORIES.map((k, i) => ({ k, n: n[i] })).filter((r) => r.n).sort((a, b) => b.n - a.n || byText(a.k, b.k));
const codeRows = (codes, limit) => [...codes].map(([key, n]) => { const [law, code] = key.split('\0'); return { law, code, n }; })
	.sort((a, b) => b.n - a.n || byText(a.code, b.code) || byText(a.law, b.law)).slice(0, limit);

/** Everything in the totals panel. `n` counts every summons; `mapped` leaves out those with no usable location. */
export function stats(years, p) {
	let n = 0, mapped = 0;
	const cats = new Float64Array(CATEGORIES.length), codes = new Map(), months = new Map(), commands = new Map();
	scan(years, p, (y, i, at) => {
		const k = y.n[i];
		n += k;
		if (y.lat5[at] !== 0) mapped += k;
		cats[y.veh[i]] += k;
		add(codes, y.codes[y.code[i]].join('\0'), k);
		add(months, y.year * 100 + y.month[i], k);
		if (y.cmd[i]) add(commands, y.cmds[y.cmd[i] - 1], k);
	});
	const byMonth = [...months].sort((a, b) => a[0] - b[0]).map(([ym, k]) => ({ year: Math.floor(ym / 100), month: ym % 100, n: k }));
	const byYear = new Map();
	for (const r of byMonth) add(byYear, r.year, r.n);
	return {
		totals: { n, mapped },
		cats: vehicleRows(cats),
		codes: codeRows(codes, 10),
		years: [...byYear].map(([k, v]) => ({ k, n: v })),
		months: byMonth,
		commands: [...commands].map(([k, v]) => ({ k, n: v })).sort((a, b) => b.n - a.n || a.k - b.k).slice(0, 10)
	};
}

/** Summonses added up in square cells (grid.js cellSize): the count, and its middle weighed by count. @param {Year[]} years @param {any} p @param {[number, number]} size @param {Box} [box] */
export function grid(years, p, [dx, dy], box) {
	const cells = new Map();
	scan(years, p, (y, i, at) => {
		const lon = y.lon5[at], lat = y.lat5[at], k = y.n[i];
		const key = Math.floor(lon / dx) * 1e8 + Math.floor(lat / dy);
		let c = cells.get(key);
		if (!c) cells.set(key, (c = { n: 0, lon: 0, lat: 0 }));
		c.n += k;
		c.lon += lon * k;
		c.lat += lat * k;
	}, { mapped: true, box });
	return [...cells.values()].map((c) => ({ n: c.n, lon: c.lon / c.n / 1e5, lat: c.lat / c.n / 1e5 }));
}

/** The biggest cell anywhere, so circles keep their size while the map moves. */
export const gridMax = (years, p, size) => grid(years, p, size).reduce((m, c) => Math.max(m, c.n), 0);

/** One row for each point in a box: its total `n`, and its count for each vehicle type under the type's code. */
export function points(years, p, box) {
	const out = new Map();
	scan(years, p, (y, i, at) => {
		const lat5 = y.lat5[at], lon5 = y.lon5[at];
		const key = lat5 * 1e8 + lon5;
		let r = out.get(key);
		if (!r) out.set(key, (r = { lat5, lon5, lat: lat5 / 1e5, lon: lon5 / 1e5, n: 0, ...Object.fromEntries(CATEGORIES.map((c) => [c, 0])) }));
		r.n += y.n[i];
		r[CATEGORIES[y.veh[i]]] += y.n[i];
	}, { mapped: true, box });
	return [...out.values()];
}

/** What one tapped point holds, for its card. */
export function pointDetail(years, p, lat5, lon5) {
	const cats = new Float64Array(CATEGORIES.length), codes = new Map();
	let n = 0, first = Infinity, last = 0;
	const where = { community_board: null, city_council: null, nypd_precinct: null, neighborhood: null };
	scan(years, p, (y, i, at) => {
		if (y.lat5[at] !== lat5 || y.lon5[at] !== lon5) return;
		n += y.n[i];
		cats[y.veh[i]] += y.n[i];
		add(codes, y.codes[y.code[i]].join('\0'), y.n[i]);
		const month = y.year * 1e4 + y.month[i] * 100;
		first = Math.min(first, month + y.dmin[i]);
		last = Math.max(last, month + y.dmax[i]);
		where.community_board ??= y.cb[at] || null;
		where.city_council ??= y.cc[at] || null;
		where.nypd_precinct ??= y.pct[at] || null;
		where.neighborhood ??= y.ntas[y.nta[at] - 1] ?? null;
	}, { mapped: true });
	const day = (d) => String(d).replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3');
	return { n, first: day(first), last: day(last), cats: vehicleRows(cats), codes: codeRows(codes, 8), ...where };
}
