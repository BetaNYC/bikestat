// What the filters mean: the vehicle types, the violation codes and the kinds of area. Counting is in
// data/summons.js, the words are in labels.js, and the link is in state.js.

export const CATEGORIES = ['BIKE', 'EBIKE', 'ESCOOTER', 'DBIKE', 'MOPED'];

/** NYPD's chg_law_cd for the NYC Traffic Rules: "NYC" through 2024, "NYCTRR" from 2024 on (built
 * data: NYC 2018-2024, NYCTRR 374 rows in 2024, then every year). The map treats them as one law,
 * keyed "NYC"; the data files and the CSV download keep the raw value. */
export const NYC_RULES = ['NYC', 'NYCTRR'];
/** The law a chg_law_cd belongs to on the map: NYC and NYCTRR are one ("NYC"); others as given. */
export const lawGroup = (law) => (NYC_RULES.includes(String(law ?? '').toUpperCase()) ? 'NYC' : law ?? '');

/** A violation code key is "LAW CODE" ("NYC 406B1", "VTL 1111D1C"), with the law grouped
 * (lawGroup), so "NYCTRR 406B1" and "NYC 406B1" are one key; empty means every code. */
export function codeKey(law, code) {
	return `${lawGroup(law)} ${code ?? ''}`.trim();
}

/** Boundary types the map can filter by, all placed by where the point is (NYC Planning 26c). */
export const GEOS = ['citywide', 'borough', 'community_board', 'city_council', 'assembly', 'senate', 'nypd_precinct', 'neighborhood'];

/**
 * The violation-code menu: every code in the data, one entry per code with NYC and NYCTRR as one
 * law, ordered by how common it is across all the data (meta.json `codes`, which build.py writes
 * citywide for every year), most common first. It does not change with the filters, and it shows
 * no counts (Noel, 2026-12-04); the stats panel's top codes carry the counts for the filters.
 * @param {{ law: string, code: string, n: number }[]} metaCodes
 * @returns {{ key: string, law: string, code: string }[]}
 */
export function codeMenu(metaCodes) {
	const m = new Map();
	for (const c of metaCodes ?? []) {
		const law = lawGroup(c.law), key = codeKey(law, c.code);
		const e = m.get(key) ?? { key, law, code: c.code ?? '', n: 0 };
		e.n += +c.n || 0;
		m.set(key, e);
	}
	return [...m.values()].sort((a, b) => b.n - a.n || a.key.localeCompare(b.key)).map(({ key, law, code }) => ({ key, law, code }));
}
