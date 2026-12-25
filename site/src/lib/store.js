// Plain-JS columnar store for BikeStat summons data (replaces DuckDB-WASM + Parquet).
// Reads compact per-year BKS1 binary cubes (`data/summons/<year>.bin`, ~149 KB gzipped for 2026)
// and answers every filter, total, breakdown, grid, stacked-chip, 3D-column and point-popup query
// in pure JavaScript over typed arrays with exact parity to the SQL definitions in sql.js.
// Raw CSV files (`data/summons/<year>.csv`) are fetched lazily only when a user clicks Download CSV.
import { CATEGORIES, GEOS, lawGroup } from './sql.js';

const VEH_INDEX = Object.fromEntries(CATEGORIES.map((c, i) => [c, i]));
const pad2 = (n) => String(n).padStart(2, '0');

/**
 * Decode a BKS1 ArrayBuffer into one year's typed-array columnar block.
 * @param {ArrayBuffer} buf
 */
export function decodeYear(buf) {
	const bytes = new Uint8Array(buf);
	if (bytes.length < 8 || bytes[0] !== 66 || bytes[1] !== 75 || bytes[2] !== 83 || bytes[3] !== 49) {
		throw new Error('not a BKS1 summons file');
	}
	const dv = new DataView(buf);
	const hdrLen = dv.getUint32(4, true);
	const hdr = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + hdrLen)));
	const { y: year, nP, nF, ntas, codes, cmds } = hdr;
	let off = 8 + hdrLen;
	off += (4 - (off % 4)) % 4;

	const takeI32 = (n) => { const a = new Int32Array(buf, off, n); off += n * 4; return a; };
	const takeU16 = (n) => { const a = new Uint16Array(buf, off, n); off += n * 2; return a; };
	const takeU8 = (n) => { const a = new Uint8Array(buf, off, n); off += n; return a; };

	const lat5 = takeI32(nP);
	const lon5 = takeI32(nP);
	const cb = takeU16(nP);
	const nta = takeU16(nP);
	const cc = takeU8(nP);
	const asm = takeU8(nP);
	const sen = takeU8(nP);
	const pct = takeU8(nP);
	off += off % 2;

	const dpt = takeU16(nF);
	const code = takeU16(nF);
	const n = takeU16(nF);
	const month = takeU8(nF);
	const veh = takeU8(nF);
	const cmd = takeU8(nF);
	const dmin = takeU8(nF);
	const dmax = takeU8(nF);

	// Reconstruct absolute place indices from delta-encoded dpt
	const pt = new Uint16Array(nF);
	for (let i = 0, acc = 0; i < nF; i++) {
		acc += dpt[i];
		pt[i] = acc;
	}
	const ntaIndex = new Map(ntas.map((name, i) => [name, i + 1]));
	return { year, nP, nF, ntas, ntaIndex, codes, cmds, lat5, lon5, cb, nta, cc, asm, sen, pct, pt, code, n, month, veh, cmd, dmin, dmax };
}

/** @type {Map<number, ReturnType<typeof decodeYear>>} */
const loaded = new Map();
/** @type {Map<number, Promise<void>>} */
const inflight = new Map();

/** Years from "YYYY-MM" to "YYYY-MM", inclusive, that the data has. */
export const yearsBetween = (s, e, have = null) => {
	const out = [];
	for (let y = +s.slice(0, 4); y <= +e.slice(0, 4); y++) if (!have || have.includes(y)) out.push(y);
	return out;
};

/** Ensure all requested years are fetched and decoded. Parallel fetches; each year loads once. */
export async function loadYears(dataDir, years) {
	const jobs = [];
	for (const y of years) {
		if (loaded.has(y)) continue;
		let p = inflight.get(y);
		if (!p) {
			p = (async () => {
				const path = `${dataDir}summons/${y}.bin`;
				const res = await fetch(new URL(path, location.href).href);
				if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
				loaded.set(y, decodeYear(await res.arrayBuffer()));
			})().finally(() => inflight.delete(y));
			inflight.set(y, p);
		}
		jobs.push(p);
	}
	if (jobs.length) await Promise.all(jobs);
}

