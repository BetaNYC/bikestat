// New Year, on pretend data: NYPD posts nothing new, then Year to Date starts over and 2026 is in no file of
// NYPD's (our copy fills in), then Historic has it. The files themselves: pipeline/tests (test_new_year_...).
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '@playwright/test';
import { changeNotes, clockAt, emptyBasemap, openMap } from './helpers.js';

const TO_2026 = Array.from({ length: 9 }, (_, i) => 2018 + i);
const JANUARY = { years: [...TO_2026, 2027], min_month: '2018-01', max_month: '2027-01', max_date: '2027-01-31' };
const CSV = 'evnt_key,violation_date,chg_law_cd,violation_code,veh_category,community_board,neighborhood\nJ,YEAR-01-02,NYC,406B1,BIKE,101,Midtown\nD,YEAR-12-30,NYC,406B1,BIKE,101,Midtown\n';
const yearOf = (route) => route.request().url().match(/(\d{4})\.\w+$/)[1];

/** Open the page with these notes, on this day. Every year is a copy of 2026's file, with its own year in it. */
async function open(page, notes, link, now = '2027-02-20T12:00:00-05:00') {
	const file = await (await page.request.get('/data/packed/summons-2026.bin')).body();
	await emptyBasemap(page);
	await clockAt(page, now);
	await changeNotes(page, () => ({ sums: {}, bytes: {}, kept_years: {}, gaps: [], ...notes }));
	await page.route('**/data/packed/summons-*.bin', (route) => route.fulfill({ body: Buffer.from(file.toString('latin1').replace('"year":2026', `"year":${yearOf(route)}`), 'latin1') }));
	await page.route('**/data/summons/*.csv', (route) => route.fulfill({ body: CSV.replaceAll('YEAR', yearOf(route)).replace('2026-12-30', notes.max_date < '2026-12-30' ? notes.max_date : '2026-12-30') }));
	await openMap(page, link);
}
const lede = (page) => page.locator('.stats .lede .sub');
const presets = (page) => page.locator('.dates + .chips button');
const years = (page) => page.locator('.stats h3:text-is("By year") + ul .lbl');
const dates = (page) => page.locator('.dates select').evaluateAll((all) => all.map((s) => s.selectedOptions[0].textContent).join(' '));
const noNonsense = async (page) => { for (const at of ['.stats', '.filters']) await expect(page.locator(at)).not.toContainText(/NaN|undefined|null|Infinity|unknown/); expect(await page.locator('.months').evaluateAll((all) => all.map((s) => s.outerHTML).join())).not.toMatch(/NaN|Infinity/); };
async function csv(page) {
	const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download these summonses (CSV)' }).click()]);
	return [file.suggestedFilename(), ...readFileSync(await file.path(), 'utf8').split('\n').slice(1).map((line) => line.split(',')[1])];
}
test.beforeEach(({ isMobile }) => test.skip(isMobile, 'the same code runs on a phone'));

const SEPTEMBER = { years: TO_2026, min_month: '2018-01', max_month: '2026-09', max_date: '2026-09-30' };
const NOT_YET = 'NYPD has not posted October 2026 to December 2026 yet';

test('a: the last minutes of 2026', async ({ page }) => {
	await open(page, SEPTEMBER, '/', '2026-12-31T23:50:00-05:00');
	await expect(lede(page)).toHaveText('Citywide · January 2026 to September 2026');
	await expect(presets(page)).toHaveText(['2026 so far', '2025', 'All years']);
	await noNonsense(page);
});

for (const now of ['2027-01-01T00:01:00-05:00', '2027-01-02T09:00:00-05:00', '2027-01-08T12:00:00-05:00']) test(`a: ${now.slice(0, 10)}, and NYPD has posted nothing new: 2027 is on, and 2026 is a full year (#56)`, async ({ page }) => {
	await open(page, SEPTEMBER, '/', now);
	const said = page.locator('.body > [role=status]');
	await expect(presets(page)).toHaveText(['2027 so far', '2026', 'All years']);
	for (const which of ['From year', 'To year']) await expect(page.getByLabel(which).locator('option').first()).toHaveText('2027');
	await expect(lede(page)).toHaveText('Citywide · January 2026 to December 2026'); // not an empty 2027
	await expect(said).toHaveText(new RegExp(`^[1-9][\\d,]* summonses \\(${NOT_YET}\\), Citywide`));
	await expect(page.locator('.mbar')).toHaveCount(12);
	await expect(page.locator('.applied')).toHaveCount(0);
	await noNonsense(page);
	await presets(page).nth(0).click();
	await expect(said).toHaveText('0 summonses (NYPD has not posted January 2027 yet), Citywide, January 2027');
	await expect(page.locator('.stats')).toContainText("NYPD's files have nothing for January 2027. It does not mean there were no summonses.");
	await expect(page.locator('.stats')).toContainText('One month: not posted.');
	await expect(page.getByRole('button', { name: 'No summonses to download' })).toHaveAttribute('aria-disabled', 'true');
	await noNonsense(page);
	await presets(page).nth(1).click();
	await expect(lede(page)).toHaveText('Citywide · January 2026 to December 2026');
	expect(await csv(page)).toEqual(['bikestat_2026-01_2026-12.csv', '2026-01-02', '2026-09-30']); // nothing after what NYPD posted
	await presets(page).nth(2).click();
	await expect(years(page)).toHaveText(TO_2026.map(String));
	await noNonsense(page);
	await page.goto('/about/');
	await expect(page.locator('h1 + p')).toHaveText('Summonses from January 1, 2018 to September 30, 2026.'); // what the data has
});

