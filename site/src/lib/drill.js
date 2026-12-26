// The stats panel as a filter (Noel, 2026-12-04, round 2): a click on a vehicle type, a violation
// code, a year or a month sets the filter to it, a second click puts back what was there, and the
// "Applied" chips show what is set with a way to clear each. Pure functions on the filter `f`
// (state.js's shape), tested in tests/drill.test.mjs. Each changes `f` in place.
import { CATEGORIES } from './filters.js';
import { defaults } from './state.js';
import { categoryLabel, codeLabel, monthSpan } from './labels.js';

const pad = (m) => String(m).padStart(2, '0');
const clampTo = (meta) => (v) => (v < meta.min_month ? meta.min_month : v > meta.max_month ? meta.max_month : v);

/** True when `k` is the only vehicle type on. */
export const onlyVehicle = (f, k) => CATEGORIES.every((c) => !!f.vehicles[c] === (c === k));

/** Only this vehicle type; if it already is the only one, every type again. */
export function pickVehicle(f, k) {
	const back = onlyVehicle(f, k);
	for (const c of CATEGORIES) f.vehicles[c] = back || c === k;
}

/** Only this code (a codeKey); the same code again clears it. */
export function pickCode(f, key) {
	f.code = f.code === key ? '' : key;
}

/** The months of year `y`, within the data. */
export const yearRange = (y, meta) => [clampTo(meta)(`${y}-01`), clampTo(meta)(`${y}-12`)];

/** The months to go back to: those from before the first click, or the default ones. */
const before = (meta, prev) => prev ?? [defaults(meta).startDate, defaults(meta).endDate];
/** Is there anything to go back to? Not when the filter has those months already: in a year's first month, say. */
export const canGoBack = (f, meta, prev) => before(meta, prev).join() !== [f.startDate, f.endDate].join();

/**
 * Set the months to `range`; if they already are, put back `prev` (the months before the first
 * click, or the default months). Returns the months to put back next time.
 */
function pickRange(f, range, meta, prev) {
	if (f.startDate === range[0] && f.endDate === range[1]) {
		[f.startDate, f.endDate] = before(meta, prev);
		return null;
	}
	const keep = prev ?? [f.startDate, f.endDate];
	[f.startDate, f.endDate] = range;
	return keep;
}
export const pickYear = (f, y, meta, prev) => pickRange(f, yearRange(y, meta), meta, prev);
export const pickMonth = (f, y, m, meta, prev) => pickRange(f, [`${y}-${pad(m)}`, `${y}-${pad(m)}`], meta, prev);

/** What is set beyond the defaults, as chips: { key: 'veh' | 'code' | 'dates', label }. */
export function applied(f, meta) {
	const d = defaults(meta), out = [];
	const on = CATEGORIES.filter((c) => f.vehicles[c]);
	if (on.length !== CATEGORIES.length) out.push({ key: 'veh', label: on.length ? on.map(categoryLabel).join(', ') : 'No vehicle type' });
	if (f.code) {
		const [law, ...code] = f.code.split(' ');
		out.push({ key: 'code', label: codeLabel(law, code.join(' ')) });
	}
	if (f.startDate !== d.startDate || f.endDate !== d.endDate) out.push({ key: 'dates', label: monthSpan(f.startDate, f.endDate) });
	return out;
}

/** Clear one applied chip (`key` from applied()), or all of them with 'all'. */
export function clearApplied(f, meta, key) {
	const d = defaults(meta);
	if (key === 'veh' || key === 'all') for (const c of CATEGORIES) f.vehicles[c] = true;
	if (key === 'code' || key === 'all') f.code = '';
	if (key === 'dates' || key === 'all') { f.startDate = d.startDate; f.endDate = d.endDate; }
}