/** Register an already-decoded year block (for unit and parity tests). */
export function registerYear(block) {
	loaded.set(block.year, block);
}

/** Clear loaded blocks (for tests). */
export function clearStore() {
	loaded.clear();
	inflight.clear();
}

/** Compile a filter state `p` into fast integer matchers for one year block `b`. */
function compileFilter(p, b) {
	const sY = +p.startDate.slice(0, 4), sM = +p.startDate.slice(5, 7);
	const eY = +p.endDate.slice(0, 4), eM = +p.endDate.slice(5, 7);
	if (b.year < sY || b.year > eY) return null;
	const minM = b.year === sY ? sM : 1;
	const maxM = b.year === eY ? eM : 12;

	let vehMask = 0;
	for (let i = 0; i < CATEGORIES.length; i++) if (p.vehicles[CATEGORIES[i]]) vehMask |= 1 << i;
	if (!vehMask) return null;

	// Code matcher: null means any code; Set/int means allowed code indices
	let codeMode = 0; // 0 = all, 1 = single index, 2 = mask/set
	let codeIdx = -1;
	/** @type {Uint8Array | null} */
	let codeAllow = null;
	if (p.code) {
		const sp = p.code.indexOf(' ');
		if (sp < 0) {
			codeMode = 2;
			codeAllow = new Uint8Array(b.codes.length);
			let any = 0;
			for (let i = 0; i < b.codes.length; i++) if (b.codes[i][1] === p.code) { codeAllow[i] = 1; any = 1; }
			if (!any) return null;
		} else {
			const wantLaw = lawGroup(p.code.slice(0, sp));
			const wantCode = p.code.slice(sp + 1);
			codeMode = 1;
			for (let i = 0; i < b.codes.length; i++) {
				if (b.codes[i][0] === wantLaw && b.codes[i][1] === wantCode) { codeIdx = i; break; }
			}
			if (codeIdx < 0) return null;
		}
	}

	// Area matcher over places (precomputed Uint8Array[nP] or null when citywide/unpicked)
	/** @type {Uint8Array | null} */
	let placeOk = null;
	if (p.identifier && p.geo !== 'citywide' && GEOS.includes(p.geo)) {
		placeOk = new Uint8Array(b.nP);
		let any = 0;
		if (p.geo === 'borough') {
			const want = +p.identifier || -1;
			for (let i = 0; i < b.nP; i++) if (b.cb[i] && Math.floor(b.cb[i] / 100) === want) { placeOk[i] = 1; any = 1; }
		} else if (p.geo === 'neighborhood') {
			const want = b.ntaIndex.get(p.identifier) ?? -1;
			if (want > 0) for (let i = 0; i < b.nP; i++) if (b.nta[i] === want) { placeOk[i] = 1; any = 1; }
		} else {
			const want = Number.isFinite(+p.identifier) ? +p.identifier : -1;
			const col = p.geo === 'community_board' ? b.cb : p.geo === 'city_council' ? b.cc
				: p.geo === 'assembly' ? b.asm : p.geo === 'senate' ? b.sen : b.pct;
			if (want > 0) for (let i = 0; i < b.nP; i++) if (col[i] === want) { placeOk[i] = 1; any = 1; }
		}
		if (!any) return null;
	}
	return { minM, maxM, vehMask, codeMode, codeIdx, codeAllow, placeOk };
}

function activeBlocks(p) {
	const sY = +p.startDate.slice(0, 4), eY = +p.endDate.slice(0, 4);
	const out = [];
	for (let y = sY; y <= eY; y++) {
		const b = loaded.get(y);
		if (b) out.push(b);
	}
	return out;
}

/**
 * All six stats-panel breakdowns in a single scan over active years:
 * totals, byCategory, topCodes (limit 10), byYear, byMonth, topCommands (limit 10).
 */
