// The lines of the contract (docs/reviews/2026-12-25-speed-review.md, appendix A) that no other test covers. The
// number in each name is the line.
import { test, expect } from '@playwright/test';
import { emptyBasemap, inSeptember2026, openMap, standIns } from './helpers.js';

const square = (id, x) => ({ type: 'Feature', properties: { identifier: id }, geometry: { type: 'Polygon', coordinates: [[[x, 40.7], [x + 0.05, 40.7], [x + 0.05, 40.76], [x, 40.76], [x, 40.7]]] } });
test.beforeEach(async ({ page }) => {
	await emptyBasemap(page);
	await standIns(page, /boundaries|context|summons-/);
	await page.route('**/data/boundaries/borough.geojson', (route) => route.fulfill({ json: { type: 'FeatureCollection', features: [square('1', -74), square('3', -73.95)] } }));
});
const said = (page) => page.locator('main > [role=status]');
const panel = async (page, isMobile) => { if (isMobile) await page.locator('.phonebar').click(); };
const settled = (page) => page.evaluate(async () => { const m = window.__bikestat_map; do { m.triggerRepaint(); await m.once('idle'); } while (m.isMoving()); });
/** Tap the map at a place, or some pixels above it. */
const tap = async (page, lngLat, up = 0) => {
	await settled(page);
	const [x, y] = await page.evaluate((at) => { const p = window.__bikestat_map.project(at); return [p.x, p.y]; }, lngLat);
	await page.locator('.maplibregl-canvas').click({ position: { x, y: y - up } });
};

test('2: About, and back to the same view', async ({ page }) => {
	await openMap(page, '/#/?start=2026-03&end=2026-04&lat=40.75&lng=-73.99&zoom=15');
	await expect(page).toHaveURL(/zoom=15/);
	const link = page.url();
	await page.getByRole('link', { name: 'About the data' }).click();
	await expect(page.getByRole('heading', { name: 'About the data' })).toBeVisible();
	await page.getByRole('link', { name: 'Back to the map' }).first().click();
	await expect(page).toHaveURL(link);
	await expect(said(page)).toHaveText(/March 2026 to April 2026/);
});

test('4, 5: months and years stay inside the data and in order, and the presets', async ({ page, isMobile }) => {
	await inSeptember2026(page);
	const { min_month: first } = await (await page.request.get('/data/meta.json')).json();
	const [year, month] = [2026, 9], from = first.split('-').map(Number);
	const cube = await page.request.get(`/data/packed/summons-${year}.bin`);
	await page.route('**/data/packed/summons-*.bin', (route) => route.fulfill({ response: cube })); // the test data has one year
	await openMap(page);
	await panel(page, isMobile);
	const dates = () => Promise.all(['From month', 'From year', 'To month', 'To year'].map((l) => page.getByLabel(l).inputValue()));
	await page.getByLabel('From month').selectOption('12'); // after the last month there is
	expect(await dates()).toEqual([month, year, month, year].map(String));
	await page.getByLabel('To month').selectOption('1'); // before the first: both move
	expect(await dates()).toEqual([1, year, 1, year].map(String));
	await page.getByLabel('To month').selectOption('12'); // the data ends before it: the box says so too
	await page.getByLabel('To month').selectOption('12');
	expect(await dates()).toEqual([1, year, month, year].map(String));
	for (const [name, want] of [[`${year - 1}`, [1, year - 1, 12, year - 1]], ['All years', [from[1], from[0], month, year]], [`${year} so far`, [1, year, month, year]]]) {
		await page.getByRole('button', { name, exact: true }).click();
		expect(await dates(), name).toEqual(want.map(String));
	}
});

test('7, 9: a tap on the map picks an area, the map goes there, and the rest is dimmed', async ({ page }) => {
	await openMap(page, '/#/?veh=&geo=borough&lat=40.73&lng=-73.95&zoom=11'); // no summonses in the way
	await expect(said(page)).toHaveText(/All Boroughs/);
	await tap(page, [-73.92, 40.73]);
	await expect(said(page)).toHaveText(/0 summonses, Brooklyn, /);
	await expect(page).toHaveURL(/geo=borough&id=3/);
	await settled(page);
	const { x, layers } = await page.evaluate(() => {
		const m = window.__bikestat_map;
		return { x: m.getCenter().lng, layers: ['area-dim', 'area-halo', 'area-selected'].map((l) => m.queryRenderedFeatures({ layers: [l] }).length > 0) };
	});
	expect(Math.abs(x + 73.925)).toBeLessThan(0.03);
	expect(layers).toEqual([true, true, true]);
});

