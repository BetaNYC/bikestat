// New Year, on pretend data: NYPD posts nothing new, then Year to Date starts over and 2026 is in no file of
// NYPD's (our copy fills in), then Historic has it. The files themselves: pipeline/tests (test_new_year_...).
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { changeNotes, emptyBasemap, openMap } from './helpers.js';

const TO_2026 = Array.from({ length: 9 }, (_, i) => 2018 + i);
const JANUARY = { years: [...TO_2026, 2027], min_month: '2018-01', max_month: '2027-01', max_date: '2027-01-31' };
const CSV = 'evnt_key,violation_date,chg_law_cd,violation_code,veh_category,community_board,neighborhood\nJ,YEAR-01-02,NYC,406B1,BIKE,101,Midtown\nD,YEAR-12-30,NYC,406B1,BIKE,101,Midtown\n';
const yearOf = (route) => route.request().url().match(/(\d{4})\.\w+$/)[1];

/** Open the page with these notes. Every year is a copy of 2026's file, with its own year in it. */
async function open(page, notes, link) {
	const file = await (await page.request.get('/data/packed/summons-2026.bin')).body();
	await emptyBasemap(page);
	await changeNotes(page, () => ({ sums: {}, bytes: {}, kept_years: {}, gaps: [], ...notes }));
	await page.route('**/data/packed/summons-*.bin', (route) => route.fulfill({ body: Buffer.from(file.toString('latin1').replace('"year":2026', `"year":${yearOf(route)}`), 'latin1') }));
	await page.route('**/data/summons/*.csv', (route) => route.fulfill({ body: CSV.replaceAll('YEAR', yearOf(route)) }));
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

test('a: January, and NYPD has posted nothing new', async ({ page }) => {
	await open(page, { years: TO_2026, min_month: '2018-01', max_month: '2026-09', max_date: '2026-09-30' });
	await expect(lede(page)).toHaveText('Citywide · January 2026 to September 2026');
	await expect(presets(page)).toHaveText(['2026 so far', '2025', 'All years']);
	await noNonsense(page);
});

test('a: 2026 is all there, so it is not "so far" any more', async ({ page }) => {
	await open(page, { years: TO_2026, min_month: '2018-01', max_month: '2026-12', max_date: '2026-12-31' });
	await expect(lede(page)).toHaveText('Citywide · January 2026 to December 2026');
	await expect(presets(page)).toHaveText(['2026', '2025', 'All years']);
	await expect(page.locator('.mbar')).toHaveCount(12);
	await noNonsense(page);
});

test('b: one month of 2027, and the end of 2026 was never posted', async ({ page }) => {
	const missing = "NYPD's files have nothing for October 2026, November 2026, December 2026.";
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
	expect(await dates(page)).toBe('January 2027 January 2027');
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
	expect(await dates(page)).toBe('January 2026 September 2026');
});
