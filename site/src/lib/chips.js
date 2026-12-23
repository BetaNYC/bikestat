// How the summonses are drawn: a grid zoomed out, stacked chips zoomed in, and 3D discs when the
// map is tilted. Ported from Crash Mapper's illegal parking layer (BetaNYC/crash-mapper-nyc,
// site/src/lib/parking.js, read from origin/main 2026-12-04), which takes its stacked chips from
// SLAM v2 (site/src/lib/c311Display.js). What changed here: chips are colored by vehicle category,
// and each row is one summons (no `n` column to add up).
//
// - Zoomed out: GRID. Summonses added up in square cells CELL_PX wide (sql.js gridSQL), one
//   circle per cell, area by count.
// - Zoomed in: STACKS. One chip per summons, piled straight up at its NYPD point,
//   STACK_STEP_PX screen pixels apart, stopping at STACK_CAP with the total written above. From
//   CHIP_ZOOM on (AREA_CHIP_ZOOM with an area picked), while the chips in and around the view stay
//   at or under CHIP_LIMIT.
// - Zoomed in and TILTED (pitch at or above TILT_ON): the same stacks as real 3D discs, one disc
//   per summons, extruded off the street with a fill-extrusion layer and a small gap between them,
//   so a busy point grows a column. Flat again at or below TILT_OFF.
// - Zoomed in with too many chips (long date ranges, or an area picked at zoom 14): DENSE, drawn
//   as the grid, with a note to zoom in or pick fewer months.
//
// Measured on this data, 2026-12-04 (pipeline/build.py output; DuckDB over the per-year Parquet):
// 2026 citywide is 46,774 summonses at 7,351 points; the busiest point has 680 (Harlem River
// Drive area, precinct 25). The busiest zoom-15 desktop view with its padding holds 2,346 chips
// for 2026, 2,917 for 2025-2026 and 8,195 for every year since 2018, all under CHIP_LIMIT. Around
// 2nd Ave and E 116 St at zoom 15: 1,334 chips at 265 points for 2026, 35 chips at 8 points for
// NYCTRR 406B1 in Aug-Sep 2026. Frame times: README "What it does" and the engineering journal.
//
// MapLibre properties used, checked against the style spec shipped with maplibre-gl 6.21.0
// (node_modules/@maplibre/maplibre-gl-style-spec/dist/latest.json): fill-extrusion-color, -base,
// -height and -opacity are data-driven (meters for base and height); symbol-height-offset is a
// data-driven layout property, "the height above the anchor, in meters, at which the symbol is placed".
import { CATEGORIES, T, where, bboxWhere } from './sql.js';
import { CATEGORY } from './labels.js';
import { ACTIVE } from './palettes.js';

/** Chips, in screen pixels, so a stack keeps its height at every zoom (SLAM's sizes). */
export const STACK_CAP = 12;
export const STACK_STEP_PX = 3;
export const CHIP_RADIUS = 3.5;

/** Zoom from which chips are drawn (Noel, 2026-12-23: 12.6; it was 13 from 2026-12-04).
 * At 12.6 a pixel is about 9.5 m in NYC, so NYPD points a block apart sit 8 to 15 px apart. */
export const CHIP_ZOOM = 12.6;
/** With an area picked, chips from this zoom on. */
export const AREA_CHIP_ZOOM = 12.5;
/** Most flat chips drawn at once. Measured 2026-12-04: the busiest padded zoom-13 desktop view
 * holds 11,787 chips for 2026 and 31,078 for every year; 40,000 circles held 60 fps (journal).
 * At 12.6 (2026-12-23) 2026 always fits (at most 15,987 in four busy spots); every year at once is
 * over the limit in Midtown, the Lower East Side and Williamsburg, so those keep the grid until closer in. */
export const CHIP_LIMIT = 40000;
/** Most points drawn as 3D columns at once (each a few polygons). Measured 2026-12-04: a desktop
 * view tilted to 60 at zoom 13 holds 3,656 points in East Harlem for 2026 and 9,397 in
 * Williamsburg for every year (the near 80% of the screen, padded). */
export const COLUMN_POINT_LIMIT = 12000;

/** Grid circles: a neutral blue-gray, so they never read as one vehicle category. */
export const GRID_COLOR = '#455a64';
export const GRID_EDGE = '#263238';
export const GRID_OPACITY = 0.55;
/** The edge keeps stacked chips apart (SLAM) and sets them off the green route lines: white for
 * the dark sets, dark for the bright ones, where it carries the contrast (palettes.js). */
