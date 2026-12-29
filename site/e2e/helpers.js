// What the browser tests share.
import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import { CITY_SERVICE_URL } from '../src/lib/basemap.js';

const STYLE = readFileSync(new URL('../tests/fixtures/city_basemap_root.json', import.meta.url), 'utf8');
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

// The street map is the City's own style with empty tiles, so a pull request never waits on the
// City's server. axe cannot read the map's canvas anyway; the credit comes from the style.
// Every test starts here, so this sets the day too: in January, before NYPD posts, the page says more (new-year.spec.js).
export const emptyBasemap = async (page) => {
	await clockAt(page, '2026-12-15T12:00:00-05:00');
	await page.route(`${CITY_SERVICE_URL}/**`, (route) => {
		const url = route.request().url();
		if (url.endsWith('.png')) return route.fulfill({ contentType: 'image/png', body: PIXEL });
		if (url.endsWith('.pbf')) return route.fulfill({ contentType: 'application/x-protobuf', body: '' });
		return route.fulfill({ json: url.endsWith('root.json') ? JSON.parse(STYLE) : {} });
	});
};

const changes = new WeakMap();
/** Change the notes about the data (meta.json) for this test. Call it before the page opens; every change counts.
 * @param {import('@playwright/test').Page} page @param {(notes: any) => any} change */
export async function changeNotes(page, change) {
	if (changes.has(page)) return void changes.get(page).push(change);
	const all = [change];
	changes.set(page, all);
	await page.route('**/data/meta.json', async (route) => {
		const response = await route.fetch();
		await route.fulfill({ response, json: all.reduce((notes, f) => ({ ...notes, ...f(notes) }), await response.json()) });
	});
}
/** This test makes up these data files, so the notes must not know their checksums. @param {RegExp} files */
export const standIns = (page, files) => changeNotes(page, ({ sums = {} }) => ({ sums: Object.fromEntries(Object.entries(sums).filter(([name]) => !files.test(name))) }));
/** The computer's clock says this, and runs on from there. Call it before the page opens.
 * @param {import('@playwright/test').Page} page @param {string} time */
export const clockAt = (page, time) => page.clock.install({ time: new Date(time) });
/** The data ends in September 2026, whenever the test runs: for tests that need a year with several months. */
export const inSeptember2026 = (page) => changeNotes(page, ({ years }) => ({ years: years.filter((y) => y <= 2026), max_month: '2026-09', max_date: '2026-09-30' }));

/** Open the map and wait for the totals and the map tip, the last things to appear. */
export async function openMap(page, path = '/') {
	await page.goto(path);
	await expect(page.locator('#map-tips')).toBeVisible({ timeout: 20_000 });
	await expect(page.locator('.stats .big')).toHaveText(/\d/);
}
