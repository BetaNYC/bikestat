// The bike routes. The lines (packed/routes-*.bin) come first, so the map can draw. The words on their cards
// (packed/route-words-*.bin) come after, in the same order. Written by pipeline/pack_routes.py.
import { unpack } from '../../../../map-core/packed.js';

/** The value a field has in route `i`: 0 is none. */
const value = (list, column, i) => (column[i] ? list[column[i] - 1] : undefined);

/** The lines as GeoJSON. Each has `facilitycl`, `grnwy` if it is a greenway, and `i`, its place in the words. @param {Uint8Array} bytes */
export function readLines(bytes) {
	const { meta, columns: { parts, points, x0, y0, dx, dy, facilitycl, grnwy } } = unpack(bytes);
	let part = 0, step = 0;
	const line = () => {
		let x = x0[part], y = y0[part];
		const out = [[x / 1e5, y / 1e5]];
		for (let k = points[part++]; k > 1; k--, step++) out.push([(x += dx[step]) / 1e5, (y += dy[step]) / 1e5]);
		return out;
	};
	const features = Array.from(parts, (many, i) => {
		const way = value(meta.grnwy, grnwy, i);
		return {
			type: 'Feature',
			properties: { i, facilitycl: value(meta.facilitycl, facilitycl, i), ...(way && { grnwy: way }) },
			geometry: many ? { type: 'MultiLineString', coordinates: Array.from({ length: many - 1 }, line) } : { type: 'LineString', coordinates: line() }
		};
	});
	return { type: 'FeatureCollection', features };
}

/** A function that gives the words of route `i`. @param {Uint8Array} bytes @returns {(i: number) => Record<string, string>} */
export function readWords(bytes) {
	const { meta, columns } = unpack(bytes);
	return (i) => Object.fromEntries(Object.keys(meta).map((k) => [k, value(meta[k], columns[k], i)]).filter(([, v]) => v !== undefined));
}