export const CHIP_EDGE = ACTIVE.edge;
export const CHIP_EDGE_WIDTH = ACTIVE.edgeWidth;
/** Vehicle types whose chips carry dark dots (palettes.js `marks`), the dot color, and sizes. */
export const MARKED = ACTIVE.marks ?? [];
export const MARK_COLOR = ACTIVE.edge;
export const MARK_RADIUS = 1.3;
export const MARK_IMAGE = 'chip-dots';
/** The 3D columns' pattern for the marked types: a deeper fill and denser dots when the set says. */
export const MARK_3D = ACTIVE.mark3d ?? null;
/** 3D only: a thin dark ring around the top edge of every disc and segment, since a
 * fill-extrusion cannot have an outline ({ out, thick } in screen pixels), or null. */
export const RIM_3D = ACTIVE.rim3d ?? null;

/**
 * The 3D columns' dotted pattern: a square tile of `fill` with one dot of `dot` in the middle, as
 * MapLibre's addImage takes it ({ width, height, data }, RGBA). Drawn at pixelRatio 2, so a 12 px
 * tile repeats every 6 screen pixels.
 */
export function markTile(fill, dot, size = 12, r = 2.6) {
	const rgb = (h) => h.match(/\w\w/g).map((x) => parseInt(x, 16));
	const [f, d] = [rgb(fill), rgb(dot)];
	const data = new Uint8Array(size * size * 4);
	const c = (size - 1) / 2;
	for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
		const px = Math.hypot(x - c, y - c) <= r ? d : f;
		data.set([...px, 255], (y * size + x) * 4);
	}
	return { width: size, height: size, data };
}
/** The totals above full stacks. */
export const LABEL_COLOR = '#1f1f1f';

/** Chip color for a category: the same colors as the legend and the totals' bars (labels.js). */
export const chipColor = (c) => CATEGORY[c]?.color ?? '#222222';

/** MapLibre expression: a chip or disc's color from its category `c`. */
export function colorExpr() {
	/** @type {any[]} */
	const e = ['match', ['get', 'c']];
	for (const c of CATEGORIES) e.push(c, chipColor(c));
	e.push('#222222');
	return e;
}

// ---- tilt and discs

/** Tilt (degrees) at or above which chips stand up as 3D discs, and at or below which they lie flat
 * again; two numbers so a map held near the line does not flicker. MapLibre tilts to 60. */
export const TILT_ON = 10;
export const TILT_OFF = 5;
/** The 3D button tilts to this. */
export const TILT_3D = 60;

/** '3d' or 'flat' for a pitch, given what is shown now. */
export function chipView(pitch, now = 'flat') {
	if (pitch >= TILT_ON) return '3d';
	if (pitch <= TILT_OFF) return 'flat';
	return now;
}

const COS_NYC = Math.cos((40.7 * Math.PI) / 180);

/** Meters per screen pixel at a zoom, in NYC: MapLibre's world is 512 px wide at zoom 0. */
export function metersPerPixel(zoom) {
	return (40075016.686 * COS_NYC) / (512 * 2 ** zoom);
}

/** Disc sizes in screen pixels at the zoom they are built for (Crash Mapper's: 10 px across, 2 px
 * thick, 1.5 px gap, so a full column is 42 px tall), turned into meters. Rebuilt when the zoom
 * moves by DISC_REBUILD_ZOOM. */
export const DISC_RADIUS_PX = 5;
export const DISC_HEIGHT_PX = 2;
export const DISC_GAP_PX = 1.5;
export const DISC_SIDES = 16;
export const DISC_REBUILD_ZOOM = 0.5;

/** {r, h, gap, step} in meters for discs built at `zoom`. */
export function discSize(zoom) {
	const m = metersPerPixel(zoom);
	return { r: DISC_RADIUS_PX * m, h: DISC_HEIGHT_PX * m, gap: DISC_GAP_PX * m, step: (DISC_HEIGHT_PX + DISC_GAP_PX) * m };
}

/** A closed ring of `sides` points, radius `r` meters around [lon, lat]. */
export function discRing(lon, lat, r, sides = DISC_SIDES) {
	const dLat = r / 111320;
	const dLon = dLat / Math.cos((lat * Math.PI) / 180);
	const ring = [];
	for (let j = 0; j < sides; j++) {
		const a = (2 * Math.PI * j) / sides;
		ring.push([lon + dLon * Math.cos(a), lat + dLat * Math.sin(a)]);
	}
	ring.push(ring[0]);
	return ring;
}

const round2 = (v) => Math.round(v * 100) / 100;

/** Height in meters of the total above a full column: just over its top disc. */
export const columnTop = (zoom, cap = STACK_CAP) => round2(cap * discSize(zoom).step + 8 * metersPerPixel(zoom));

/**
 * The color a disc face is drawn in, as MapLibre's fill-extrusion shader computes it with the
 * default light (Crash Mapper's port of fill_extrusion.vertex.glsl, maplibre-gl 6.19). `dot` is
 * how squarely the face meets the light: a disc's top 0.996, a side between 0 and 0.575. Used by
 * the tests to check each face against the basemap.
 */