const LONGEST = 'The Battery-Governors Island-Ellis Island-Liberty Island';
for (const [width, height] of [[377, 580], [320, 568]]) test(`a: the longer words in January, at 200 percent text on a ${width} by ${height} phone: every button stays in reach (#56)`, async ({ page }) => {
	await page.setViewportSize({ width, height });
	await page.route('**/data/boundaries/**', (route) => route.fulfill({ status: 404 })); // the box that says so must not cover a button either
	await open(page, SEPTEMBER, `/#/?geo=neighborhood&id=${encodeURIComponent(LONGEST)}`, '2027-01-02T09:00:00-05:00');
	await page.addStyleTag({ content: 'html { font-size: 200%; }' });
	await expect(page.locator('.strip')).toContainText(NOT_YET);
	await expect(page.locator('.strip')).toContainText(LONGEST);
	const box = (sel) => page.locator(sel).evaluate((e) => e.getBoundingClientRect().toJSON());
	const [show, map, strip, tools] = [await box('.panel-show'), await box('.mapwrap'), await box('.strip'), await box('.tools')];
	expect(show.height).toBeGreaterThanOrEqual(44);
	expect(show.top).toBeGreaterThanOrEqual(tools.bottom);
	expect(show.bottom).toBeLessThanOrEqual(strip.top);
	expect(tools.top).toBeGreaterThanOrEqual(map.top);
	expect(strip.bottom).toBeLessThanOrEqual(height);
	await expect(page.getByRole('alert')).toContainText('The district lines could not load');
	expect((await box('.floating')).bottom).toBeLessThanOrEqual(show.top);
	await expect(page.locator('.strip')).toHaveAttribute('tabindex', '0'); // it scrolls, so the keyboard can reach it
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	await page.locator('.panel-show').click();
	await expect(page.locator('#panel')).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	expect(await page.locator('.head').evaluate((h) => h.scrollWidth <= h.clientWidth)).toBe(true);
	const [title, reset, close] = [await box('.head h2'), await box('.reset'), await box('.panel-hide')];
	expect(close.width).toBe(44);
	expect(reset.left - title.right).toBeGreaterThanOrEqual(8);
});

test('a: a phone on its side still says that no street map loaded', async ({ page }) => {
	await page.setViewportSize({ width: 667, height: 375 });
	await emptyBasemap(page);
	await page.route(/arcgis\.com|openfreemap\.org/, (route) => route.abort());
	await openMap(page);
	await expect(page.locator('#map-tips')).toBeVisible();
	await expect(page.locator('#map-tips')).toContainText(/street map/i);
});

test('a: a page left open over midnight turns the year by itself; picked dates stay (#56)', async ({ page }) => {
	await open(page, SEPTEMBER, '/', '2026-12-31T23:50:00-05:00');
	await expect(presets(page)).toHaveText(['2026 so far', '2025', 'All years']);
	await page.clock.fastForward('15:00');
	await expect(presets(page)).toHaveText(['2027 so far', '2026', 'All years']);
	await expect(lede(page)).toHaveText('Citywide · January 2026 to December 2026');
	await expect(page.locator('.applied')).toHaveCount(0);
});

test('a: February, and still nothing of 2027: no month is said to be 0 (#56)', async ({ page }) => {
	await open(page, SEPTEMBER, '/#/?start=2027-01', '2027-02-10T12:00:00-05:00');
	await expect(page.locator('.mbar')).toHaveCount(2);
	await expect(page.locator('.mbar').last()).toHaveAccessibleName(/^February 2027: not posted/);
	await expect(page.locator('.stats')).not.toContainText('Highest month');
});

