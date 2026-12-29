// The summonses on the map: circles that add them up when zoomed out, a pile of chips at each NYPD point when zoomed
// in, and 3D columns when the map is tilted. Sizes, colors and which of the three to draw are in ../chips.js; the
// counting is in ../data/summons.js.
import * as C from '../chips.js';
import * as G from '../grid.js';
import * as N from '../data/summons.js';
import { CATEGORY, areaLabel, categoryLabel, codeLabel, fmt } from '../labels.js';
import { EMPTY, addImage, addSources, esc, near, setData } from './common.js';

const STACKS = Array.from({ length: C.STACK_CAP }, (_, i) => `chip-${i}`);
// dots on the marked types' chips (palettes.js `marks`), one layer per level, drawn just above it
const STACK_DOTS = C.MARKED.length ? STACKS.map((id) => `${id}-dot`) : [];
const DISCS = [...(C.MARKED.length ? ['discs', 'discs-marked'] : ['discs']), ...(C.RIM_3D ? ['disc-rims'] : [])];
const SHOW = { grid: ['summons'], flat: [...STACKS, ...STACK_DOTS, 'chip-label'], '3d': [...DISCS, 'disc-label'] };
const ALL = Object.values(SHOW).flat();

/** What one point holds. @param {any} s N.pointDetail @param {any} names meta.boundaries */
export function pointCard(s, names) {
	const list = (rows, label) => `<ul>${rows.map((r) => `<li>${esc(label(r))}: ${fmt(r.n)}</li>`).join('')}</ul>`;
	return `<div class="pop"><h4>${fmt(s.n)} summons${s.n === 1 ? '' : 'es'} at this NYPD point</h4>
		<p class="muted">${esc(s.first)}${s.first !== s.last ? ` to ${esc(s.last)}` : ''} · NYPD's point for the block or corner, not the exact spot</p>
		<h5>Vehicle type</h5>${list(s.cats, (r) => categoryLabel(r.k))}
		<h5>Violation code</h5>${list(s.codes, (r) => codeLabel(r.law, r.code))}
		<p class="muted">${[s.neighborhood && areaLabel('neighborhood', s.neighborhood, names), s.community_board && areaLabel('community_board', s.community_board, names),
			s.city_council && `Council District ${s.city_council}`, s.nypd_precinct && `Precinct ${s.nypd_precinct}`].filter(Boolean).map(esc).join(' · ')}</p></div>`;
}

/**
 * What to count and draw: the map's bounds, or on a tilted map the near part of the screen (the top of a tilted
 * view reaches toward the horizon, far more ground than anyone can read).
 */
function boxInView(map) {
	const pitch = map.getPitch();
	if (pitch <= C.TILT_OFF) {
		const b = map.getBounds();
		return [[b.getWest(), b.getSouth()], [b.getEast(), b.getNorth()]];
	}
	const { clientWidth: w, clientHeight: h } = map.getCanvas();
	const top = h * (pitch > 45 ? 0.2 : 0.1);
	const pts = [[0, top], [w, top], [0, h], [w, h]].map((q) => map.unproject(q));
	const xs = pts.map((q) => q.lng), ys = pts.map((q) => q.lat);
	return [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]];
}