export function shade(hex, dot, intensity = 0.5) {
	const c = hex.match(/\w\w/g).map((x) => parseInt(x, 16) / 255);
	const value = c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
	const lo = 1 - intensity, hi = Math.max(1 - value + intensity, 1);
	const d = lo + (hi - lo) * dot;
	return '#' + c.map((x) => Math.round(Math.min(1, Math.max(0, (x + 0.03) * d)) * 255).toString(16).padStart(2, '0')).join('');
}

// ---- which way to draw

/** @returns {'grid' | 'stacks' | 'dense'} `chips` and `points` are null when not counted (zoomed
 * out). Flat stacks are limited by chips (CHIP_LIMIT), 3D columns by points (COLUMN_POINT_LIMIT),
 * since a column is a few polygons however tall it is. */
export function chooseMode({ zoom, areaPicked, chips, points = null, view = 'flat' }) {
	if (zoom < (areaPicked ? AREA_CHIP_ZOOM : CHIP_ZOOM)) return 'grid';
	if (view === '3d') return points != null && points <= COLUMN_POINT_LIMIT ? 'stacks' : 'dense';
	return chips != null && chips <= CHIP_LIMIT ? 'stacks' : 'dense';
}

export const needsChipCount = (zoom, areaPicked) => zoom >= (areaPicked ? AREA_CHIP_ZOOM : CHIP_ZOOM);

// ---- SQL

/** How many points, and how many chips they would make, in a box. */
export function chipCountSQL(p, box, cap = STACK_CAP) {
	return `SELECT CAST(COUNT(*) AS DOUBLE) AS points, CAST(COALESCE(sum(LEAST(t, ${cap})), 0) AS DOUBLE) AS chips
    FROM (SELECT COUNT(*) AS t FROM ${T} WHERE ${where(p)} AND has_geom ${bboxWhere(box)} GROUP BY lat5, lon5)`;
}

/** One row per point in a box: its total `n` and its count for each category (columns named by code). */
export function stackPointsSQL(p, box) {
	const per = CATEGORIES.map((c) => `CAST(COUNT(*) FILTER (WHERE veh_category = '${c}') AS DOUBLE) AS "${c}"`).join(', ');
	return `SELECT lat5, lon5, lat5 / 1e5 AS lat, lon5 / 1e5 AS lon, CAST(COUNT(*) AS DOUBLE) AS n, ${per}
    FROM ${T} WHERE ${where(p)} AND has_geom ${bboxWhere(box)} GROUP BY lat5, lon5`;
}

// ---- chips

/**
 * The categories of a stack's chips, bottom first, in CATEGORIES order. Up to the cap there is one
 * chip per summons. Past it, the cap's chips are shared out in proportion (largest remainder), so a
 * full stack shows the point's mix; a category with any summonses keeps at least one chip while
 * the cap allows.
 * @param {Record<string, number>} row counts by category code
 */
export function mixChips(row, cap = STACK_CAP) {
	const counts = CATEGORIES.map((c) => Math.max(0, +row[c] || 0));
	const n = counts.reduce((a, b) => a + b, 0);
	if (!n) return [];
	let take;
	if (n <= cap) take = counts;
	else {
		const present = counts.filter((k) => k > 0).length;
		const floor1 = present <= cap;
		const shares = counts.map((k) => (k * cap) / n);
		take = shares.map((s, i) => (counts[i] && floor1 ? Math.max(1, Math.floor(s)) : Math.floor(s)));
		let left = cap - take.reduce((a, b) => a + b, 0);
		// too many after the one-chip floor: take back from the biggest
		while (left < 0) {
			const i = take.indexOf(Math.max(...take));
			take[i]--; left++;
		}
		const order = shares.map((s, i) => [s - Math.floor(s), i]).filter(([, i]) => counts[i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
		for (let j = 0; left > 0 && order.length; j = (j + 1) % order.length, left--) take[order[j][1]]++;
	}
	const out = [];
	CATEGORIES.forEach((c, i) => { for (let j = 0; j < take[i]; j++) out.push(c); });
	return out;
}

const point = (lon, lat, properties) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties });

/** Flat stacks: one feature per chip with its level `i` (0 = bottom), category `c`, the point's
 * total `n` and the row's place `k` in `rows` (a tap finds the point by `k`). */
export function stackChips(rows, cap = STACK_CAP) {
	const features = [];
	rows.forEach((r, k) => mixChips(r, cap).forEach((c, i) => features.push(point(r.lon, r.lat, { i, c, n: r.n, k }))));
	return { type: 'FeatureCollection', features };
}

