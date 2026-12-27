// Chips, 3D discs and the grid/stack choice (src/lib/chips.js). Ported from Crash Mapper's
// tests/parking.test.mjs, with tests for the category colors and the per-category mix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../src/lib/chips.js';
import * as P from '../../map-core/piles.js';
import { CATEGORIES } from '../src/lib/filters.js';
import { chipCountSQL, stackPointsSQL } from './old/sql.js';
import { CATEGORY, FACILITY } from '../src/lib/labels.js';
import { lighten, LIGHTEN_FILL } from '../src/lib/basemap.js';
import { PALETTES, palette, DEFAULT_PALETTE, readPaletteId } from '../src/lib/palettes.js';

// The sets in play: the default and any later experiment. Older numbers are kept as a record only.
const LIVE_SETS = PALETTES.filter((p) => p.id >= DEFAULT_PALETTE);

test('mode: grid zoomed out, chips zoomed in while they fit, grid again (dense) when they do not', () => {
	assert.equal(C.chooseMode({ zoom: 12, areaPicked: false, chips: null }), 'grid');
	assert.equal(C.chooseMode({ zoom: C.CHIP_ZOOM - 0.01, areaPicked: false, chips: 10 }), 'grid');
	assert.equal(C.chooseMode({ zoom: C.CHIP_ZOOM, areaPicked: false, chips: C.CHIP_LIMIT }), 'stacks');
	assert.equal(C.chooseMode({ zoom: 17, areaPicked: false, chips: C.CHIP_LIMIT + 1 }), 'dense');
	assert.equal(C.chooseMode({ zoom: C.AREA_CHIP_ZOOM, areaPicked: true, chips: 500 }), 'stacks');
	assert.equal(C.chooseMode({ zoom: C.AREA_CHIP_ZOOM - 0.5, areaPicked: true, chips: 500 }), 'grid');
	assert.equal(C.needsChipCount(C.AREA_CHIP_ZOOM, true), true);
	assert.equal(C.needsChipCount(C.AREA_CHIP_ZOOM, false), false);
});

test('mixChips: one chip per summons up to the cap, in category order from the bottom', () => {
	assert.deepEqual(C.mixChips({ MOPED: 1, BIKE: 2 }), ['BIKE', 'BIKE', 'MOPED']);
	assert.deepEqual(C.mixChips({}), []);
	assert.equal(C.mixChips({ EBIKE: C.STACK_CAP }).length, C.STACK_CAP);
});

test('mixChips: past the cap, the chips are shared in proportion and a rare category keeps one', () => {
	const m = C.mixChips({ BIKE: 300, EBIKE: 100, MOPED: 2 });
	assert.equal(m.length, C.STACK_CAP);
	const k = (c) => m.filter((x) => x === c).length;
	assert.equal(k('MOPED'), 1); // 2 of 402 would round to 0
	assert.ok(k('BIKE') >= 8 && k('BIKE') <= 9, `${k('BIKE')} bike chips`);
	assert.ok(k('EBIKE') >= 2 && k('EBIKE') <= 3);
	// every category present, five on a cap of 12
	const all = C.mixChips(Object.fromEntries(CATEGORIES.map((c, i) => [c, 1000 * (i + 1)])));
	assert.equal(all.length, C.STACK_CAP);
	for (const c of CATEGORIES) assert.ok(all.includes(c), c);
	// a small cap with more categories than chips: the biggest win, never over the cap
	assert.equal(C.mixChips({ BIKE: 50, EBIKE: 40, ESCOOTER: 30, DBIKE: 20, MOPED: 10 }, 3).length, 3);
	// the order is the same in every pile, so the bands line up across the map
	const order = (a) => a.map((c) => CATEGORIES.indexOf(c));
	assert.deepEqual(order(m), [...order(m)].sort((a, b) => a - b));
});

test('stackChips: levels from the bottom, each chip its category, `k` its row', () => {
	const rows = [{ lon: -73.9, lat: 40.7, n: 3, BIKE: 2, EBIKE: 1 }, { lon: -73.8, lat: 40.6, n: 40, MOPED: 40 }];
	const fc = C.stackChips(rows);
	assert.deepEqual(fc.features.slice(0, 3).map((f) => [f.properties.i, f.properties.c]), [[0, 'BIKE'], [1, 'BIKE'], [2, 'EBIKE']]);
	const big = fc.features.filter((f) => f.properties.k === 1);
	assert.equal(big.length, C.STACK_CAP);
	assert.equal(big.at(-1).properties.i, C.STACK_CAP - 1);
	assert.equal(big[0].properties.n, 40);
});

