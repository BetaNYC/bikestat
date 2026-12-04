// The context layers (src/lib/context.js). Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as X from '../src/lib/context.js';
import { lighten, LIGHTEN_FILL } from '../src/lib/basemap.js';

const f = (over = {}) => ({ startDate: '2020-01', endDate: '2020-12', geo: 'citywide', identifier: '', ...over });
const death = (id, ym, lon, lat, extra = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] },
	properties: { collision_id: id, ym, crash_date: `${String(ym).slice(0, 4)}-${String(ym).slice(4)}-07`, community_board: 301,
		city_council: 33, neighborhood: 'Williamsburg', ...extra } });
const ghost = (id, lon, lat, extra = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] },
	properties: { osm_type: 'node', osm_id: id, tags: { memorial: 'ghost_bike' }, community_board: 301, city_council: 33,
		neighborhood: 'Williamsburg', ...extra } });

test('layers in the link: ctx=deaths,ghosts, unknown names dropped, off by default', () => {
	assert.deepEqual(X.readLayers('ghosts, DEATHS,nope'), { deaths: true, ghosts: true });
	assert.deepEqual(X.readLayers(null), { deaths: false, ghosts: false });
	assert.equal(X.writeLayers({ deaths: false, ghosts: true }), 'ghosts');
	assert.equal(X.writeLayers({}), '');
});

test('area: borough, numbered districts and neighborhoods, as the summons filter', () => {
	const p = { community_board: 301, city_council: 33, neighborhood: 'Williamsburg' };
	assert.ok(X.inArea(p, 'citywide', ''));
	assert.ok(X.inArea(p, 'borough', '3'));
	assert.ok(!X.inArea(p, 'borough', '1'));
	assert.ok(X.inArea(p, 'city_council', '33'));
	assert.ok(!X.inArea(p, 'city_council', '34'));
	assert.ok(X.inArea(p, 'neighborhood', 'Williamsburg'));
	assert.ok(!X.inArea({}, 'nypd_precinct', '90'), 'a point in no precinct is not in any');
	assert.ok(X.inArea(p, 'city_council', ''), 'a type with no area picked shows all');
});

test('deaths follow the months and area; ghost bikes the area only', () => {
	const deaths = { features: [death('a', 202003, -73.95, 40.71), death('b', 201912, -73.95, 40.71), death('c', 202005, -73.9, 40.7, { community_board: 101, city_council: 1 })] };
	const shown = X.visible(deaths, 'deaths', f({ geo: 'borough', identifier: '3' }));
	assert.deepEqual(shown.features.map((x) => x.properties.k), [0]);
	assert.equal(X.visible(deaths, 'deaths', f()).features.length, 2);
	const ghosts = { features: [ghost(1, -73.95, 40.71), ghost(2, -73.9, 40.7, { community_board: 101, city_council: 1 })] };
	assert.deepEqual(X.visible(ghosts, 'ghosts', f({ startDate: '2026-01', endDate: '2026-01', geo: 'city_council', identifier: '1' }))
		.features.map((x) => x.properties.k), [1]);
});

test('a link line only when both ends are drawn', () => {
	const link = { ghost: 'node/7', method: 'nearby', distance_m: 20, days_apart: 3, crash_candidates: 1 };
	const deaths = { features: [death('a', 202003, -73.95, 40.71, { ghost_link: link }), death('b', 202004, -73.9, 40.7)] };
	const ghosts = { features: [ghost(7, -73.9502, 40.7101)] };
	const lines = X.linkLines(deaths, ghosts, X.visible(deaths, 'deaths', f()), X.visible(ghosts, 'ghosts', f()));
	assert.equal(lines.features.length, 1);
	assert.deepEqual(lines.features[0].geometry.coordinates, [[-73.95, 40.71], [-73.9502, 40.7101]]);
	assert.equal(X.linkLines(deaths, ghosts, X.visible(deaths, 'deaths', f()), { features: [] }).features.length, 0);
	assert.equal(X.linkLines(deaths, ghosts, X.visible(deaths, 'deaths', f({ startDate: '2021-01', endDate: '2021-02' })),
		X.visible(ghosts, 'ghosts', f())).features.length, 0);
});

