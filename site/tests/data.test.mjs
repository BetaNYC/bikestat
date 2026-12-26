// The data modules (src/lib/data/): counting, the CSV download, the bike routes and loading. The packed samples are
// written by pipeline/tests/test_pipeline.py (PackedFilesTest) from the JSON next to them. Real data, thousands of
// random filters and version 1.0's own SQL: scripts/parity.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as N from '../src/lib/data/summons.js';
import { makeCSV, parseLine, pick } from '../src/lib/data/csv.js';
import { readLines, readWords } from '../src/lib/data/routes.js';
import { dataFiles, isOld, isOther } from '../src/lib/data/files.js';
import { createLoader } from '../../map-core/load.js';
import { CATEGORIES, lawGroup } from '../src/lib/filters.js';

const file = (name) => readFileSync(new URL(`fixtures/packed/${name}`, import.meta.url));
const rows = JSON.parse(file('summons.json').toString());
const years = [N.readYear(file('summons.bin'))];
const all = Object.fromEntries(CATEGORIES.map((c) => [c, true]));
const base = { startDate: '2026-01', endDate: '2026-09', geo: 'citywide', identifier: '', vehicles: all, code: '' };
const total = (p) => N.stats(years, { ...base, ...p }).totals.n;
const count = (f) => rows.filter(f).length;

test('counts: the whole sample, with and without a location', () => {
	const s = N.stats(years, base);
	assert.deepEqual(s.totals, { n: 400, mapped: count((r) => r.lat5) });
	assert.deepEqual(s.years, [{ k: 2026, n: 400 }]);
	assert.deepEqual(s.months, Array.from({ length: 9 }, (_, i) => ({ year: 2026, month: i + 1, n: count((r) => +r.violation_date.slice(5, 7) === i + 1) })));
	assert.deepEqual(Object.fromEntries(s.cats.map((r) => [r.k, r.n])), Object.fromEntries(CATEGORIES.map((c) => [c, count((r) => r.veh_category === c)])));
	assert.deepEqual(Object.fromEntries(s.commands.map((r) => [r.k, r.n])), Object.fromEntries([10, 14, 23, 401].map((c) => [c, count((r) => r.rpt_owning_cmd === c)])), 'no command given is left out');
	assert.ok(s.cats.every((r, i) => !i || s.cats[i - 1].n >= r.n));
});

test('counts: dates, vehicles and years', () => {
	assert.equal(total({ startDate: '2026-03', endDate: '2026-05' }), count((r) => r.violation_date >= '2026-03' && r.violation_date < '2026-06'));
	assert.equal(total({ startDate: '2025-11', endDate: '2026-02' }), count((r) => r.violation_date < '2026-03'));
	assert.equal(total({ startDate: '2024-01', endDate: '2025-12' }), 0);
	assert.equal(total({ vehicles: { MOPED: true } }), count((r) => r.veh_category === 'MOPED'));
	assert.equal(total({ vehicles: {} }), 0, 'no vehicle type on is nothing, never everything');
	assert.deepEqual(N.yearsBetween('2019-05', '2022-01', [2018, 2020, 2021, 2022, 2023]), [2020, 2021, 2022]);
});

test('counts: every kind of area, and an area that is not there', () => {
	for (const geo of ['community_board', 'city_council', 'assembly', 'senate', 'nypd_precinct', 'neighborhood'])
		for (const id of new Set(rows.map((r) => r[geo]).filter(Boolean)))
			assert.equal(total({ geo, identifier: String(id) }), count((r) => r[geo] === id), `${geo} ${id}`);
	// a borough is the first digit of the community district: 164, Central Park, is in Manhattan and not the Bronx
	for (const b of [1, 2, 3]) assert.equal(total({ geo: 'borough', identifier: String(b) }), count((r) => r.community_board && Math.floor(r.community_board / 100) === b), `borough ${b}`);
	for (const p of [{ geo: 'borough', identifier: '0' }, { geo: 'senate', identifier: '0' }, { geo: 'senate', identifier: '1; DROP' }, { geo: 'neighborhood', identifier: 'Nowhere' }]) assert.equal(total(p), 0, JSON.stringify(p));
	assert.equal(total({ geo: 'senate', identifier: '' }), 400, 'a kind of area with none picked');
	assert.equal(total({ geo: 'not_a_geo', identifier: '1' }), 400);
});

