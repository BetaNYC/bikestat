import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WHOLE, columnLayer, diskPx, diskSize, tooTall } from '../columns.js';
import { chipView, discRing, discSize, metersPerPixel, mixChips, unitHeight } from '../piles.js';
import { distanceM } from '../shapes.js';

test('the squeeze is offered only when the tallest column does not fit, and then it fits exactly', () => {
	const h = 800;
	assert.equal(tooTall(Math.floor((WHOLE * h) / diskPx(h)), h), false);
	assert.equal(tooTall(3437, h), true);
	assert.ok(diskPx(200) >= 2.5 && diskPx(4000) <= 5);
	assert.equal(diskSize(3437, h, 0).step, diskPx(h));
	assert.ok(Math.abs(diskSize(3437, h, 1).step * 3437 - WHOLE * h) < 1e-6);
	assert.equal(diskSize(3, h, 1).step, diskPx(h), 'a short column is not squeezed');
	assert.equal(diskSize(0, h, 1).step, diskPx(h), 'no columns');
});

/** A graphics card that only remembers. */
function fakeMap() {
	const drawn = { uploads: [], pieces: null, deleted: 0 };
	const special = {
		bufferData: (_, data) => drawn.uploads.push(data),
		drawArraysInstanced: (_, __, ___, n) => (drawn.pieces = n),
		getProgramParameter: () => true
	};
	const gl = new Proxy(special, { get: (t, k) => t[k] ?? (/^delete/.test(k) ? () => drawn.deleted++ : () => ({})) });
	const map = { style: {}, layer: null, getLayer: () => map.layer && { implementation: map.layer }, triggerRepaint() {}, getZoom: () => 0, getCanvas: () => ({ clientWidth: 1000, clientHeight: 1000 }), on() {}, off() {},
		getContainer: () => new EventTarget(), getLayoutProperty: () => map.visibility, visibility: undefined };
	// Straight down on a flat world, 1 across = the whole screen; height goes up the screen.
	const mainMatrix = new Float64Array([2, 0, 0, 0, 0, -2, 0, 0, 0, 2, 0, 0, -1, 1, 0, 1]);
	return { gl, map, drawn, args: { defaultProjectionData: { mainMatrix } } };
}

test('columns: every disk is drawn, found under a finger, and a new set replaces the old', () => {
	const { gl, map, drawn, args } = fakeMap();
	const layer = columnLayer({ id: 'x', colors: ['#ff0000', '#0000ff'], size: () => ({ r: 5, step: 0.512 }) }); // zoom 0: 1 pixel on screen for each disk
	const a = { lon: 0, lat: 0, n: 100, runs: [[1, 60], [0, 40]], name: 'a' }, b = { lon: 90, lat: 0, n: 3437, runs: [[0, 0], [1, 3437]] };
	layer.set([a, b]);
	assert.equal(layer.most, 3437);
	assert.equal(layer.ends(a), null, 'nothing is on the screen before the first frame');
	map.layer = layer;
	layer.onAdd(map, gl);
	layer.render(gl, args);
	assert.equal(drawn.pieces, 3, 'one piece for each run of a color; an empty run is none');
	const p = drawn.uploads.at(-1);
	assert.deepEqual([...p.slice(0, 14)], [0, 0, 0, 60, 0, 0, 1, 0, 0, 60, 100, 1, 0, 0]);
	const { foot, top } = layer.ends(a);
	assert.deepEqual(foot.map(Math.round), [500, 500, 1]);
	assert.deepEqual(top.map(Math.round), [500, 400, 1]);
	assert.equal(layer.hit(504, 450, 0), a);
	assert.equal(layer.hit(510, 450), null, 'no slop unless asked for');
	assert.equal(layer.hit(504, 450), a);
	assert.equal(layer.hit(510, 450, 8), a, 'a finger may be a little off');
	assert.equal(layer.hit(750, 450, 0), b);
	map.visibility = 'none';
	assert.deepEqual([layer.hit(500, 450, 8), layer.ends(a)], [null, null], 'hidden');
	map.visibility = 'visible';
	const none = { lon: -90, lat: 0, n: 0, runs: [[0, 0]] };
	layer.set([none]);
	layer.render(gl, args);
	assert.deepEqual([layer.hit(250, 500, 8), layer.ends(none)], [null, null], 'a column with no disks is not there');
	layer.set([b]);
	assert.equal(layer.hit(750, 450, 0), null, 'no answer from the frame before');
	layer.render(gl, args);
	assert.equal(layer.ends(a), null);
	assert.equal(layer.hit(750, 450, 0), b);
	layer.set([]);
	drawn.pieces = null;
	layer.render(gl, args);
	assert.deepEqual([drawn.pieces, layer.most, layer.hit(750, 450, 50)], [null, 0, null]);
	layer.onRemove();
	assert.equal(drawn.deleted, 6, 'two shaders, the program, the shape and two buffers');
	layer.set([a]); // off the map: kept for when it comes back
	layer.onAdd(map, gl);
	layer.render(gl, args);
	assert.equal(layer.hit(500, 450, 0), a);
});

test('tilt: up at 10, down at 5, no flicker between', () => {
	assert.deepEqual([chipView(9), chipView(10), chipView(7, '3d'), chipView(5, '3d')], ['flat', '3d', '3d', 'flat']);
});

test('discs: 5 pixels wide at any zoom', () => {
	for (const z of [12.6, 15, 18]) {
		const { r, step } = discSize(z);
		assert.ok(Math.abs(r / metersPerPixel(z) - 5) < 1e-9);
		const ring = discRing(-73.95, 40.7, r);
		assert.deepEqual(ring[0], ring.at(-1));
		assert.ok(ring.every(([x, y]) => Math.abs(distanceM(-73.95, 40.7, x, y) / r - 1) < 0.005));
		assert.equal(unitHeight(z, 10), step);
		assert.ok(Math.abs(unitHeight(z, 3000) * 3000 - 300 * metersPerPixel(z)) < 1e-6, 'the tallest is 300 pixels');
	}
});

test('a pile keeps its mix: one chip each up to the cap, then shared out, never over the cap', () => {
	const kinds = ['a', 'b', 'c', 'd', 'e'];
	assert.deepEqual(mixChips({ b: 2, a: 1 }, kinds, 12), ['a', 'b', 'b']);
	assert.deepEqual(mixChips({}, kinds, 12), []);
	const count = (l) => kinds.map((k) => l.filter((x) => x === k).length);
	assert.deepEqual(count(mixChips({ a: 1003, b: 43, c: 28, d: 26, e: 3 }, kinds, 12)), [8, 1, 1, 1, 1]);
	assert.deepEqual(count(mixChips({ a: 50, b: 50 }, kinds, 12)), [6, 6, 0, 0, 0]);
	assert.deepEqual(count(mixChips({ a: 50, b: 30, c: 20 }, kinds, 12)), [6, 4, 2, 0, 0], 'the spare chip goes to the biggest part left over');
	for (let i = 0; i < 500; i++) {
		const c = Object.fromEntries(kinds.map((k, j) => [k, (i * 37 * (j + 1)) % (7 * j + 11)]));
		const n = Object.values(c).reduce((x, y) => x + y, 0);
		assert.equal(mixChips(c, kinds, 12).length, Math.min(12, n));
	}
	assert.equal(mixChips({ a: 9, b: 9, c: 9 }, kinds, 2).length, 2, 'more kinds than room');
});
