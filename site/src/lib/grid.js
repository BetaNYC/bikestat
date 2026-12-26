// The grid drawn zoomed out: the size of a cell and of its circle, and the box to count in.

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

export function padBox([[w, s], [e, n]], f = 0.5) {
	const dx = (e - w) * f, dy = (n - s) * f;
	return [[w - dx, s - dy], [e + dx, n + dy]];
}

export const boxInside = (a, b) => a[0][0] >= b[0][0] && a[0][1] >= b[0][1] && a[1][0] <= b[1][0] && a[1][1] <= b[1][1];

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