test('counts: codes, with NYC and NYCTRR as one law', () => {
	const nyc = count((r) => r.violation_code === '406B1' && lawGroup(r.chg_law_cd) === 'NYC');
	assert.equal(total({ code: 'NYC 406B1' }), nyc);
	assert.equal(total({ code: 'NYCTRR 406B1' }), nyc);
	assert.equal(total({ code: 'VTL 406B1' }), count((r) => r.violation_code === '406B1' && r.chg_law_cd === 'VTL'));
	assert.equal(total({ code: '406B1' }), count((r) => r.violation_code === '406B1'), 'no law named: any law');
	assert.equal(total({ code: 'VTL 9999' }), 0);
	const top = N.stats(years, base).codes;
	assert.equal(top.find((r) => r.law === 'NYC').n, nyc);
	assert.equal(top.reduce((n, r) => n + r.n, 0), 400);
});

test('the map: points and grid cells in the view, never one without a location', () => {
	const box = [[-74.1, 40.5], [-73.8, 40.9]];
	const points = N.points(years, base, box);
	assert.deepEqual(points.map((p) => [p.lat5, p.lon5, p.n]).sort(), [[4075000, -7399000], [4078000, -7396500], [4082000, -7392000], [4060000, -7400000], [4060003, -7400004]]
		.map(([a, b]) => [a, b, count((r) => r.lat5 === a && r.lon5 === b)]).sort(), 'one point, though two districts meet there');
	assert.ok(points.every((p) => p.n === CATEGORIES.reduce((n, c) => n + p[c], 0) && p.lat === p.lat5 / 1e5));
	assert.equal(N.points(years, base, [[-73.97, 40.77], [-73.96, 40.79]]).length, 1);
	const cells = N.grid(years, base, [3000, 3000], box);
	assert.equal(cells.reduce((n, c) => n + c.n, 0), count((r) => r.lat5));
	const pair = cells.find((c) => c.lat < 40.61); // two points in one cell: its middle leans to the bigger one
	const [a, b] = [count((r) => r.lat5 === 4060000), count((r) => r.lat5 === 4060003)];
	assert.ok(Math.abs(pair.lat - (40.6 * a + 40.60003 * b) / (a + b)) < 1e-9);
	assert.equal(N.gridMax(years, base, [3000, 3000]), Math.max(...cells.map((c) => c.n)));
	assert.equal(N.gridMax(years, { ...base, vehicles: {} }, [2000, 2000]), 0);
});

test('a card: the count, first and last day, and the districts of one point', () => {
	const here = rows.filter((r) => r.lat5 === 4078000 && r.veh_category !== 'BIKE');
	const d = N.pointDetail(years, { ...base, vehicles: { ...all, BIKE: false } }, 4078000, -7396500);
	const days = here.map((r) => r.violation_date).sort();
	assert.deepEqual([d.n, d.first, d.last], [here.length, days[0], days.at(-1)]);
	assert.deepEqual([d.community_board, d.city_council, d.nypd_precinct, d.neighborhood], [164, 6, 22, 'Central Park']);
	assert.equal(d.cats.reduce((n, r) => n + r.n, 0), d.n);
	assert.equal(N.pointDetail(years, base, 4060000, -7400000).neighborhood, null, 'a point in no district');
});

