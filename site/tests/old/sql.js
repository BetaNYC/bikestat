// How version 1.0 counted: SQL that DuckDB ran in the browser. The site no longer uses it. It stays here as the
// second opinion that scripts/parity.mjs checks the new counting against, on real data.
//
// Table `summons` (pipeline/build.py): evnt_key, violation_date, violation_time, chg_law_cd,
// violation_code, veh_category, city_nm, rpt_owning_cmd, x_coord_cd, y_coord_cd, latitude,
// longitude, juris_cd, source_dataset, year, month, has_geom, lat5, lon5 (degrees x 100,000),
// community_board, city_council, assembly, senate, neighborhood, nypd_precinct.
import { CATEGORIES, NYC_RULES, GEOS, lawGroup } from '../../src/lib/filters.js';

export const T = 'summons';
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

/** The same grouping in SQL. */
export const LAW_SQL = `CASE WHEN chg_law_cd IN (${NYC_RULES.map(q).join(', ')}) THEN 'NYC' ELSE chg_law_cd END`;

export function codeWhere(key) {
	if (!key) return '';
	const i = key.indexOf(' ');
	if (i < 0) return `AND violation_code = ${q(key)}`;
	const law = lawGroup(key.slice(0, i));
	const lawSql = law === 'NYC' ? `chg_law_cd IN (${NYC_RULES.map(q).join(', ')})` : `chg_law_cd = ${q(law)}`;
	return `AND ${lawSql} AND violation_code = ${q(key.slice(i + 1))}`;
}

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

export function bboxWhere([[w, s], [e, n]]) {
	return `AND lon5 BETWEEN ${Math.floor(w * 1e5)} AND ${Math.ceil(e * 1e5)} AND lat5 BETWEEN ${Math.floor(s * 1e5)} AND ${Math.ceil(n * 1e5)}`;
}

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

/** The CSV download: every published field the site has, never a plate (the data has none). */
export function downloadSQL(p) {
	return `SELECT evnt_key, CAST(violation_date AS VARCHAR) AS violation_date, violation_time, chg_law_cd, violation_code,
    veh_category, city_nm, rpt_owning_cmd, x_coord_cd, y_coord_cd, latitude, longitude, juris_cd,
    community_board, city_council, assembly, senate, nypd_precinct, neighborhood, source_dataset
  FROM ${T} WHERE ${where(p)} ORDER BY violation_date, evnt_key`;
}

/** How many points, and how many chips they would make, in a box. */
export function chipCountSQL(p, box, cap = 12) {
	return `SELECT CAST(COUNT(*) AS DOUBLE) AS points, CAST(COALESCE(sum(LEAST(t, ${cap})), 0) AS DOUBLE) AS chips
    FROM (SELECT COUNT(*) AS t FROM ${T} WHERE ${where(p)} AND has_geom ${bboxWhere(box)} GROUP BY lat5, lon5)`;
}

/** One row per point in a box: its total `n` and its count for each category (columns named by code). */
export function stackPointsSQL(p, box) {
	const per = CATEGORIES.map((c) => `CAST(COUNT(*) FILTER (WHERE veh_category = '${c}') AS DOUBLE) AS "${c}"`).join(', ');
	return `SELECT lat5, lon5, lat5 / 1e5 AS lat, lon5 / 1e5 AS lon, CAST(COUNT(*) AS DOUBLE) AS n, ${per}
    FROM ${T} WHERE ${where(p)} AND has_geom ${bboxWhere(box)} GROUP BY lat5, lon5`;
}
