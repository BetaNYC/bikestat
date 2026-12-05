// Chip color sets for the five vehicle types, numbered so any one can be brought back (Noel,
// 2026-12-05: "keep on revising a numerical list so that way we can go back"). Never renumber or
// delete an entry; add the next number. The record, with why each changed: docs/chip-colors.md.
//
// DEFAULT_PALETTE is what everyone sees. Any other set can be tried on the live site by adding
// `pal=<number>` to the link (#/?pal=5); the link keeps it while you move around.
//
// `edge` is the outline drawn around each flat chip and `edgeWidth` its width in pixels. A light
// edge means the fill carries the 3:1 contrast against the map; a dark edge carries it itself, so
// the fills can be bright (WCAG 2.2 SC 1.4.11 lets the boundary supply the contrast).
//
// `marks` lists the vehicle types whose chips also carry dark dots, in the outline color: a dot in
// the middle of each flat chip, and a dotted pattern on each 3D column. For a light fill that
// would otherwise fade into the map, and so the type is told by more than its color.
// `mark3d` (optional) sets the 3D columns' pattern apart from the flat chips: a deeper `fill`, and
// a `size` px tile with a dot of radius `r`. The map's light makes column tops paler than the
// flat chips, so a light fill needs a deeper shade there.

/** @typedef {{ id: number, date: string, source: string, note: string, edge: string, edgeWidth: number,
 *   colors: Record<'BIKE'|'EBIKE'|'ESCOOTER'|'MOPED'|'DBIKE', string>, marks?: string[],
 *   mark3d?: { fill: string, size: number, r: number } }} Palette */

/** @type {Palette[]} */
export const PALETTES = [
	{ id: 1, date: '2026-12-04', source: 'commit 936e678', edge: '#ffffff', edgeWidth: 0.75,
		note: 'First site: mid blue, red, purple, amber-brown, gray.',
		colors: { BIKE: '#2359a8', EBIKE: '#b3261e', ESCOOTER: '#7b3fa0', MOPED: '#a15c00', DBIKE: '#4a4d4f' } },
	{ id: 2, date: '2026-12-04', source: 'commit 6b12a43', edge: '#ffffff', edgeWidth: 0.75,
		note: 'Darkened to reach 3:1 on every basemap fill, including the unlightened parks and water.',
		colors: { BIKE: '#1a4380', EBIKE: '#8e1b14', ESCOOTER: '#5e2a85', MOPED: '#6e3e00', DBIKE: '#222222' } },
	{ id: 3, date: '2026-12-04', source: 'commit b67a66f (#4)', edge: '#ffffff', edgeWidth: 0.75,
		note: 'E-bike dark teal: red is kept for the context layers.',
		colors: { BIKE: '#1a4380', EBIKE: '#005461', ESCOOTER: '#5e2a85', MOPED: '#6e3e00', DBIKE: '#222222' } },
	{ id: 4, date: '2026-12-05', source: 'PR #15', edge: '#ffffff', edgeWidth: 0.75,
		note: 'Blue, orange, magenta, deep purple, near-black: every pair apart for color-blind readers. Still dark, so hard to tell apart on a phone.',
		colors: { BIKE: '#2b5fd9', EBIKE: '#a04800', ESCOOTER: '#a0208f', MOPED: '#400078', DBIKE: '#151515' } },
	{ id: 5, date: '2026-12-05', source: 'experiment', edge: '#1b1b1b', edgeWidth: 1,
		note: 'Experiment: bright fills with a dark outline that carries the contrast. Blue, orange, hot pink, light cyan, black.',
		colors: { BIKE: '#2f80ed', EBIKE: '#f08c00', ESCOOTER: '#e80098', MOPED: '#50e8f8', DBIKE: '#1b1b1b' } },
	{ id: 6, date: '2026-12-05', source: 'experiment', edge: '#1b1b1b', edgeWidth: 1, marks: ['MOPED'],
		note: 'Set 5 with dark dots on the light cyan Moped chips (a dot in each flat chip, a dotted pattern on 3D columns), so they stand out from the map.',
		colors: { BIKE: '#2f80ed', EBIKE: '#f08c00', ESCOOTER: '#e80098', MOPED: '#50e8f8', DBIKE: '#1b1b1b' } },
	{ id: 7, date: '2026-12-05', source: 'experiment', edge: '#1b1b1b', edgeWidth: 1, marks: ['MOPED'],
		mark3d: { fill: '#14b8d0', size: 10, r: 2.6 },
		note: 'Set 6 with deeper cyan and denser dots on the 3D Moped columns, which washed out on a phone (Noel, 2026-12-05). Flat chips and the legend keep the light cyan.',
		colors: { BIKE: '#2f80ed', EBIKE: '#f08c00', ESCOOTER: '#e80098', MOPED: '#50e8f8', DBIKE: '#1b1b1b' } },
	{ id: 8, date: '2026-12-05', source: 'experiment', edge: '#1b1b1b', edgeWidth: 1, marks: ['MOPED'],
		mark3d: { fill: '#14b8d0', size: 10, r: 2.6 }, rim3d: { out: 1, thick: 0.75 },
		note: 'Set 7 plus a thin dark rim around the top edge of every 3D disc and segment, so chips read apart in a pile (Noel, 2026-12-05).',
		colors: { BIKE: '#2f80ed', EBIKE: '#f08c00', ESCOOTER: '#e80098', MOPED: '#50e8f8', DBIKE: '#1b1b1b' } }
];

/** The set everyone sees. */
export const DEFAULT_PALETTE = 8;

/** A set by number; an unknown number gives the default. */
export const palette = (id) => PALETTES.find((p) => p.id === id) ?? PALETTES.find((p) => p.id === DEFAULT_PALETTE);

/** The set a link asks for (`pal=<number>`), or the default. */
export function readPaletteId(hash) {
	const n = Number(new URLSearchParams(String(hash || '').replace(/^#\/?\??/, '')).get('pal'));
	return PALETTES.some((p) => p.id === n) ? n : DEFAULT_PALETTE;
}

/** The set in use on this page: chosen once, when the page loads. */
export const ACTIVE = palette(typeof location !== 'undefined' ? readPaletteId(location.hash) : DEFAULT_PALETTE);
