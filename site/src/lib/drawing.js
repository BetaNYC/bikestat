// Draws the page's filter on the map: gets the files a layer needs, gives them to it, and says what did not load.
// This module brings MapLibre with it, so the page loads it apart: the totals do not wait for the map.
import { chooseBackup } from './basemap.js';
import { TILT_3D, TILT_OFF } from './chips.js';
import { latest } from './data/files.js';
import { addLayers, makeMap, openCard } from './map.js';

/**
 * Open the map and keep it in step.
 * @param {HTMLElement} box @param {HTMLElement} credit where the map's credit goes
 * @param {{
 *   street: Promise<{ kind: 'city' | 'fallback', style: any }>, files: ReturnType<typeof import('./data/files.js').dataFiles>, meta: any, view: any, phone: () => boolean,
 *   filter: () => any, summonses: (p: any) => Promise<any[]>, problems: { add: Function, clear: Function },
 *   onnote: (text: string) => void, onstreet: (kind: 'city' | 'fallback' | 'switched' | 'none') => void, onshown: (n: any) => void, oncard: (open: boolean) => void,
 *   onpick: (area: string) => void, onmove: () => void, ontilt: (tilted: boolean) => void
 * }} page street: chooseBasemap(), asked before this module was here. filter: what is set now. summonses: the years it covers. on...: what the page wants to hear.
 */
