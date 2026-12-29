// NYPD station houses on the map (#8). What a card says is in ../stations.js. No filter applies to them.
import * as SH from '../stations.js';
import { EMPTY, MARKER, addMarker, addSources, near, setData } from './common.js';

/** @param {import('maplibre-gl').Map} map */
export function stationsLayer(map) {
	let houses = /** @type {any} */ (EMPTY);
	return {
		layers: ['sh-houses'],
		/** Over the chips, columns and area line, under the context markers: a death's ring next to a house stays whole. @param {string} [before] */
		async add(before) { // small when the whole city shows: they are on at the start (#56)
			await addMarker(map, SH.IMAGE, SH.shieldSVG());
			addSources(map, ['sh-houses']);
			map.addLayer({ id: 'sh-houses', type: 'symbol', source: 'sh-houses', layout: { ...MARKER, 'icon-image': SH.IMAGE, 'icon-size': ['interpolate', ['linear'], ['zoom'], 9.5, 0.5, 12.5, 0.9] } }, before);
		},
		/** Draw every house. @returns how many, for the legend */
		update(all) {
			houses = all;
			const v = SH.visible(all);
			setData(map, 'sh-houses', v);
			return v.features.length;
		},
		remove() {
			setData(map, 'sh-houses', EMPTY);
			return 0;
		},
		/** @param {any} e */
		tap(e) {
			const x = houses.features[near(map, e.point, 10, ['sh-houses'])[0]?.properties.k];
			return x ? { html: SH.popup(x.properties), at: x.geometry.coordinates, width: '260px' } : null;
		}
	};
}