test('17: a circle zooms in. 21: a chip opens its point’s card. 19: so does a column', async ({ page, isMobile }) => {
	await openMap(page, '/#/?lat=40.75&lng=-73.99&zoom=11');
	const first = (layer) => page.evaluate((l) => window.__bikestat_map.queryRenderedFeatures({ layers: [l] }).map((f) => f.geometry.coordinates).find(([x, y]) => { const m = window.__bikestat_map, p = m.project([x, y]), c = m.getCanvas(); const r = c.getBoundingClientRect(); return document.elementFromPoint(r.x + p.x, r.y + p.y) === c; }), layer);
	await settled(page);
	await tap(page, await first('summons'));
	await expect.poll(() => page.evaluate(() => window.__bikestat_map.getZoom())).toBeGreaterThanOrEqual(12.6);
	await settled(page);
	await tap(page, await first('chip-0'));
	const card = page.locator('.maplibregl-popup');
	const words = /^\D*[1-9][\d,]* summons(es)? at this NYPD point.*\d{4}-\d\d-\d\d.*Vehicle type.*Violation code.*(Precinct|Council District)/s;
	await expect(card).toContainText(words);
	if (isMobile) await expect(page.locator('#map-tips')).toHaveCount(0); // 30: the tips step aside for a card
	await page.keyboard.press('Escape');
	await expect(card).toHaveCount(0);
	await expect(page.locator('#map-tips')).toBeVisible();
	await page.getByRole('button', { name: /^3D/ }).click();
	await expect.poll(() => page.evaluate(() => window.__bikestat_draw.view)).toBe('3d');
	await settled(page);
	const at = await page.evaluate(() => {
		const m = window.__bikestat_map, c = m.getCanvas(), r = c.getBoundingClientRect();
		for (let y = 120; y < r.height - 200; y += 4) for (let x = 60; x < r.width - 60; x += 4) if (m.queryRenderedFeatures([x, y], { layers: ['discs', 'discs-marked'] }).length && document.elementFromPoint(r.x + x, r.y + y) === c) return { x, y };
	});
	await page.locator('.maplibregl-canvas').click({ position: at });
	await expect(card).toContainText(words);
});

test('a pile’s card closes when the filter changes: its number is not so any more', async ({ page, isMobile }) => {
	test.skip(isMobile, 'the same code runs on a phone');
	await openMap(page, '/#/?lat=40.75&lng=-73.99&zoom=16');
	const card = page.locator('.maplibregl-popup'), boxes = page.locator('.panel input[type=checkbox]:not([role=switch])');
	const open = async () => {
		await settled(page);
		const at = await page.evaluate(() => {
			const m = window.__bikestat_map, c = m.getCanvas(), r = c.getBoundingClientRect();
			for (const f of m.queryRenderedFeatures({ layers: ['chip-0'] })) { const p = m.project(f.geometry.coordinates); if (document.elementFromPoint(r.x + p.x, r.y + p.y) === c) return { x: p.x, y: p.y }; }
		});
		await page.locator('.maplibregl-canvas').click({ position: at });
		await expect(card).toContainText('at this NYPD point');
	};
	await open();
	await boxes.first().press('Space'); // Safari does not focus a box on a click
	await expect(card).toHaveCount(0);
	await expect(boxes.first()).toBeFocused(); // the keyboard keeps its place
	await open();
	for (const box of await boxes.all()) await box.uncheck();
	await expect(page.locator('.stats .big')).toHaveText(/^0/);
	await expect(card).toHaveCount(0);
});

test('23: a linked crash and ghost bike open one card, and one alone opens its own', async ({ page, isMobile }) => {
	const point = (coordinates, properties) => ({ type: 'Feature', geometry: { type: 'Point', coordinates }, properties });
	const fc = (...features) => ({ json: { type: 'FeatureCollection', features } });
	await page.route('**/data/context/cyclist_deaths.geojson', (route) => route.fulfill(fc(point([-73.99, 40.75], { collision_id: '7', crash_date: '2020-09-07', on_street_name: 'TEST STREET', number_of_cyclist_killed: '1', ghost_link: { ghost: 'node/5', method: 'nearby', distance_m: 20 } }))));
	await page.route('**/data/context/ghost_bikes.geojson', (route) => route.fulfill(fc(
		point([-73.9902, 40.7501], { osm_type: 'node', osm_id: 5, tags: { memorial: 'ghost_bike', name: 'A Rider' }, crash_link: { crash: '7', crash_date: '2020-09-07', method: 'nearby', distance_m: 20 } }),
		point([-73.988, 40.752], { osm_type: 'node', osm_id: 6, tags: { memorial: 'ghost_bike', name: 'B Rider' } }))));
	await openMap(page, '/#/?ctx=1&veh=&lat=40.751&lng=-73.989&zoom=16');
	await expect.poll(() => page.evaluate(() => window.__bikestat_map.queryRenderedFeatures({ layers: ['ctx-deaths', 'ctx-ghosts'] }).length)).toBe(3);
	const card = page.locator('.maplibregl-popup');
	await tap(page, [-73.99, 40.75]);
	await expect(card).toContainText(/A cyclist was killed here.*September 7, 2020.*TEST STREET.*Ghost bike for A Rider.*Possible match by place and time, about 20 m away. Not proof.*h9gi-nx95.*OpenStreetMap contributors/s);
	await card.getByRole('button').click();
	await tap(page, [-73.988, 40.752], 15); // a pin stands above its point
	await expect(card).toContainText('Ghost bike for B Rider');
	await expect(card).not.toContainText('killed');
	if (!isMobile) { await page.locator('.panel input[type=checkbox]:not([role=switch])').first().check(); await expect(page.locator('.stats .big')).toHaveText(/[1-9]/); }
	await expect(card).toContainText('Ghost bike for B Rider'); // not about a filter: it stays
	await expect(page.locator('.maplibregl-ctrl-attrib-inner')).toContainText('OpenStreetMap contributors'); // 37
});

