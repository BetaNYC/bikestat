// The URL hash (src/lib/state.js). Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readHash, writeHash, defaults, yearTurned } from '../src/lib/state.js';

const meta = { min_month: '2018-01', max_month: '2026-09' };

test('defaults: the newest year so far, citywide, every vehicle type', () => {
	const f = defaults(meta);
	assert.equal(f.startDate, '2026-01');
	assert.equal(f.endDate, '2026-09');
	assert.equal(f.geo, 'citywide');
	assert.ok(Object.values(f.vehicles).every(Boolean));
});

test('the year turns at midnight in New York: the old one is a full year, and the new one can be picked (#56)', () => {
	const notes = { min_month: '2018-01', max_month: '2026-09', max_date: '2026-09-30', gaps: ['2020-04'] };
	const at = (time, more) => yearTurned({ ...notes, ...more }, Date.parse(time));
	const span = (m) => { const f = defaults(m); return [f.startDate, f.endDate]; };
	const dec = at('2026-12-31T23:59:00-05:00');
	assert.deepEqual(dec, notes);
	assert.deepEqual(span(dec), ['2026-01', '2026-09']);
	const jan = at('2027-01-01T00:00:00-05:00');
	assert.deepEqual([jan.max_month, jan.max_date, jan.gaps], ['2027-01', '2026-09-30', ['2020-04', '2026-10', '2026-11', '2026-12', '2027-01']]);
	assert.deepEqual(span(jan), ['2026-01', '2026-12'], 'it opens on the newest year there is data for');
	assert.deepEqual(readHash('#/?start=2026-01&end=2026-09', jan).f.endDate, '2026-09');
	const from = readHash('#/?start=2027-01', jan).f;
	assert.deepEqual([from.startDate, from.endDate], ['2027-01', '2027-01'], 'a link with only a start');
	assert.deepEqual(notes.gaps, ['2020-04'], 'the notes themselves do not change');
	// all of 2026 is posted, and nothing of 2027
	const full = at('2027-02-10T12:00:00-05:00', { max_month: '2026-12', max_date: '2026-12-31', gaps: [] });
	assert.deepEqual([full.max_month, full.gaps, span(full)], ['2027-02', ['2027-01', '2027-02'], ['2026-01', '2026-12']]);
	// 2027 is posted: the data says it all
	const posted = { max_month: '2027-03', max_date: '2027-03-31' };
	assert.deepEqual(at('2027-05-10T12:00:00-04:00', posted), { ...notes, ...posted });
	assert.deepEqual(span(at('2027-05-10T12:00:00-04:00', posted)), ['2027-01', '2027-03']);
	assert.equal(at('2099-05-01T12:00:00Z').max_month, '2027-12', 'a clock far ahead');
	assert.deepEqual(at('2001-05-01T12:00:00Z'), notes, 'a clock far behind');
});

test('a written hash reads back the same', () => {
	const f = { ...defaults(meta), geo: 'city_council', identifier: '9', code: 'NYC 406B1', retired: true };
	f.vehicles.MOPED = false;
	const h = writeHash(f, { center: [-73.94, 40.8], zoom: 13 });
	const { f: g, view } = readHash(h, meta);
	assert.deepEqual(g, f);
	assert.deepEqual(view, { center: [-73.94, 40.8], zoom: 13, pitch: 0, bearing: 0 });
	// tilt and turn ride along, clamped to MapLibre's 0-60 pitch
	const t = readHash(writeHash(f, { center: [-73.94, 40.8], zoom: 15, pitch: 58.6, bearing: -20.2 }), meta).view;
	assert.deepEqual([t.pitch, t.bearing], [59, 340]);
	assert.equal(readHash('#/?lat=40.8&lng=-73.9&zoom=15&pitch=85', meta).view.pitch, 60);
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
	// NYCTRR and NYC are one law on the map: old links with either label open the same key
	assert.equal(readHash('#/?code=NYCTRR%20406B1', meta).f.code, 'NYC 406B1');
	assert.equal(readHash('#/?code=nyc%20406b1', meta).f.code, 'NYC 406B1');
	assert.equal(readHash('#/?code=TBTA%201', meta).f.code, 'TBTA 1');
});

test('veh= lists the types on; an empty list turns all off', () => {
	assert.deepEqual(readHash('#/?veh=bike,moped', meta).f.vehicles, { BIKE: true, EBIKE: false, ESCOOTER: false, DBIKE: false, MOPED: true });
	assert.ok(Object.values(readHash('#/?veh=', meta).f.vehicles).every((v) => !v));
});

test('a view outside New York is ignored', () => {
	assert.equal(readHash('#/?lat=0&lng=0&zoom=5', meta).view, null);
});

test('context layer: off by default, ctx=1 in the link, older ctx= links still turn it on', () => {
	assert.equal(defaults(meta).ctx, false);
	const h = writeHash({ ...defaults(meta), ctx: true }, null);
	assert.match(h, /ctx=1/);
	assert.equal(readHash(h, meta).f.ctx, true);
	assert.doesNotMatch(writeHash(defaults(meta), null), /ctx=/);
	assert.equal(readHash('#/?ctx=deaths,ghosts', meta).f.ctx, true);
	assert.equal(readHash('#/?ctx=ghosts', meta).f.ctx, true);
	assert.equal(readHash('#/?ctx=bogus', meta).f.ctx, false);
});

test('a color set tried from a link stays in the link; the default adds nothing', () => {
	const meta = { min_month: '2023-01', max_month: '2026-09' };
	const f = defaults(meta);
	assert.ok(!writeHash(f, null).includes('pal='));
	assert.match(writeHash(f, null, 5), /[?&]pal=5(&|$)/);
});
