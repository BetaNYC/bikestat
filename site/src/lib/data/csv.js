// "Download these summonses (CSV)": every field the site has, one line for each summons, for the filter that is set.
// The year files (data/summons/<year>.csv) are read only when someone presses the button. No plates: NYPD's plate
// columns are never downloaded (pipeline/fetch_summons.py).
import { createLoader } from '../../../../map-core/load.js';
import { CATEGORIES, GEOS, lawGroup } from '../filters.js';
import { pastOld } from './files.js';

/** One line of a CSV file as a list. A field in quotes may hold commas and doubled quotes. */
export function parseLine(line) {
	if (!line.includes('"')) return line.split(',');
	const out = [];
	for (let i = 0; i <= line.length; i++) {
		const m = line[i] === '"' ? /"((?:[^"]|"")*)"/y : /([^,]*)/y;
		m.lastIndex = i;
		const [all, field] = /** @type {RegExpExecArray} */ (m.exec(line));
		out.push(line[i] === '"' ? field.replaceAll('""', '"') : field);
		i += all.length;
	}
	return out;
}
const cell = (v) => (/[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);

/** Does a line count? The same filters as data/summons.js. @param {any} p @param {Record<string, number>} at where each column is */
function matcher(p, at) {
	const vehicles = new Set(CATEGORIES.filter((c) => p.vehicles[c]));
	const i = p.code.indexOf(' ');
	const law = i < 0 ? null : lawGroup(p.code.slice(0, i)), code = p.code.slice(i + 1);
	const picked = !!p.identifier && p.geo !== 'citywide' && GEOS.includes(p.geo);
	return (v) => {
		const month = v[at.violation_date].slice(0, 7);
		if (month < p.startDate || month > p.endDate || !vehicles.has(v[at.veh_category])) return false;
		if (p.code && (v[at.violation_code] !== code || (law !== null && lawGroup(v[at.chg_law_cd]) !== law))) return false;
		if (!picked) return true;
		if (p.geo === 'neighborhood') return v[at.neighborhood] === p.identifier;
		const id = p.geo === 'borough' ? Math.floor(+v[at.community_board] / 100) : +v[at[p.geo]];
		return id > 0 && id === +p.identifier;
	};
}

/**
 * The lines of one year file that count, with a readable "Name (Borough)" after NYPD's neighborhood name.
 * @param {string} text @param {any} p @param {(nta: string) => string} label @returns {{head: string, lines: string[]}}
 */
export function pick(text, p, label) {
	const [top, ...rest] = text.split(/\r?\n/);
	const cols = parseLine(top);
	const at = Object.fromEntries(cols.map((c, i) => [c, i]));
	const counts = matcher(p, at), after = at.neighborhood + 1;
	const lines = [];
	for (const line of rest) {
		if (!line) continue;
		const v = parseLine(line);
		if (!counts(v)) continue;
		v.splice(after, 0, v[at.neighborhood] && label(v[at.neighborhood]));
		lines.push(v.map(cell).join(','));
	}
	return { head: cols.toSpliced(after, 0, 'neighborhood_label').join(','), lines };
}

/**
 * The whole CSV, or '' when nothing matches. The years are read again each time (the browser keeps them for a
 * while): together they are 32 MB of text, too much to hold on to.
 * @param {{url: string, size?: number, check?: (bytes: Uint8Array) => Promise<void>}[]} files one for each year, in order (files.js csv) @param {any} p
 * @param {(nta: string) => string} label @param {(p: import('../../../../map-core/load.js').Progress) => void} [onProgress]
 */
export async function makeCSV(files, p, label, onProgress) {
	const { loadAll } = createLoader();
	const list = files.map(({ url, size, check }) => ({ url, size, as: async (bytes) => { await check?.(bytes); return pick(new TextDecoder().decode(bytes), p, label); } }));
	const years = await pastOld((init) => loadAll(list.map((f) => ({ ...f, init })), onProgress));
	const lines = years.flatMap((y) => y.lines);
	return lines.length ? [years[0].head, ...lines].join('\n') : '';
}
