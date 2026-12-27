import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FT_TO_M, boxOf, circle, distanceM, featureAt, inRing, inShape } from '../shapes.js';
import { canCount, crosses, findMe, isRough, privateSpots } from '../near.js';

const square = (a, b) => [[a, a], [b, a], [b, b], [a, b], [a, a]];
const donut = { type: 'Polygon', coordinates: [square(0, 10), square(4, 6)] };

test('distance: City Hall to the Empire State Building is about 4.3 km, and the same both ways', () => {
	const m = distanceM(-74.006, 40.7128, -73.9857, 40.7484);
	assert.ok(Math.abs(m - 4310) < 30, String(m));
	assert.equal(distanceM(-73.9857, 40.7484, -74.006, 40.7128), m);
	assert.equal(distanceM(-74, 40.7, -74, 40.7), 0);
});

test('circle: closed, starts due north, every corner the right distance away', () => {
	const c = circle([-73.95, 40.7], 500);
	assert.equal(c.length, 65);
	assert.deepEqual(c[0], c[64]);
	assert.ok(c[0][1] > 40.7 && Math.abs(c[0][0] + 73.95) < 1e-9);
	for (const [x, y] of c) assert.ok(Math.abs(distanceM(-73.95, 40.7, x, y) - 500 * FT_TO_M) < 0.001);
	assert.equal(circle([0, 0], 10, 4).length, 5);
});

test('point in shape: holes are outside, many parts count, no shape is never a yes', () => {
	assert.equal(inShape(1, 1, donut), true);
	assert.equal(inShape(5, 5, donut), false);
	assert.equal(inShape(11, 1, donut), false);
	assert.equal(inShape(21, 21, { type: 'MultiPolygon', coordinates: [donut.coordinates, [square(20, 22)]] }), true);
	for (const g of [null, undefined, { type: 'Point', coordinates: [1, 1] }]) assert.equal(inShape(1, 1, g), false);
	assert.equal(inRing(1, 1, square(0, 10).slice(0, 4)), true, 'an open ring works too');
	const shapes = { features: [{ id: 'a', geometry: null }, { id: 'b', geometry: donut }] };
	assert.equal(featureAt(1, 1, shapes).id, 'b');
	assert.equal(featureAt(5, 5, shapes), null);
	assert.equal(featureAt(5, 5, null), null);
	const whole = { type: 'Feature', properties: {}, geometry: donut };
	assert.deepEqual([inShape(1, 1, whole), inShape(5, 5, whole), inShape(1, 1, { type: 'Feature', geometry: null })], [true, false, false], 'a whole feature works too');
	assert.deepEqual(boxOf([[1, 5], [-2, 3], [0, 9]]), [[-2, 3], [1, 9]]);
});

test('a point on the line between two districts is in exactly one of them', () => {
	const left = [[0, 0], [5, 0], [5, 10], [0, 10]], right = [[5, 0], [10, 0], [10, 10], [5, 10]];
	for (const y of [0, 2.5, 9.99]) assert.equal(Number(inRing(5, y, left)) + Number(inRing(5, y, right)), 1);
});

test('near me: asks for one fresh reading, and says why it failed', async () => {
	let asked;
	const here = await findMe({ getCurrentPosition: (ok, _, o) => { asked = o; ok({ coords: { longitude: -73.95, latitude: 40.7, accuracy: 20 } }); } });
	assert.deepEqual(here, { lon: -73.95, lat: 40.7, m: 20 });
	assert.equal(asked.maximumAge, 0);
	for (const code of [1, 2, 3]) await assert.rejects(findMe({ getCurrentPosition: (_, no) => no({ code }) }), { code });
	await assert.rejects(findMe(null), { code: 2 });
	assert.deepEqual([20, 40, 304, 400].map((m) => [isRough({ m }), canCount({ m })]), [[false, true], [true, true], [true, true], [true, false]]);
	assert.equal(crosses({ lon: 0.0001, lat: 1, m: 5 }, 1000, donut), true);
	assert.equal(crosses({ lon: 1, lat: 1, m: 5 }, 1000, donut), false);
});

test('near a district line: a small hole or a thin gap counts, and so does any side', () => {
	const at = { lon: -74, lat: 40.7, m: 5 }, box = (x, y, w, h = w) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
	const big = box(-74.01, 40.69, 0.02);
	assert.equal(crosses(at, 1000, { type: 'Polygon', coordinates: [big] }), false);
	assert.equal(crosses(at, 1000, { type: 'Polygon', coordinates: [big, box(-73.999, 40.701, 0.0005)] }), true, 'a hole inside the circle');
	assert.equal(crosses(at, 1000, { type: 'Polygon', coordinates: [big, box(-74.005, 40.70201, 0.01, 0.00001)] }), true, 'a crack one meter wide, with its corners far off');
	assert.equal(crosses(at, 1000, { type: 'Polygon', coordinates: [box(-74.0036, 40.69, 0.02)] }), true, '304 m to the west');
	assert.equal(crosses(at, 1000, { type: 'Polygon', coordinates: [box(-74.00365, 40.69, 0.02)] }), false, '308 m');
	assert.equal(crosses(at, 1000, { type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: [[box(1, 1, 1)], [big]] } }), false);
	assert.equal(crosses(at, 1000, null), true);
});

test('private spots: a link within a kilometer of any of them is held back, for the whole visit', () => {
	const spots = privateSpots();
	assert.equal(spots.hides(-73.95, 40.7), false);
	spots.add(-73.95, 40.7);
	spots.add(-73.8, 40.6);
	assert.equal(spots.hides(-73.95, 40.7089), true);
	assert.equal(spots.hides(-73.95, 40.7091), false);
	assert.equal(spots.hides(-73.8, 40.6), true);
});
