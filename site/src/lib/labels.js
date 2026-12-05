// Words shown for codes. Only what a source says, or the code itself.
import { lawGroup } from './sql.js';

/**
 * veh_category values on this map. NYPD's data dictionary (NYPD_B-Summons_DataDictionary.xlsx,
 * attached to 57p3-pdcj and bme5-7ty4) lists "ATV, BIKE, CAR/SUV, MOTORCYCLE, OTHER, TRUCK/BUS"
 * and defines none of EBIKE, ESCOOTER, MOPED or DBIKE. The plain names below are BetaNYC's
 * reading of the code; the code is always shown next to them. DBIKE has no reading we can
 * support, so it is shown as the code alone.
 */
export const CATEGORY = {
	// Dark enough to reach 3:1 against the street map's land, roads, sidewalks and parks, as chips
	// and as lit 3D disc tops (tests/chips.test.mjs). Also the chips' and the totals' bar colors.
	// No red: red is kept for the context layers, cyclist deaths and ghost bikes (Noel, 2026-12-04,
	// #4). No green: green is the bike routes. Every pair of categories is kept apart in normal
	// vision and in simulated deuteranopia and protanopia (tests/chips.test.mjs, Machado et al.
	// 2009), because chips of every category pile together. The first set (blue, dark teal, purple,
	// brown, near-black) was all dark and cool: blue and purple were almost the same color for
	// deuteranopia, and on a phone blue, teal and black ran together (Noel, 2026-12-05). DBIKE, the
	// code with no reading, is the one neutral.
	BIKE: { name: 'Bicycle', color: '#2b5fd9' },
	EBIKE: { name: 'E-bike', color: '#a04800' },
	ESCOOTER: { name: 'E-scooter', color: '#a0208f' },
	MOPED: { name: 'Moped', color: '#400078' },
	DBIKE: { name: '', color: '#151515' }
};

/** "Bicycle (BIKE)", or "DBIKE" when there is no name. */
export function categoryLabel(code) {
	const c = CATEGORY[code];
	return c?.name ? `${c.name} (${code})` : String(code);
}

/** chg_law_cd, from the column description on NYC Open Data: "VTL = New York State Vehicle and
 * Traffic Law NYC = Local New York City Traffic Rules". */
export const LAW = { VTL: 'NYS Vehicle and Traffic Law', NYC: 'NYC Traffic Rules' };

/** "NYC 406B1" or "NYCTRR 406B1" -> "406B1 · NYC Traffic Rules" (lawGroup in sql.js). No
 * description: NYPD publishes none for the codes. */
export function codeLabel(law, code) {
	const g = lawGroup(law);
	const l = LAW[g] ?? (g || 'law not given');
	return `${code ?? '(no code)'} · ${l}`;
}

export const BORO_NAME = { 1: 'Manhattan', 2: 'Bronx', 3: 'Brooklyn', 4: 'Queens', 5: 'Staten Island' };
const BORO_CODE = { 1: 'MN', 2: 'BX', 3: 'BK', 4: 'QN', 5: 'SI' };

export const GEO_LABEL = {
	citywide: 'Citywide',
	borough: 'Borough',
	community_board: 'Community Board',
	city_council: 'City Council District',
	assembly: 'State Assembly District',
	senate: 'State Senate District',
	nypd_precinct: 'Police Precinct (where the point is)',
	neighborhood: 'Neighborhood (NTA)'
};

/**
 * How one area reads in lists and headings. From Crash Mapper's areas.js (community boards, and
 * neighborhoods as "Name (Borough)"). `names` is meta.boundaries: `jia_names` for Joint Interest
 * Areas, `nta_boroughs` (NTA name -> borough, NYC Planning's own boroname) for neighborhoods. The
 * identifier is never changed, only how it reads.
 */
export function areaLabel(geo, id, names = {}) {
	id = String(id);
	const jia = names?.jia_names ?? {};
	if (geo === 'neighborhood') {
		const boro = names?.nta_boroughs?.[id];
		if (!boro) return id;
		// a name already ending in its borough ("Bay Terrace, Staten Island") drops it before adding
		const name = Object.values(BORO_NAME).reduce((n, b) => n.replace(new RegExp(`,\\s*${b}$`), ''), id);
		return `${name} (${boro})`;
	}
	if (geo === 'borough') return BORO_NAME[+id] ?? id;
	if (geo === 'community_board') {
		const boro = BORO_NAME[+id[0]];
		const n = +id.slice(1);
		if (!boro) return id;
		if (n > 18) return `${boro} Joint Interest Area ${id}${jia[id]?.name ? ` (${jia[id].name})` : ''}`;
		return `${boro} ${n} (${BORO_CODE[+id[0]]}${String(n).padStart(2, '0')})`;
	}
	if (geo === 'city_council') return `Council District ${id}`;
	if (geo === 'assembly') return `Assembly District ${id}`;
	if (geo === 'senate') return `Senate District ${id}`;
	if (geo === 'nypd_precinct') return `Precinct ${id}`;
	return id;
}

/** True when every word typed is in the label (so "bay terrace queens" finds "Bay Terrace-Clearview (Queens)"). */
export function matchesArea(label, typed) {
	const hay = String(label).toLowerCase();
	return String(typed ?? '').toLowerCase().split(/[\s,()]+/).filter(Boolean).every((w) => hay.includes(w));
}

/** Bike route facility class (facilitycl), from NYC DOT's data dictionary for mzxg-pwib. */
export const FACILITY = {
	I: { name: 'Protected', color: '#0b6b3a', width: 3, dash: null },
	II: { name: 'Conventional', color: '#2e9e5b', width: 2.2, dash: null },
	III: { name: 'Shared lane or signed route', color: '#5f8f3e', width: 1.8, dash: [2, 1.5] },
	L: { name: 'Link (often not bikeable)', color: '#6b6b6b', width: 1.4, dash: [0.5, 1.5] }
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MONTH_NAMES = MONTHS;
/** "2026-09" -> "September 2026". */
export const monthName = (ym) => `${MONTHS[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;
/** "January 2026 to September 2026", or one month. */
export const monthSpan = (a, b) => (a === b ? monthName(a) : `${monthName(a)} to ${monthName(b)}`);
export const fmt = (n) => (n ?? 0).toLocaleString('en-US');