export async function openMap(box, credit, page) {
	const { files, filter, problems } = page;
	box.replaceChildren(); // a try before may have left half a map
	const chosen = await page.street, street = chosen.kind === 'city' ? chosen : await chooseBackup();
	page.onstreet(street.kind);
	const map = makeMap(box, street, page.view, { phone: page.phone(), onswitch: page.onstreet }, credit);
	await new Promise((ok) => map.once('style.load', ok)); // not 'load', which waits for every street map tile
	const layers = await addLayers(map, street.kind, { words: files.routeWords, names: page.meta.boundaries });
	const drawTurn = latest(), tapTurn = latest();

	/** @type {import('maplibre-gl').Popup | null} */
	let card = null;
	let pile = false; // the card is about a pile of summonses, so its numbers are for one filter
	function show(c, ofPile = false) {
		card?.remove();
		const mine = openCard(map, c, () => { if (card === mine) { card = null; page.oncard(false); } });
		card = mine;
		pile = ofPile;
		page.oncard(true);
	}

	/** The filter changed: what a pile's card says is not so any more. */
	const closePile = () => { if (pile) card?.remove(); };

	const tilted = () => map.getPitch() > TILT_OFF;
	page.ontilt(tilted());

	const drawing = {
		/** The summonses. @param {boolean} [moved] only the map moved, not the filter */
		async summonses(moved = false) {
			if (!moved) closePile();
			const turn = drawTurn.next(), p = filter();
			// a move can end before the years are here (the camera flies to a picked area while they load)
			const years = await page.summonses(p).catch(() => null); // the page says so
			if (!years || !drawTurn.isLatest(turn)) return;
			layers.summonses.update(years, p, moved);
			page.onnote(layers.summonses.note);
		},
		/** The summonses for this filter could not load: draw none, not the ones from before. */
		clear() {
			closePile();
			drawTurn.next();
			layers.summonses.update([], filter());
			page.onnote(layers.summonses.note);
		},
		/** The bike routes, or the retired ones when they are switched on. @param {'current' | 'retired'} kind */
		async routes(kind) {
			const wanted = () => kind === 'current' || filter().retired, what = `routes-${kind}`;
			if (!wanted()) { layers.routes.remove(kind); problems.clear(what); return; }
			let lines;
			try { lines = await files.routeLines(kind); } catch (e) { if (wanted()) problems.add(what, kind === 'current' ? 'The bike routes' : 'The retired bike routes', e, () => drawing.routes(kind)); return; }
			problems.clear(what);
			if (!wanted()) return; // switched off while it loaded
			layers.routes.update(kind, lines);
			files.routeWords(kind).catch(() => {}); // for a tap later; a tap asks again if this fails
		},
		/** Deaths and ghost bikes: every one of them when the switch is on, whatever the filters. */
		async context() {
			if (!filter().ctx) { page.onshown(layers.context.remove()); problems.clear('context'); return; }
			let both;
			try { both = await Promise.all([files.deaths(), files.ghosts()]); } catch (e) { if (filter().ctx) problems.add('context', 'The context layer', e, drawing.context); return; }
			problems.clear('context');
			if (filter().ctx) page.onshown(layers.context.update(both[0], both[1]));
		},
		/** Station houses: every one of them when the switch is on, whatever the filters. */
		async stations() {
			if (!filter().sh) { page.onshown({ houses: layers.stations.remove() }); problems.clear('stations'); return; }
			let houses;
			try { houses = await files.stations(); } catch (e) { if (filter().sh) problems.add('stations', 'The station houses', e, drawing.stations); return; }
			problems.clear('stations');
			if (filter().sh) page.onshown({ houses: layers.stations.update(houses) });
		},
		/** The lines of one kind of area (null for none) and the one picked. @param {any} lines @param {string} id @param {boolean} fly go there */
		area(lines, id, fly) {
			const shape = lines ? layers.area.update(lines, id) : layers.area.remove();
			if (shape && fly) layers.area.fit(shape, room(box, page.phone()));
		},
		/** Where the map is, for the link. */
		view() {
			const c = map.getCenter();
			return { center: [c.lng, c.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
		},
		closeCard: () => card?.remove(),
		/** @param {1 | -1} by */
		zoom: (by) => (by > 0 ? map.zoomIn() : map.zoomOut()),
		/** The 3D button: tilt the map, or lay it flat and turn it back north. */
		tilt: () => map.easeTo(tilted() ? { pitch: 0, bearing: 0, duration: 600 } : { pitch: TILT_3D, duration: 600 }),
		resize: () => map.resize(),
		remove: () => map.remove()
	};

	/** Open the card for what was tapped. The first of these wins: a marker, a station house, another area, a summons
	 * point, a bike route. */
	async function tap(e) {
		const reach = page.phone() ? 10 : 4, turn = tapTurn.next(), f = filter();
		const marker = layers.context.tap(e) ?? layers.stations.tap(e);
		if (marker) { show(marker); return; }
		const area = f.geo !== 'citywide' && layers.area.at(e);
		if (area && area !== f.identifier) { card?.remove(); page.onpick(area); return; }
		const point = layers.summonses.tap(e, reach);
		if (point) { if (point.html) show(point, true); return; }
		let route;
		try { route = await layers.routes.tap(e, reach); } catch (err) {
			problems.add('routeWords', 'The words about this bike route', err, () => tap({ lngLat: e.lngLat, point: map.project(e.lngLat) }));
			return;
		}
		problems.clear('routeWords');
		if (route && tapTurn.isLatest(turn)) show(route);
	}

	map.on('click', tap);
	// `probe` marks the moves that only try where an area would fit (layers/area.js)
	map.on('moveend', (e) => { if (!e.probe) { drawing.summonses(true); page.onmove(); } });
	// pitch fires all through a tilt, so the chips stand up as soon as it is steep enough; zoomend makes the discs fit
	for (const what of /** @type {const} */ (['pitch', 'zoomend'])) map.on(what, (e) => {
		if (/** @type {any} */ (e).probe) return;
		page.ontilt(tilted());
		layers.summonses.tilt();
		page.onnote(layers.summonses.note);
	});
	return drawing;
}

/** Room a picked area leaves for what sits over the map: the buttons and the legend (at the top), the tips, the credit
 * and "Map options" (at the bottom). The panel is beside the map, not over it. @param {HTMLElement} box @param {boolean} phone */
function room(box, phone) {
	const at = box.getBoundingClientRect(), edge = (sel) => document.querySelector(sel)?.getBoundingClientRect();
	const low = edge('.mapwrap .lo');
	const bottom = low?.height ? at.bottom - low.top + 8 : 40;
	if (phone) return { top: 64, left: 16, right: 64, bottom };
	return { top: 56, left: Math.max(edge('.tools')?.right ?? 0, edge('section.legend')?.right ?? 0) - at.left + 24, right: 24, bottom };
}