test('tilt: 3D at TILT_ON, flat at TILT_OFF, no flicker in between; the button tilts past TILT_ON', () => {
	assert.equal(C.chipView(0), 'flat');
	assert.equal(C.chipView(C.TILT_ON), '3d');
	assert.equal(C.chipView(C.TILT_OFF), 'flat');
	const mid = (C.TILT_ON + C.TILT_OFF) / 2;
	assert.equal(C.chipView(mid, '3d'), '3d');
	assert.equal(C.chipView(mid, 'flat'), 'flat');
	assert.ok(C.TILT_3D > C.TILT_ON && C.TILT_3D <= 60); // MapLibre's default maxPitch is 60
});

test('discs: sizes follow the zoom, so a tilted column looks about as tall as a flat stack', () => {
	assert.ok(Math.abs(C.metersPerPixel(15) - 1.81) < 0.01);
	const d = C.discSize(16);
	assert.ok(Math.abs(d.step - (d.h + d.gap)) < 1e-9);
	const columnPx = (C.STACK_CAP * d.step) / C.metersPerPixel(16);
	assert.equal(Math.round(columnPx), C.STACK_CAP * (P.DISC_HEIGHT_PX + P.DISC_GAP_PX));
	const flat = C.STACK_CAP * C.STACK_STEP_PX;
	assert.ok(columnPx >= flat && columnPx * Math.sin((55 * Math.PI) / 180) <= flat * 1.05);
	assert.ok(C.stackColumns([{ lon: 0, lat: 0, n: C.STACK_CAP, BIKE: C.STACK_CAP }], 16).tops[0] > C.STACK_CAP * d.step); // the total stands over a full pile
});

test('discRing: a closed circle of 16 points, r meters from the point', () => {
	const ring = C.discRing(-73.9365, 40.7969, 10);
	assert.equal(ring.length, 16 + 1);
	assert.deepEqual(ring[0], ring.at(-1));
	const m = (a) => Math.hypot((a[0] + 73.9365) * 111320 * Math.cos((40.7969 * Math.PI) / 180), (a[1] - 40.7969) * 111320);
	for (const pt of ring) assert.ok(Math.abs(m(pt) - 10) < 0.01);
});

test('tilted: one disc per chip from the street up, with gaps, colored like the flat chips', () => {
	const rows = [{ lon: -73.9, lat: 40.7, n: 3, ESCOOTER: 3 }, { lon: -73.8, lat: 40.6, n: C.STACK_CAP, BIKE: 7, EBIKE: 5 }];
	const { fc } = C.stackColumns(rows, 16, C.STACK_CAP, null);
	assert.equal(fc.features.length, 3 + C.STACK_CAP);
	const col = fc.features.filter((f) => f.properties.k === 1);
	const { h, step } = C.discSize(16);
	col.forEach((f, i) => {
		assert.equal(f.geometry.type, 'Polygon');
		assert.equal(f.properties.i, i);
		assert.ok(Math.abs(f.properties.b - i * step) < 0.01);
		assert.ok(Math.abs(f.properties.h - (i * step + h)) < 0.01);
		if (i) assert.ok(f.properties.b > col[i - 1].properties.h);
	});
	assert.deepEqual(col.map((f) => f.properties.c), C.stackChips([rows[1]]).features.map((f) => f.properties.c));
});

test('SQL: chip count caps each point, the stack query counts each category', () => {
	const p = { startDate: '2026-08', endDate: '2026-09', geo: 'citywide', identifier: '', code: 'NYCTRR 406B1',
		vehicles: Object.fromEntries(CATEGORIES.map((c) => [c, true])) };
	const box = [[-73.95, 40.79], [-73.92, 40.80]];
	assert.match(chipCountSQL(p, box), /LEAST\(t, 12\)/);
	assert.match(chipCountSQL(p, box), /has_geom AND lon5 BETWEEN/);
	const s = stackPointsSQL(p, box);
	for (const c of CATEGORIES) assert.match(s, new RegExp(`veh_category = '${c}'\\) AS DOUBLE\\) AS "${c}"`));
	assert.match(s, /406B1/);
	assert.doesNotMatch(s, /plate/);
});

test('colorExpr matches the legend colors', () => {
	const e = C.colorExpr();
	for (const c of CATEGORIES) assert.equal(e[e.indexOf(c) + 1], CATEGORY[c].color);
});

