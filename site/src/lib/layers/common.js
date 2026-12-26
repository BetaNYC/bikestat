// What the map's layers share. Each layer module gives one object with the same few functions:
//   add()        put its sources and layers on the map, empty. The order of the add() calls is the order on the map.
//   update(...)  draw what should show now
//   remove()     draw nothing
//   tap(e)       the card for a tap there, { html, at, width }, or null. Only on layers that open a card.
export const EMPTY = { type: 'FeatureCollection', features: [] };

/** Give a source on the map new data. @param {import('maplibre-gl').Map} map @param {string} id @param {any} fc */
export const setData = (map, id, fc) => /** @type {any} */ (map.getSource(id)).setData(fc);

/** Add empty sources. @param {import('maplibre-gl').Map} map @param {string[]} ids */
export const addSources = (map, ids) => ids.forEach((id) => map.addSource(id, { type: 'geojson', data: /** @type {any} */ (EMPTY) }));

/** What is drawn within `reach` pixels of a tap, the top one first. @param {import('maplibre-gl').Map} map @param {{x: number, y: number}} point @param {number} reach @param {string[]} layers @returns {any[]} */
export const near = (map, { x, y }, reach, layers) => map.queryRenderedFeatures([[x - reach, y - reach], [x + reach, y + reach]], { layers });

/** Text made safe to put in a card. @param {any} v */
export const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);

/** Our images by name. The backup street map drops images added by hand, so MapLibre asks for them again (keepImages). @type {Map<string, any>} */
const images = new Map();
/** Add an image drawn at twice its size. @param {import('maplibre-gl').Map} map @param {string} id @param {any} image */
export function addImage(map, id, image) {
	images.set(id, image);
	if (!map.hasImage(id)) map.addImage(id, image, { pixelRatio: 2 });
}
/** Give our images back whenever the map misses one. @param {import('maplibre-gl').Map} map */
export const keepImages = (map) => map.setMissingStyleImageResolver(async (id) => { if (images.has(id)) addImage(map, id, images.get(id)); });

/** Add a marker drawn as SVG. @param {import('maplibre-gl').Map} map @param {string} id @param {string} svg */
export async function addMarker(map, id, svg) {
	const img = new Image();
	img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
	await img.decode();
	addImage(map, id, img);
}
/** A marker layer's layout: drawn in screen space, always on top, the same size flat or tilted, and every one shows. */
export const MARKER = /** @type {const} */ ({ 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-pitch-alignment': 'viewport' });