test('link sentences: a nearby match is a possible match, never a fact; two candidates are named', () => {
	const near = { method: 'nearby', distance_m: 30, days_apart: 12, crash_candidates: 2, ghost_candidates: 1, crash_date: '2023-05-01' };
	const c = X.crashLinkText(near);
	assert.match(c, /^Possible match: a ghost bike about 30 m away, placed 12 days after this crash\./);
	assert.match(c, /not proof/);
	assert.match(c, /2 ghost bikes were candidates; the nearest is shown/);
	assert.match(X.ghostLinkText(near), /^Possible match: a crash record about 30 m away, on May 1, 2023, 12 days before this ghost bike was placed\./);
	const tag = { ...near, method: 'tag', days_apart: null, crash_candidates: 1 };
	assert.match(X.crashLinkText(tag, { start_date: '2020-09' }), /^Linked ghost bike about 30 m away, placed 2020-09 \(OpenStreetMap start_date\): its text gives this crash's date\./);
	assert.equal(X.crashLinkText(null), '');
	assert.match(X.crashLinkText({ ...near, days_apart: 1, crash_candidates: 1 }), /placed 1 day after/);
});

test('popups: what the layer promises, escaped, with the OSM link and credit', () => {
	const d = X.deathPopup({ crash_date: '2020-09-07', crash_time: '9:05', on_street_name: 'WILLIAMSBURG STREET EAST', cross_street_name: 'WYTHE AVENUE',
		borough: 'BROOKLYN', zip_code: '11211', number_of_cyclist_killed: 1, number_of_cyclist_injured: 0, number_of_persons_killed: 1,
		number_of_persons_injured: 2, number_of_motorist_injured: 2, collision_id: '<x>' });
	assert.match(d, /September 7, 2020, 9:05/);
	assert.match(d, /WILLIAMSBURG STREET EAST at WYTHE AVENUE, BROOKLYN 11211/);
	assert.match(d, /<th scope="row">Cyclists<\/th><td>1<\/td><td>0<\/td>/);
	assert.match(d, /<th scope="row">Motorists \(vehicle occupants\)<\/th><td>0<\/td><td>2<\/td>/);
	assert.match(d, /not a summons/);
	assert.ok(!d.includes('<x>'));
	const g = X.ghostPopup({ osm_type: 'node', osm_id: 8390776327, tags: { name: 'Robyn Hightman', 'removed:historic': 'memorial', inscription: 'A & B' } });
	assert.match(g, /<h4>Robyn Hightman<\/h4>/);
	assert.match(g, /https:\/\/www\.openstreetmap\.org\/node\/8390776327/);
	assert.match(g, /OpenStreetMap marks this memorial as removed \(removed:historic=memorial\)/);
	assert.match(g, /A &amp; B/);
	assert.match(g, /openstreetmap\.org\/copyright/);
	assert.match(X.ghostPopup({ osm_type: 'node', osm_id: 1, tags: {} }), /<h4>Ghost bike<\/h4>/);
});

test('no correlation numbers in the words the layers show', () => {
	const words = [X.crashLinkText({ method: 'nearby', distance_m: 1, days_apart: 1, crash_candidates: 1 }), X.LAYER_LABEL.deaths, X.LAYER_LABEL.ghosts].join(' ');
	assert.doesNotMatch(words, /correlat|per summons|rate|ratio|%/i);
});

// WCAG 2.2 SC 1.4.11: 3:1 for graphical objects. The markers' outer line is OUTLINE; inside it
// the white body sets them off the dark chips and columns.
const lum = (hex) => {
	const [r, g, b] = hex.match(/\w\w/g).map((h) => parseInt(h, 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

test('markers: the outer line reaches 3:1 on every basemap fill, the red on white and on the line', () => {
	const fills = ['#f5f0ea', '#edeceb', '#ccc9c4', '#dcdbda', '#bfbdb8', '#96a797', '#88a9bc', '#f2f3f0', '#eaeae6', '#c2c8ca'];
	for (const bg of [...fills, ...fills.map((x) => lighten(x, LIGHTEN_FILL))]) assert.ok(contrast(X.OUTLINE, bg) >= 3, bg);
	assert.ok(contrast(X.RED, '#ffffff') >= 3);
	assert.ok(contrast('#ffffff', X.OUTLINE) >= 3);
	assert.ok(contrast(X.LINK_COLOR, '#f5f0ea') >= 3);
	// two different shapes, not just two colors
	assert.match(X.markerSVG('deaths'), /<circle/);
	assert.match(X.markerSVG('ghosts'), /<path d="M12 29C/);
	assert.match(X.markerSVG('deaths', 1), /width="24" height="24"/);
});
