// The map itself: the street map under it, the buttons on it, and the order of the layers.
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './map.css';
// MapLibre 6 runs its worker as a separate module (same fix as Crash Mapper and SLAM v2).
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { basemapSwitcher, carryOverlays, chooseBackup } from './basemap.js';
import { TILT_3D, TILT_OFF, labelFont } from './chips.js';
import { keepImages } from './layers/common.js';
import { areaLayer } from './layers/area.js';
import { contextLayer } from './layers/context.js';
import { routesLayer } from './layers/routes.js';
import { stationsLayer } from './layers/stations.js';
import { TOTALS, summonsesLayer } from './layers/summonses.js';

maplibregl.setWorkerUrl(workerUrl);

/** The 3D button, under the zoom buttons (a MapLibre control). */
class TiltControl {
	onAdd(map) {
		this.el = document.createElement('div');
		this.el.className = 'maplibregl-ctrl maplibregl-ctrl-group';
		this.btn = document.createElement('button');
		this.btn.type = 'button';
		this.btn.className = 'tilt-btn';
		const on = () => map.getPitch() > TILT_OFF;
		this.btn.onclick = () => map.easeTo(on() ? { pitch: 0, bearing: 0, duration: 600 } : { pitch: TILT_3D, duration: 600 });
		this.el.append(this.btn);
		this.set(on());
		map.on('pitch', (e) => { if (!e.probe && on() !== this.on) this.set(on()); });
		return this.el;
	}
	/** @param {boolean} on */
	set(on) {
		this.on = on;
		this.btn.textContent = on ? '2D' : '3D';
		this.btn.title = on ? 'Back to a flat map' : 'Tilt the map to see the piles in 3D';
		this.btn.setAttribute('aria-label', `${this.btn.textContent}: ${this.btn.title}`);
		this.btn.classList.toggle('on', on);
	}
	onRemove() { this.el.remove(); }
}

/**
 * Put a map on the page.
 * @param {HTMLElement} container @param {{kind: 'city' | 'fallback' | 'none', style: any}} base chooseBasemap(), or chooseBackup()
 * @param {any} view where to look: the link's, or null @param {{phone: boolean, onswitch: (kind: 'switched' | 'none') => void}} o onswitch: the backup street map took over, or there is none
 */
export function makeMap(container, base, view, { phone, onswitch }) {
	const map = new maplibregl.Map({
		container, style: base.style, center: view?.center ?? [-73.94, 40.71], zoom: view?.zoom ?? (phone ? 9.6 : 10.4),
		pitch: view?.pitch ?? 0, bearing: view?.bearing ?? 0,
		attributionControl: { compact: true }, maxBounds: [[-74.6, 40.3], [-73.3, 41.1]]
	});
	// The compass shows the turn and tilt, and resets both when pressed.
	map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), 'top-right');
	map.addControl(new TiltControl(), 'top-right');
	/** The backup's style can come and its tiles not: then there is no street map either. @param {any} style */
	const watchBackup = (style) => {
		let done = false; // a tile came, or it was said
		const its = (e) => !done && e.sourceId && e.sourceId in style.sources;
		map.on('data', (e) => { if (/** @type {any} */ (e).tile && its(e)) done = true; });
		map.on('error', (e) => { if (its(e)) { done = true; onswitch('none'); } });
	};
	if (base.kind === 'fallback') watchBackup(base.style);
	const street = basemapSwitcher(base.kind, async () => {
		const backup = await chooseBackup();
		onswitch(backup.kind === 'none' ? 'none' : 'switched');
		watchBackup(backup.style);
		const carry = carryOverlays(Object.keys(base.style.sources ?? {})); // all but the City's own
		map.setStyle(backup.style, { diff: false, transformStyle: (prev, next) => {
			const out = carry(prev, next);
			for (const l of out.layers) if (TOTALS.includes(l.id)) l.layout = { ...l.layout, 'text-font': labelFont('fallback') };
			return out;
		} });
	});
	map.on('error', (e) => street.handle(e));
	keepImages(map);
	/** @type {any} */ (window).__bikestat_map = map; // for the browser tests
	return map;
}

/** Every layer, on the map in order and empty. @param {maplibregl.Map} map @param {'city' | 'fallback' | 'none'} street @param {{words: any, names: any}} o files.routeWords, meta.boundaries */
export async function addLayers(map, street, { words, names }) {
	const layers = { area: areaLayer(map), routes: routesLayer(map, words), summonses: summonsesLayer(map, { names }), context: contextLayer(map), stations: stationsLayer(map) };
	layers.area.add();
	layers.routes.add('area-fill');
	layers.summonses.add('area-line', labelFont(street));
	await layers.context.add();
	await layers.stations.add('ctx-places');
	for (const id of [...layers.summonses.layers, 'area-fill', ...layers.context.layers, ...layers.stations.layers]) {
		map.on('mouseenter', id, () => (map.getCanvas().style.cursor = 'pointer'));
		map.on('mouseleave', id, () => (map.getCanvas().style.cursor = ''));
	}
	/** @type {any} */ (window).__bikestat_draw = layers.summonses.seen; // for the browser tests
	return layers;
}

/** Open a card on the map. @param {maplibregl.Map} map @param {{html: string, at: any, width: string}} card @param {() => void} onclose */
export function openCard(map, { html, at, width }, onclose) {
	const p = new maplibregl.Popup({ maxWidth: width }).setLngLat(at).setHTML(html);
	p.on('close', onclose);
	return p.addTo(map);
}
