// The sizes people use: nothing scrolls sideways, nothing sits on top of something else, no serious accessibility
// error, with the panel open and closed.
import { test, expect } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { emptyBasemap, openMap, standIns } from './helpers.js';

test.use({ hasTouch: true });

test.beforeEach(({ page, isMobile }) => { test.skip(isMobile, 'it sets its own sizes'); return emptyBasemap(page); });
test.beforeEach(({ page }) => standIns(page, /context/));
test.beforeEach(({ page }) => page.route('**/data/context/*.geojson', (route) => route.fulfill({ json: { type: 'FeatureCollection', features: [] } })));

/** Pairs of things on the page that overlap, of those that are there and seen. */
const overlaps = (page) => page.evaluate(() => {
	const boxes = ['.top', '.legend', '.legend-pill', '.fsum', '.tools', '.note', '.note-pill', '.maplibregl-ctrl-attrib', '.panel-show', '.strip', '#panel']
		.map((sel) => ({ sel, r: document.querySelector(sel)?.getBoundingClientRect() })).filter((b) => b.r?.width);
	return boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => a.r.left < b.r.right - 1 && b.r.left < a.r.right - 1 && a.r.top < b.r.bottom - 1 && b.r.top < a.r.bottom - 1).map((b) => `${a.sel} on ${b.sel}`));
});
const sideways = (page) => page.evaluate(() => [document.documentElement, document.body, document.querySelector('#panel'), document.querySelector('#panel .opts')].some((e) => e.scrollWidth > e.clientWidth + 1));

const SIZES = [[377, 580], [390, 844], [466, 678], [669, 820], [820, 1180], [951, 537], [1440, 900]];
for (const [width, height] of SIZES) {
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
		await expect(page.getByRole('button', { name: '3D' })).toHaveAttribute('aria-pressed', 'true');
		if (!small) await page.getByRole('switch', { name: 'Cyclist deaths and ghost bikes' }).check();
		await check('tilted');
		await page.locator(small ? '.panel-show' : '.panel-hide').tap();
		await expect(page.locator('#panel')).toBeVisible({ visible: small });
		await check(small ? 'panel open' : 'panel hidden');
	});
}

test('text at 200 percent: the legend, the tips and the buttons grow too, and nothing covers anything', async ({ page }) => {
	const big = () => page.addStyleTag({ content: 'html { font-size: 200%; }' });
	test.slow(); // seven sizes
	for (const [width, height] of SIZES) {
		await page.setViewportSize({ width, height });
		await openMap(page);
		const sizes = () => page.evaluate(() => ['.legend, .legend-pill', '#map-tips', '.top nav a', '.tilt', '.panel-show', '#panel h2', '.maplibregl-popup-content'].map((s) => document.querySelector(s)).filter(Boolean).map((e) => parseFloat(getComputedStyle(e).fontSize)));
		const before = await sizes();
		await big();
		expect(await sizes()).toEqual(before.map((v) => 2 * v));
		expect(await page.locator('.tilt').evaluate((b) => b.scrollWidth <= b.clientWidth), `${width}: 3D fits its button`).toBe(true);
		expect(await sideways(page), `${width}: scrolls sideways`).toBe(false);
		expect(await overlaps(page), `${width}`).toEqual([]);
		await page.locator(width < 768 ? '.panel-show' : '.panel-hide').tap();
		expect(await sideways(page), `${width}, the panel pressed: scrolls sideways`).toBe(false);
		if (width < 768) continue;
		expect(await overlaps(page), `${width}, panel hidden`).toEqual([]);
		await page.locator('.panel-show').tap(); // it is remembered: open for the next size
	}
});

test('text at 200 percent on a very small phone: the tips stay under the header, cover no button, and can be closed', async ({ page }) => {
	await page.route(/arcgis\.com/, (route) => route.abort()); // the tips also say that the backup street map is in use (#47)
	await page.setViewportSize({ width: 377, height: 580 });
	await openMap(page);
	await page.addStyleTag({ content: 'html { font-size: 200%; }' });
	const top = (sel) => page.locator(sel).evaluate((e) => e.getBoundingClientRect().top);
	expect(await top('#map-tips')).toBeGreaterThanOrEqual(await top('.mapwrap'));
	await expect(page.locator('#map-tips')).toContainText('backup map');
	expect(await overlaps(page)).toEqual([]);
	await page.getByRole('button', { name: 'Show legend' }).tap();
	expect(await overlaps(page)).toEqual([]);
	await page.locator('#map-tips').evaluate((e) => { e.scrollTop = e.scrollHeight; });
	await page.getByRole('button', { name: 'Hide map tips' }).click();
	await expect(page.locator('#map-tips')).toHaveCount(0);
});

test('the About pages at the seven sizes, at normal and 200 percent text (#51)', async ({ page }) => {
	test.slow(); // 28 pages
	for (const [width, height] of SIZES) for (const path of ['/about/', '/about/changes/']) {
		await page.setViewportSize({ width, height });
		await page.goto(path);
		await expect(page.locator('.body h2').first()).toBeVisible();
		for (const size of [100, 200]) {
			await page.evaluate((s) => { document.documentElement.style.fontSize = `${s}%`; }, size);
			const seen = await page.evaluate(() => {
				const box = (sel) => document.querySelector(sel).getBoundingClientRect();
				const [toc, body] = [box('.toc'), box('.body')];
				const em = parseFloat(getComputedStyle(document.documentElement).fontSize);
				return { sideways: document.documentElement.scrollWidth > innerWidth, covered: toc.right > body.left && toc.bottom > body.top,
					narrow: [...document.querySelectorAll('.body dd, .body p')].some((e) => e.clientWidth < Math.min(10 * em, innerWidth - 40)),
					// words, links and code that stick out of their box (#52)
					out: [...document.querySelectorAll('.box')].flatMap((b) => { const r = b.getBoundingClientRect();
						return [...b.querySelectorAll('*')].filter((e) => [...e.getClientRects()].some((c) => c.width && (c.left < r.left || c.right > r.right))).map((e) => e.textContent.slice(0, 40)); }) };
			});
			expect(seen, `${path} ${width}, text at ${size}%`).toEqual({ sideways: false, covered: false, narrow: false, out: [] });
			if (size === 100) continue;
			const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
			expect(violations.map((v) => v.id), `${path} ${width}`).toEqual([]);
		}
	}
});
