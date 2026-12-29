// The NYPD station houses layer (src/lib/stations.js). Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as SH from '../src/lib/stations.js';
import * as X from '../src/lib/context.js';
import { readHash, writeHash } from '../src/lib/state.js';

const house = (precinct, extra = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [-73.96, 40.77] },
	properties: { precinct, name: `${precinct}th Precinct`, address: '153 East 67th Street', borough: 'Manhattan',
		source_url: 'https://www.nyc.gov/site/nypd/bureaus/patrol/precincts-landing.page', checked: '2026-12-04', ...extra } });

test('the shield is the site blue, never the context red', () => {
	const css = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8');
	assert.match(css, new RegExp(`--nys-color-theme: ${SH.BLUE}`, 'i'));
	assert.notEqual(SH.BLUE.toLowerCase(), X.RED.toLowerCase());
	const svg = SH.shieldSVG();
	assert.ok(svg.includes(SH.BLUE));
	assert.ok(!svg.toLowerCase().includes(X.RED.toLowerCase()));
	assert.match(svg, /width="40" height="46"/);
});

test('every house is drawn, whatever the filters', () => {
	const fc = { features: [house(19), house(17), house(22)] };
	assert.deepEqual(SH.visible(fc).features.map((f) => f.properties), [{ k: 0 }, { k: 1 }, { k: 2 }]);
	assert.equal(SH.visible.length, 1); // takes no filter
	assert.equal(SH.visible(null).features.length, 0);
	assert.match(SH.LAYER_SCOPE, /ignores every filter, areas included/);
});

test('on at the start, and kept in the link both ways; a link from before that opens as it was sent (#56)', () => {
	const meta = { min_month: '2018-01', max_month: '2026-09' };
	const sh = (hash) => readHash(hash, meta).f.sh;
	for (const start of ['', '#', '#/', '#/?']) assert.equal(sh(start), true, start);
	assert.equal(sh('#/?sh=1'), true);
	for (const off of ['#/?start=2026-01&end=2026-09&geo=citywide', '#/?geo=senate&id=29', '#/?sh=0', '#/?sh=yes']) assert.equal(sh(off), false, off);
	for (const on of [true, false]) {
		const h = writeHash({ ...readHash('', meta).f, sh: on }, null);
		assert.match(h, on ? /sh=1/ : /sh=0/);
		assert.equal(sh(h), on);
	}
});

test('card: the house, its address, one source line', () => {
	assert.equal(SH.title({ precinct: 19 }), 'NYPD 19th Precinct station house');
	assert.equal(SH.title({ precinct: 1 }), 'NYPD 1st Precinct station house');
	assert.equal(SH.title({ precinct: 103 }), 'NYPD 103rd Precinct station house');
	assert.equal(SH.title({ precinct: 111 }), 'NYPD 111th Precinct station house');
	assert.equal(SH.title({ precinct: 14 }), 'NYPD Midtown South Precinct (14th) station house');
	assert.equal(SH.title({ precinct: 22 }), 'NYPD Central Park Precinct (22nd) station house');
	const html = SH.popup(house(19).properties);
	assert.match(html, /<h4>NYPD 19th Precinct station house<\/h4>/);
	assert.match(html, /153 East 67th Street, Manhattan/);
	assert.equal((html.match(/<a /g) ?? []).length, 1);
	assert.match(html, /href="https:\/\/www\.nyc\.gov\/site\/nypd\/bureaus\/patrol\/precincts-landing\.page"/);
	assert.match(html, /placed on the map by BetaNYC/);
	// text is escaped and the link stays on nyc.gov
	const odd = SH.popup(house(5, { address: '<b>19 Elizabeth</b>', source_url: 'javascript:alert(1)' }).properties);
	assert.match(odd, /&lt;b&gt;19 Elizabeth/);
	assert.doesNotMatch(odd, /javascript:/);
	// no numbers about summonses on the card
	assert.doesNotMatch(html, /summons/i);
});
