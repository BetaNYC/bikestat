// Plain-JS columnar store (src/lib/store.js): BKS1 decoding, filtering, aggregations, grid, chips, popups, CSV parser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as ST from '../src/lib/store.js';
import { CATEGORIES } from '../src/lib/sql.js';

const ALL_V = Object.fromEntries(CATEGORIES.map((c) => [c, true]));

/** Build a tiny valid BKS1 buffer in JS for deterministic unit testing. */
function makeBks1({ year = 2026, ntas = ['Midtown', "Hell's Kitchen"], codes = [['NYC', '406B1'], ['VTL', '1111D1C']], cmds = [19, 401], places, facts }) {
	const hdr = new TextEncoder().encode(JSON.stringify({ y: year, nP: places.length, nF: facts.length, ntas, codes, cmds }));
	const pad1 = (4 - ((8 + hdr.length) % 4)) % 4;
	const nP = places.length, nF = facts.length;
	const pLen = nP * (4 + 4 + 2 + 2 + 1 + 1 + 1 + 1);
	const pad2 = pLen % 2;
	const fLen = nF * (2 + 2 + 2 + 1 + 1 + 1 + 1 + 1);
	const buf = new ArrayBuffer(8 + hdr.length + pad1 + pLen + pad2 + fLen);
	const u8 = new Uint8Array(buf);
	u8.set([66, 75, 83, 49], 0);
	new DataView(buf).setUint32(4, hdr.length, true);
	u8.set(hdr, 8);
	let off = 8 + hdr.length + pad1;
	const putI32 = (arr) => { new Int32Array(buf, off, arr.length).set(arr); off += arr.length * 4; };
	const putU16 = (arr) => { new Uint16Array(buf, off, arr.length).set(arr); off += arr.length * 2; };
	const putU8 = (arr) => { new Uint8Array(buf, off, arr.length).set(arr); off += arr.length; };
	putI32(places.map((p) => p.lat5));
	putI32(places.map((p) => p.lon5));
	putU16(places.map((p) => p.cb));
	putU16(places.map((p) => p.nta));
	putU8(places.map((p) => p.cc));
	putU8(places.map((p) => p.asm));
	putU8(places.map((p) => p.sen));
	putU8(places.map((p) => p.pct));
	off += pad2;
	const dpt = facts.map((f, i) => (i === 0 ? f.pt : f.pt - facts[i - 1].pt));
	putU16(dpt);
	putU16(facts.map((f) => f.code));
	putU16(facts.map((f) => f.n));
	putU8(facts.map((f) => f.month));
	putU8(facts.map((f) => f.veh));
	putU8(facts.map((f) => f.cmd));
	putU8(facts.map((f) => f.dmin));
	putU8(facts.map((f) => f.dmax));
	return buf;
}

test('decodeYear rejects bad magic and decodes aligned columns + delta pt_id', () => {
	assert.throws(() => ST.decodeYear(new ArrayBuffer(8)), /not a BKS1/);
	const buf = makeBks1({
		places: [
			{ lat5: 0, lon5: 0, cb: 0, nta: 0, cc: 0, asm: 0, sen: 0, pct: 0 },
			{ lat5: 4075000, lon5: -7399000, cb: 104, nta: 2, cc: 3, asm: 75, sen: 47, pct: 10 },
			{ lat5: 4076000, lon5: -7398000, cb: 164, nta: 1, cc: 6, asm: 67, sen: 47, pct: 22 }
		],
		facts: [
			{ pt: 0, code: 0, n: 2, month: 3, veh: 0, cmd: 0, dmin: 5, dmax: 9 },
			{ pt: 1, code: 0, n: 5, month: 3, veh: 1, cmd: 1, dmin: 1, dmax: 20 },
			{ pt: 2, code: 1, n: 15, month: 4, veh: 0, cmd: 2, dmin: 2, dmax: 18 }
		]
	});
	const b = ST.decodeYear(buf);
	assert.equal(b.year, 2026);
	assert.deepEqual([...b.pt], [0, 1, 2]);
	assert.deepEqual([...b.lat5], [0, 4075000, 4076000]);

	ST.clearStore();
	ST.registerYear(b);
	const base = { startDate: '2026-01', endDate: '2026-09', geo: 'citywide', identifier: '', vehicles: ALL_V, code: '' };

	// Totals include unmapped rows in n, exclude them from mapped
	const s = ST.queryStats(base);
	assert.deepEqual(s.totals, { n: 22, mapped: 20 });
	assert.deepEqual(s.cats, [{ k: 'BIKE', n: 17 }, { k: 'EBIKE', n: 5 }]);
	assert.deepEqual(s.codes, [{ law: 'VTL', code: '1111D1C', n: 15 }, { law: 'NYC', code: '406B1', n: 7 }]);
	assert.deepEqual(s.commands, [{ k: 401, n: 15 }, { k: 19, n: 5 }]);

	// Borough uses first digit (floor(cb / 100)): JIA 164 (Central Park) is Manhattan (1), not Bronx (2)
	assert.equal(ST.queryStats({ ...base, geo: 'borough', identifier: '1' }).totals.n, 20);
	assert.equal(ST.queryStats({ ...base, geo: 'borough', identifier: '2' }).totals.n, 0);

	// Neighborhood with apostrophe + NYCTRR alias for NYC law
	assert.equal(ST.queryStats({ ...base, geo: 'neighborhood', identifier: "Hell's Kitchen", code: 'NYCTRR 406B1' }).totals.n, 5);

	// Empty vehicle filter matches nothing
	assert.equal(ST.queryStats({ ...base, vehicles: {} }).totals.n, 0);

	// Chip count caps each point at 12; stackPoints returns exact per-category counts
	const box = [[-74.0, 40.7], [-73.9, 40.8]];
	assert.deepEqual(ST.queryChipCount(base, box, 12), { points: 2, chips: 5 + 12 });
	const pts = ST.queryStackPoints(base, box);
	assert.equal(pts.length, 2);

	// Point detail returns exact first/last YYYY-MM-DD and district labels
	const det = ST.queryPointDetail(base, 4075000, -7399000);
	assert.equal(det.span[0].first, '2026-03-01');
	assert.equal(det.span[0].last, '2026-03-20');
	assert.equal(det.span[0].neighborhood, "Hell's Kitchen");
	ST.clearStore();
});

test('parseCSVLine handles plain, quoted, and escaped quotes', () => {
	assert.deepEqual(ST.parseCSVLine('a,b,"c,d","e""f",'), ['a', 'b', 'c,d', 'e"f', '']);
});
