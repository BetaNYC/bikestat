// The district lines, dark with a white edge so they read among the dots, columns and bike routes (#56), and the picked area: everything outside it dimmed, a heavier line around it.
import { boxOf } from '../../../../map-core/shapes.js';
import { EMPTY, addSources, setData } from './common.js';

const PICKED = ['area-halo', 'area-selected'];
const is = (id) => /** @type {any} */ (['==', ['get', 'identifier'], id || '__none__']);
const polygons = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);
/** The corners of an area's outer rings. */
const outline = (g) => polygons(g).flatMap((p) => p[0]);

/** A sheet over the map with the area cut out of it. A hole winds the other way from the sheet, which is how
 * MapLibre tells it from a second polygon. */
export function dimOutside(g) {
	const area = (r) => r.reduce((a, [x, y], i) => { const [u, v] = r[(i + 1) % r.length]; return a + (x * v - u * y); }, 0);
	const sheet = [[-75.5, 39.8], [-72.4, 39.8], [-72.4, 41.6], [-75.5, 41.6], [-75.5, 39.8]];
	const holes = polygons(g).map((p) => (Math.sign(area(p[0])) === Math.sign(area(sheet)) ? [...p[0]].reverse() : p[0]));
	return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [sheet, ...holes] } }] };
}

/** @param {import('maplibre-gl').Map} map */
export function areaLayer(map) {
	let lines = /** @type {any} */ (EMPTY);
	const layer = {
		/** The dim goes under everything of ours, the lines over it. Call it first, and put the bike routes before
		 * 'area-fill' and the summonses before 'area-edge'. */
		add() {
			addSources(map, ['area-dim', 'area']);
			map.addLayer({ id: 'area-dim', type: 'fill', source: 'area-dim', paint: { 'fill-color': '#1b1b1b', 'fill-opacity': 0.12 } });
			map.addLayer({ id: 'area-fill', type: 'fill', source: 'area', paint: { 'fill-color': '#000', 'fill-opacity': 0.02 } });
			// the lines read on the map, the dim and the columns: they are drawn after them, so a column never hides one
			const width = (far, near) => /** @type {any} */ (['interpolate', ['linear'], ['zoom'], 10, far, 12.5, near]); // thin when the whole city shows
			map.addLayer({ id: 'area-edge', type: 'line', source: 'area', layout: { 'line-join': 'round' }, paint: { 'line-color': '#fff', 'line-width': width(2.5, 5.5), 'line-opacity': 0.9 } });
			map.addLayer({ id: 'area-line', type: 'line', source: 'area', layout: { 'line-join': 'round' }, paint: { 'line-color': '#111', 'line-width': width(1, 2.25) } });
			map.addLayer({ id: 'area-halo', type: 'line', source: 'area', filter: is(''), layout: { 'line-join': 'round' }, paint: { 'line-color': '#fff', 'line-width': 9, 'line-opacity': 0.9 } });
			map.addLayer({ id: 'area-selected', type: 'line', source: 'area', filter: is(''), layout: { 'line-join': 'round' }, paint: { 'line-color': '#111', 'line-width': 4 } });
		},
		/** Draw one kind of area, with one of them picked or none. @param {any} fc @param {string} id @returns {any} the picked area's shape, or null */
		update(fc, id) {
			if (fc !== lines) setData(map, 'area', (lines = fc));
			for (const l of PICKED) map.setFilter(l, is(id));
			const shape = (id && fc.features.find((x) => String(x.properties.identifier) === id)?.geometry) || null;
			setData(map, 'area-dim', shape ? dimOutside(shape) : EMPTY);
			return shape;
		},
		remove: () => layer.update(EMPTY, ''),
		/** The area under a tap, or ''. @param {any} e */
		at: (e) => String(map.queryRenderedFeatures(e.point, { layers: ['area-fill'] })[0]?.properties.identifier ?? ''),
		fit: (g, padding) => fit(map, g, padding)
	};
	return layer;
}

/**
 * Fly to an area, keeping the map's tilt and turn. MapLibre's cameraForBounds fits the area as if the map were flat
 * (it takes `bearing` but not `pitch`; see maplibre-gl 6.21 cameraForBoxAndBearing), and on a tilted map the near
 * side then spills off the screen. So on a tilted map the fit is checked with map.project at the target camera
 * (jumped to and back in the same task, so nothing is drawn and the moves are marked `probe`) and corrected.
 */
function fit(map, g, padding) {
	const pitch = map.getPitch(), bearing = map.getBearing();
	const MAX = 16;
	let cam = map.cameraForBounds(boxOf(polygons(g).flat(2)), { padding, bearing, maxZoom: MAX });
	if (!cam) return;
	if (pitch > 1) {
		const start = { center: map.getCenter(), zoom: map.getZoom(), bearing, pitch };
		const pts = outline(g);
		const { clientWidth: w, clientHeight: h } = map.getCanvas();
		const aw = w - padding.left - padding.right, ah = h - padding.top - padding.bottom;
		const ax = padding.left + aw / 2, ay = padding.top + ah / 2;
		for (let i = 0; i < 4; i++) {
			map.jumpTo({ ...cam, pitch }, { probe: true });
			const [[x0, y0], [x1, y1]] = boxOf(pts.map((q) => { const { x, y } = map.project(q); return [x, y]; }));
			const k = Math.min(aw / (x1 - x0), ah / (y1 - y0));
			const dx = (x0 + x1) / 2 - ax, dy = (y0 + y1) / 2 - ay;
			cam = { center: map.unproject([w / 2 + dx, h / 2 + dy]), zoom: Math.min(cam.zoom + Math.log2(k), MAX), bearing };
			if (Math.abs(Math.log2(k)) < 0.02 && Math.abs(dx) < 2 && Math.abs(dy) < 2) break;
		}
		map.jumpTo(start, { probe: true });
	}
	map.easeTo({ ...cam, pitch, bearing, duration: 600 });
}
