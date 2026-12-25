// SQL for the summons table, run in the browser by DuckDB (db.js). Pure string builders, so the
// node tests can check them. The filter shapes and the grid follow Crash Mapper (sql.js, parking.js).
//
// Table `summons` (pipeline/build.py): evnt_key, violation_date, violation_time, chg_law_cd,
// violation_code, veh_category, city_nm, rpt_owning_cmd, x_coord_cd, y_coord_cd, latitude,
// longitude, juris_cd, source_dataset, year, month, has_geom, lat5, lon5 (degrees x 100,000),
// community_board, city_council, assembly, senate, neighborhood, nypd_precinct.

export const T = 'summons';
export const CATEGORIES = ['BIKE', 'EBIKE', 'ESCOOTER', 'DBIKE', 'MOPED'];
export const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

/** Year and month as one number: 2026-09 -> 202609. */
export const ymNum = (s) => +String(s).slice(0, 4) * 100 + +String(s).slice(5, 7);

/** Inclusive month range, "YYYY-MM" to "YYYY-MM". */
export function dateWhere(start, end) {
	return `(year * 100 + month) BETWEEN ${ymNum(start)} AND ${ymNum(end)}`;
}

/** The vehicle types switched on. None on means no rows, not every row. */
export function vehicleWhere(v) {
	const on = CATEGORIES.filter((c) => v[c]);
	if (on.length === CATEGORIES.length) return '';
	if (!on.length) return 'AND FALSE';
	return `AND veh_category IN (${on.map(q).join(', ')})`;
}

/** NYPD's chg_law_cd for the NYC Traffic Rules: "NYC" through 2024, "NYCTRR" from 2024 on (built
 * data: NYC 2018-2024, NYCTRR 374 rows in 2024, then every year). The map treats them as one law,
 * keyed "NYC"; the data files and the CSV download keep the raw value. */
export const NYC_RULES = ['NYC', 'NYCTRR'];
/** The law a chg_law_cd belongs to on the map: NYC and NYCTRR are one ("NYC"); others as given. */
export const lawGroup = (law) => (NYC_RULES.includes(String(law ?? '').toUpperCase()) ? 'NYC' : law ?? '');
/** The same grouping in SQL. */
export const LAW_SQL = `CASE WHEN chg_law_cd IN (${NYC_RULES.map(q).join(', ')}) THEN 'NYC' ELSE chg_law_cd END`;

/** A violation code key is "LAW CODE" ("NYC 406B1", "VTL 1111D1C"), with the law grouped
 * (lawGroup), so "NYCTRR 406B1" and "NYC 406B1" are one key; empty means every code. */
export function codeKey(law, code) {
	return `${lawGroup(law)} ${code ?? ''}`.trim();
}
export function codeWhere(key) {
	if (!key) return '';
	const i = key.indexOf(' ');
	if (i < 0) return `AND violation_code = ${q(key)}`;
	const law = lawGroup(key.slice(0, i));
	const lawSql = law === 'NYC' ? `chg_law_cd IN (${NYC_RULES.map(q).join(', ')})` : `chg_law_cd = ${q(law)}`;
	return `AND ${lawSql} AND violation_code = ${q(key.slice(i + 1))}`;
}

/** Boundary types the map can filter by, all placed by where the point is (NYC Planning 26c). */
export const GEOS = ['citywide', 'borough', 'community_board', 'city_council', 'assembly', 'senate', 'nypd_precinct', 'neighborhood'];

/** One area. Borough is the community district's first digit (101 -> Manhattan). Whole-number division:
 * a cast rounds, which put Central Park (164) in the Bronx. */
export function areaWhere(geo, id) {
	if (!id || geo === 'citywide' || !GEOS.includes(geo)) return '';
	if (geo === 'borough') return `AND community_board // 100 = ${+id || -1}`;
	if (geo === 'neighborhood') return `AND neighborhood = ${q(id)}`;
	return `AND ${geo} = ${Number.isFinite(+id) ? +id : -1}`;
}

/** Every filter as one WHERE clause. @param {any} p filter state */
export function where(p) {
	return `${dateWhere(p.startDate, p.endDate)} ${vehicleWhere(p.vehicles)} ${codeWhere(p.code)} ${areaWhere(p.geo, p.identifier)}`;
}

export const totalsSQL = (p) => `SELECT COUNT(*) AS n, COUNT(*) FILTER (WHERE has_geom) AS mapped FROM ${T} WHERE ${where(p)}`;
export const byCategorySQL = (p) => `SELECT veh_category AS k, COUNT(*) AS n FROM ${T} WHERE ${where(p)} GROUP BY 1 ORDER BY 2 DESC`;
export const topCodesSQL = (p, limit = 10) => `SELECT ${LAW_SQL} AS law, violation_code AS code, COUNT(*) AS n FROM ${T}
  WHERE ${where(p)} GROUP BY 1, 2 ORDER BY 3 DESC, 2 LIMIT ${limit}`;
export const byYearSQL = (p) => `SELECT year AS k, COUNT(*) AS n FROM ${T} WHERE ${where(p)} GROUP BY 1 ORDER BY 1`;
export const byMonthSQL = (p) => `SELECT year, month, COUNT(*) AS n FROM ${T} WHERE ${where(p)} GROUP BY 1, 2 ORDER BY 1, 2`;
/** rpt_owning_cmd: the command that issued the summons, which is not always the precinct the point is in. */
export const topCommandsSQL = (p, limit = 10) => `SELECT rpt_owning_cmd AS k, COUNT(*) AS n FROM ${T}
  WHERE ${where(p)} AND rpt_owning_cmd IS NOT NULL GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT ${limit}`;

