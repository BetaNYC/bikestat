// Where each data file is, and how to read it. Every file is asked for once (map-core/load.js), and what was
// read from it is kept, so asking again costs nothing. A file that failed can be asked for again.
import { createLoader, latest } from '../../../../map-core/load.js';
import { readYear, yearsBetween } from './summons.js';
import { readLines, readWords } from './routes.js';

export { latest };

/** @param {string} base the data folder's address, ending in / @param {ReturnType<typeof createLoader>} [loader] */
export function dataFiles(base, { load, loadAll } = createLoader()) {
	/** @type {Record<string, number>} */
	let sizes = {}; // meta.json `bytes`
	const file = (/** @type {string} */ path) => ({ url: base + path, size: sizes[path] });
	const json = (/** @type {string} */ path) => load(base + path);
	return {
		/** meta.json: dates, codes, sources, and the size of every other file. Always checked with the server, so a
		 * page never reads new files by an old list. */
		meta: () => load(`${base}meta.json`, { init: { cache: 'no-cache' } }).then((m) => { sizes = m.bytes ?? {}; return m; }),
		/** The summonses of the years a filter covers. @param {any} p @param {number[]} have @param {(p: import('../../../../map-core/load.js').Progress) => void} [onProgress] */
		summons: (p, have, onProgress) => loadAll(yearsBetween(p.startDate, p.endDate, have).map((y) => ({ ...file(`packed/summons-${y}.bin`), as: readYear })), onProgress),
		/** @param {any} p @param {number[]} have the year files for a CSV download */
		csv: (p, have) => yearsBetween(p.startDate, p.endDate, have).map((y) => file(`summons/${y}.csv`)),
		/** @param {'current' | 'retired'} status */
		routeLines: (status) => load(`${base}packed/routes-${status}.bin`, { as: readLines }),
		/** @param {'current' | 'retired'} status */
		routeWords: (status) => load(`${base}packed/route-words-${status}.bin`, { as: readWords, init: /** @type {RequestInit} */ ({ priority: 'low' }) }),
		/** @param {string} geo */
		areas: (geo) => json(`boundaries/${geo}.geojson`),
		deaths: () => json('context/cyclist_deaths.geojson'),
		ghosts: () => json('context/ghost_bikes.geojson'),
		stations: () => json('context/station_houses.geojson')
	};
}
