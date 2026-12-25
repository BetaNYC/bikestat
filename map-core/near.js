// "Near me": one reading of where someone is, only when they tap, and the rule that keeps it out of links.
// The words, the dot and what is counted belong to each site.
// The spot is private: keep it in the page's memory. Never put it in a link, in browser storage or in a request.
import { FT_TO_M, circle, distanceM, inShape } from './shapes.js';

/** @typedef {{lon: number, lat: number, m: number}} Here where someone is; m: how unsure the device is, in meters */

/** How far "near" reaches, in feet. */
export const NEAR_FT = 1000;
/** A reading better than this counts as good, in feet. */
export const ROUGH_FT = 100;
/** A link never puts the map within this many meters of someone. */
export const HIDE_M = 1000;

/**
 * One fresh reading. Call it only from a tap: the browser may ask the person first.
 * When it fails, the error's `code` says why: 1 not allowed, 2 not found (or no such thing in this browser), 3 too slow.
 * https://developer.mozilla.org/en-US/docs/Web/API/Geolocation/getCurrentPosition
 * @param {Geolocation} [geo] @returns {Promise<Here>}
 */
export const findMe = (geo = globalThis.navigator?.geolocation) =>
	new Promise((ok, no) => {
		const fail = (/** @type {number} */ code) => no(Object.assign(new Error(`no location (${code})`), { code }));
		if (!geo) return fail(2);
		geo.getCurrentPosition(({ coords: c }) => ok({ lon: c.longitude, lat: c.latitude, m: c.accuracy }), (e) => fail(e.code), { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 });
	});

/** Is the reading rough enough to say so? @param {Here} o */
export const isRough = (o) => o.m / FT_TO_M > ROUGH_FT;
/** Is it good enough to say what is next to someone? A phone may share only an area miles wide. @param {Here} o */
export const canCount = (o) => o.m / FT_TO_M <= NEAR_FT;
/** Does a circle this many feet around someone reach outside a shape? @param {Here} o @param {number} ft @param {import('./shapes.js').Geometry} g */
export const crosses = (o, ft, g) => circle([o.lon, o.lat], ft).some(([x, y]) => !inShape(x, y, g));

/**
 * The places a link must not give away. Make one for the whole visit and never take a place off it: a place is
 * not less private because its card was closed or a newer reading came.
 */
export function privateSpots() {
	/** @type {[number, number][]} */
	const spots = [];
	return {
		/** @param {number} lon @param {number} lat */
		add(lon, lat) {
			spots.push([lon, lat]);
		},
		/** Would a link to a map centered here give someone away? @param {number} lon @param {number} lat */
		hides: (lon, lat) => spots.some((p) => distanceM(lon, lat, ...p) < HIDE_M)
	};
}
