// The filters (src/lib/filters.js), the grid (src/lib/grid.js), and version 1.0's SQL (tests/old/sql.js), which
// scripts/parity.mjs checks the site's counting against. Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as F from '../src/lib/filters.js';
import * as G from '../src/lib/grid.js';
import * as Q from './old/sql.js';

const S = { ...F, ...G, ...Q };

const all = Object.fromEntries(S.CATEGORIES.map((c) => [c, true]));
const base = { startDate: '2026-01', endDate: '2026-09', geo: 'citywide', identifier: '', vehicles: all, code: '' };

test('dateWhere: inclusive by month, as one number', () => {
	assert.equal(S.dateWhere('2025-11', '2026-02'), '(year * 100 + month) BETWEEN 202511 AND 202602');
});

test('vehicleWhere: all on is no clause; none on matches nothing, never everything', () => {
	assert.equal(S.vehicleWhere(all), '');
	assert.equal(S.vehicleWhere({}), 'AND FALSE');
	assert.equal(S.vehicleWhere({ ...all, MOPED: false }), "AND veh_category IN ('BIKE', 'EBIKE', 'ESCOOTER', 'DBIKE')");
});

test('codeWhere: the law and the code together, quoted', () => {
	assert.equal(S.codeWhere(''), '');
	assert.equal(S.codeWhere("VTL 1'1"), "AND chg_law_cd = 'VTL' AND violation_code = '1''1'");
	assert.equal(S.codeWhere('TBTA 1'), "AND chg_law_cd = 'TBTA' AND violation_code = '1'");
});

test('NYC and NYCTRR are one law: one key, a filter that matches both, grouped in the lists', () => {
	assert.equal(S.codeKey('NYC', '406B1'), 'NYC 406B1');
	assert.equal(S.codeKey('NYCTRR', '406B1'), 'NYC 406B1');
	assert.equal(S.codeKey('TBTA', '1'), 'TBTA 1');
	const both = "AND chg_law_cd IN ('NYC', 'NYCTRR') AND violation_code = '406B1'";
	assert.equal(S.codeWhere('NYC 406B1'), both);
	assert.equal(S.codeWhere('NYCTRR 406B1'), both);
	assert.equal(S.lawGroup('nyctrr'), 'NYC');
	assert.equal(S.lawGroup('VTL'), 'VTL');
	for (const sql of [S.topCodesSQL(base), S.pointDetailSQL(base, 1, 2).codes]) {
		assert.match(sql, /CASE WHEN chg_law_cd IN \('NYC', 'NYCTRR'\) THEN 'NYC' ELSE chg_law_cd END AS law/);
	}
	// the download keeps NYPD's own label
	assert.doesNotMatch(S.downloadSQL(base), /CASE WHEN/);
});

test('the code menu: every code once, NYC and NYCTRR together, most common across all the data first, no counts', () => {
	const meta = [
		{ law: 'VTL', code: '1111D1C', n: 50 }, { law: 'NYC', code: '403A3IX', n: 30 }, { law: 'NYCTRR', code: '403A3IX', n: 25 },
		{ law: 'NYCTRR', code: '406B1', n: 97 }, { law: 'TBTA', code: '1', n: 13 }, { law: 'VTL', code: '0000', n: 13 }
	];
	const m = S.codeMenu(meta);
	assert.deepEqual(m.map((c) => c.key), ['NYC 406B1', 'NYC 403A3IX', 'VTL 1111D1C', 'TBTA 1', 'VTL 0000']);
	assert.deepEqual(Object.keys(m[0]).sort(), ['code', 'key', 'law']); // no counts to show
	assert.deepEqual(S.codeMenu([]), []);
	// the menu is built from meta.json alone: the filters never reach it
	assert.equal(S.codeMenu.length, 1);
});

test('areaWhere: districts are numbers, boroughs come from the community district, junk matches nothing', () => {
	assert.equal(S.areaWhere('citywide', '5'), '');
	assert.equal(S.areaWhere('city_council', ''), '');
	assert.equal(S.areaWhere('city_council', '9'), 'AND city_council = 9');
	assert.equal(S.areaWhere('nypd_precinct', '23'), 'AND nypd_precinct = 23');
	assert.equal(S.areaWhere('borough', '3'), 'AND community_board // 100 = 3');
	assert.equal(S.areaWhere('senate', '1; DROP TABLE x'), 'AND senate = -1');
	assert.equal(S.areaWhere('neighborhood', "Hell's Kitchen"), "AND neighborhood = 'Hell''s Kitchen'");
	assert.equal(S.areaWhere('not_a_geo', '1'), '');
});

test('where: every filter in one clause', () => {
	const w = S.where({ ...base, geo: 'assembly', identifier: '70', code: 'NYC 406B1', vehicles: { ...all, MOPED: false } });
	for (const part of ['BETWEEN 202601 AND 202609', "veh_category IN", "violation_code = '406B1'", 'assembly = 70']) assert.match(w, new RegExp(part.replace(/[()]/g, '\\$&')));
});

test('cellSize: square-ish cells that halve with each zoom', () => {
	const [a, b] = S.cellSize(10), [c] = S.cellSize(11);
	assert.ok(a > b, 'a degree of longitude is shorter than one of latitude in NYC, so the lon step is larger');
	assert.ok(Math.abs(a / c - 2) < 0.01);
});

test('radius: area grows with count, from R_MIN to R_MAX', () => {
	assert.equal(S.radius(1, 100), S.R_MIN);
	assert.equal(S.radius(100, 100), S.R_MAX);
	assert.equal(S.radius(5, 1), S.R_MIN);
	assert.ok(S.radius(50, 100) > S.radius(10, 100));
});

test('circleFeatures: big first, so small circles draw on top', () => {
	const fc = S.circleFeatures([{ n: 1, lat: 40.7, lon: -74, lat5: 4070000, lon5: -7400000 }, { n: 9, lat: 40.8, lon: -73.9 }], 9);
	assert.deepEqual(fc.features.map((x) => x.properties.n), [9, 1]);
	assert.deepEqual(fc.features[1].geometry.coordinates, [-74, 40.7]);
});

test('the download never names a plate column', () => {
	assert.doesNotMatch(S.downloadSQL(base), /plate|reg_state/);
});
