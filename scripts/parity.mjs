// The same numbers? Counts real summonses the new way (site/src/lib/data/summons.js) and the way version 1.0 did (its
// SQL, site/tests/old/sql.js, in DuckDB) for random mixes of dates, areas, vehicles, codes, map views and points.
//   node scripts/parity.mjs [mixes, default 2000] [seed]
// Needs built data in site/static/data (README, "Run it") and uv. One thing differs from 1.0 on purpose: 1.0 counted
// Central Park and other places outside every community board in the wrong borough (#32).
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { cellSize } from '../site/src/lib/grid.js';
import { CATEGORIES, GEOS, codeKey } from '../site/src/lib/filters.js';
import * as N from '../site/src/lib/data/summons.js';
import { pick } from '../site/src/lib/data/csv.js';
import * as Q from '../site/tests/old/sql.js';

const DATA = new URL('../site/static/data/', import.meta.url).pathname;
const mixes = Number(process.argv[2] ?? 2000);
let seed = Number(process.argv[3] ?? 34);
const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
const one = (list) => list[Math.floor(random() * list.length)];

const meta = JSON.parse(readFileSync(`${DATA}meta.json`, 'utf8'));
const years = meta.years.map((y) => N.readYear(new Uint8Array(readFileSync(`${DATA}packed/summons-${y}.bin`))));
const csv = Object.fromEntries(meta.years.map((y) => [y, readFileSync(`${DATA}summons/${y}.csv`, 'utf8')]));
const ids = Object.fromEntries(GEOS.slice(1).map((g) => [g, JSON.parse(readFileSync(`${DATA}boundaries/${g}.geojson`, 'utf8')).features.map((f) => f.properties.identifier)]));
const months = meta.years.flatMap((y) => Array.from({ length: 12 }, (_, m) => `${y}-${String(m + 1).padStart(2, '0')}`)).filter((m) => m >= meta.min_month && m <= meta.max_month);

const makeJob = (_, i) => {
	const [startDate, endDate] = [one(months), one(months)].sort();
	const geo = one(GEOS), c = one(meta.codes);
	const p = {
		startDate, endDate, geo, identifier: geo === 'citywide' || random() < 0.1 ? '' : random() < 0.03 ? '999' : String(one(ids[geo])),
		vehicles: Object.fromEntries(CATEGORIES.map((v) => [v, random() < 0.7])),
		code: random() < 0.6 ? '' : random() < 0.1 ? c.code : random() < 0.5 ? `${c.law} ${c.code}` : codeKey(c.law, c.code)
	};
	const zoom = 9 + random() * 8, w = 360 / 2 ** zoom, lon = -74.1 + random() * 0.3, lat = 40.58 + random() * 0.3;
	const box = [[lon - w, lat - w], [lon + w, lat + w]], size = cellSize(zoom);
	const points = N.points(years, p, box), at = points.length ? one(points) : { lat5: 4070000, lon5: -7400000 };
	const d = Q.pointDetailSQL(p, at.lat5, at.lon5);
	return {
		p, new: { ...N.stats(years, p), grid: N.grid(years, p, size, box), max: N.gridMax(years, p, size), points, detail: N.pointDetail(years, p, at.lat5, at.lon5),
			// each field of a file, one mix in 20: the full text of the lines that count
			csv: i % 20 ? null : N.yearsBetween(startDate, endDate, meta.years).flatMap((y) => pick(csv[y], p, () => 'LABEL').lines) },
		sql: { totals: Q.totalsSQL(p), cats: Q.byCategorySQL(p), codes: Q.topCodesSQL(p, 1e6), years: Q.byYearSQL(p), months: Q.byMonthSQL(p), commands: Q.topCommandsSQL(p),
			grid: Q.gridSQL(p, size, box), max: Q.gridMaxSQL(p, size), points: Q.stackPointsSQL(p, box), chips: Q.chipCountSQL(p, box),
			dcats: d.cats, dcodes: d.codes.replace('LIMIT 8', ''), span: d.span,
			dplaces: `SELECT list(DISTINCT community_board) AS community_board, list(DISTINCT city_council) AS city_council, list(DISTINCT nypd_precinct) AS nypd_precinct, list(DISTINCT neighborhood) AS neighborhood FROM summons WHERE ${Q.where(p)} AND lat5 = ${at.lat5} AND lon5 = ${at.lon5}`,
			...(i % 20 ? {} : { csv: Q.downloadSQL(p) }) }
	};
};

