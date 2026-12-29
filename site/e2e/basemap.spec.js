// When the City's street map fails, the backup takes over and everything of ours stays on the map.
import { test, expect } from '@playwright/test';
import { CITY_SERVICE_URL, FALLBACK_STYLE_URL } from '../src/lib/basemap.js';
import { emptyBasemap, openMap, standIns } from './helpers.js';

const backup = { version: 8, sources: {}, glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf', layers: [{ id: 'backup-ground', type: 'background', paint: { 'background-color': '#eee' } }] };
test.beforeEach(async ({ page, isMobile }) => {
	test.skip(isMobile, 'the same code runs on a phone');
	await emptyBasemap(page);
	await standIns(page, /context/);
	await page.route('https://tiles.openfreemap.org/**', (route) => (route.request().url() === FALLBACK_STYLE_URL ? route.fulfill({ json: backup }) : route.fulfill({ body: '' })));
});
const layers = (page) => page.evaluate(() => (window.__bikestat_map.getStyle()?.layers ?? []).map((l) => l.id));
const drawn = (page, layer) => page.evaluate((id) => window.__bikestat_map.queryRenderedFeatures({ layers: [id] }).length, layer);

test('it does not answer at the start: the backup, and it says so', async ({ page }) => {
	await page.route(`${CITY_SERVICE_URL}/resources/styles/root.json`, (route) => route.abort());
	await openMap(page);
	await expect(page.locator('#map-tips')).toContainText('The City street map did not load, so a backup map is shown.');
	await expect.poll(async () => (await layers(page))[0]).toBe('backup-ground'); // it says so before it is drawn
	await expect.poll(() => drawn(page, 'summons')).toBeGreaterThan(10);
});

test('it stops halfway: the backup, with our layers in the same order and the markers still there', async ({ page }) => {
	const house = { type: 'Feature', properties: { precinct: '1', name: 'Test', address: '1 Test Street' }, geometry: { type: 'Point', coordinates: [-73.99, 40.75] } };
	await page.route('**/data/context/station_houses.geojson', (route) => route.fulfill({ json: { type: 'FeatureCollection', features: [house] } }));
	await openMap(page, '/#/?sh=1&lat=40.75&lng=-73.99&zoom=15');
	await expect.poll(() => drawn(page, 'sh-houses')).toBe(1);
	const ours = (ids) => ids.slice(ids.indexOf('area-dim'));
	const before = ours(await layers(page));
	await page.route(/arcgis\.com.*\.pbf$/, (route) => route.abort());
	await page.evaluate(() => window.__bikestat_map.jumpTo({ center: [-73.95, 40.7] }));
	await expect(page.locator('#map-tips')).toContainText('Street map unavailable; using a backup map.');
	await expect.poll(async () => (await layers(page))[0]).toBe('backup-ground');
	expect(await layers(page)).toEqual(['backup-ground', ...before]);
	await page.evaluate(() => window.__bikestat_map.jumpTo({ center: [-73.99, 40.75] }));
	await expect.poll(() => drawn(page, 'sh-houses')).toBe(1);
	await expect.poll(() => drawn(page, 'chip-0')).toBeGreaterThan(10);
	await page.getByRole('button', { name: /^3D/ }).click();
	await expect.poll(() => drawn(page, 'discs-marked')).toBeGreaterThan(0); // the Mopeds' dotted pattern is an image too
	expect(await page.evaluate(() => window.__bikestat_map.hasImage('chip-dots'))).toBe(true);
	expect(await page.evaluate(() => window.__bikestat_map.getLayoutProperty('chip-label', 'text-font'))).toEqual(['Noto Sans Bold']);
	await expect(page.locator('.maplibregl-ctrl-attrib-inner')).not.toContainText('NYC OTI');
});

test('it stops before the map is ready: none of the City’s layers are left over', async ({ page }) => {
	await page.route(/arcgis\.com.*\/tile\/(?!0\/0\/0)/, (route) => route.abort()); // the first check passes, every other tile fails
	await openMap(page);
	await expect(page.locator('#map-tips')).toContainText('Street map unavailable; using a backup map.');
	await expect.poll(async () => (await layers(page)).slice(0, 2)).toEqual(['backup-ground', 'area-dim']);
	await expect.poll(() => drawn(page, 'summons')).toBeGreaterThan(10);
});

const NONE = 'No street map loaded, so there are no streets under the summonses and bike routes.';

test('neither answers: our layers without streets, it says so, and "Try again" gets the streets', async ({ page }) => {
	let down = true;
	await page.route(/arcgis\.com|openfreemap\.org/, (route) => (down ? route.abort() : route.fallback()));
	await openMap(page, '/#/?lat=40.75&lng=-73.99&zoom=13.5');
	await expect(page.locator('#map-tips')).toContainText(NONE);
	await expect(page.locator('#map-tips')).not.toContainText('backup');
	await expect.poll(() => drawn(page, 'chip-0')).toBeGreaterThan(10);
	await expect.poll(() => drawn(page, 'chip-label')).toBeGreaterThan(0); // the letters come from this device then
	const said = page.getByRole('alert');
	await expect(said).toHaveText('The street map could not load (no answer). Try again');
	down = false;
	await said.getByRole('button').click();
	await expect(said).toHaveCount(0);
	await expect(page.locator('#map-tips')).not.toContainText('No street map');
	await expect.poll(async () => (await layers(page)).length).toBeGreaterThan(60); // the City's own
	await expect.poll(() => drawn(page, 'chip-0')).toBeGreaterThan(10);
	await expect(page).toHaveURL(/lat=40.75000&lng=-73.99000&zoom=13.5/);
	await expect(page.locator('.maplibregl-canvas')).toHaveCount(1);
});

test('"Try again" pressed again and again while the street map is slow: one map', async ({ page }) => {
	let down = true, go;
	const held = new Promise((r) => { go = r; });
	await page.route(/arcgis\.com|openfreemap\.org/, async (route) => { if (down) return route.abort(); await held; return route.fallback(); });
	await openMap(page, '/#/?lat=40.75&lng=-73.99&zoom=13.5');
	const again = page.getByRole('alert').getByRole('button');
	await expect(again).toHaveText('Try again');
	down = false;
	await again.click();
	await expect(again).toHaveText('Trying…');
	await again.evaluate((b) => { b.click(); b.click(); });
	await page.waitForTimeout(300);
	go();
	await expect(page.getByRole('alert')).toHaveCount(0);
	await expect.poll(() => drawn(page, 'chip-0')).toBeGreaterThan(10);
	await expect(page.locator('.maplibregl-canvas')).toHaveCount(1);
	await expect(page.locator('.maplibregl-control-container')).toHaveCount(1);
});

test('the City’s stops halfway and the backup does not answer: our layers stay, and it says so', async ({ page }) => {
	await openMap(page);
	await page.route(/arcgis\.com.*\.pbf$|openfreemap\.org/, (route) => route.abort());
	await page.evaluate(() => window.__bikestat_map.jumpTo({ center: [-73.95, 40.7], zoom: 11.6 }));
	await expect(page.locator('#map-tips')).toContainText(NONE);
	await expect(page.getByRole('alert')).toContainText('The street map could not load');
	await expect.poll(async () => (await layers(page)).slice(0, 2)).toEqual(['plain-ground', 'area-dim']);
	await expect.poll(() => drawn(page, 'summons')).toBeGreaterThan(10);
});

test('the backup’s style comes but none of its tiles: it does not say a backup map is shown', async ({ page }) => {
	const streets = { ...backup, sources: { streets: { type: 'vector', tiles: ['https://tiles.openfreemap.org/t/{z}/{x}/{y}.pbf'] } }, layers: [...backup.layers, { id: 'streets', type: 'line', source: 'streets', 'source-layer': 'streets' }] };
	await page.route(/arcgis\.com/, (route) => route.abort());
	await page.route('https://tiles.openfreemap.org/**', (route) => (route.request().url() === FALLBACK_STYLE_URL ? route.fulfill({ json: streets }) : route.abort()));
	await openMap(page);
	await expect(page.locator('#map-tips')).toContainText(NONE);
	await expect(page.getByRole('alert')).toContainText('The street map could not load');
	await expect.poll(() => drawn(page, 'summons')).toBeGreaterThan(10);
});
