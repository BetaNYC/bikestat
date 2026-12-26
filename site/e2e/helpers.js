// What the browser tests share.
import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import { CITY_SERVICE_URL } from '../src/lib/basemap.js';

const STYLE = readFileSync(new URL('../tests/fixtures/city_basemap_root.json', import.meta.url), 'utf8');
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

// The street map is the City's own style with empty tiles, so a pull request never waits on the
// City's server. axe cannot read the map's canvas anyway; the credit comes from the style.
export const emptyBasemap = (page) =>
	page.route(`${CITY_SERVICE_URL}/**`, (route) => {
		const url = route.request().url();
		if (url.endsWith('.png')) return route.fulfill({ contentType: 'image/png', body: PIXEL });
		if (url.endsWith('.pbf')) return route.fulfill({ contentType: 'application/x-protobuf', body: '' });
		return route.fulfill({ json: url.endsWith('root.json') ? JSON.parse(STYLE) : {} });
	});

/** Open the map and wait for the totals and the map tip, the last things to appear. */
export async function openMap(page, path = '/') {
	await page.goto(path);
	await expect(page.locator('#map-tips')).toBeVisible({ timeout: 20_000 });
	await expect(page.locator('.stats .big')).toHaveText(/\d/);
}
