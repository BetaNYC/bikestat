// Where each data file is, and how to read it. Every file is asked for once (map-core/load.js), and what was
// read from it is kept, so asking again costs nothing. A file that failed can be asked for again.
import { createLoader, latest } from '../../../../map-core/load.js';
import { readYear, yearsBetween } from './summons.js';
import { readLines, readWords } from './routes.js';

export { latest };

/** The file is not the one meta.json tells of. `old`: the site has other notes by now, so it was updated, or put back,
 * after the page was opened. If not, the file itself is wrong. */
class OtherFile extends Error { old = false; }
/** Was the site updated? Then only opening the page again helps. @param {any} e */
export const isOld = (e) => isOther(e) && e.cause.old;
/** Did a file come that is not the right one? @param {any} e */
export const isOther = (e) => e?.cause instanceof OtherFile;
/** Ask for files, and once more past the browser's own copies when one is not the right one.
 * @template T @param {(init?: RequestInit) => Promise<T>} ask */
export const pastOld = (ask) => ask().catch((e) => { if (!isOther(e)) throw e; return ask({ cache: 'reload' }); });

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
		if (!sums[path] || !globalThis.crypto?.subtle || await sumOf(bytes) === sums[path]) return;
		throw Object.assign(new OtherFile(path), { old: await changed(path) });
	}
	/** Does the site have another file there now, or none? BikeStat 1.1 has no checksums in its notes. @param {string} path */
	async function changed(path) {
		const now = await fetch(`${base}meta.json`, { cache: 'reload' }).then((r) => r.json()).catch(() => null);
		return !!now && now.sums?.[path] !== sums[path];
	}
	/** Ask, past the browser's own copies too. A file that is gone, because the site changed, is an old one.
	 * @template T @param {(init?: RequestInit) => Promise<T>} ask */
	const current = (ask) => pastOld(ask).catch(async (e) => {
		if (e?.status === 404 && await changed(e.url.slice(base.length))) e.cause = Object.assign(new OtherFile(e.url), { old: true });
		throw e;
	});
	/** @param {string} path @param {(bytes: Uint8Array) => any} [read] @param {RequestInit} [init] @param {AbortSignal} [signal] */
	const get = (path, read = readJSON, init, signal) => { const { url, as } = file(path, read); return current((more) => load(url, { as, signal, init: { ...init, ...more } })); };

	// On a slow line, what a person just picked must not share the line with the bike routes.
	const here = new Set(); // what was picked and has come
	let hurry = new AbortController(), calm = /** @type {Promise<any>} */ (Promise.resolve());
	/** Somebody waits for these files: the ones in the background stop until they are here.
	 * @template T @param {string[]} paths @param {() => Promise<T>} ask */
	function first(paths, ask) {
		if (paths.every((path) => here.has(path))) return ask();
		hurry.abort();
		hurry = new AbortController();
		const mine = ask();
		mine.then(() => paths.forEach((path) => here.add(path)), () => {});
		calm = Promise.allSettled([calm, mine]);
		return mine;
	}
	/** A file in the background: when nobody waits for another one, and again from the start if somebody did meanwhile.
	 * @template T @param {(signal: AbortSignal) => Promise<T>} ask */
	async function later(ask) {
		for (;;) {
			for (let c; c !== calm;) await (c = calm);
			const { signal } = hurry;
			try { return await ask(signal); } catch (e) { if (!signal.aborted) throw e; }
		}
	}
	return {
		/** meta.json: dates, codes, sources, and the size of every other file. */
		meta: () => load(`${base}meta.json`).then((m) => { sizes = m.bytes ?? {}; sums = m.sums ?? {}; return m; }),
		/** Get the notes past the browser's own copy, before the page is opened again. */
		renew: () => fetch(`${base}meta.json`, { cache: 'reload' }).catch(() => {}),
		/** The summonses of the years a filter covers. @param {any} p @param {number[]} have @param {(p: import('../../../../map-core/load.js').Progress) => void} [onProgress] */
		summons(p, have, onProgress) {
			const paths = yearsBetween(p.startDate, p.endDate, have).map((y) => `packed/summons-${y}.bin`);
			return first(paths, () => current((init) => loadAll(paths.map((path) => ({ ...file(path, readYear), init })), onProgress)));
		},
		/** The year files for a CSV download, each with its own check. @param {any} p @param {number[]} have */
		csv: (p, have) => yearsBetween(p.startDate, p.endDate, have).map((y) => { const path = `summons/${y}.csv`; return { url: base + path, size: sizes[path], check: (/** @type {Uint8Array} */ bytes) => check(path, bytes) }; }),
		/** @param {'current' | 'retired'} status */
		routeLines: (status) => later((signal) => get(`packed/routes-${status}.bin`, readLines, {}, signal)),
		/** @param {'current' | 'retired'} status */
		routeWords: (status) => later((signal) => get(`packed/route-words-${status}.bin`, readWords, /** @type {RequestInit} */ ({ priority: 'low' }), signal)),
		/** @param {string} geo */
		areas: (geo) => first([`boundaries/${geo}.geojson`], () => get(`boundaries/${geo}.geojson`)),
		deaths: () => get('context/cyclist_deaths.geojson'),
		ghosts: () => get('context/ghost_bikes.geojson'),
		stations: () => get('context/station_houses.geojson')
	};
}