/** @param {import('maplibre-gl').Map} map @param {{names: any}} o names: meta.boundaries */
export function summonsesLayer(map, { names }) {
	let mode = 'grid'; // 'grid', 'stacks' or 'dense' (drawn as the grid)
	/** @type {'flat' | '3d'} */ let view = 'flat'; // from the map's tilt
	let rows = /** @type {any[]} */ ([]); // the points drawn as piles; a chip's `k` is its place here
	let counted = { chips: /** @type {number | null} */ (null), points: /** @type {number | null} */ (null), areaPicked: false };
	let discZoom = -1; // the zoom the 3D discs were built for
	let biggest = { key: '', grid: /** @type {Record<number, number>} */ ({}) }; // the biggest cell, for each filter and zoom
	let last = { key: '', zb: -1, box: /** @type {any} */ (null), near: false };
	let years = /** @type {any[]} */ ([]), p = /** @type {any} */ (null);
	const seen = { mode: '', view: '', points: 0, drawn: 0, query_ms: 0, draw_ms: 0, zoom: 0, pitch: 0 }; // for the browser tests

	function show() {
		const on = SHOW[mode === 'stacks' ? view : 'grid'];
		for (const id of ALL) map.setLayoutProperty(id, 'visibility', on.includes(id) ? 'visible' : 'none');
	}
	/** Draw `rows` as flat chips, or as columns sized for this zoom when tilted. Returns how many shapes. */
	function drawPiles() {
		view = C.chipView(map.getPitch(), view);
		if (view === '3d') {
			discZoom = map.getZoom();
			const { fc, tops } = C.stackColumns(rows, discZoom);
			setData(map, 'discs', fc);
			setData(map, 'chips', EMPTY);
			setData(map, 'chip-points', C.pointFeatures(rows, tops));
			return fc.features.length;
		}
		const chips = C.stackChips(rows);
		setData(map, 'chip-points', C.pointFeatures(rows));
		setData(map, 'chips', chips);
		setData(map, 'discs', EMPTY);
		discZoom = -1;
		return chips.features.length;
	}

	const layer = {
		seen,
		/** The one line about what is drawn. */
		note: '',
		/** The layers a finger can point at. */
		layers: ['summons', ...STACKS, ...DISCS],
		/** The totals go over the area lines, so a line never crosses out a number. @param {string} before the rest goes under this @param {string[]} font the street map's own bold font, for the totals */
		add(before, font) {
			addSources(map, ['summons', 'chips', 'chip-points', 'discs']);
			const hidden = { visibility: /** @type {const} */ ('none') };
			const marked = /** @type {any} */ (['in', ['get', 'c'], ['literal', C.MARKED]]), add = (l) => map.addLayer(l, before);
			add({ id: 'summons', type: 'circle', source: 'summons', paint: { 'circle-radius': ['get', 'r'], 'circle-color': C.GRID_COLOR, 'circle-opacity': C.GRID_OPACITY, 'circle-stroke-color': C.GRID_EDGE, 'circle-stroke-width': 1 } });
			// Flat piles (SLAM's): one circle layer per level, each nudged up a fixed number of screen pixels, so a pile
			// keeps its height at every zoom.
			STACKS.forEach((id, i) => {
				const up = { 'circle-translate': [0, -i * C.STACK_STEP_PX], 'circle-translate-anchor': 'viewport' };
				add({ id, type: 'circle', source: 'chips', filter: ['==', ['get', 'i'], i], layout: hidden,
					paint: { 'circle-radius': C.CHIP_RADIUS, 'circle-color': C.colorExpr(), 'circle-stroke-color': C.CHIP_EDGE, 'circle-stroke-width': C.CHIP_EDGE_WIDTH, ...up } });
				if (C.MARKED.length) add({ id: `${id}-dot`, type: 'circle', source: 'chips', filter: ['all', ['==', ['get', 'i'], i], marked], layout: hidden, paint: { 'circle-radius': C.MARK_RADIUS, 'circle-color': C.MARK_COLOR, ...up } });
			});
			const total = { ...hidden, 'text-field': ['number-format', ['get', 'n'], { locale: 'en-US' }], 'text-font': font, 'text-size': 11, 'text-overlap': 'never', 'symbol-sort-key': ['get', 's'] };
			const ink = { 'text-color': C.LABEL_COLOR, 'text-halo-color': '#fff', 'text-halo-width': 1.5 };
			const full = ['>', ['get', 'n'], C.STACK_CAP];
			map.addLayer({ id: 'chip-label', type: 'symbol', source: 'chip-points', filter: full, layout: total, paint: { ...ink, 'text-translate': [0, -(C.STACK_CAP * C.STACK_STEP_PX + 8)], 'text-translate-anchor': 'viewport' } });
			// Tilted: a column per point, as tall as its count. A little see-through, so a bike route behind one still shows.
			const tall = { 'fill-extrusion-base': ['get', 'b'], 'fill-extrusion-height': ['get', 'h'] };
			add({ id: 'discs', type: 'fill-extrusion', source: 'discs', layout: hidden, filter: ['all', ['!', ['has', 'rim']], ...(C.MARKED.length ? [['!', marked]] : [])],
				paint: { 'fill-extrusion-color': C.colorExpr(), ...tall, 'fill-extrusion-opacity': 0.92 } });
			// the marked types' columns: the same discs, painted with the dotted pattern instead of a color
			if (C.MARKED.length) {
				const m = C.MARK_3D;
				const tile = m ? C.markTile(m.fill, C.MARK_COLOR, m.size, m.r) : C.markTile(CATEGORY[C.MARKED[0]].color, C.MARK_COLOR);
				addImage(map, C.MARK_IMAGE, tile);
				add({ id: 'discs-marked', type: 'fill-extrusion', source: 'discs', layout: hidden, filter: ['all', ['!', ['has', 'rim']], marked], paint: { 'fill-extrusion-pattern': C.MARK_IMAGE, ...tall, 'fill-extrusion-opacity': 0.92 } });
			}
			// 3D has no outlines, so a set with rim3d draws a dark ring over each disc's top edge
			if (C.RIM_3D) add({ id: 'disc-rims', type: 'fill-extrusion', source: 'discs', layout: hidden, filter: ['has', 'rim'], paint: { 'fill-extrusion-color': C.CHIP_EDGE, ...tall } });
			map.addLayer({ id: 'disc-label', type: 'symbol', source: 'chip-points', filter: full, layout: { ...total, 'symbol-height-offset': ['get', 'top'] }, paint: ink });
		},

		/**
		 * Count and draw what is in view for a filter. When only the map moved, a move inside what is already drawn
		 * needs nothing new. @param {any[]} data the years the filter covers @param {any} filter @param {boolean} [moved]
		 */
		update(data, filter, moved = false) {
			[years, p] = [data, filter];
			const zoom = map.getZoom(), zb = Math.floor(zoom);
			const areaPicked = p.geo !== 'citywide' && !!p.identifier;
			const viewBox = boxInView(map), key = JSON.stringify(p), close = C.needsChipCount(zoom, areaPicked);
			if (moved && key === last.key && close === last.near && (close || zb === last.zb) && last.box && G.boxInside(viewBox, last.box)) return;
			const box = /** @type {any} */ (G.padBox(/** @type {any} */ (viewBox)));
			const t = performance.now();
			const found = close ? N.points(years, p, box) : [];
			counted = { points: close ? found.length : null, chips: close ? found.reduce((n, r) => n + Math.min(r.n, C.STACK_CAP), 0) : null, areaPicked };
			mode = C.chooseMode({ zoom, ...counted, view: C.chipView(map.getPitch(), view) });
			let circles = /** @type {any} */ (EMPTY);
			if (mode !== 'stacks') {
				const size = /** @type {[number, number]} */ (G.cellSize(zoom));
				if (biggest.key !== key) biggest = { key, grid: {} };
				biggest.grid[zb] ??= N.gridMax(years, p, size);
				circles = G.circleFeatures(N.grid(years, p, size, box), biggest.grid[zb]);
			}
			const t2 = performance.now();
			rows = mode === 'stacks' ? found : [];
			setData(map, 'summons', circles);
			const drawn = mode === 'stacks' ? drawPiles() : circles.features.length;
			if (mode !== 'stacks') {
				for (const id of ['chips', 'discs', 'chip-points']) setData(map, id, EMPTY);
				view = C.chipView(map.getPitch(), view);
			}
			show();
			layer.note = C.drawNote(mode, view, found.length);
			last = { key, zb, box, near: close };
			map.once('idle', () => { seen.draw_ms = Math.round(performance.now() - t2); });
			Object.assign(seen, { mode, view, points: found.length, drawn, query_ms: Math.round(t2 - t), zoom: Math.round(zoom * 100) / 100, pitch: Math.round(map.getPitch()) });
		},

		/** The map tilted or zoomed: stand the piles up, lay them down, or make the discs fit the new zoom. */
		tilt() {
			if (!p) return;
			const v = C.chipView(map.getPitch(), view);
			// flat and 3D have different limits, so tilting can change whether piles fit: count again then
			if (v !== view && mode !== 'grid' && C.chooseMode({ zoom: map.getZoom(), ...counted, view: v }) !== mode) {
				view = v;
				layer.update(years, p);
				return;
			}
			const resize = v === '3d' && Math.abs(map.getZoom() - discZoom) >= C.DISC_REBUILD_ZOOM;
			const same = v === view && !resize;
			view = v;
			if (mode !== 'stacks' || same) return;
			Object.assign(seen, { drawn: drawPiles(), view: v });
			show();
			layer.note = C.drawNote(mode, view);
		},
		remove() {
			for (const id of ['summons', 'chips', 'chip-points', 'discs']) setData(map, id, EMPTY);
			[rows, p] = [[], null];
		},
		/** A chip or column opens its point's card. A circle zooms in toward the chips, and has no card. @param {any} e @param {number} reach */
		tap(e, reach) {
			const [hit] = near(map, e.point, reach, mode !== 'stacks' ? SHOW.grid : view === '3d' ? DISCS : STACKS);
			if (!hit) return null;
			if (mode !== 'stacks') {
				map.easeTo({ center: e.lngLat, zoom: Math.min(Math.max(map.getZoom() + 2, counted.areaPicked ? C.AREA_CHIP_ZOOM : C.CHIP_ZOOM), 18) });
				return { html: '', at: e.lngLat, width: '' };
			}
			const r = rows[hit.properties.k];
			return r ? { html: pointCard(N.pointDetail(years, p, r.lat5, r.lon5), names), at: [r.lon, r.lat], width: '280px' } : null;
		}
	};
	return layer;
}
/** The layers whose totals need a font the street map's server has. */
export const TOTALS = ['chip-label', 'disc-label'];
