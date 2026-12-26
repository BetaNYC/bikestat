// When the City's street map fails, the backup takes over and everything of ours stays on the map.
import { test, expect } from '@playwright/test';
import { CITY_SERVICE_URL, FALLBACK_STYLE_URL } from '../src/lib/basemap.js';
import { emptyBasemap, openMap } from './helpers.js';

const backup = { version: 8, sources: {}, glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf', layers: [{ id: 'backup-ground', type: 'background', paint: { 'background-color': '#eee' } }] };
test.beforeEach(async ({ page, isMobile }) => {
	test.skip(isMobile, 'the same code runs on a phone');
	await emptyBasemap(page);
	await page.route('https://tiles.openfreemap.org/**', (route) => (route.request().url() === FALLBACK_STYLE_URL ? route.fulfill({ json: backup }) : route.fulfill({ body: '' })));
});
const layers = (page) => page.evaluate(() => (window.__bikestat_map.getStyle()?.layers ?? []).map((l) => l.id));
const drawn = (page, layer) => page.evaluate((id) => window.__bikestat_map.queryRenderedFeatures({ layers: [id] }).length, layer);

test('it does not answer at the start: the backup, and it says so', async ({ page }) => {
	await page.route(`${CITY_SERVICE_URL}/resources/styles/root.json`, (route) => route.abort());
	await openMap(page);
	await expect(page.locator('#map-tips')).toContainText('The City street map did not load, so a backup map is shown.');
	expect((await layers(page))[0]).toBe('backup-ground');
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
