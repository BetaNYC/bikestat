// When a data file does not come: the page says what did not load, "Try again" gets it, and nothing says a wrong
// number meanwhile. Every file the site loads, one at a time.
import { test, expect } from '@playwright/test';
import { emptyBasemap, inSeptember2026, openMap, standIns } from './helpers.js';

test.beforeEach(async ({ page }) => { await emptyBasemap(page); await standIns(page, /boundaries|context|retired|\.csv/); });

/** Break one file, and mend it when asked. */
async function broken(page, glob, mended) {
	let down = true;
	await page.route(glob, (route) => (down ? route.fulfill({ status: 404, body: '' }) : mended ? route.fulfill({ json: mended }) : route.fallback()));
	return () => { down = false; };
}
/** The page says it, and the button gets the file. */
async function mendsWith(page, words, mend) {
	const said = page.getByRole('alert');
	await expect(said).toHaveText(`${words} could not load (HTTP 404). Try again`, { timeout: 15_000 });
	mend();
	await said.getByRole('button', { name: 'Try again' }).click();
	await expect(said).toHaveCount(0);
}
const fc = (...features) => ({ type: 'FeatureCollection', features });
const at = (coordinates, properties) => ({ type: 'Feature', geometry: { type: 'Point', coordinates }, properties });
const drawn = (page, source) => page.evaluate((id) => window.__bikestat_map.getSource(id).serialize().data.features.length, source);

test('the notes about the data (meta.json)', async ({ page }) => {
	const mend = await broken(page, '**/data/meta.json');
	await page.goto('/');
	await mendsWith(page, 'The data', mend);
	await expect(page.locator('#map-tips')).toBeVisible({ timeout: 20_000 });
	await expect(page.locator('.stats .big')).toHaveText(/\d/);
});

test('the summonses', async ({ page, isMobile }) => {
	const mend = await broken(page, '**/data/packed/summons-*.bin');
	await page.goto('/');
	await expect(page.getByRole('alert')).toBeVisible({ timeout: 20_000 });
	if (isMobile) await expect(page.locator('.strip strong')).toHaveText('No total: the data could not load');
	await mendsWith(page, 'The data', mend);
	await expect(page.locator('main > [role=status]')).toHaveText(/^[1-9][\d,]* summonses, Citywide, /);
	if (isMobile) await expect(page.locator('.panel-show')).toBeFocused();
	else await expect(page.locator('#panel')).toBeFocused();
});

test('years that do not come: never the old total next to the new dates', async ({ page, isMobile }) => {
	await inSeptember2026(page);
	await openMap(page);
	const before = await page.locator('.stats .big').textContent();
	let go;
	const held = new Promise((r) => { go = r; });
	const newest = 2026;
	await page.route('**/data/packed/summons-*.bin', async (route) => { await held; await route.fulfill({ status: 404, body: '' }); });
	if (isMobile) await page.locator('.panel-show').click();
	await page.getByRole('button', { name: String(newest - 1), exact: true }).click();
	const lede = page.locator('.stats .lede');
	await expect(lede).toContainText(/^Loading….* Citywide · January/);
	await expect(lede).not.toContainText(before);
	go();
	await expect(lede).toContainText('No total: the data could not load', { timeout: 15_000 });
	await page.getByRole('button', { name: `${newest} so far`, exact: true }).click(); // back to what is here
	await expect(page.locator('.stats .big')).toHaveText(before);
	await expect(page.getByRole('alert')).toHaveCount(0);
});

test('the bike routes, and the words on their cards', async ({ page }) => {
	const mend = await broken(page, '**/data/packed/routes-current.bin'), mendWords = await broken(page, '**/data/packed/route-words-current.bin');
	await openMap(page, '/#/?veh=&lat=40.7416&lng=-73.9935&zoom=17'); // no summonses in the way
	await mendsWith(page, 'The bike routes', mend);
	await expect.poll(() => drawn(page, 'routes')).toBeGreaterThan(20_000);
	const tap = async () => {
		await page.evaluate(() => { const m = window.__bikestat_map; m.triggerRepaint(); return m.once('idle'); });
		const p = await page.evaluate(() => {
			const m = window.__bikestat_map, r = m.getCanvas().getBoundingClientRect();
			for (let y = 150; y < r.height - 200; y += 3) for (let x = 60; x < r.width - 60; x += 3) if (m.queryRenderedFeatures([x, y], { layers: ['routes-I', 'routes-II'] }).length && document.elementFromPoint(r.x + x, r.y + y) === m.getCanvas()) return [x, y];
		});
		await page.locator('.maplibregl-canvas').click({ position: { x: p[0], y: p[1] } });
	};
	await tap();
	await mendsWith(page, 'The words about this bike route', mendWords);
	await expect(page.locator('.maplibregl-popup')).toContainText(/ to .*Class I.*Installed or changed: \d{4}-\d\d-\d\d.*NYC DOT bike routes/s);
});