test('CSV: only the lines that count, a readable neighborhood, NYPD’s own law label, and quotes kept', async () => {
	const head = 'evnt_key,violation_date,chg_law_cd,violation_code,veh_category,community_board,city_council,neighborhood,source_dataset';
	const text = [head, ...rows.map((r) => [r.evnt_key, r.violation_date, r.chg_law_cd, r.violation_code, r.veh_category, r.community_board, r.city_council, r.neighborhood?.includes(',') ? `"${r.neighborhood}"` : r.neighborhood, 'x'].map((v) => v ?? '').join(','))].join('\n') + '\n';
	const label = (n) => `${n} "B"`;
	for (const p of [{}, { code: 'NYC 406B1' }, { code: '406B1' }, { geo: 'borough', identifier: '1' }, { geo: 'city_council', identifier: '3', startDate: '2026-04' }, { geo: 'neighborhood', identifier: 'Midtown, South' }, { vehicles: {} }])
		assert.equal(pick(text, { ...base, ...p }, label).lines.length, total(p), JSON.stringify(p));
	const { head: h, lines } = pick(text, { ...base, geo: 'neighborhood', identifier: 'Midtown, South', code: 'NYCTRR 406B1' }, label);
	assert.equal(h, head.replace('neighborhood', 'neighborhood,neighborhood_label'));
	assert.ok(lines.every((l) => l.endsWith(',"Midtown, South","Midtown, South ""B""",x')));
	assert.deepEqual([...new Set(lines.map((l) => l.split(',')[2]))].sort(), ['NYC', 'NYCTRR']);
	assert.deepEqual(parseLine('a,b,"c,d","e""f",'), ['a', 'b', 'c,d', 'e"f', '']);
	assert.deepEqual(parseLine('"",,x"y'), ['', '', 'x"y']);

	const real = globalThis.fetch;
	globalThis.fetch = async () => new Response(text);
	try {
		const both = await makeCSV([{ url: 'a' }, { url: 'b' }], base, label);
		assert.equal(both.split('\n').length, 1 + 800, 'one heading for all the years');
		assert.equal(await makeCSV([{ url: 'a' }], { ...base, vehicles: {} }, label), '', 'nothing to save');
	} finally { globalThis.fetch = real; }
});

test('bike routes: the two small files give back every line and every word', () => {
	const { features } = JSON.parse(file('routes.geojson').toString());
	const lines = readLines(file('routes.bin')), words = readWords(file('route-words.bin'));
	assert.deepEqual(lines.features.map((f) => f.geometry), features.map((f) => f.geometry));
	assert.deepEqual(lines.features.map((f, i) => { const { i: at, ...drawn } = f.properties; assert.equal(at, i); return { ...words(i), ...drawn }; }), features.map((f) => f.properties));
	assert.ok(features.some((f) => f.geometry.type === 'MultiLineString') && features.some((f) => f.properties.grnwy) && features.some((f) => f.properties.ret_date));
});

test('loading: one request for a year, true progress, and a failed year can be asked for again', async () => {
	const asked = [];
	let down = true;
	const get = async (url) => {
		asked.push(url);
		if (url.endsWith('meta.json')) return Response.json({ years: [2025, 2026], bytes: { 'packed/summons-2026.bin': file('summons.bin').length } });
		if (url.endsWith('2025.bin') && down) return new Response('', { status: 404 });
		return new Response(file('summons.bin'));
	};
	const files = dataFiles('/data/', createLoader({ fetch: get, wait: async () => {} }));
	const { years: have } = await files.meta();
	const seen = [];
	assert.equal((await files.summons(base, have, (p) => seen.push(p)))[0].year, 2026);
	assert.deepEqual(seen.at(-1), { done: file('summons.bin').length, total: file('summons.bin').length });
	const both = { ...base, startDate: '2025-01' };
	await assert.rejects(files.summons(both, have), { status: 404 });
	down = false;
	assert.equal((await files.summons(both, have)).length, 2);
	assert.deepEqual(asked, ['/data/meta.json', '/data/packed/summons-2026.bin', '/data/packed/summons-2025.bin', '/data/packed/summons-2025.bin']);
	assert.deepEqual(files.csv(both, have).map(({ url, size }) => ({ url, size })), [{ url: '/data/summons/2025.csv', size: undefined }, { url: '/data/summons/2026.csv', size: undefined }]);
});