test('a: dates picked before midnight stay picked after it (#56)', async ({ page }) => {
	await open(page, SEPTEMBER, '/#/?start=2026-03&end=2026-05', '2026-12-31T23:50:00-05:00');
	await page.clock.fastForward('15:00');
	await expect(presets(page)).toHaveText(['2027 so far', '2026', 'All years']);
	await expect(lede(page)).toHaveText('Citywide · March 2026 to May 2026');
});

test('a: 2026 is all there, and nothing of 2027', async ({ page }) => {
	await open(page, { ...SEPTEMBER, max_month: '2026-12', max_date: '2026-12-31' }, '/', '2027-01-20T12:00:00-05:00');
	await expect(lede(page)).toHaveText('Citywide · January 2026 to December 2026');
	await expect(presets(page)).toHaveText(['2027 so far', '2026', 'All years']);
	await expect(page.locator('.mbar')).toHaveCount(12);
	await expect(page.locator('.stats')).not.toContainText("NYPD's files have nothing");
	await noNonsense(page);
});

test('b: one month of 2027, and the end of 2026 was never posted', async ({ page }) => {
	const missing = "NYPD's files have nothing for October 2026 to December 2026.";
	await open(page, { ...JANUARY, gaps: ['2026-10', '2026-11', '2026-12'], kept_years: { 2026: 1793890800 } });
	await expect(lede(page)).toHaveText('Citywide · January 2027');
	await expect(page.locator('.stats')).not.toContainText(missing);
	await presets(page).nth(1).click();
	await expect(page.locator('.stats')).toContainText(missing);
	await expect(page.locator('.mbar').last()).toHaveAccessibleName(/^December 2026: /);
	await noNonsense(page);
	await page.goto('/about/');
	await expect(page.locator('h1 + p')).toHaveText(`Summonses from January 1, 2018 to January 31, 2027. ${missing}`);
	await expect(page.locator('.about')).toContainText(/2026: NYPD's files do not have this year now.*from NYPD's file of November 5, 2026/s);
});

test('b: with the filters closed, a month that was never posted is not just a zero', async ({ page }) => {
	await open(page, { ...JANUARY, gaps: ['2026-10', '2026-11', '2026-12'] }, '/#/?start=2026-10&end=2026-10');
	const said = /^[\d,]+ summonses \(NYPD has not posted October 2026 yet\)/;
	await page.getByRole('button', { name: 'Close map options' }).click();
	await expect(page.locator('.fs-total')).toHaveText(said);
	await expect(page.locator('.body > [role=status]')).toHaveText(said);
	await page.setViewportSize({ width: 377, height: 700 });
	await expect(page.locator('.strip')).toContainText(said);
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.getByRole('button', { name: 'Map options', exact: true }).click();
	await presets(page).nth(0).click(); // January 2027
	await expect(page.locator('.body > [role=status]')).toHaveText(/^[\d,]+ summonses, Citywide/);
});

test('c: one month of 2027, and all of 2026: the totals, the buttons, the menus, the chart and the CSV', async ({ page }) => {
	await open(page, JANUARY);
	await expect(lede(page)).toHaveText('Citywide · January 2027');
	await expect(presets(page)).toHaveText(['2027 so far', '2026', 'All years']);
	await expect(page.getByLabel('To year').locator('option')).toHaveText([...JANUARY.years].reverse().map(String));
	await expect(page.locator('.stats')).toContainText(/One month: [1-9][\d,]*\./);
	await noNonsense(page);
	expect(await csv(page)).toEqual(['bikestat_2027-01_2027-01.csv', '2027-01-02']);
	await page.getByLabel('From month').selectOption('9'); // there is no September 2027
	expect(await dates(page)).toBe('2027 January 2027 January');
	await presets(page).nth(1).click();
	await expect(years(page)).toHaveText(['2026']);
	await expect(page.locator('.mbar')).toHaveCount(12);
	await expect(page.locator('.stats')).not.toContainText("NYPD's files have nothing");
	expect(await csv(page)).toEqual(['bikestat_2026-01_2026-12.csv', '2026-01-02', '2026-12-30']);
	await presets(page).nth(2).click();
	await expect(years(page)).toHaveText(JANUARY.years.map(String));
	await expect(page.locator('.mbar')).toHaveCount(9 * 12 + 1);
	await noNonsense(page);
	await presets(page).nth(0).click();
	await expect(lede(page)).toHaveText('Citywide · January 2027');
});

test('c: a link from last year still opens last year', async ({ page }) => {
	await open(page, JANUARY, '/#/?start=2026-01&end=2026-09');
	await expect(lede(page)).toHaveText('Citywide · January 2026 to September 2026');
	await expect(years(page)).toHaveText(['2026']);
	expect(await dates(page)).toBe('2026 January 2026 September');
});