test('the retired routes', async ({ page, isMobile }) => {
	test.skip(isMobile, 'the same code runs on a phone');
	await openMap(page);
	const mend = await broken(page, '**/data/packed/routes-retired.bin');
	await page.getByRole('checkbox', { name: 'Retired routes' }).check();
	const said = page.getByRole('alert');
	await expect(said).toContainText('The retired bike routes could not load (HTTP 404).', { timeout: 15_000 });
	mend();
	await page.route('**/data/packed/routes-retired.bin', async (route) => route.fulfill({ response: await page.request.get('/data/packed/routes-current.bin') }));
	await said.getByRole('button').click();
	await expect.poll(() => drawn(page, 'routes-retired-data')).toBeGreaterThan(0);
	await expect(said).toHaveCount(0);
});

test('the district lines: the total for a linked area does not need them', async ({ page, isMobile }) => {
	const box = { type: 'Feature', properties: { identifier: '1' }, geometry: { type: 'Polygon', coordinates: [[[-74, 40.7], [-73.9, 40.7], [-73.9, 40.8], [-74, 40.8], [-74, 40.7]]] } };
	const mend = await broken(page, '**/data/boundaries/borough.geojson', fc(box));
	await openMap(page, '/#/?geo=borough&id=1');
	await expect(page.locator('main > [role=status]')).toHaveText(/^[1-9][\d,]* summonses, Manhattan, /);
	await mendsWith(page, 'The district lines', mend);
	expect(await drawn(page, 'area')).toBe(1);
	if (isMobile) await page.locator('.panel-show').click();
	await expect(page.getByRole('combobox', { name: 'Borough' })).toHaveValue('1');
});

test('the context layer and the station houses', async ({ page, isMobile }) => {
	test.skip(isMobile, 'the same code runs on a phone');
	const [crash, house] = [at([-73.95, 40.7], { collision_id: '1', number_of_cyclist_killed: '1' }), at([-73.95, 40.7], { precinct: '1' })];
	let mend = await broken(page, '**/data/context/station_houses.geojson', fc(house));
	await openMap(page);
	const houses = page.getByRole('switch', { name: 'NYPD station houses' });
	await expect(houses).toBeChecked(); // on at the start (#56)
	await mendsWith(page, 'The station houses', mend);
	await expect.poll(() => drawn(page, 'sh-houses')).toBe(1);
	await houses.uncheck();
	await expect.poll(() => drawn(page, 'sh-houses')).toBe(0);
	await expect(page).toHaveURL(/&sh=0&/);
	await page.route('**/data/context/ghost_bikes.geojson', (route) => route.fulfill({ json: fc() }));
	mend = await broken(page, '**/data/context/cyclist_deaths.geojson', fc(crash));
	await page.getByRole('switch', { name: 'Cyclist deaths and ghost bikes' }).check();
	await mendsWith(page, 'The context layer', mend);
	await expect.poll(() => drawn(page, 'ctx-deaths')).toBe(1);
});

test('the CSV download', async ({ page, isMobile }) => {
	test.skip(isMobile, 'the same code runs on a phone');
	await inSeptember2026(page);
	await openMap(page);
	const line = 'evnt_key,violation_date,chg_law_cd,violation_code,veh_category,community_board,neighborhood\n1,2026-01-02,NYC,406B1,BIKE,101,Midtown\n';
	let down = true;
	await page.route('**/data/summons/*.csv', (route) => (down ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ body: line })));
	await page.getByRole('button', { name: 'Download these summonses (CSV)' }).click();
	const said = page.getByRole('alert');
	await expect(said).toContainText('The CSV file could not load (HTTP 404).', { timeout: 15_000 });
	down = false;
	const [file] = await Promise.all([page.waitForEvent('download'), said.getByRole('button', { name: 'Try again' }).click()]);
	expect(file.suggestedFilename()).toMatch(/^bikestat_\d{4}-01_\d{4}-\d\d\.csv$/);
	await expect(said).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Download these summonses (CSV)' })).toBeVisible();
});

