// The sizes people use: nothing scrolls sideways, nothing sits on top of something else, no serious accessibility
// error, with the panel open and closed.
import { test, expect } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { emptyBasemap, openMap, standIns } from './helpers.js';

test.beforeEach(({ page, isMobile }) => { test.skip(isMobile, 'it sets its own sizes'); return emptyBasemap(page); });
test.beforeEach(({ page }) => standIns(page, /context/));
test.beforeEach(({ page }) => page.route('**/data/context/*.geojson', (route) => route.fulfill({ json: { type: 'FeatureCollection', features: [] } })));

/** Pairs of things on the page that overlap, of those that are there and seen. */
const overlaps = (page) => page.evaluate(() => {
	const boxes = ['.top', '.legend', '.legend-pill', '.fsum', '.maplibregl-ctrl-top-right', '.note', '.note-pill', '.maplibregl-ctrl-attrib-inner', '.phonebar', '#panel']
		.map((sel) => ({ sel, r: document.querySelector(sel)?.getBoundingClientRect() })).filter((b) => b.r?.width);
	return boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => a.r.left < b.r.right - 1 && b.r.left < a.r.right - 1 && a.r.top < b.r.bottom - 1 && b.r.top < a.r.bottom - 1).map((b) => `${a.sel} on ${b.sel}`));
});
const sideways = (page) => page.evaluate(() => [document.documentElement, document.body, document.querySelector('#panel')].some((e) => e.scrollWidth > e.clientWidth + 1));

for (const [width, height] of [[377, 580], [390, 844], [466, 678], [669, 820], [820, 1180], [951, 537], [1440, 900]]) {
	test(`${width} x ${height}`, async ({ page }) => {
		await page.setViewportSize({ width, height });
		await openMap(page);
		const small = width < 768;
		const check = async (what) => {
			expect(await sideways(page), `${what}: scrolls sideways`).toBe(false);
			expect(await overlaps(page), what).toEqual([]);
			const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
			expect(violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => v.id), what).toEqual([]);
		};
		await check('as it opens');
		// the longest tip, over the longest legend
		await page.evaluate(() => window.__bikestat_map.jumpTo({ zoom: 14, pitch: 50 }));
		await expect(page.locator('#map-tips')).toContainText('Each column is one NYPD point');
		await expect(page.getByRole('button', { name: /^2D/ })).toBeVisible();
		if (!small) await page.getByRole('switch', { name: 'Cyclist deaths and ghost bikes' }).check();
		await check('tilted');
		await page.locator(small ? '.phonebar' : '.panel-hide').click();
		if (small) {
			await expect(page.locator('#panel')).toBeVisible();
			expect(await sideways(page)).toBe(false);
		} else await check('panel hidden');
	});
}

test('text at 200 percent: the legend, the tips and the buttons grow too, and nothing covers anything', async ({ page }) => {
	const big = () => page.addStyleTag({ content: 'html { font-size: 200%; }' });
	for (const [width, height] of [[1440, 900], [390, 844]]) {
		await page.setViewportSize({ width, height });
		await openMap(page);
		const sizes = () => page.evaluate(() => ['.legend, .legend-pill', '#map-tips', '.about-btn', '.tilt-btn', '.maplibregl-popup-content'].map((s) => document.querySelector(s)).filter(Boolean).map((e) => parseFloat(getComputedStyle(e).fontSize)));
		const before = await sizes();
		await big();
		expect(await sizes()).toEqual(before.map((v) => 2 * v));
		expect(await page.locator('.tilt-btn').evaluate((b) => b.scrollWidth <= b.clientWidth), `${width}: 3D fits its button`).toBe(true);
		expect(await sideways(page), `${width}: scrolls sideways`).toBe(false);
		expect(await overlaps(page), `${width}`).toEqual([]);
	}
});

test('text at 200 percent on a very small phone: the tips stay under the header, and can be closed', async ({ page }) => {
	await page.setViewportSize({ width: 377, height: 580 });
	await openMap(page);
	await page.addStyleTag({ content: 'html { font-size: 200%; }' });
	const top = (sel) => page.locator(sel).evaluate((e) => e.getBoundingClientRect().top);
	expect(await top('#map-tips')).toBeGreaterThanOrEqual(await top('.mapwrap'));
	await page.locator('#map-tips').evaluate((e) => { e.scrollTop = e.scrollHeight; });
	await page.getByRole('button', { name: 'Hide map tips' }).click();
	await expect(page.locator('#map-tips')).toHaveCount(0);
});
