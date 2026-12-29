// Labels (src/lib/labels.js): only what a source says, or the code itself. Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allAreas, categoryLabel, codeLabel, areaLabel, matchesArea, missingMonths, monthSpan, LAW } from '../src/lib/labels.js';

test('categories show the code; DBIKE, which NYPD does not define, is the code alone', () => {
	assert.equal(categoryLabel('BIKE'), 'Bicycle (BIKE)');
	assert.equal(categoryLabel('DBIKE'), 'DBIKE');
	assert.equal(categoryLabel('XYZ'), 'XYZ');
});

test('months not posted: months in a row are one span, also over New Year (#56)', () => {
	const meta = { gaps: ['2020-04', '2026-11', '2026-12', '2027-01'] };
	assert.equal(missingMonths(meta), 'April 2020, November 2026 to January 2027');
	assert.equal(missingMonths(meta, '2026-01', '2026-11'), 'November 2026');
	assert.equal(missingMonths({}), '');
});

test('every area of a kind', () => {
	assert.deepEqual(['borough', 'nypd_precinct', 'neighborhood'].map(allAreas), ['All Boroughs', 'All Police Precincts (where the point is)', 'All Neighborhoods (NTA)']);
});

test('codes carry their law, from the chg_law_cd column description, and no invented description', () => {
	assert.deepEqual(LAW, { VTL: 'NYS Vehicle and Traffic Law', NYC: 'NYC Traffic Rules' });
	assert.equal(codeLabel('NYC', '406B1'), '406B1 · NYC Traffic Rules');
	assert.equal(codeLabel('NYCTRR', '406B1'), '406B1 · NYC Traffic Rules');
	assert.equal(codeLabel('TBTA', '1'), '1 · TBTA');
	assert.equal(codeLabel('ZZ', '1'), '1 · ZZ');
});

test('area labels', () => {
	assert.equal(areaLabel('community_board', '111'), 'Manhattan 11 (MN11)');
	assert.equal(areaLabel('community_board', '164', { jia_names: { 164: { name: 'Central Park' } } }), 'Manhattan Joint Interest Area 164 (Central Park)');
	assert.equal(areaLabel('borough', '4'), 'Queens');
	assert.equal(areaLabel('nypd_precinct', '23'), 'Precinct 23');
	assert.equal(areaLabel('city_council', 8), 'Council District 8');
});

test('monthSpan', () => {
	assert.equal(monthSpan('2026-08', '2026-09'), 'August 2026 to September 2026');
	assert.equal(monthSpan('2026-09', '2026-09'), 'September 2026');
});

test('neighborhoods read "Name (Borough)", from NYC Planning\'s boroname; the id is unchanged', () => {
	const names = { nta_boroughs: { 'Bay Terrace-Clearview': 'Queens', 'Bay Terrace, Staten Island': 'Staten Island', Midtown: 'Manhattan' } };
	assert.equal(areaLabel('neighborhood', 'Bay Terrace-Clearview', names), 'Bay Terrace-Clearview (Queens)');
	assert.equal(areaLabel('neighborhood', 'Bay Terrace, Staten Island', names), 'Bay Terrace (Staten Island)');
	assert.equal(areaLabel('neighborhood', 'Midtown', names), 'Midtown (Manhattan)');
	assert.equal(areaLabel('neighborhood', 'Not In The List', names), 'Not In The List'); // no borough known: the name alone
	assert.equal(areaLabel('neighborhood', 'Midtown'), 'Midtown');
});

test('area search matches every word, borough included', () => {
	assert.ok(matchesArea('Bay Terrace-Clearview (Queens)', 'Bay Terrace Queens'));
	assert.ok(matchesArea('Bay Terrace-Clearview (Queens)', 'queens bay'));
	assert.ok(!matchesArea('Bay Terrace-Clearview (Queens)', 'Bay Terrace Brooklyn'));
	assert.ok(matchesArea('anything', ''));
});