/** 3D stacks: one disc polygon per chip, base `b` and top `h` in meters. */
export function stackDiscs(rows, zoom, cap = STACK_CAP) {
	const { r, h, step } = discSize(zoom);
	const features = [];
	rows.forEach((row, k) => {
		const ring = discRing(row.lon, row.lat, r);
		mixChips(row, cap).forEach((c, i) => {
			const b = i * step;
			features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] },
				properties: { i, c, n: row.n, k, b: round2(b), h: round2(b + h) } });
		});
	});
	return { type: 'FeatureCollection', features };
}

/** One feature per point, for the total above a pile: `top` is the label's height in meters on a
 * tilted map (stackColumns), `s` its placement order (biggest first, so when two totals would
 * collide the bigger one shows). */
export function pointFeatures(rows, tops = null) {
	const features = rows.map((r, k) => point(r.lon, r.lat, { n: r.n, k, s: -r.n, top: tops ? tops[k] : 0 }));
	features.sort((a, b) => b.properties.n - a.properties.n);
	return { type: 'FeatureCollection', features };
}

// ---- 3D columns as tall as the data (Noel, 2026-12-04, round 2)

/** The tallest column in view is at most this many screen pixels, at the zoom it was built for. */
export const MAX_COLUMN_PX = 300;

/** Meters of column per summons at `zoom`: one disc and gap (as the flat chips) while the tallest
 * pile `maxN` fits in MAX_COLUMN_PX, less when it does not, so every column stays in proportion. */
export function unitHeight(zoom, maxN) {
	const { step } = discSize(zoom);
	const cap = MAX_COLUMN_PX * metersPerPixel(zoom);
	return maxN > 0 ? Math.min(step, cap / maxN) : step;
}

/**
 * Tilted map: one column per point, its height in proportion to its count. A pile of up to
 * STACK_CAP is that many discs with gaps (one per summons, as before); a bigger pile is one solid
 * segment per vehicle type, stacked in CATEGORIES order, base and top from the running count. So a
 * column is a few polygons however many summonses it holds. Returns the features, the meters per
 * summons, and each row's label height (`tops`, meters).
 */
export function stackColumns(rows, zoom, cap = STACK_CAP, rim = RIM_3D) {
	const maxN = rows.reduce((m, r) => Math.max(m, r.n), 0);
	const unit = unitHeight(zoom, maxN);
	const { r: radius } = discSize(zoom);
	const thick = unit * (DISC_HEIGHT_PX / (DISC_HEIGHT_PX + DISC_GAP_PX));
	const mpp = metersPerPixel(zoom);
	const label = 8 * mpp;
	const features = [], tops = [];
	rows.forEach((row, k) => {
		const ring = discRing(row.lon, row.lat, radius);
		const hole = rim ? [...ring].reverse() : null;
		const outer = rim ? discRing(row.lon, row.lat, radius + rim.out * mpp) : null;
		const poly = (props) => {
			features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: { n: row.n, k, ...props } });
			// the rim: a ring just outside the disc, over its top edge
			if (rim) features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [outer, hole] },
				properties: { n: row.n, k, rim: 1, i: props.i, b: round2(Math.max(props.b, props.h - rim.thick * mpp)), h: props.h } });
		};
		if (row.n <= cap) {
			mixChips(row, cap).forEach((c, i) => poly({ i, c, b: round2(i * unit), h: round2(i * unit + thick) }));
		} else {
			let at = 0;
			CATEGORIES.forEach((c, i) => {
				const n = Math.max(0, +row[c] || 0);
				if (!n) return;
				poly({ i, c, b: round2(at * unit), h: round2((at + n) * unit) });
				at += n;
			});
		}
		tops.push(round2(row.n * unit + label));
	});
	return { fc: { type: 'FeatureCollection', features }, unit, tops };
}

/** A bold font the basemap's glyph server has: NYC OTI's style uses Source Sans Pro, OpenFreeMap's
 * Noto Sans (both read from the live styles' symbol layers, 2026-12-04). */
export const labelFont = (kind) => (kind === 'city' ? ['Source Sans Pro Bold'] : ['Noto Sans Bold']);

/** The line under the map for what is drawn. */
export function drawNote(mode, view, shown = 0) {
	if (mode === 'grid') return 'Circles add up the summonses nearby. Zoom in to see one chip per summons.';
	if (mode === 'dense') return `Too many summonses to pile up here (${shown.toLocaleString('en-US')} NYPD points in view), so circles add them up. Zoom in more, or pick fewer months.`;
	const base = `Each chip is one summons, piled at its NYPD point (a block or corner, not the exact spot) and colored by vehicle type; a pile stops at ${STACK_CAP} with the total above, its colors in proportion.`;
	if (view === '3d') return `Each column is one NYPD point; its height is its number of summonses (scaled to the tallest in view), colored by vehicle type, with the total on top. Turn and tilt with a right-click drag (or Ctrl and drag), Shift and the arrow keys, or two fingers; press 2D to lay the piles flat.`;
	return `${base} Press 3D, or tilt the map, to stand them up.`;
}