/**
 * The violation-code menu: every code in the data, one entry per code with NYC and NYCTRR as one
 * law, ordered by how common it is across all the data (meta.json `codes`, which build.py writes
 * citywide for every year), most common first. It does not change with the filters, and it shows
 * no counts (Noel, 2026-12-04); the stats panel's top codes carry the counts for the filters.
 * @param {{ law: string, code: string, n: number }[]} metaCodes
 * @returns {{ key: string, law: string, code: string }[]}
 */
export function codeMenu(metaCodes) {
	const m = new Map();
	for (const c of metaCodes ?? []) {
		const law = lawGroup(c.law), key = codeKey(law, c.code);
		const e = m.get(key) ?? { key, law, code: c.code ?? '', n: 0 };
		e.n += +c.n || 0;
		m.set(key, e);
	}
	return [...m.values()].sort((a, b) => b.n - a.n || a.key.localeCompare(b.key)).map(({ key, law, code }) => ({ key, law, code }));
}

// ---- drawing (Crash Mapper parking.js): grid cells zoomed out, one mark per point zoomed in

const COS_NYC = Math.cos((40.7 * Math.PI) / 180);
/** Grid cell width in screen pixels. */
export const CELL_PX = 36;
export const R_MIN = 3;
export const R_MAX = 20;

/** Grid cell size at a zoom, in lat5/lon5 units: [lon step, lat step]. MapLibre's world is 512 px at zoom 0. */
export function cellSize(zoom, cellPx = CELL_PX) {
	const z = Math.floor(zoom);
	const lon = (cellPx * 360) / (512 * 2 ** z);
	return [Math.max(1, Math.round(lon * 1e5)), Math.max(1, Math.round(lon * COS_NYC * 1e5))];
}

export function bboxWhere([[w, s], [e, n]]) {
	return `AND lon5 BETWEEN ${Math.floor(w * 1e5)} AND ${Math.ceil(e * 1e5)} AND lat5 BETWEEN ${Math.floor(s * 1e5)} AND ${Math.ceil(n * 1e5)}`;
}

export function padBox([[w, s], [e, n]], f = 0.5) {
	const dx = (e - w) * f, dy = (n - s) * f;
	return [[w - dx, s - dy], [e + dx, n + dy]];
}

export const boxInside = (a, b) => a[0][0] >= b[0][0] && a[0][1] >= b[0][1] && a[1][0] <= b[1][0] && a[1][1] <= b[1][1];

/** Grid cells in a box: count, and the count-weighted center of each cell. */
export function gridSQL(p, [dx, dy], box) {
	return `SELECT CAST(COUNT(*) AS DOUBLE) AS n, avg(lon5) / 1e5 AS lon, avg(lat5) / 1e5 AS lat
    FROM ${T} WHERE ${where(p)} AND has_geom ${bboxWhere(box)}
    GROUP BY floor(lon5 / ${dx}), floor(lat5 / ${dy})`;
}

/** The biggest cell anywhere, so circle sizes do not change while panning. */
export function gridMaxSQL(p, [dx, dy]) {
	return `SELECT CAST(max(s) AS DOUBLE) AS max FROM (SELECT COUNT(*) AS s FROM ${T} WHERE ${where(p)} AND has_geom
    GROUP BY floor(lon5 / ${dx}), floor(lat5 / ${dy}))`;
}

/** What one tapped point holds, for the popup. */
export function pointDetailSQL(p, lat5, lon5) {
	const at = `${where(p)} AND lat5 = ${Math.round(+lat5)} AND lon5 = ${Math.round(+lon5)}`;
	return {
		cats: `SELECT veh_category AS k, COUNT(*) AS n FROM ${T} WHERE ${at} GROUP BY 1 ORDER BY 2 DESC`,
		codes: `SELECT ${LAW_SQL} AS law, violation_code AS code, COUNT(*) AS n FROM ${T} WHERE ${at} GROUP BY 1, 2 ORDER BY 3 DESC, 2 LIMIT 8`,
		span: `SELECT CAST(min(violation_date) AS VARCHAR) AS first, CAST(max(violation_date) AS VARCHAR) AS last, COUNT(*) AS n,
      any_value(community_board) AS community_board, any_value(city_council) AS city_council, any_value(nypd_precinct) AS nypd_precinct,
      any_value(neighborhood) AS neighborhood
      FROM ${T} WHERE ${at}`
	};
}

/** Circle radius: area grows with the count. */
export function radius(n, max) {
	if (!(max > 1)) return R_MIN;
	return Math.round((R_MIN + (R_MAX - R_MIN) * Math.sqrt((Math.max(n, 1) - 1) / (max - 1))) * 10) / 10;
}

/** Rows to circles; big first so small ones draw on top. */
export function circleFeatures(rows, max) {
	const features = rows.map((r) => ({
		type: 'Feature', geometry: { type: 'Point', coordinates: [r.lon, r.lat] },
		properties: { n: r.n, r: radius(r.n, max), lat5: r.lat5 ?? null, lon5: r.lon5 ?? null }
	}));
	features.sort((a, b) => b.properties.n - a.properties.n);
	return { type: 'FeatureCollection', features };
}

/** The CSV download: every published field the site has, never a plate (the data has none). */
export function downloadSQL(p) {
	return `SELECT evnt_key, CAST(violation_date AS VARCHAR) AS violation_date, violation_time, chg_law_cd, violation_code,
    veh_category, city_nm, rpt_owning_cmd, x_coord_cd, y_coord_cd, latitude, longitude, juris_cd,
    community_board, city_council, assembly, senate, nypd_precinct, neighborhood, source_dataset
  FROM ${T} WHERE ${where(p)} ORDER BY violation_date, evnt_key`;
}
