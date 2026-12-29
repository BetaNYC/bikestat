// The total comes before the map, so everything in the panel has to work without one, and the map has to catch up.
import { readFileSync, readdirSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { CITY_SERVICE_URL } from '../src/lib/basemap.js';
import { emptyBasemap, openMap, standIns } from './helpers.js';

const area = (id, x) => ({ type: 'Feature', properties: { identifier: id }, geometry: { type: 'Polygon', coordinates: [[[x, 40.7], [x + 0.05, 40.7], [x + 0.05, 40.75], [x, 40.75], [x, 40.7]]] } });
test.beforeEach(async ({ page }) => {
	await emptyBasemap(page);
	await standIns(page, /boundaries|context/);
	await page.route('**/data/boundaries/borough.geojson', (route) => route.fulfill({ json: { type: 'FeatureCollection', features: [area('1', -74), area('3', -73.95)] } }));
});
const camera = (page) => page.evaluate(() => { const m = window.__bikestat_map, c = m.getCenter(); return [c.lng, c.lat, m.getZoom()]; });

test('the panel works before the map is there, and the map catches up', async ({ page, isMobile }) => {
	let go;
	const held = new Promise((r) => { go = r; });
	await page.route(`${CITY_SERVICE_URL}/resources/styles/root.json`, async (route) => { await held; await route.fallback(); });
	await page.goto('/');
	const said = page.locator('main > [role=status]');
	await expect(said).toHaveText(/^[1-9][\d,]* summonses, Citywide, /);
	const all = await said.innerText();
	expect(await page.evaluate(() => 'maplibre' in window || !!document.querySelector('.maplibregl-canvas'))).toBe(false);
	if (isMobile) await page.locator('.panel-show').click();
	await page.getByRole('switch', { name: 'Cyclist deaths and ghost bikes' }).check();
	await page.getByRole('checkbox', { name: 'MOPED' }).uncheck();
	await expect(said).not.toHaveText(all);
	await page.getByRole('button', { name: 'Borough', exact: true }).click();
	await page.getByRole('combobox', { name: 'Borough' }).selectOption('3');
	await expect(said).toHaveText(/^[1-9][\d,]* summonses, Brooklyn, /);
	expect(new URL(page.url()).hash).toMatch(/geo=borough&id=3&veh=BIKE%2CEBIKE%2CESCOOTER%2CDBIKE&ctx=1&sh=1$/); // what is set, and no place on the map yet
	const total = await said.innerText();
	await page.route('**/data/context/station_houses.geojson', (route) => route.fulfill({ json: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { precinct: '1' }, geometry: { type: 'Point', coordinates: [-73.92, 40.72] } }] } }));

	await page.route(/cyclist_deaths|ghost_bikes/, (route) => route.fulfill({ json: { type: 'FeatureCollection', features: route.request().url().includes('deaths') ? [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [-73.93, 40.73] } }] : [] } }));
	go();
	await expect(page).toHaveURL(/geo=borough&id=3&veh=BIKE%2CEBIKE%2CESCOOTER%2CDBIKE&ctx=1&sh=1&lat=/);
	await expect.poll(async () => (await camera(page))[0]).toBeGreaterThan(-73.96); // it went to the picked area
	await expect.poll(() => page.evaluate(() => window.__bikestat_map.queryRenderedFeatures({ layers: ['sh-houses', 'area-selected', 'ctx-deaths'] }).map((x) => x.layer.id).sort().join())).toMatch(/area-selected.*ctx-deaths.*sh-houses/);
	await expect(said).toHaveText(total);
});

test('the map’s code does not come: the total is there, and "Try again" gets the map', async ({ page, isMobile }) => {
	const chunk = readdirSync('build/_app/immutable/chunks').find((f) => f.endsWith('.js') && readFileSync(`build/_app/immutable/chunks/${f}`, 'utf8').includes('maplibregl-canvas'));
	let down = true;
	await page.route(`**/${chunk}*`, (route) => (down ? route.abort() : route.fallback()));
	await page.goto('/');
	await expect(page.locator('main > [role=status]')).toHaveText(/^[1-9][\d,]* summonses, Citywide, /);
	const said = page.getByRole('alert');
	await expect(said).toHaveText('The map could not load (no answer). Try again');
	if (isMobile) await expect(page.locator('.strip')).toContainText('summonses');
	down = false;
	await said.getByRole('button').click();
	await expect(page.locator('#map-tips')).toBeVisible();
	await expect(page.locator('.maplibregl-canvas')).toHaveCount(1);
	await expect(said).toHaveCount(0);
});

test('a link to one place keeps it, though the total was there first', async ({ page }) => {
	await page.goto('/#/?start=2026-03&end=2026-04&geo=borough&id=1&lat=40.75&lng=-73.99&zoom=15&pitch=40&bearing=20');
	await expect(page.locator('main > [role=status]')).toHaveText(/summonses, Manhattan, March 2026 to April 2026/);
	await expect(page.locator('#map-tips')).toBeVisible();
	await expect.poll(() => page.evaluate(() => window.__bikestat_map.queryRenderedFeatures({ layers: ['area-fill'] }).length)).toBeGreaterThan(0);
	await page.waitForTimeout(900); // a flight takes 600 ms
	await expect(page).toHaveURL(/start=2026-03&end=2026-04&geo=borough&id=1&sh=0&lat=40.75000&lng=-73.99000&zoom=15&pitch=40&bearing=20$/);
	await page.goto('/about/');
	await page.goto('/#/?geo=borough&id=1'); // only the area: the map goes there
	await expect(page.locator('#map-tips')).toBeVisible();
	await expect.poll(async () => Math.abs((await camera(page))[0] + 73.975)).toBeLessThan(0.03);
	await expect.poll(async () => (await camera(page))[2]).toBeGreaterThan(11);
});

test('About, and back, before the map is there: the choices are kept', async ({ page, isMobile }) => {
	for (const maps of [`${CITY_SERVICE_URL}/resources/styles/root.json`, 'https://tiles.openfreemap.org/**']) await page.route(maps, () => {}); // never answer
	await page.goto('/#/?lat=40.75&lng=-73.99&zoom=15');
	const said = page.locator('main > [role=status]');
	await expect(said).toHaveText(/^[1-9][\d,]* summonses, Citywide, /);
	if (isMobile) await page.locator('.panel-show').click();
	await page.getByRole('checkbox', { name: 'MOPED' }).uncheck();
	await expect(page).toHaveURL(/veh=BIKE%2CEBIKE%2CESCOOTER%2CDBIKE&sh=0&lat=40.75000&lng=-73.99000&zoom=15$/, { timeout: 3000 });
	const total = await said.innerText();
	await page.getByRole('link', { name: 'About', exact: true }).click();
	await page.getByRole('link', { name: 'Map', exact: true }).click();
	await expect(said).toHaveText(total);
	expect(await page.getByRole('checkbox', { name: 'MOPED', includeHidden: true }).isChecked()).toBe(false);
});