/** The old way, in DuckDB. */
function runSQL(jobs) {
	const run = spawnSync('uv', ['run', '-q', '--no-project', '--with', 'duckdb>=1.1,<3', 'python', '-c', `
import json, sys, duckdb
con = duckdb.connect()
con.execute(f"CREATE TABLE summons AS SELECT * FROM read_parquet('{sys.argv[1]}summons/*.parquet')")
for line in sys.stdin:
    out = {}
    for k, sql in json.loads(line).items():
        r = con.execute(sql)
        cols = [c[0] for c in r.description]
        out[k] = [dict(zip(cols, row)) for row in r.fetchall()]
    print(json.dumps(out))
`, DATA], { input: jobs.map((j) => JSON.stringify(j.sql)).join('\n'), encoding: 'utf8', maxBuffer: 4e9 });
	if (run.status !== 0) throw new Error(run.stderr);
	return run.stdout.trim().split('\n').map((l) => JSON.parse(l));
}

const text = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sorted = (rows, key) => [...rows].sort((a, b) => b.n - a.n || text(key(a), key(b)));
const near = (v) => Math.round(v * 1e9) / 1e9; // an average of whole numbers, added up in another order
const cells = (rows) => rows.map((r) => `${r.n} ${near(r.lon)} ${near(r.lat)}`).sort();
const perPoint = (rows) => rows.map((r) => [r.lat5, r.lon5, r.lat, r.lon, r.n, ...CATEGORIES.map((c) => r[c])].join(' ')).sort();
const codes = (rows, n) => sorted(rows, (r) => `${r.code}\0${r.law}`).slice(0, n).map((r) => [r.law, r.code, r.n]);
const line = (r) => Object.entries(r).flatMap(([k, v]) => [v, ...(k === 'neighborhood' ? [v ? 'LABEL' : ''] : [])]).map((v) => (v == null ? '' : /[",\n]/.test(v) ? `"${String(v).replaceAll('"', '""')}"` : String(v))).join(',');

const checks = {}, wrong = [];
const same = (what, job, a, b) => {
	checks[what] = (checks[what] ?? 0) + 1;
	if (JSON.stringify(a) !== JSON.stringify(b)) wrong.push({ what, p: job.p, new: JSON.stringify(a).slice(0, 300), old: JSON.stringify(b).slice(0, 300) });
};
for (let left = mixes; left > 0; left -= 100) {
	const jobs = Array.from({ length: Math.min(100, left) }, makeJob);
	runSQL(jobs).forEach((old, i) => {
		const job = jobs[i], now = job.new, d = now.detail;
		same('total', job, now.totals, old.totals[0]);
		same('by vehicle type', job, now.cats, sorted(old.cats, (r) => r.k));
		same('top codes', job, codes(now.codes, 10), codes(old.codes, 10));
		same('by year', job, now.years, old.years);
		same('by month', job, now.months, old.months);
		same('commands', job, now.commands, old.commands);
		same('grid cells', job, cells(now.grid), cells(old.grid));
		same('biggest cell', job, now.max, old.max[0].max ?? 0);
		same('points in view', job, perPoint(now.points), perPoint(old.points));
		same('chips in view', job, { points: now.points.length, chips: now.points.reduce((n, r) => n + Math.min(r.n, 12), 0) }, old.chips[0]);
		same('card: vehicles', job, d.cats, sorted(old.dcats, (r) => r.k));
		same('card: codes', job, codes(d.codes, 8), codes(old.dcodes, 8));
		if (d.n) same('card: dates and count', job, [d.first, d.last, d.n], [old.span[0].first, old.span[0].last, old.span[0].n]);
		// one point can have summonses on both sides of a line: any of its districts is right
		for (const k of ['community_board', 'city_council', 'nypd_precinct', 'neighborhood']) same('card: districts', job, true, d[k] === null ? !old.dplaces[0][k]?.some((v) => v !== null) : old.dplaces[0][k].includes(d[k]));
		if (now.csv) same('CSV lines', job, now.csv, old.csv.map(line));
	});
}
console.log(`${mixes} random mixes, ${Object.values(checks).reduce((a, b) => a + b, 0)} comparisons, ${wrong.length} different`);
console.log(checks);
if (wrong.length) { console.log(wrong.slice(0, 5)); process.exitCode = 1; }