test('another kind of area while a year is on its way: the total is for what the page says', async ({ page, isMobile }) => {
	test.skip(isMobile, 'the same code runs on a phone');
	const area = (id) => ({ type: 'Feature', properties: { identifier: id }, geometry: { type: 'Polygon', coordinates: [[[-74, 40.7], [-73.9, 40.7], [-73.9, 40.8], [-74, 40.8], [-74, 40.7]]] } });
	await page.route('**/data/boundaries/borough.geojson', (route) => route.fulfill({ json: fc(area('3')) }));
	const newest = (await (await page.request.get('/data/meta.json')).json()).max_month.slice(0, 4), cube = await page.request.get(`/data/packed/summons-${newest}.bin`);
	let year, lines;
	const [yearHeld, linesHeld] = [new Promise((r) => { year = r; }), new Promise((r) => { lines = r; })];
	await standIns(page, /summons-/);
	await openMap(page, '/#/?geo=borough&id=3');
	const said = page.locator('main > [role=status]'), big = page.locator('.stats .big');
	const brooklyn = await big.textContent();
	await page.route('**/data/packed/summons-*.bin', async (route) => { await yearHeld; await route.fulfill({ response: cube }); });
	await page.route('**/data/boundaries/city_council.geojson', async (route) => { await linesHeld; await route.fulfill({ json: fc(area('9')) }); });
	await page.getByRole('button', { name: 'All years' }).click();
	await page.getByRole('button', { name: 'City Council District', exact: true }).click();
	await expect(page.locator('.pick select option')).toHaveText(['All (click the map to pick one)']); // not the boroughs
	expect(await drawn(page, 'area')).toBe(0);
	year();
	await expect(said).toHaveText(/, All City Council Districts, /);
	const all = await big.textContent();
	await page.getByRole('button', { name: 'Citywide', exact: true }).click();
	await expect(said).toHaveText(/, Citywide, /);
	await expect(big).toHaveText(all); // every district is the whole city
	expect(all).not.toBe(brooklyn);
	lines();
});

test('a year that does not come: no zeros, no rows and no circles from the year before', async ({ page, isMobile }) => {
	test.skip(isMobile, 'the same code runs on a phone');
	await inSeptember2026(page);
	await openMap(page);
	const newest = 2026;
	const rows = page.locator('.stats .bars li, .stats .mbar');
	const before = await rows.count();
	expect(await drawn(page, 'summons')).toBeGreaterThan(10);
	let go;
	const held = new Promise((r) => { go = r; });
	await page.route('**/data/packed/summons-*.bin', async (route) => { await held; await route.fulfill({ status: 404, body: '' }); });
	await page.getByRole('button', { name: String(newest - 1), exact: true }).click();
	await expect(page.locator('.stats .lede')).toContainText('Loading…');
	await expect(page.locator('.mbar').first()).toHaveAttribute('aria-label', new RegExp(`^January ${newest}: [1-9]`)); // still the old ones, faded, and named as such
	go();
	await expect(page.locator('.stats .lede')).toContainText('No total: the data could not load', { timeout: 15_000 });
	await expect(rows).toHaveCount(0);
	await expect(page.locator('.stats')).not.toContainText(/: 0|None/);
	await expect.poll(() => drawn(page, 'summons')).toBe(0);
	await page.getByRole('button', { name: `${newest} so far`, exact: true }).click();
	await expect(rows).toHaveCount(before);
	await expect.poll(() => drawn(page, 'summons')).toBeGreaterThan(10);
});

