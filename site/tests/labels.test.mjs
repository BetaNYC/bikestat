// Labels (src/lib/labels.js): only what a source says, or the code itself. Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categoryLabel, codeLabel, areaLabel, monthSpan, LAW } from '../src/lib/labels.js';

test('categories show the code; DBIKE, which NYPD does not define, is the code alone', () => {
	assert.equal(categoryLabel('BIKE'), 'Bicycle (BIKE)');
	assert.equal(categoryLabel('DBIKE'), 'DBIKE');
	assert.equal(categoryLabel('XYZ'), 'XYZ');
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
	assert.equal(areaLabel('community_board', '164', { 164: { name: 'Central Park' } }), 'Manhattan Joint Interest Area 164 (Central Park)');
	assert.equal(areaLabel('borough', '4'), 'Queens');
	assert.equal(areaLabel('nypd_precinct', '23'), 'Precinct 23');
	assert.equal(areaLabel('city_council', 8), 'Council District 8');
});

test('monthSpan', () => {
	assert.equal(monthSpan('2026-08', '2026-09'), 'August 2026 to September 2026');
	assert.equal(monthSpan('2026-09', '2026-09'), 'September 2026');
});
