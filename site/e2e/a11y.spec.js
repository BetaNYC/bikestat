// Accessibility checks (#22): axe-core on the map and the About page against the WCAG 2.0, 2.1 and
// 2.2 A and AA rules, plus what axe cannot see: the map credit must be readable, and the pages must
// work from the keyboard and on a small screen (#22, #26, #29). Any serious or critical axe violation
// fails; lesser ones print.
// From SLAM's site/e2e/a11y.spec.js.
import { test, expect } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { emptyBasemap, inSeptember2026, openMap, standIns } from './helpers.js';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const BLOCKING = ['serious', 'critical'];

test.beforeEach(async ({ page }) => { await emptyBasemap(page); await standIns(page, /boundaries|context/); });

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
	await page.locator(isMobile ? '.panel-show' : '.panel-hide').click();
	await expect(page.locator('#panel')).toBeVisible({ visible: isMobile });
	await expectNoViolations(page);
});

for (const [path, last] of [['/about/', '#code'], ['/about/changes/', '#lines']]) test(`axe, and the contents: ${path} (#51)`, async ({ page }) => {
	await page.goto(path);
	await expect(page.locator(last)).toBeVisible();
	await expectNoViolations(page);
	const links = page.getByRole('navigation', { name: 'On this page' }).getByRole('link');
	// every heading is in the contents, in the same order, and each link stops with its heading below the bar
	const ids = await links.evaluateAll((all) => all.map((a) => a.getAttribute('href')).filter((h) => h.startsWith('#')).map((h) => h.slice(1)));
	expect(await page.locator('.text h2').evaluateAll((all) => all.map((h) => h.id))).toEqual(ids);
	for (const id of ids) {
		await page.locator(`.toc a[href="#${id}"]`).click();
		await expect(page.locator(`#${id}`)).toBeInViewport();
		await expect.poll(() => page.locator(`#${id}`).evaluate((el) => el.getBoundingClientRect().top - document.querySelector('header').getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(0);
	}
	expect(await page.evaluate(() => document.querySelectorAll('[id]').length - new Set([...document.querySelectorAll('[id]')].map((e) => e.id)).size)).toBe(0);
	await page.setViewportSize({ width: 320, height: 568 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('What BetaNYC changed is a page under About, and old links to the About page still land (#51)', async ({ page }) => {
	for (const id of ['sources', 'issuing-command', 'changed', 'dates', 'visits']) {
		await page.goto('about:blank');
		await page.goto(`/about/#${id}`);
		await expect(page.locator(`#${id}`)).toBeInViewport();
	}
	await page.goto('/about/#changed');
	await page.locator('#changed a').click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('What BetaNYC changed');
	// what a reader needs from README's longer list is here too
	for (const words of ['Left out the license plate number and plate state. BikeStat never downloads them', 'uses its last copy of that year', 'between two districts counts in only one',
		'Added to the downloaded CSV', 'inscription, description, subject or note', '40th Precinct']) await expect(page.locator('.changes')).toContainText(words);
	const about = page.locator('.top nav').getByRole('link', { name: 'About' });
	await expect(about).toHaveAttribute('aria-current', 'true');
	await about.click(); // from the page under it, the tab goes up
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('About BikeStat');
});

test('About: the summons dates once, under the title, and a way back to the contents after every section (#34)', async ({ page }) => {
	const notes = await (await page.request.get('/data/meta.json')).json();
	const long = (d) => new Date(`${d}T00:00Z`).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });
	await page.goto('/about/');
	await expect(page.locator('h1 + p')).toHaveText(`Summonses from ${long(notes.min_date)} to ${long(notes.max_date)}.`);
	const words = await page.locator('main').innerText();
	for (const d of [notes.min_date, notes.max_date]) expect(words.split(long(d)).length + words.split(d).length - 2, d).toBe(1);
	for (const once of ['ignore every filter', 'not the exact spot', 'record of a crash', 'Open Database License', 'every ghost bike']) expect(words.split(once).length - 1, once).toBeLessThanOrEqual(1);
	await expect(page.locator('#sources #dates')).toHaveText('Sources'); // the old link to the data dates
	// one link for each section, the last thing in it
	const last = await page.locator('.about > section').evaluateAll((all) => all.map((e) => e.lastElementChild.textContent));
	expect(last).toEqual(Array(await page.locator('.about h2').count()).fill('↑ Back to “On this page”'));
	const up = page.getByRole('link', { name: 'Back to “On this page”' });
	for (const i of [0, last.length - 1, last.length - 1]) { // the last one twice: the address does not change then
		await up.nth(i).focus();
		await page.keyboard.press('Enter');
		await expect(page.locator('#contents')).toBeFocused();
		await expect(page.locator('#toc')).toBeInViewport();
		await expect.poll(() => page.locator('#toc').evaluate((el) => el.getBoundingClientRect().top - document.querySelector('header').getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(0);
		await expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(700); // up at the start of the page, also where the list stays in view
	}
});

test('About: each section and "On this page" are in a box like BoardStat\'s; the page under it has none (#52)', async ({ page, isMobile }) => {
	const look = (sel) => page.locator(sel).evaluateAll((all) => [...new Set(all.map((e) => { const s = getComputedStyle(e);
		return [s.borderTopWidth, s.borderLeftWidth, s.borderTopStyle, s.borderTopColor, s.borderRadius, s.padding, s.backgroundColor, s.boxShadow].join(' '); }))]);
	const box = ['1px 1px solid rgb(148, 148, 148) 6px 16px 20px rgb(255, 255, 255) none'];
	await page.goto('/about/');
	await expect(page.locator('#code')).toBeVisible();
	expect(await look('.about > section')).toEqual(box);
	expect(await look('.toc')).toEqual(box);
	// one heading in each box, and it comes first; nothing is left outside the boxes
	expect(await page.locator('.about').evaluate((el) => [...el.children].map((e) => e.tagName + e.querySelectorAll('h2').length + e.firstElementChild.tagName))).toEqual(Array(9).fill('SECTION1H2'));
	const gaps = await page.locator('.about').evaluate((el) => [...el.children].slice(1).map((e) => Math.round(e.getBoundingClientRect().top - e.previousElementSibling.getBoundingClientRect().bottom)));
	expect(gaps).toEqual(Array(8).fill(isMobile ? 16 : 32));
	await page.goto('/about/changes/');
	await expect(page.locator('#lines')).toBeVisible();
	await expect(page.locator('.box')).toHaveCount(0);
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
	const bar = page.locator('.panel-show');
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
	const about = page.locator('.top nav a').last(); // the last thing before the map
	// Tab from there through the page: some of each stop must be in sight
	const stops = async () => {
		const out = [];
		await about.focus();
		for (let i = 0; i < 80; i++) {
			await page.keyboard.press('Tab');
			const at = await page.evaluate(() => {
				const a = document.activeElement;
				if (!a || a === document.body) return null;
				const r = a.getBoundingClientRect(), seen = [.1, .3, .5, .7, .9].some((v) => [.1, .5, .9].some((h) => { const e = document.elementFromPoint(r.x + r.width * h, r.y + r.height * v); return e && (a.contains(e) || a.closest('label')?.contains(e)); }));
				return { what: a.className || a.tagName, map: !!a.closest('.mapwrap'), seen };
			});
			if (!at) break;
			out.push(at);
		}
		return out;
	};
	await openMap(page);
	await page.locator('.panel-show').click();
	await expect(page.locator('#panel')).toBeVisible();
	const half = await stops();
	expect(half.length).toBeGreaterThan(20);
	expect(half.filter((s) => !s.seen)).toEqual([]);
	expect(half.filter((s) => s.map).length).toBeGreaterThan(3); // the map and its buttons, above the panel
	// a phone on its side: the panel takes all of the map's room
	await page.setViewportSize({ width: 667, height: 375 });
	const full = await stops();
	expect(full.filter((s) => s.map || !s.seen)).toEqual([]);
	await page.keyboard.press('Escape');
	await expect(page.locator('.panel-show')).toBeFocused();
});

/** One made-up borough, so a pull request does not download the district lines. */
const stubBorough = (page) => page.route('**/data/boundaries/borough.geojson', (route) => route.fulfill({ json: { type: 'FeatureCollection', features: [
	{ type: 'Feature', properties: { identifier: '5' }, geometry: { type: 'Polygon', coordinates: [[[-74, 40.7], [-73.9, 40.7], [-73.9, 40.8], [-74, 40.8], [-74, 40.7]]] } }] } }));

test('phone: picking an area closes the panel, focus goes back to its button, and the strip shows all its words', async ({ page, isMobile }) => {
	test.skip(!isMobile, 'picking an area leaves the desktop panel open');
	await stubBorough(page);
	await page.setViewportSize({ width: 320, height: 568 });
	await openMap(page);
	const bar = page.locator('.panel-show');
	await bar.click();
	await page.getByRole('button', { name: 'Borough', exact: true }).click();
	await page.getByRole('combobox', { name: 'Borough' }).selectOption('5');
	await expect(page.locator('#panel')).toBeHidden();
	await expect(bar).toBeFocused();
	const strip = page.locator('.strip');
	await expect(strip).toContainText(/\d summonses.*Staten Island/);
	// the longest names wrap to more lines: the strip grows, and none of the words stick out of it
	const out = await strip.evaluate((el) => {
		el.querySelector('small').textContent = 'The Battery-Governors Island-Ellis Island-Liberty Island (Manhattan) · January 2026 to September 2026';
		const words = document.createRange();
		words.selectNodeContents(el);
		const b = el.getBoundingClientRect(), t = words.getBoundingClientRect();
		return Math.max(b.top - t.top, t.bottom - b.bottom);
	});
	expect(out).toBeLessThanOrEqual(0);
});

test('a filter pressed while a new kind of area loads never gives a total for the old area', async ({ page, isMobile }) => {
	test.skip(isMobile, 'the same code runs on a phone');
	await stubBorough(page);
	let go;
	const held = new Promise((r) => { go = r; });
	await page.route('**/data/boundaries/community_board.geojson', async (route) => { await held; await route.fulfill({ json: { type: 'FeatureCollection', features: [] } }); });
	await openMap(page, '/#/?geo=borough&id=5');
	const said = page.locator('main > [role=status]');
	await expect(said).toContainText('Staten Island');
	await page.getByRole('button', { name: 'Community Board', exact: true }).click();
	await page.getByRole('checkbox', { name: /MOPED/ }).uncheck();
	await expect(said).toHaveText(/^[1-9][\d,]* summonses, All Community Boards, /);
	go();
});

test('keyboard: every stop on the map page shows where focus is', async ({ page, isMobile }) => {
	test.skip(isMobile, 'the same rules draw it on a phone');
	await openMap(page);
	const bad = [];
	let stops = 0;
	for (; stops < 200; stops++) {
		await page.keyboard.press('Tab');
		const at = await page.evaluate(() => {
			const a = document.activeElement;
			if (!a || a === document.body) return null;
			const c = getComputedStyle(a.matches('.mbar') ? a.querySelector('.hit') : a);
			const ring = a.matches('.mbar') ? c.stroke !== 'none' : (c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) >= 2) || c.boxShadow !== 'none'; // MapLibre's buttons use a shadow
			// the map fills its box and the box cuts off what is outside, so its ring has to be inside
			return { ok: ring && (!a.matches('canvas') || parseFloat(c.outlineOffset) <= -parseFloat(c.outlineWidth)), what: `${a.tagName}.${a.getAttribute('class')}` };
		});
		if (!at) break;
		if (!at.ok) bad.push(at.what);
	}
	expect(stops).toBeGreaterThan(20);
	expect(bad).toEqual([]);
});

test('keyboard: focus stays close when the thing pressed goes away', async ({ page, isMobile }) => {
	test.skip(isMobile, 'the same code runs on a phone');
	await inSeptember2026(page);
	await openMap(page);
	const press = async (locator) => { await locator.focus(); await page.keyboard.press('Enter'); };
	await press(page.locator('.mbar').first());
	await expect(page.locator('#h-month')).toBeFocused();
	await press(page.getByRole('button', { name: 'Clear all' }));
	await expect(page.locator('.lede')).toBeFocused();
	// a row in the totals keeps focus while the other rows go, and when they come back
	const row = page.locator('.stats .bars').first().locator('.pick').nth(2);
	const name = await row.locator('.lbl').innerText();
	await press(row);
	await expect(page.locator('.stats .bars').first().locator('.pick')).toHaveCount(1);
	await expect(page.locator('.pick:focus .lbl')).toHaveText(name);
	await press(page.locator('.panel-hide'));
	await expect(page.locator('.panel-show')).toBeFocused();
	const said = page.locator('main > [role=status]');
	const before = await said.innerText();
	await press(page.locator('.fs-chip').first());
	await expect(page.locator('.panel-show')).toBeFocused();
	// the new total is said even with the panel hidden
	await expect(said).not.toHaveText(before);
	await expect(said).toHaveText(/^[\d,]+ summonses, Citywide, /);
	await press(page.locator('.panel-show'));
	await expect(page.locator('.panel-hide')).toBeFocused();
});

test('keyboard: closing a map card leaves focus on the map', async ({ page, isMobile }) => {
	test.skip(isMobile, 'the same code runs on a phone');
	// one made-up station house in the middle of the map
	await page.route('**/data/context/station_houses.geojson', (route) => route.fulfill({ json: { type: 'FeatureCollection', features: [
		{ type: 'Feature', properties: { precinct: '1', name: 'Test', address: '1 Test Street' }, geometry: { type: 'Point', coordinates: [-73.7, 40.5] } }] } }));
	await openMap(page, '/#/?sh=1&lat=40.5&lng=-73.7&zoom=15');
	const close = page.locator('.maplibregl-popup-close-button');
	await expect(async () => {
		await page.locator('.maplibregl-canvas').click();
		await expect(close).toBeVisible({ timeout: 500 });
	}).toPass();
	await close.focus();
	await page.keyboard.press('Enter');
	await expect(close).toHaveCount(0);
	await expect(page.locator('.maplibregl-canvas')).toBeFocused();
});

test('About BikeStat: fits a 320 px screen, and the header never hides a heading or what has focus', async ({ page, browserName }) => {
	await page.goto('/about/#sources');
	await expect(page.locator('#sources')).toBeInViewport();
	const under = (locator) => locator.evaluate((el) => el.getBoundingClientRect().top - document.querySelector('header').getBoundingClientRect().bottom);
	await expect.poll(() => under(page.locator('#sources'))).toBeGreaterThanOrEqual(0);
	await page.evaluate(() => { scrollTo(0, document.body.scrollHeight); [...document.querySelectorAll('main a')].at(-1).focus(); });
	for (let i = 0; i < 25; i++) {
		await page.keyboard.press(browserName === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab'); // Safari's Tab skips links unless Alt is down
		if (await page.evaluate(() => !!document.activeElement.closest('header'))) break;
		expect(await under(page.locator(':focus'))).toBeGreaterThanOrEqual(0);
	}
	await page.setViewportSize({ width: 320, height: 568 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('the 3D button is called what it shows, and says if it is on', async ({ page, isMobile }) => {
	test.skip(isMobile, 'the same button on a phone');
	await openMap(page);
	const tilt = page.getByRole('button', { name: '3D', exact: true });
	await expect(tilt).toHaveAttribute('aria-pressed', 'false');
	await tilt.click();
	await expect(tilt).toHaveAttribute('aria-pressed', 'true');
	await expect(tilt).toHaveText('3D');
	await expect(tilt).toHaveCSS('background-color', 'rgb(35, 89, 168)');
});