test('switched off while it loads, and then it fails: nothing to say', async ({ page, isMobile }) => {
	test.skip(isMobile, 'the same code runs on a phone');
	await openMap(page, '/#/?sh=0');
	let go;
	const held = new Promise((r) => { go = r; });
	for (const f of ['context/station_houses.geojson', 'context/ghost_bikes.geojson', 'context/cyclist_deaths.geojson', 'packed/routes-retired.bin']) await page.route(`**/data/${f}`, async (route) => { await held; await route.fulfill({ status: 404, body: '' }); });
	const boxes = [page.getByRole('switch', { name: 'NYPD station houses' }), page.getByRole('switch', { name: 'Cyclist deaths and ghost bikes' }), page.getByRole('checkbox', { name: 'Retired routes' })];
	for (const b of boxes) await b.check();
	for (const b of boxes) await b.uncheck();
	go();
	await page.waitForTimeout(1000);
	await expect(page.getByRole('alert')).toHaveCount(0);
	for (const b of boxes) await b.check(); // on, and it fails: said. Off again: not said any more
	await expect(page.getByRole('alert')).toHaveCount(3);
	for (const b of boxes) await b.uncheck();
	await expect(page.getByRole('alert')).toHaveCount(0);
});

test('one month: a way back to the months before', async ({ page, isMobile }) => {
	test.skip(isMobile, 'the same code runs on a phone');
	await inSeptember2026(page);
	await openMap(page);
	const total = await page.locator('.stats .big').textContent();
	await page.locator('.mbar').first().click();
	await expect(page.locator('.stats')).toContainText(/One month: [\d,]+\./);
	await page.getByRole('button', { name: 'Go back to the months before' }).press('Enter'); // Safari does not focus a button on a click
	await expect(page.locator('.stats .big')).toHaveText(total);
	await expect(page.locator('#h-month')).toBeFocused();
});

test('one month, and no months before it: no button that does nothing', async ({ page, isMobile }) => {
	test.skip(isMobile, 'the same code runs on a phone');
	await page.route('**/data/meta.json', async (route) => { const response = await route.fetch(), notes = await response.json(); await route.fulfill({ response, json: { ...notes, max_month: `${notes.max_month.slice(0, 4)}-01` } }); });
	await openMap(page);
	await expect(page.locator('.stats')).toContainText(/One month: [\d,]+\./);
	await expect(page.getByRole('button', { name: 'Go back to the months before' })).toHaveCount(0);
});

test('a damaged file: it says so plainly, and does not send people round in circles', async ({ page, isMobile }) => {
	test.skip(isMobile, 'the same code runs on a phone');
	const words = await page.request.get('/data/packed/route-words-current.bin');
	await page.route('**/data/packed/routes-current.bin', (route) => route.fulfill({ response: words }));
	await openMap(page);
	const said = page.getByRole('alert');
	await expect(said).toHaveText('The bike routes did not load right: the file is damaged. Try again');
	await Promise.all([page.waitForResponse('**/data/meta.json'), said.getByRole('button').click()]);
	await expect(said).toHaveText('The bike routes did not load right: the file is damaged. Try again');
	await page.unroute('**/data/packed/routes-current.bin');
	await said.getByRole('button').click();
	await expect.poll(() => drawn(page, 'routes')).toBeGreaterThan(20_000);
	await expect(said).toHaveCount(0);
});

test('the data was updated after the page was opened: it says so, and joins nothing', async ({ page, isMobile }) => {
	test.skip(isMobile, 'the same code runs on a phone');
	const words = await page.request.get('/data/packed/route-words-current.bin');
	await page.route('**/data/packed/routes-current.bin', (route) => { updated = true; return route.fulfill({ response: words }); }); // not the file the notes tell of
	let updated = false;
	await page.route('**/data/meta.json', async (route) => { // from before the update, until the routes are asked for
		const response = await route.fetch(), notes = await response.json();
		if (!updated) notes.sums['packed/routes-current.bin'] = 'from the build before';
		await route.fulfill({ response, json: notes });
	});
	await openMap(page, '/#/?veh=BIKE');
	const said = page.getByRole('alert');
	await expect(said).toHaveText('The site was updated after you opened this page. Reload the page');
	expect(await drawn(page, 'routes')).toBe(0);
	await page.unroute('**/data/packed/routes-current.bin');
	await said.getByRole('button').click();
	await expect.poll(() => drawn(page, 'routes').catch(() => 0)).toBeGreaterThan(20_000);
	await expect(said).toHaveCount(0);
	await expect(page).toHaveURL(/veh=BIKE&/);
});
