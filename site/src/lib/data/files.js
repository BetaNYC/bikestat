// Where each data file is, and how to read it. Every file is asked for once (map-core/load.js), and what was
// read from it is kept, so asking again costs nothing. A file that failed can be asked for again.
import { createLoader, latest } from '../../../../map-core/load.js';
import { readYear, yearsBetween } from './summons.js';
import { readLines, readWords } from './routes.js';

export { latest };

/** The file is not the one meta.json tells of: the data was updated after the page got its notes. */
class OtherBuild extends Error {}
/** Is that why a file did not load? Then only opening the page again helps. @param {any} e */
export const isOld = (e) => e?.cause instanceof OtherBuild;
/** Ask for files, and once more past the browser's own copies when one is from another build.
 * @template T @param {(init?: RequestInit) => Promise<T>} ask */
export const pastOld = (ask) => ask().catch((e) => { if (!isOld(e)) throw e; return ask({ cache: 'reload' }); });

/** A file's checksum, as build.py writes it. @param {Uint8Array<any>} bytes */
async function sumOf(bytes) {
	const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
	return Array.from(hash.subarray(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}
const readJSON = (/** @type {Uint8Array} */ bytes) => JSON.parse(new TextDecoder().decode(bytes));

/** @param {string} base the data folder's address, ending in / @param {ReturnType<typeof createLoader>} [loader] */
export function dataFiles(base, { load, loadAll } = createLoader()) {
	/** @type {Record<string, number>} */
	let sizes = {}; // meta.json `bytes`
	/** @type {Record<string, string>} */
	let sums = {}; // meta.json `sums`
	/** @type {Map<string, (bytes: Uint8Array) => Promise<any>>} */
	const readers = new Map(); // the loader wants the same function each time
	/** One file, read only if it is the one the notes tell of. @param {string} path @param {(bytes: Uint8Array) => any} read */
	const file = (path, read) => {
		if (!readers.has(path)) readers.set(path, async (bytes) => { await check(path, bytes); return read(bytes); });
		return { url: base + path, size: sizes[path], as: readers.get(path) };
	};
	/** @param {string} path @param {Uint8Array} bytes */
	async function check(path, bytes) {
		// crypto.subtle is there on https and localhost only
		if (sums[path] && globalThis.crypto?.subtle && await sumOf(bytes) !== sums[path]) throw new OtherBuild(path);
	}
	/** @param {string} path @param {(bytes: Uint8Array) => any} [read] @param {RequestInit} [init] */
	const get = (path, read = readJSON, init) => { const { url, as } = file(path, read); return pastOld((more) => load(url, { as, init: { ...init, ...more } })); };
	return {
		/** meta.json: dates, codes, sources, and the size of every other file. */
		meta: () => load(`${base}meta.json`).then((m) => { sizes = m.bytes ?? {}; sums = m.sums ?? {}; return m; }),
		/** Get the notes past the browser's own copy, before the page is opened again. */
		renew: () => fetch(`${base}meta.json`, { cache: 'reload' }).catch(() => {}),
		/** The summonses of the years a filter covers. @param {any} p @param {number[]} have @param {(p: import('../../../../map-core/load.js').Progress) => void} [onProgress] */
		summons: (p, have, onProgress) => pastOld((init) => loadAll(yearsBetween(p.startDate, p.endDate, have).map((y) => ({ ...file(`packed/summons-${y}.bin`, readYear), init })), onProgress)),
		/** The year files for a CSV download, each with its own check. @param {any} p @param {number[]} have */
		csv: (p, have) => yearsBetween(p.startDate, p.endDate, have).map((y) => { const path = `summons/${y}.csv`; return { url: base + path, size: sizes[path], check: (/** @type {Uint8Array} */ bytes) => check(path, bytes) }; }),
		/** @param {'current' | 'retired'} status */
		routeLines: (status) => get(`packed/routes-${status}.bin`, readLines),
		/** @param {'current' | 'retired'} status */
		routeWords: (status) => get(`packed/route-words-${status}.bin`, readWords, /** @type {RequestInit} */ ({ priority: 'low' })),
		/** @param {string} geo */
		areas: (geo) => get(`boundaries/${geo}.geojson`),
		deaths: () => get('context/cyclist_deaths.geojson'),
		ghosts: () => get('context/ghost_bikes.geojson'),
		stations: () => get('context/station_houses.geojson')
	};
}