export function queryStats(p, codeLimit = 10, cmdLimit = 10) {
	let total = 0, mapped = 0;
	const catCounts = new Int32Array(CATEGORIES.length);
	/** @type {Map<string, { law: string, code: string, n: number }>} */
	const codeMap = new Map();
	/** @type {{ k: number, n: number }[]} */
	const years = [];
	/** @type {{ year: number, month: number, n: number }[]} */
	const months = [];
	/** @type {Map<number, number>} */
	const cmdMap = new Map();

	for (const b of activeBlocks(p)) {
		const flt = compileFilter(p, b);
		if (!flt) continue;
		const { minM, maxM, vehMask, codeMode, codeIdx, codeAllow, placeOk } = flt;
		const { nF, pt, code, n, month, veh, cmd, lat5, codes, cmds } = b;
		let ySum = 0;
		const mSum = new Int32Array(13);
		const localCode = new Int32Array(codes.length);
		const localCmd = new Int32Array(cmds.length + 1);

		for (let i = 0; i < nF; i++) {
			const m = month[i];
			if (m < minM || m > maxM) continue;
			const v = veh[i];
			if (!(vehMask & (1 << v))) continue;
			const ci = code[i];
			if (codeMode === 1 ? ci !== codeIdx : codeMode === 2 ? !codeAllow[ci] : false) continue;
			const pi = pt[i];
			if (placeOk && !placeOk[pi]) continue;

			const cnt = n[i];
			total += cnt;
			if (lat5[pi] !== 0) mapped += cnt;
			catCounts[v] += cnt;
			localCode[ci] += cnt;
			mSum[m] += cnt;
			ySum += cnt;
			const cm = cmd[i];
			if (cm) localCmd[cm] += cnt;
		}
		if (ySum > 0) {
			years.push({ k: b.year, n: ySum });
			for (let m = 1; m <= 12; m++) if (mSum[m] > 0) months.push({ year: b.year, month: m, n: mSum[m] });
			for (let i = 0; i < localCode.length; i++) {
				const cnt = localCode[i];
				if (!cnt) continue;
				const [law, cd] = codes[i];
				const key = `${law}\0${cd}`;
				const cur = codeMap.get(key);
				if (cur) cur.n += cnt;
				else codeMap.set(key, { law, code: cd, n: cnt });
			}
			for (let i = 1; i < localCmd.length; i++) {
				const cnt = localCmd[i];
				if (!cnt) continue;
				const k = cmds[i - 1];
				cmdMap.set(k, (cmdMap.get(k) ?? 0) + cnt);
			}
		}
	}

	const cats = [];
	for (let i = 0; i < CATEGORIES.length; i++) if (catCounts[i] > 0) cats.push({ k: CATEGORIES[i], n: catCounts[i] });
	cats.sort((a, b) => b.n - a.n || (a.k < b.k ? -1 : 1));

	const codes = [...codeMap.values()]
		.sort((a, b) => b.n - a.n || (a.code < b.code ? -1 : a.code > b.code ? 1 : a.law < b.law ? -1 : 1))
		.slice(0, codeLimit);

	const commands = [...cmdMap.entries()]
		.map(([k, n]) => ({ k, n }))
		.sort((a, b) => b.n - a.n || a.k - b.k)
		.slice(0, cmdLimit);

	return { totals: { n: total, mapped }, cats, codes, years, months, commands };
}

/**
 * Biggest grid cell count anywhere matching `p` (exact match to sql.js gridMaxSQL).
 */
export function queryGridMax(p, [dx, dy]) {
	/** @type {Map<string, number>} */
	const cells = new Map();
	for (const b of activeBlocks(p)) {
		const flt = compileFilter(p, b);
		if (!flt) continue;
		const { minM, maxM, vehMask, codeMode, codeIdx, codeAllow, placeOk } = flt;
		const { nF, pt, code, n, month, veh, lat5, lon5 } = b;
		for (let i = 0; i < nF; i++) {
			const m = month[i];
			if (m < minM || m > maxM) continue;
			if (!(vehMask & (1 << veh[i]))) continue;
			const ci = code[i];
			if (codeMode === 1 ? ci !== codeIdx : codeMode === 2 ? !codeAllow[ci] : false) continue;
			const pi = pt[i];
			const la = lat5[pi];
			if (la === 0 || (placeOk && !placeOk[pi])) continue;
			const key = `${Math.floor(lon5[pi] / dx)},${Math.floor(la / dy)}`;
			cells.set(key, (cells.get(key) ?? 0) + n[i]);
		}
	}
	let max = 0;
	for (const v of cells.values()) if (v > max) max = v;
	return max;
}