test('28, 29, 30: the legend, the panel and the tips open and close, and this device remembers', async ({ page, isMobile }) => {
	await openMap(page);
	await expect(page.locator('section.legend')).toHaveCount(isMobile ? 0 : 1); // open on a desktop, closed on a phone
	await page.getByRole('button', { name: isMobile ? 'Show legend' : 'Hide legend' }).click();
	await page.getByRole('button', { name: 'Hide map tips' }).click();
	const wide = () => page.evaluate(() => window.__bikestat_map.getCanvas().clientWidth);
	const before = await wide();
	if (!isMobile) {
		await page.getByRole('button', { name: 'Hide filters' }).click();
		await expect.poll(wide).toBe(before + 380);
		await expect(page.locator('.fs-total')).toHaveText(/^[\d,]+ summonses\s*Citywide · January \d{4}/);
	}
	await page.reload();
	await expect(page.locator('.note-pill')).toBeVisible();
	await expect(page.locator('#map-tips')).toHaveCount(0);
	await expect(page.locator('section.legend')).toHaveCount(isMobile ? 1 : 0);
	if (!isMobile) await expect(page.locator('#panel')).toBeHidden();
	expect(await page.evaluate(() => location.hash)).not.toMatch(/legend|filters|tips/);
});

test('36: the visit counter is there, and sends nothing from here', async ({ page }) => {
	const sent = [];
	page.on('request', (r) => { if (r.url().includes('goatcounter')) sent.push(r.url()); });
	await openMap(page);
	expect(await page.evaluate(() => typeof window.betanycCount)).toBe('function');
	expect(sent).toEqual([]);
	expect((await page.context().cookies())).toEqual([]);
});

test('44: the preview card and the noindex tag. 45: BetaNYC’s blue and fonts', async ({ page }) => {
	for (const path of ['/', '/about/']) {
		const html = await (await page.request.get(path)).text();
		for (const tag of ['name="robots" content="noindex, nofollow"', 'property="og:title"', 'property="og:description"', 'property="og:image" content="https://bikestat.beta.nyc/img/social-card.png"', 'name="twitter:card" content="summary_large_image"']) expect(html, path).toContain(tag);
	}
	const png = await (await page.request.get('/img/social-card.png')).body();
	expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
	await page.goto('/');
	const h1 = await page.locator('h1').evaluate((e) => [getComputedStyle(e).fontFamily, getComputedStyle(document.querySelector('.top')).borderBottomColor]);
	expect(h1[0]).toMatch(/Poppins|Roboto/);
	expect(h1[1]).toBe('rgb(35, 89, 168)');
});

test('47: zoom, compass and 3D buttons', async ({ page }) => {
	await openMap(page, '/#/?lat=40.75&lng=-73.99&zoom=13&pitch=40&bearing=30');
	const at = () => page.evaluate(() => { const m = window.__bikestat_map; return [m.getZoom(), m.getPitch(), m.getBearing()].map(Math.round); });
	expect(await at()).toEqual([13, 40, 30]);
	await page.getByRole('button', { name: 'Zoom in' }).click();
	await expect.poll(at).toEqual([14, 40, 30]);
	await page.locator('.maplibregl-ctrl-compass').click();
	await expect.poll(at).toEqual([14, 0, 0]);
	await page.getByRole('button', { name: /^3D/ }).click();
	await expect.poll(at).toEqual([14, 60, 0]);
	await page.getByRole('button', { name: /^2D/ }).click();
	await expect.poll(at).toEqual([14, 0, 0]);
});
