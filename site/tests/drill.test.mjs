// The stats panel as a filter (#lib/drill.js). node --test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../src/lib/drill.js';
import { defaults } from '../src/lib/state.js';
import { CATEGORIES } from '../src/lib/filters.js';

const meta = { min_month: '2018-03', max_month: '2026-09' };
const fresh = () => defaults(meta);

test('vehicle type: only that type, then every type again', () => {
	const f = fresh();
	D.pickVehicle(f, 'EBIKE');
	assert.deepEqual(CATEGORIES.filter((c) => f.vehicles[c]), ['EBIKE']);
	assert.ok(D.onlyVehicle(f, 'EBIKE'));
	D.pickVehicle(f, 'BIKE'); // another row moves the filter, it does not add
	assert.deepEqual(CATEGORIES.filter((c) => f.vehicles[c]), ['BIKE']);
	D.pickVehicle(f, 'BIKE');
	assert.ok(CATEGORIES.every((c) => f.vehicles[c]));
});

test('code: set, then cleared by a second click', () => {
	const f = fresh();
	D.pickCode(f, 'NYC 406B1');
	assert.equal(f.code, 'NYC 406B1');
	D.pickCode(f, 'NYC 406B1');
	assert.equal(f.code, '');
});

test('year and month: the range is set within the data, a second click puts back the months before', () => {
	const f = fresh();
	f.startDate = '2018-03'; f.endDate = '2026-09'; // all years
	let prev = D.pickYear(f, 2018, meta, null);
	assert.deepEqual([f.startDate, f.endDate], ['2018-03', '2018-12']); // clamped to the data
	prev = D.pickMonth(f, 2018, 7, meta, prev); // a month inside keeps the first "before"
	assert.deepEqual([f.startDate, f.endDate], ['2018-07', '2018-07']);
	prev = D.pickMonth(f, 2018, 7, meta, prev);
	assert.deepEqual([f.startDate, f.endDate], ['2018-03', '2026-09']);
	assert.equal(prev, null);
	D.pickYear(f, 2026, meta, null);
	assert.deepEqual([f.startDate, f.endDate], ['2026-01', '2026-09']);
});

test('nothing to go back to in a year’s first month', () => {
	const january = { min_month: '2018-01', max_month: '2027-01' }, f = defaults(january);
	assert.deepEqual([f.startDate, f.endDate], ['2027-01', '2027-01']);
	assert.equal(D.canGoBack(f, january, null), false);
	const prev = D.pickYear(f, 2026, january, null);
	assert.equal(D.canGoBack(f, january, prev), true);
	const g = fresh();
	D.pickMonth(g, 2026, 3, meta, null);
	assert.equal(D.canGoBack(g, meta, null), true); // a link to one month: back to the default ones
});

test('applied chips: only what differs from the defaults; clear one or all', () => {
	const f = fresh();
	assert.deepEqual(D.applied(f, meta), []);
	D.pickVehicle(f, 'MOPED');
	D.pickCode(f, 'NYC 406B1');
	D.pickMonth(f, 2025, 5, meta, null);
	const chips = D.applied(f, meta);
	assert.deepEqual(chips.map((c) => c.key), ['veh', 'code', 'dates']);
	assert.match(chips[0].label, /Moped/);
	assert.match(chips[1].label, /^406B1 · /);
	D.clearApplied(f, meta, 'code');
	assert.deepEqual(D.applied(f, meta).map((c) => c.key), ['veh', 'dates']);
	D.clearApplied(f, meta, 'all');
	assert.deepEqual(f, fresh());
});
