// NYC DOT's bike routes, colored by facility class, with a wide light line under a greenway. The retired routes are
// their own layer, off until someone asks. The lines and the words on the cards are two files (data/routes.js).
import { FACILITY } from '../labels.js';
import { EMPTY, addSources, esc, near, setData } from './common.js';

const LAYERS = [...Object.keys(FACILITY).map((k) => `routes-${k}`), 'routes-retired'];

/** The card for one route. @param {any} p its words */
export function routeCard(p) {
	const cls = FACILITY[p.facilitycl]?.name ?? p.facilitycl ?? '';
	const dirs = [p.ft_facilit, p.tf_facilit].filter(Boolean);
	return `<div class="pop"><h4>${esc(p.street ?? 'Bike route')}</h4>
		${p.fromstreet || p.tostreet ? `<p class="muted">${esc(p.fromstreet)} to ${esc(p.tostreet)}</p>` : ''}
		<p>Class ${esc(p.facilitycl)}: ${esc(cls)}${dirs.length ? `<br>Facility: ${esc([...new Set(dirs)].join(' / '))}` : ''}
		${p.grnwy ? `<br>Greenway${p.gwsystem ? `: ${esc(p.gwsystem)}` : ''}` : ''}
		${p.instdate ? `<br>Installed or changed: ${esc(String(p.instdate).slice(0, 10))}` : ''}
		${p.ret_date ? `<br>Retired: ${esc(String(p.ret_date).slice(0, 10))}` : ''}</p>
		<p class="muted">NYC DOT bike routes (mzxg-pwib)</p></div>`;
}

/** @param {import('maplibre-gl').Map} map @param {(kind: 'current' | 'retired') => Promise<(i: number) => any>} words files.routeWords */
export function routesLayer(map, words) {
	return {
		/** @param {string} [before] */
		add(before) {
			addSources(map, ['routes', 'routes-retired-data']);
			map.addLayer({ id: 'routes-retired', type: 'line', source: 'routes-retired-data', paint: { 'line-color': '#8a8a8a', 'line-width': 1.4, 'line-dasharray': [1, 1.5] } }, before);
			map.addLayer({ id: 'routes-greenway', type: 'line', source: 'routes', filter: ['==', ['get', 'grnwy'], 'Greenway'],
				layout: { 'line-cap': 'round', 'line-join': 'round' },
				paint: { 'line-color': '#9fd8b0', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4, 16, 10], 'line-opacity': 0.75 } }, before);
			for (const [k, s] of Object.entries(FACILITY))
				map.addLayer({ id: `routes-${k}`, type: 'line', source: 'routes', filter: ['==', ['get', 'facilitycl'], k], layout: { 'line-join': 'round' },
					paint: { 'line-color': s.color, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, s.width * 0.6, 16, s.width * 1.6], ...(s.dash && { 'line-dasharray': s.dash }) } }, before);
		},
		/** @param {'current' | 'retired'} kind @param {any} lines files.routeLines */
		update: (kind, lines) => setData(map, kind === 'current' ? 'routes' : 'routes-retired-data', lines),
		/** @param {'current' | 'retired'} kind */
		remove: (kind) => setData(map, kind === 'current' ? 'routes' : 'routes-retired-data', EMPTY),
		/** Fails when the words cannot load. @param {any} e @param {number} reach how far off a finger may be */
		async tap(e, reach) {
			const [hit] = near(map, e.point, reach, LAYERS);
			if (!hit) return null;
			const more = await words(hit.layer.id === 'routes-retired' ? 'retired' : 'current');
			return { html: routeCard({ ...hit.properties, ...more(hit.properties.i) }), at: e.lngLat, width: '260px' };
		}
	};
}