// ---- colors: WCAG 2.2 SC 1.4.11 asks 3:1 for graphical objects against what is next to them.
const lum = (hex) => {
	const [r, g, b] = hex.match(/\w\w/g).map((h) => parseInt(h, 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
// The fills under the points, read from the live styles 2026-12-04 (map.getStyle() in the page):
// NYC OTI NYC_Basemap_v3: Land_NYC #F5F0EA, Roadbed #EDECEB, Sidewalk #CCC9C4, Building #DCDBDA,
// Parking Lots #BFBDB8, Parks #96A797, water #88A9BC. OpenFreeMap positron: background
// rgb(242,243,240), residential rgb(234,234,230), water rgb(194,200,202). The page never draws
// the City's own fills: basemap.js lightens every one (Noel, 2026-12-04, a lighter basemap), so
// the lightened ones are checked. Checking the unlightened parks and water as well forced every
// chip so dark that the five categories ran together on a phone (Noel, 2026-12-05).
const CITY_STREET = ['#f5f0ea', '#edeceb', '#ccc9c4', '#dcdbda', '#bfbdb8'];
const CITY_PARK_WATER = ['#96a797', '#88a9bc'];
const light = (xs) => xs.map((x) => lighten(x, LIGHTEN_FILL));
const STREET = [...light(CITY_STREET), '#f2f3f0', '#eaeae6'];
const PARK_WATER = [...light(CITY_PARK_WATER), '#c2c8ca'];

test('flat chips: every chip reaches 3:1 on every basemap fill, by its fill or by its edge', () => {
	for (const p of LIVE_SETS) {
		const fills = [...STREET, ...PARK_WATER];
		const edgeCarries = fills.every((bg) => contrast(p.edge, bg) >= 3);
		for (const [c, col] of Object.entries(p.colors)) {
			for (const bg of fills) {
				const k = Math.max(contrast(col, bg), edgeCarries ? 3 : 0);
				assert.ok(k >= 3, `set ${p.id}: ${c} chip on ${bg}: ${contrast(col, bg).toFixed(2)}`);
			}
			// a dark edge must also stand apart from the fill it rings, so piled chips stay separate
			if (edgeCarries && col !== p.edge) assert.ok(contrast(col, p.edge) >= 3, `set ${p.id}: ${c} fill vs its edge`);
		}
		// the edge sets the chips off the route lines
		const lines = Object.values(FACILITY).map((x) => x.color);
		if (!edgeCarries) for (const r of lines) assert.ok(contrast(p.edge, r) >= 3, `set ${p.id}: edge vs route ${r}`);
	}
});

test('markTile: a tile of the fill with one dot of the mark color in the middle', () => {
	const t = C.markTile('#50e8f8', '#1b1b1b', 12);
	assert.equal(t.data.length, 12 * 12 * 4);
	const px = (x, y) => Array.from(t.data.slice((y * 12 + x) * 4, (y * 12 + x) * 4 + 4));
	assert.deepEqual(px(0, 0), [0x50, 0xe8, 0xf8, 255]);
	assert.deepEqual(px(6, 6), [0x1b, 0x1b, 0x1b, 255]);
	// marks only on sets that list them, and only real vehicle types
	for (const p of PALETTES) for (const m of p.marks ?? []) assert.ok(CATEGORIES.includes(m), `set ${p.id}: ${m}`);
	assert.deepEqual(palette(6).marks, ['MOPED']);
	// set 7's deeper 3D cyan: its lit column sides reach 3:1 on the street fills, and it stays
	// apart from every other type (CIE76 deltaE >= 15 in normal vision, deuteranopia, protanopia)
	const m = palette(7).mark3d;
	for (const bg of STREET) assert.ok(contrast(C.shade(m.fill, 0.3), bg) >= 3, `set 7 3D side on ${bg}`);
	for (const c of CATEGORIES.filter((x) => x !== 'MOPED'))
		for (const [name, mx] of Object.entries(CVD)) assert.ok(dE(m.fill, palette(7).colors[c], mx) >= 15, `set 7 3D cyan vs ${c}, ${name}`);
	assert.deepEqual(C.MARKED, palette(DEFAULT_PALETTE).marks ?? []);
});

test('palettes: numbered, the default exists, and a link picks one', () => {
	assert.deepEqual(PALETTES.map((p) => p.id), PALETTES.map((_, i) => i + 1));
	assert.equal(palette(DEFAULT_PALETTE).id, DEFAULT_PALETTE);
	assert.equal(palette(999).id, DEFAULT_PALETTE);
	assert.equal(readPaletteId('#/?start=2026-01&pal=5'), 5);
	assert.equal(readPaletteId('#/?pal=99'), DEFAULT_PALETTE);
	assert.equal(readPaletteId(''), DEFAULT_PALETTE);
	assert.equal(C.chipColor('BIKE'), palette(DEFAULT_PALETTE).colors.BIKE); // tests run with the default
});

test('3D discs: every lit face reaches 3:1 on the street fills NYPD points sit on, by itself or by the dark rim', () => {
	// a 3D column has no outline; a set with rim3d draws a dark ring on each disc's top edge
	// (WCAG 1.4.11 lets the boundary carry the contrast), so a face passes on its own or by the rim
	const rim = C.RIM_3D ? C.shade(C.CHIP_EDGE, 0.996) : null;
	for (const c of CATEGORIES) {
		const fill = C.MARK_3D && C.MARKED.includes(c) ? C.MARK_3D.fill : C.chipColor(c);
		for (const bg of STREET) {
			if (rim) assert.ok(contrast(rim, bg) >= 3, `rim ${rim} on ${bg}`);
			for (const dot of [0.996, 0, 0.3, 0.575]) {
				const face = C.shade(fill, dot);
				const ok = contrast(face, bg) >= 3 || (rim && contrast(face, rim) >= 3);
				assert.ok(ok, `${c} disc face ${face} (light ${dot}) on ${bg}: ${contrast(face, bg).toFixed(2)}`);
			}
		}
	}
	assert.equal(C.shade('#808080', 0), '#444444');
	assert.equal(C.shade('#808080', 1), '#888888');
});

// ---- color vision: Machado, Oliveira and Fernandes (2009), "A Physiologically-based Model for
// Simulation of Color Vision Deficiency", IEEE TVCG 15(6), matrices for severity 1.0, applied to
// linear sRGB. Distances are CIE76 (Euclidean in CIELAB, D65).
const CVD = {
	normal: null,
	deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
	protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]]
};
const lin = (hex) => hex.match(/\w\w/g).map((h) => parseInt(h, 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
const lab = ([r, g, b]) => {
	const X = 0.4124 * r + 0.3576 * g + 0.1805 * b, Y = 0.2126 * r + 0.7152 * g + 0.0722 * b, Z = 0.0193 * r + 0.1192 * g + 0.9505 * b;
	const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
	const [fx, fy, fz] = [f(X / 0.95047), f(Y), f(Z / 1.08883)];
	return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
};
const simulate = (hex, m) => { const l = lin(hex); return m ? m.map((row) => Math.min(1, Math.max(0, row[0] * l[0] + row[1] * l[1] + row[2] * l[2]))) : l; };
const dE = (a, b, m) => { const [x, y] = [lab(simulate(a, m)), lab(simulate(b, m))]; return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
const hue = (hex) => {
	const [r, g, b] = hex.match(/\w\w/g).map((h) => parseInt(h, 16) / 255);
	const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
	if (!d) return { h: 0, s: 0 };
	const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
	return { h: (h * 60 + 360) % 360, s: d / (1 - Math.abs(mx + mn - 1)) };
};

test('every pair of categories stays apart in normal vision, deuteranopia and protanopia', () => {
	// Chips of every category pile together, so all pairs count, not only neighbors. Set 3's
	// Bicycle blue and E-scooter purple measured 2.0 here for deuteranopia.
	for (const p of LIVE_SETS) {
		for (const [i, a] of CATEGORIES.entries()) {
			for (const b of CATEGORIES.slice(i + 1)) {
				for (const [name, m] of Object.entries(CVD)) {
					const d = dE(p.colors[a], p.colors[b], m);
					assert.ok(d >= 15, `set ${p.id}: ${a} vs ${b}, ${name}: deltaE ${d.toFixed(1)}`);
				}
			}
		}
	}
});

test('no summons color is red: red is kept for the context layers', () => {
	for (const p of LIVE_SETS) {
		for (const [c, col] of Object.entries(p.colors)) {
			const { h, s } = hue(col);
			assert.ok(s < 0.2 || (h >= 20 && h <= 330), `set ${p.id}: ${c} ${col} is red (hue ${h.toFixed(0)})`);
		}
	}
});

test('grid circles: the edge reaches 3:1 on every basemap fill', () => {
	for (const bg of [...STREET, ...PARK_WATER]) assert.ok(contrast(C.GRID_EDGE, bg) >= 3, bg);
});

test('labels: a font each basemap serves, and plain notes for each mode', () => {
	assert.deepEqual(C.labelFont('city'), ['Source Sans Pro Bold']);
	assert.deepEqual(C.labelFont('fallback'), ['Noto Sans Bold']);
	assert.match(C.drawNote('grid'), /Zoom in/);
	assert.match(C.drawNote('dense', 'flat', 4200), /4,200 NYPD points.*fewer months/);
	assert.match(C.drawNote('stacks', 'flat'), /one summons.*Press 3D/);
	assert.match(C.drawNote('stacks', '3d'), /press 3D again/);
});

test('chip zoom: chips from 12.6 (12.5 with an area), and 3D columns limited by points', () => {
	assert.equal(C.CHIP_ZOOM, 12.6);
	assert.equal(C.AREA_CHIP_ZOOM, 12.5);
	// the busiest views measured 2026-12-04 fit: zoom 13 all years, 31,078 chips at 5,456 points
	assert.equal(C.chooseMode({ zoom: 13, areaPicked: false, chips: 31078, points: 5456 }), 'stacks');
	assert.equal(C.chooseMode({ zoom: 13, areaPicked: false, chips: 30000, points: C.COLUMN_POINT_LIMIT + 1, view: '3d' }), 'dense');
	// tilted, only the points count: every year in Williamsburg is 55,000 chips but 9,397 points
	assert.equal(C.chooseMode({ zoom: 13, areaPicked: false, chips: 55000, points: 9397, view: '3d' }), 'stacks');
	assert.equal(C.chooseMode({ zoom: 13, areaPicked: false, chips: 55000, points: 9397, view: 'flat' }), 'dense');
});

test('stackColumns: height in proportion to the count, one segment per vehicle type, no cap', () => {
	const big = { lon: -73.95, lat: 40.71, n: 400, BIKE: 100, EBIKE: 250, ESCOOTER: 0, MOPED: 50, DBIKE: 0 };
	const small = { lon: -73.96, lat: 40.72, n: 3, BIKE: 1, EBIKE: 2, ESCOOTER: 0, MOPED: 0, DBIKE: 0 };
	const { fc, unit, tops } = C.stackColumns([big, small], 16);
	const segs = fc.features.filter((x) => x.properties.k === 0 && !x.properties.rim);
	assert.deepEqual(segs.map((x) => x.properties.c), ['BIKE', 'EBIKE', 'MOPED']); // CATEGORIES order, empty types skipped
	assert.equal(segs[0].properties.b, 0);
	for (let i = 1; i < segs.length; i++) assert.equal(segs[i].properties.b, segs[i - 1].properties.h); // stacked, no gaps
	assert.ok(Math.abs(segs.at(-1).properties.h - 400 * unit) < 0.05); // the top is n units, not the cap
	assert.ok(Math.abs(segs[1].properties.h - segs[1].properties.b - 250 * unit) < 0.05);
	// a small pile is one disc per summons, with the same unit, so columns compare
	const discs = fc.features.filter((x) => x.properties.k === 1 && !x.properties.rim);
	assert.equal(discs.length, 3);
	assert.ok(discs[2].properties.b > discs[1].properties.h);
	assert.ok(tops[0] > segs.at(-1).properties.h && tops[1] < tops[0]);
	// the tallest column stays within MAX_COLUMN_PX on screen
	assert.ok(400 * unit <= C.MAX_COLUMN_PX * C.metersPerPixel(16) + 1e-9);
	// a short view keeps the flat chips' step, so a small pile looks the same as before
	assert.equal(C.unitHeight(16, 10), C.discSize(16).step);
});

test('stackColumns: a rim on the top edge of every disc and segment, when the set has one', () => {
	const row = { lon: -73.96, lat: 40.72, n: 3, BIKE: 1, EBIKE: 2, ESCOOTER: 0, MOPED: 0, DBIKE: 0 };
	const rim = { out: 1, thick: 0.75 };
	const { fc } = C.stackColumns([row], 16, C.STACK_CAP, rim);
	const discs = fc.features.filter((x) => !x.properties.rim), rims = fc.features.filter((x) => x.properties.rim);
	assert.equal(rims.length, discs.length);
	const m = C.metersPerPixel(16);
	rims.forEach((r, i) => {
		assert.equal(r.properties.h, discs[i].properties.h); // flush with the disc's top
		assert.ok(r.properties.b >= discs[i].properties.b && r.properties.h - r.properties.b <= 0.75 * m + 0.01);
		assert.equal(r.geometry.coordinates.length, 2); // a ring with the disc as its hole
	});
	assert.equal(C.stackColumns([row], 16, C.STACK_CAP, null).fc.features.some((x) => x.properties.rim), false);
});

test('pointFeatures: biggest total placed first, label height carried', () => {
	const fc = C.pointFeatures([{ lon: 0, lat: 0, n: 5 }, { lon: 0, lat: 0, n: 50 }], [1, 2]);
	assert.deepEqual(fc.features.map((x) => [x.properties.s, x.properties.top]), [[-50, 2], [-5, 1]]);
});
