// Cyclist deaths and ghost bikes on the map (#4, #5). What they are, what a card says and which pairs belong together
// is in ../context.js. Drawn over the chips, the 3D columns and the area line. No filter applies to them.
import * as X from '../context.js';
import { EMPTY, MARKER, addMarker, addSources, near, setData } from './common.js';

const IMAGE = { deaths: 'ctx-death', ghosts: 'ctx-ghost' };
const SOURCES = ['ctx-links', 'ctx-places', 'ctx-deaths', 'ctx-ghosts'];
const LAYERS = ['ctx-deaths', 'ctx-ghosts', 'ctx-places'];
const NONE = { deaths: 0, ghosts: 0, links: 0 };

/** @param {import('maplibre-gl').Map} map */
export function contextLayer(map) {
	let deaths = /** @type {any} */ (EMPTY), ghosts = /** @type {any} */ (EMPTY);
	return {
		layers: LAYERS,
		async add() {
			await Promise.all(Object.entries(IMAGE).map(([kind, id]) => addMarker(map, id, X.markerSVG(kind))));
			addSources(map, SOURCES.slice(0, 3));
			map.addSource('ctx-ghosts', { type: 'geojson', data: /** @type {any} */ (EMPTY), attribution: X.OSM_ATTRIBUTION });
			// a linked pair reads as one place: a soft red circle around both markers
			map.addLayer({ id: 'ctx-places', type: 'circle', source: 'ctx-places',
				paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 9, 16, 22], 'circle-color': X.RED, 'circle-opacity': 0.14,
					'circle-stroke-color': X.LINK_COLOR, 'circle-stroke-width': 1.2, 'circle-stroke-opacity': 0.7, 'circle-pitch-alignment': 'viewport' } });
			map.addLayer({ id: 'ctx-links-casing', type: 'line', source: 'ctx-links', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#fff', 'line-width': 4, 'line-opacity': 0.9 } });
			map.addLayer({ id: 'ctx-links', type: 'line', source: 'ctx-links', layout: { 'line-cap': 'round' }, paint: { 'line-color': X.LINK_COLOR, 'line-width': 1.8, 'line-dasharray': [2, 1.5] } });
			// ghost bikes under the deaths: a pin stands above its point, so a death's ring next to it stays whole
			map.addLayer({ id: 'ctx-ghosts', type: 'symbol', source: 'ctx-ghosts', layout: { ...MARKER, 'icon-image': IMAGE.ghosts, 'icon-size': 0.9, 'icon-anchor': 'bottom' } });
			map.addLayer({ id: 'ctx-deaths', type: 'symbol', source: 'ctx-deaths', layout: { ...MARKER, 'icon-image': IMAGE.deaths, 'icon-size': 0.9 } });
		},
		/** Draw every located death and every ghost bike, and each linked pair as one place. @returns how many of each, for the legend */
		update(allDeaths, allGhosts) {
			[deaths, ghosts] = [allDeaths, allGhosts];
			const d = X.visible(deaths, 'deaths'), g = X.visible(ghosts, 'ghosts');
			const { lines, places } = X.linkedPlaces(deaths, ghosts, d, g);
			for (const [id, fc] of Object.entries({ 'ctx-deaths': d, 'ctx-ghosts': g, 'ctx-links': lines, 'ctx-places': places })) setData(map, id, fc);
			return { deaths: d.features.length, ghosts: g.features.length, links: lines.features.length };
		},
		remove() {
			for (const id of SOURCES) setData(map, id, EMPTY);
			return NONE;
		},
		/** The marker whose drawn middle is nearest the tap: a ghost bike's pin stands above its point. @param {any} e */
		tap(e) {
			const hit = near(map, e.point, 12, LAYERS)
				.map((h) => { const q = map.project(h.geometry.coordinates); return { h, d: Math.hypot(q.x - e.point.x, q.y + (h.layer.id === 'ctx-ghosts' ? -15 : 0) - e.point.y) }; })
				.filter((x) => x.d <= 14).sort((a, b) => a.d - b.d)[0]?.h;
			if (!hit) return null;
			const kind = hit.properties.kind;
			const x = (kind === 'deaths' ? deaths : ghosts).features[hit.properties.k];
			if (!x) return null;
			const p = x.properties;
			// a linked crash and ghost bike are one place: one card with both
			const death = kind === 'deaths' ? x : p.crash_link && deaths.features.find((c) => c.properties.collision_id === p.crash_link.crash);
			const ghost = kind === 'ghosts' ? x : p.ghost_link && ghosts.features.find((g) => X.ghostKey(g.properties) === p.ghost_link.ghost);
			const html = death?.properties.ghost_link && ghost ? X.pairPopup(death.properties, ghost.properties) : kind === 'deaths' ? X.deathPopup(p) : X.ghostPopup(p);
			return { html, at: x.geometry.coordinates, width: '280px' };
		}
	};
}
