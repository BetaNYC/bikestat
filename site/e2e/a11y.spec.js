// Accessibility checks (#22): axe-core on the map and the About page against the WCAG 2.0, 2.1 and
// 2.2 A and AA rules, plus what axe cannot see: the map credit must be readable, and the panel must
// work from the keyboard (Escape, the skip link, and Tab; #22, #26). Any serious or critical axe violation fails; lesser ones print.
// From SLAM's site/e2e/a11y.spec.js.
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { CITY_SERVICE_URL } from '../src/lib/basemap.js';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const BLOCKING = ['serious', 'critical'];
const STYLE = readFileSync(new URL('../tests/fixtures/city_basemap_root.json', import.meta.url), 'utf8');
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

// The street map is the City's own style with empty tiles, so a pull request never waits on the
// City's server. axe cannot read the map's canvas anyway; the credit comes from the style.
test.beforeEach(async ({ page }) => {
	await page.route(`${CITY_SERVICE_URL}/**`, (route) => {
		const url = route.request().url();
		if (url.endsWith('.png')) return route.fulfill({ contentType: 'image/png', body: PIXEL });
		if (url.endsWith('.pbf')) return route.fulfill({ contentType: 'application/x-protobuf', body: '' });
		return route.fulfill({ json: url.endsWith('root.json') ? JSON.parse(STYLE) : {} });
	});
});

/** Open the map and wait for the totals and the map tip, the last things to appear. */
async function openMap(page, path = '/') {
	await page.goto(path);
	await expect(page.locator('#map-tips')).toBeVisible({ timeout: 20_000 });
	await expect(page.locator('.stats .big')).toHaveText(/\d/);
}

/** No serious or critical axe violation on the page as it is now. */
async function expectNoViolations(page) {
	const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
	const lines = violations.map((v) => `[${v.impact}] ${v.id}: ${v.help}: ${v.nodes.slice(0, 5).map((n) => n.target.join(' ')).join(' | ')}`);
	if (lines.length) console.log(lines.join('\n'));
	expect(lines.filter((_, i) => BLOCKING.includes(violations[i].impact ?? ''))).toEqual([]);
}

test('axe: map, panel open and hidden', async ({ page, isMobile }) => {
	await openMap(page);
	await expectNoViolations(page); // desktop: panel open; phone: panel hidden
	await page.locator(isMobile ? '.phonebar' : '.panel-hide').click();
	await expect(page.locator('#panel')).toBeVisible({ visible: isMobile });
	await expectNoViolations(page);
});

test('axe: About the data', async ({ page }) => {
	await page.goto('/about/');
	await expect(page.locator('#sources')).toBeVisible();
	await expectNoViolations(page);
});

test('the map credit is not covered by the map tip', async ({ page }) => {
	await openMap(page);
	const credit = page.locator('.maplibregl-ctrl-attrib-inner');
	await expect(credit).toContainText('NYC OTI');
	// the middle of every line of every link in the credit must be the credit itself, not something on top
	const covered = () => credit.evaluate((el) => [...el.querySelectorAll('a')].flatMap((a) => [...a.getClientRects()]
		.filter((r) => !el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))).map(() => a.textContent)));
	expect(await covered()).toEqual([]);
	await page.locator('.note-close').click(); // closed, the tip is a "Map tips" button in the same corner
	await expect(page.locator('.note-pill')).toBeVisible();
	expect(await covered()).toEqual([]);
});

test('keyboard: Escape closes the phone panel and focus goes back to its button', async ({ page, isMobile }) => {
	test.skip(!isMobile, 'the desktop panel is not a sheet over the map');
	await openMap(page);
	const bar = page.locator('.phonebar');
	await bar.focus();
	await page.keyboard.press('Enter');
	await expect(page.locator('#panel')).toBeVisible();
	await page.keyboard.press('Tab');
	await expect(page.locator('#panel :focus')).toHaveCount(1);
	await page.keyboard.press('Escape');
	await expect(page.locator('#panel')).toBeHidden();
	await expect(bar).toBeFocused();
});

test('keyboard: the skip link lands in the panel, open or closed, and keeps the filters', async ({ page, isMobile }) => {
	await openMap(page, '/#/?start=2026-03&end=2026-04');
	const skip = async () => {
		await page.locator('.skip').focus();
		await page.keyboard.press('Enter');
		await expect(page.locator('#panel')).toBeVisible();
		await expect(page.locator('#panel')).toBeFocused();
		await expect(page).toHaveURL(/start=2026-03&end=2026-04/);
	};
	await skip(); // desktop: panel open; phone: panel closed
	if (isMobile) return;
	await page.locator('.panel-hide').click();
	await expect(page.locator('#panel')).toBeHidden();
	await skip();
});

test('keyboard: Tab never reaches what the phone panel covers', async ({ page, isMobile }) => {
	test.skip(!isMobile, 'the desktop panel is not a sheet over the map');
	await openMap(page);
	await page.locator('.phonebar').click();
	await expect(page.locator('#panel')).toBeVisible();
	await page.locator('.about-btn').focus(); // the last thing before the map
	await page.keyboard.press('Tab');
	await expect(page.locator('.phonebar')).toBeFocused();
	await page.keyboard.press('Shift+Tab');
	await expect(page.locator('.about-btn')).toBeFocused();
});