/**
 * Grid cells inside `box` with count-weighted centroids (exact match to sql.js gridSQL).
 */
export function queryGrid(p, [dx, dy], [[w, s], [e, nBound]]) {
	const w5 = Math.floor(w * 1e5), e5 = Math.ceil(e * 1e5);
	const s5 = Math.floor(s * 1e5), n5 = Math.ceil(nBound * 1e5);
	/** @type {Map<string, { n: number, slon: number, slat: number }>} */
	const cells = new Map();
	for (const b of activeBlocks(p)) {
		const flt = compileFilter(p, b);
		if (!flt) continue;
		const { minM, maxM, vehMask, codeMode, codeIdx, codeAllow, placeOk } = flt;
		const { nF, pt, code, n, month, veh, lat5, lon5 } = b;
		for (let i = 0; i < nF; i++) {
			const m = month[i];
			if (m < minM || m > maxM) continue;
			if (!(vehMask & (1 << veh[i]))) continue;
			const ci = code[i];
			if (codeMode === 1 ? ci !== codeIdx : codeMode === 2 ? !codeAllow[ci] : false) continue;
			const pi = pt[i];
			const la = lat5[pi];
			if (la === 0 || la < s5 || la > n5) continue;
			const lo = lon5[pi];
			if (lo < w5 || lo > e5) continue;
			if (placeOk && !placeOk[pi]) continue;
			const key = `${Math.floor(lo / dx)},${Math.floor(la / dy)}`;
			const cnt = n[i];
			let cur = cells.get(key);
			if (!cur) { cur = { n: 0, slon: 0, slat: 0 }; cells.set(key, cur); }
			cur.n += cnt;
			cur.slon += lo * cnt;
			cur.slat += la * cnt;
		}
	}
	const out = [];
	for (const c of cells.values()) out.push({ n: c.n, lon: c.slon / c.n / 1e5, lat: c.slat / c.n / 1e5 });
	return out;
}

/**
 * Count distinct (lat5, lon5) points and capped chips in `box` (exact match to chips.js chipCountSQL).
 */
export function queryChipCount(p, [[w, s], [e, nBound]], cap = 12) {
	const w5 = Math.floor(w * 1e5), e5 = Math.ceil(e * 1e5);
	const s5 = Math.floor(s * 1e5), n5 = Math.ceil(nBound * 1e5);
	/** @type {Map<number, number>} */
	const pts = new Map();
	for (const b of activeBlocks(p)) {
		const flt = compileFilter(p, b);
		if (!flt) continue;
		const { minM, maxM, vehMask, codeMode, codeIdx, codeAllow, placeOk } = flt;
		const { nF, pt, code, n, month, veh, lat5, lon5 } = b;
		for (let i = 0; i < nF; i++) {
			const m = month[i];
			if (m < minM || m > maxM) continue;
			if (!(vehMask & (1 << veh[i]))) continue;
			const ci = code[i];
			if (codeMode === 1 ? ci !== codeIdx : codeMode === 2 ? !codeAllow[ci] : false) continue;
			const pi = pt[i];
			const la = lat5[pi];
			if (la === 0 || la < s5 || la > n5) continue;
			const lo = lon5[pi];
			if (lo < w5 || lo > e5) continue;
			if (placeOk && !placeOk[pi]) continue;
			// Pack (lat5, lon5) uniquely into a JS safe integer (NYC lat5 ~4e6, lon5 ~-7.4e6 -> 24 bits each)
			const key = la * 16777216 + (lo + 8000000);
			pts.set(key, (pts.get(key) ?? 0) + n[i]);
		}
	}
	let chips = 0;
	for (const t of pts.values()) chips += t < cap ? t : cap;
	return { points: pts.size, chips };
}

/**
 * One row per distinct (lat5, lon5) point in `box` with per-category counts (exact match to chips.js stackPointsSQL).
 */