test('files from two builds are never joined: not the years, not a route’s line and its words, not the CSV', async () => {
	const sum = (b) => createHash('sha256').update(b).digest('hex').slice(0, 16);
	const csv = Buffer.from('evnt_key,violation_date,chg_law_cd,violation_code,veh_category,community_board,neighborhood\n1,2026-01-02,NYC,406B1,BIKE,101,Midtown\n');
	const now = { 'packed/summons-2026.bin': file('summons.bin'), 'packed/routes-current.bin': file('routes.bin'), 'packed/route-words-current.bin': file('route-words.bin'),
		'summons/2026.csv': csv, 'context/station_houses.geojson': Buffer.from('{"features":[]}') };
	const later = Object.fromEntries(Object.keys(now).map((k) => [k, Buffer.from(k.endsWith('.bin') ? file(k.includes('words') ? 'routes.bin' : 'route-words.bin') : `${now[k]} `)]));
	let kept, server, notes = now; // the browser's own copies, what the site has, and what its notes tell of now
	const asked = [];
	const real = globalThis.fetch;
	const open = async () => {
		const get = async (url, init) => {
			const path = url.replace('/data/', '');
			asked.push(`${path} ${init?.cache ?? ''}`.trim());
			const tells = init?.cache === 'reload' ? notes : now, body = (init?.cache === 'reload' ? server : kept)[path];
			if (path === 'meta.json') return Response.json(tells ? { sums: Object.fromEntries(Object.entries(tells).map(([k, b]) => [k, sum(b)])) } : {});
			return new Response(body, { status: body ? 200 : 404 });
		};
		globalThis.fetch = get; // makeCSV has a loader of its own
		const files = dataFiles('/data/', createLoader({ fetch: get, wait: async () => {} }));
		await files.meta();
		return [() => files.summons(base, [2026]), () => files.routeLines('current'), () => files.routeWords('current'), () => files.stations(), () => makeCSV(files.csv(base, [2026]), base, (n) => n)];
	};
	try {
		kept = server = now;
		for (const ask of await open()) assert.ok(await ask());
		assert.ok(asked.every((a) => !a.includes('reload')));
		server = notes = later; // the data was updated while the page was open
		kept = later;
		for (const ask of await open()) await assert.rejects(ask(), (e) => isOld(e));
		notes = null; // BikeStat 1.1 was put back: no packed files, other lines and CSV files, and no checksums in its notes
		kept = server = { 'summons/2026.csv': later['summons/2026.csv'], 'context/station_houses.geojson': later['context/station_houses.geojson'] };
		for (const ask of await open()) await assert.rejects(ask(), (e) => isOld(e));
		notes = now;
		for (const ask of (await open()).slice(0, 3)) await assert.rejects(ask(), (e) => e.status === 404 && !isOld(e)); // gone, and nothing else changed
		kept = server = later; // no newer notes, and still the wrong files: damaged, and opening the page again would not help
		for (const ask of await open()) await assert.rejects(ask(), (e) => isOther(e) && !isOld(e));
		server = now; // only the browser's copy was old: asked for again, past it
		for (const ask of await open()) assert.ok(await ask());
	} finally { globalThis.fetch = real; }
});

test('the bike routes give way to what a person picks, and come after it', async () => {
	const log = [], go = {};
	const get = (url, { signal }) => new Promise((ok, no) => {
		const name = url.split('/').pop();
		log.push(name);
		go[name] = () => ok(new Response(file(name.startsWith('summons') ? 'summons.bin' : 'routes.bin')));
		signal.addEventListener('abort', () => { log.push(`${name} stopped`); no(signal.reason); });
	});
	const settle = () => new Promise((r) => setTimeout(r, 5));
	const files = dataFiles('/data/', createLoader({ fetch: get }));
	const lines = files.routeLines('current');
	await settle();
	const picked = files.summons(base, [2026]);
	await settle();
	assert.deepEqual(log, ['routes-current.bin', 'routes-current.bin stopped', 'summons-2026.bin']);
	go['summons-2026.bin']();
	await picked;
	await settle();
	assert.equal(log.at(-1), 'routes-current.bin');
	await files.summons(base, [2026]); // here already: nothing to give way to
	go['routes-current.bin']();
	assert.ok(await lines);
	assert.equal(log.length, 4);
});
