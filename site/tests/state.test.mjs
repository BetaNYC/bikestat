// The URL hash (src/lib/state.js). Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readHash, writeHash, defaults } from '../src/lib/state.js';

const meta = { min_month: '2018-01', max_month: '2026-09' };

test('defaults: the newest year so far, citywide, every vehicle type', () => {
	const f = defaults(meta);
	assert.equal(f.startDate, '2026-01');
	assert.equal(f.endDate, '2026-09');
	assert.equal(f.geo, 'citywide');
	assert.ok(Object.values(f.vehicles).every(Boolean));
});

test('a written hash reads back the same', () => {
	const f = { ...defaults(meta), geo: 'city_council', identifier: '9', code: 'NYC 406B1', retired: true };
	f.vehicles.MOPED = false;
	const h = writeHash(f, { center: [-73.94, 40.8], zoom: 13 });
	const { f: g, view } = readHash(h, meta);
	assert.deepEqual(g, f);
	assert.deepEqual(view, { center: [-73.94, 40.8], zoom: 13 });
});

test('bad values fall back: dates clamped and ordered, unknown area types and ids dropped', () => {
	let { f } = readHash('#/?start=2030-01&end=2010-05&geo=nope&id=9', meta);
	assert.equal(f.startDate, '2018-01');
	assert.equal(f.endDate, '2026-09');
	assert.equal(f.geo, 'citywide');
	({ f } = readHash('#/?geo=senate&id=<script>', meta));
	assert.equal(f.geo, 'senate');
	assert.equal(f.identifier, '');
	({ f } = readHash('#/?code=;drop', meta));
	assert.equal(f.code, '');
});

test('a code under a long law name (NYCTRR, TBTA) survives the link', () => {
	assert.equal(readHash('#/?code=NYCTRR%20406B1', meta).f.code, 'NYCTRR 406B1');
	assert.equal(readHash('#/?code=TBTA%201', meta).f.code, 'TBTA 1');
});

test('veh= lists the types on; an empty list turns all off', () => {
	assert.deepEqual(readHash('#/?veh=bike,moped', meta).f.vehicles, { BIKE: true, EBIKE: false, ESCOOTER: false, DBIKE: false, MOPED: true });
	assert.ok(Object.values(readHash('#/?veh=', meta).f.vehicles).every((v) => !v));
});

test('a view outside New York is ignored', () => {
	assert.equal(readHash('#/?lat=0&lng=0&zoom=5', meta).view, null);
});