export function queryStackPoints(p, [[w, s], [e, nBound]]) {
	const w5 = Math.floor(w * 1e5), e5 = Math.ceil(e * 1e5);
	const s5 = Math.floor(s * 1e5), n5 = Math.ceil(nBound * 1e5);
	/** @type {Map<number, any>} */
	const pts = new Map();
	for (const b of activeBlocks(p)) {
		const flt = compileFilter(p, b);
		if (!flt) continue;
		const { minM, maxM, vehMask, codeMode, codeIdx, codeAllow, placeOk } = flt;
		const { nF, pt, code, n, month, veh, lat5, lon5 } = b;
		for (let i = 0; i < nF; i++) {
			const m = month[i];
			if (m < minM || m > maxM) continue;
			if (!(vehMask & (1 << veh[i]))) continue;
			const ci = code[i];
			if (codeMode === 1 ? ci !== codeIdx : codeMode === 2 ? !codeAllow[ci] : false) continue;
			const pi = pt[i];
			const la = lat5[pi];
			if (la === 0 || la < s5 || la > n5) continue;
			const lo = lon5[pi];
			if (lo < w5 || lo > e5) continue;
			if (placeOk && !placeOk[pi]) continue;
			const key = la * 16777216 + (lo + 8000000);
			let row = pts.get(key);
			if (!row) {
				row = { lat5: la, lon5: lo, lat: la / 1e5, lon: lo / 1e5, n: 0, BIKE: 0, EBIKE: 0, ESCOOTER: 0, DBIKE: 0, MOPED: 0 };
				pts.set(key, row);
			}
			const cnt = n[i];
			row.n += cnt;
			row[CATEGORIES[veh[i]]] += cnt;
		}
	}
	return [...pts.values()];
}

/**
 * Popup detail for one tapped (lat5, lon5) point (exact match to sql.js pointDetailSQL).
 */
export function queryPointDetail(p, targetLat5, targetLon5) {
	const tLat = Math.round(+targetLat5), tLon = Math.round(+targetLon5);
	const catCounts = new Int32Array(CATEGORIES.length);
	/** @type {Map<string, { law: string, code: string, n: number }>} */
	const codeMap = new Map();
	let total = 0;
	let minDate = 99999999, maxDate = 0;
	let cb = null, cc = null, pct = null, nta = null;

	for (const b of activeBlocks(p)) {
		const flt = compileFilter(p, b);
		if (!flt) continue;
		const { minM, maxM, vehMask, codeMode, codeIdx, codeAllow, placeOk } = flt;
		const { nF, pt, code, n, month, veh, dmin, dmax, lat5, lon5, codes, ntas } = b;
		for (let i = 0; i < nF; i++) {
			const pi = pt[i];
			if (lat5[pi] !== tLat || lon5[pi] !== tLon) continue;
			const m = month[i];
			if (m < minM || m > maxM) continue;
			const v = veh[i];
			if (!(vehMask & (1 << v))) continue;
			const ci = code[i];
			if (codeMode === 1 ? ci !== codeIdx : codeMode === 2 ? !codeAllow[ci] : false) continue;
			if (placeOk && !placeOk[pi]) continue;

			const cnt = n[i];
			total += cnt;
			catCounts[v] += cnt;
			const [law, cd] = codes[ci];
			const key = `${law}\0${cd}`;
			const cur = codeMap.get(key);
			if (cur) cur.n += cnt;
			else codeMap.set(key, { law, code: cd, n: cnt });

			const d1 = b.year * 10000 + m * 100 + dmin[i];
			const d2 = b.year * 10000 + m * 100 + dmax[i];
			if (d1 < minDate) minDate = d1;
			if (d2 > maxDate) maxDate = d2;
			if (cb === null && b.cb[pi]) cb = b.cb[pi];
			if (cc === null && b.cc[pi]) cc = b.cc[pi];
			if (pct === null && b.pct[pi]) pct = b.pct[pi];
			if (nta === null && b.nta[pi]) nta = ntas[b.nta[pi] - 1];
		}
	}

	const fmtDate = (d) => (d > 0 && d < 99999999 ? `${Math.floor(d / 10000)}-${pad2(Math.floor((d % 10000) / 100))}-${pad2(d % 100)}` : '');
	const cats = [];
	for (let i = 0; i < CATEGORIES.length; i++) if (catCounts[i] > 0) cats.push({ k: CATEGORIES[i], n: catCounts[i] });
	cats.sort((a, b) => b.n - a.n || (a.k < b.k ? -1 : 1));
	const codes = [...codeMap.values()]
		.sort((a, b) => b.n - a.n || (a.code < b.code ? -1 : a.code > b.code ? 1 : a.law < b.law ? -1 : 1))
		.slice(0, 8);
	return {
		cats,
		codes,
		span: [{ first: fmtDate(minDate), last: fmtDate(maxDate), n: total, community_board: cb, city_council: cc, nypd_precinct: pct, neighborhood: nta }]
	};
}

