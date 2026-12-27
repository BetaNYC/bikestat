import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { unpack } from '../packed.js';

// sample.bin is what packed.py makes; test_packed.py checks that it still makes the same bytes.
const sample = new Uint8Array(readFileSync(new URL('sample.bin', import.meta.url)));
const want = {
	lat5: [4070000, 4070012, 4069990, -5],
	small: [250, 3, 255],
	month: [1, 12],
	xy: [0.5, -73.98765],
	none: []
};
const lists = (f) => Object.fromEntries(Object.entries(f.columns).map(([k, v]) => [k, [...v]]));

test('reads what packed.py wrote, the same every time, wherever the bytes sit in memory', () => {
	const f = unpack(sample);
	assert.deepEqual(f.meta, { year: 2026, names: ['Jamaica Estates–Holliswood', 'Ñ'] });
	assert.deepEqual(lists(f), want);
	assert.ok(f.columns.lat5 instanceof Int32Array);
	assert.deepEqual(lists(unpack(sample)), want, 'reading twice');
	const moved = new Uint8Array(sample.length + 3);
	moved.set(sample, 3);
	assert.deepEqual(lists(unpack(moved.subarray(3))), want);
});

test('a Buffer from Node works at an odd place in memory', () => {
	const odd = Buffer.alloc(sample.length + 1);
	odd.set(sample, 1);
	assert.deepEqual(lists(unpack(odd.subarray(1))), want);
});

test('a page of words, or half a file, is an error and never wrong numbers', () => {
	assert.throws(() => unpack(new TextEncoder().encode('<!doctype html><p>Sign in')), /not a packed/);
	assert.throws(() => unpack(new Uint8Array()), /not a packed/);
	for (const n of [20, 90, 200]) assert.throws(() => unpack(sample.slice(0, n)), /cut short/);
	for (let n = 0; n < sample.length; n++) assert.throws(() => unpack(sample.slice(0, n)), `${n} bytes`);
	const wrong = Buffer.from(sample), at = wrong.indexOf('"lat5","i32",4') + 13;
	wrong[at] = 50; // says 2 numbers where there are 4
	assert.throws(() => unpack(wrong), /damaged/);
});