/** Minimal RFC 4180 CSV line parser (handles quoted fields and doubled quotes). */
export function parseCSVLine(line) {
	const out = [];
	let i = 0;
	const len = line.length;
	while (i <= len) {
		if (line[i] === '"') {
			let s = '';
			i++;
			while (i < len) {
				if (line[i] === '"') {
					if (line[i + 1] === '"') { s += '"'; i += 2; }
					else { i++; break; }
				} else { s += line[i++]; }
			}
			out.push(s);
			if (line[i] === ',') i++;
			else break;
		} else {
			const j = line.indexOf(',', i);
			if (j < 0) { out.push(line.slice(i)); break; }
			out.push(line.slice(i, j));
			i = j + 1;
		}
	}
	return out;
}

/**
 * Lazy CSV download: fetches per-year raw CSV files ONLY when the user clicks Download CSV,
 * filters them identically to sql.js `where(p)`, and returns plain row objects in exact order.
 */
export async function downloadRows(dataDir, p, haveYears = null) {
	const years = yearsBetween(p.startDate, p.endDate, haveYears);
	const texts = await Promise.all(years.map(async (y) => {
		const path = `${dataDir}summons/${y}.csv`;
		const res = await fetch(new URL(path, location.href).href);
		if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
		return res.text();
	}));

	const sYm = p.startDate, eYm = p.endDate;
	const vehSet = new Set(CATEGORIES.filter((c) => p.vehicles[c]));
	if (!vehSet.size) return [];

	let wantLaw = '', wantCode = '', bareCode = false;
	if (p.code) {
		const sp = p.code.indexOf(' ');
		if (sp < 0) { bareCode = true; wantCode = p.code; }
		else { wantLaw = lawGroup(p.code.slice(0, sp)); wantCode = p.code.slice(sp + 1); }
	}
	const useArea = !!(p.identifier && p.geo !== 'citywide' && GEOS.includes(p.geo));
	const wantNum = Number.isFinite(+p.identifier) ? +p.identifier : -1;

	const rows = [];
	for (const text of texts) {
		const lines = text.split(/\r?\n/);
		if (!lines.length || !lines[0]) continue;
		const cols = parseCSVLine(lines[0]);
		const idx = Object.fromEntries(cols.map((c, i) => [c, i]));
		for (let li = 1; li < lines.length; li++) {
			const line = lines[li];
			if (!line) continue;
			const vals = parseCSVLine(line);
			const ym = (vals[idx.violation_date] || '').slice(0, 7);
			if (ym < sYm || ym > eYm) continue;
			if (!vehSet.has(vals[idx.veh_category])) continue;
			if (p.code) {
				if (vals[idx.violation_code] !== wantCode) continue;
				if (!bareCode && lawGroup(vals[idx.chg_law_cd]) !== wantLaw) continue;
			}
			if (useArea) {
				if (p.geo === 'borough') {
					const cb = +vals[idx.community_board];
					if (!cb || Math.floor(cb / 100) !== wantNum) continue;
				} else if (p.geo === 'neighborhood') {
					if (vals[idx.neighborhood] !== p.identifier) continue;
				} else {
					const v = +vals[idx[p.geo]];
					if (!vals[idx[p.geo]] || v !== wantNum) continue;
				}
			}
			/** @type {Record<string, any>} */
			const o = {};
			for (let ci = 0; ci < cols.length; ci++) o[cols[ci]] = vals[ci] === '' ? null : vals[ci];
			rows.push(o);
		}
	}
	return rows;
}
