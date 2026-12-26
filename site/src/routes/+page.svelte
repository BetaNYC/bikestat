<script>
	import { onMount, tick } from 'svelte';
	import { asset, resolve } from '$app/paths';
	import { stats as count } from '#lib/data/summons.js';
	import { dataFiles, latest } from '#lib/data/files.js';
	import { makeCSV } from '#lib/data/csv.js';
	import { CATEGORIES } from '#lib/filters.js';
	import * as C from '#lib/chips.js';
	import { readHash, writeHash, MAP_HASH_KEY } from '#lib/state.js';
	import * as D from '#lib/drill.js';
	import * as X from '#lib/context.js';
	import * as SH from '#lib/stations.js';
	import { areaLabel, GEO_LABEL, FACILITY, CATEGORY, categoryLabel, fmt, monthSpan } from '#lib/labels.js';
	import { chooseBasemap, SWITCH_NOTE } from '#lib/basemap.js';
	import { addLayers, makeMap, openCard } from '#lib/map.js';
	import Filters from '#lib/Filters.svelte';
	import Stats from '#lib/Stats.svelte';

	const files = dataFiles(asset('/data/'));
	const LOGO = asset('/img/betanyc-logo.svg');
	const ABOUT = resolve('/about/');
	/** Save the map's view for this tab, so the About page's "Back to the map" returns to it. */
	function saveView() { try { sessionStorage.setItem(MAP_HASH_KEY, location.hash); } catch { /* back goes to the default view */ } }

	let meta = $state(/** @type {any} */ (null));
	let f = $state(/** @type {any} */ (null));
	let areas = $state(/** @type {{ id: string, label: string }[]} */ ([]));
	let stats = $state(/** @type {any} */ (null));
	let status = $state('Loading…');
	let said = $state(''); // the new total, for screen readers, whether the panel is open or not
	let drawNote = $state('');
	let mapNote = $state('');
	let phone = $state(false);
	let sheet = $state(false);
	/** What did not load, by kind: the words, and what "Try again" does. @type {Record<string, { text: string, again: () => any }>} */
	let failed = $state.raw({});
	let failures = $derived(Object.entries(failed));
	/** @param {string} kind @param {string} what @param {any} e @param {() => any} again */
	const fail = (kind, what, e, again) => { failed = { ...failed, [kind]: { text: `${what} could not load (${e?.status ? `HTTP ${e.status}` : 'no answer'}).`, again } }; };
	const works = (kind) => {
		if (!failed[kind]) return;
		const { [kind]: _, ...rest } = failed;
		failed = rest;
		keepFocus(phone ? (sheet ? '#panel' : '.phonebar') : filtersOpen ? '#panel' : '.panel-show'); // "Try again" is gone
	};
	let loading = $state(''); // said in place of the total while a new one waits for data
	const wait = ({ done, total }) => (total ? `Loading… ${Math.floor((100 * done) / total)}%` : 'Loading…');
	let saving = $state(''); // said on the download button while the file is made
	let legendOpen = $state(true);
	let datePrev = /** @type {[string, string] | null} */ (null); // the months before a year or month was clicked
	const LEGEND_KEY = 'bikestat.legend';
	let filtersOpen = $state(true); // desktop only; the phone has its own sheet
	const FILTERS_KEY = 'bikestat.filters';
	// how many markers each layer shows, for the legend
	let ctxShown = $state({ deaths: 0, ghosts: 0, links: 0 });
	let shShown = $state(0);
	let tipsOpen = $state(true); // the map note at the bottom left
	const TIPS_KEY = 'bikestat.tips';

	/** Hide or show the map tips, remembered on this device; focus moves to the button that replaces the one pressed. */
	function setTips(open) {
		tipsOpen = open;
		try { localStorage.setItem(TIPS_KEY, open ? 'open' : 'closed'); } catch { /* not remembered */ }
		tick().then(() => /** @type {HTMLElement | null} */ (document.querySelector(open ? '.note-close' : '.note-pill'))?.focus());
	}

	/** Close the phone's panel and put focus back on its button, so the keyboard keeps its place. */
	function closeSheet() {
		sheet = false;
		/** @type {HTMLElement | null} */ (document.querySelector('.phonebar'))?.focus();
	}

	/** Escape closes the phone's panel. In the search box, Escape clears the typed words first. */
	function onEscape(e) {
		if (e.key !== 'Escape' || !phone || !sheet || (e.target.type === 'search' && e.target.value)) return;
		closeSheet();
	}

	/** Hide or show the filters panel (desktop), remembered on this device; the link is not changed. */
	function setFilters(open) {
		filtersOpen = open;
		try { localStorage.setItem(FILTERS_KEY, open ? 'open' : 'closed'); } catch { /* not remembered */ }
		tick().then(() => {
			map?.resize(); // the map's box changed size
			/** @type {HTMLElement | null} */ (document.querySelector(open ? '.panel-hide' : '.panel-show'))?.focus();
		});
	}

	/** The skip link: open the panel if it is closed and move focus into it. Following the link itself
	 * would put #panel where the filters are kept in the URL, and the page would reload without them. */
	function skipToPanel(e) {
		e.preventDefault();
		if (phone) sheet = true;
		else if (!filtersOpen) setFilters(true);
		tick().then(() => document.getElementById('panel')?.focus());
	}

	/** When the thing just pressed is gone from the page, move focus close by, not back to the top. */
	function keepFocus(sel) {
		tick().then(() => { if (document.activeElement === document.body) /** @type {HTMLElement | null} */ (document.querySelector(sel))?.focus(); });
	}

	/** Clear one applied filter (or 'all'), from the totals or the floating summary. */
	function clearChip(k) {
		D.clearApplied(f, meta, k);
		if (k !== 'veh' && k !== 'code') datePrev = null;
		refresh();
		keepFocus(phone || filtersOpen ? '.lede' : '.panel-show');
	}

	/** Open or close the legend and remember it on this device (storage can be blocked: then it is not remembered). */
	function setLegend(open) {
		legendOpen = open;
		try { localStorage.setItem(LEGEND_KEY, open ? 'open' : 'closed'); } catch { /* not remembered */ }
		// keep keyboard focus on the button that replaced the one just pressed
		tick().then(() => /** @type {HTMLElement | null} */ (document.querySelector(open ? '.lg-toggle' : '.legend-pill'))?.focus());
	}

	/** @type {import('maplibre-gl').Map} */
	let map;
	let mapEl;
	/** @type {Awaited<ReturnType<typeof addLayers>>} */
	let layers;
	let ready = false;
	let areaFC = /** @type {any} */ (null);
	const totalsTurn = latest(), drawTurn = latest(), tapTurn = latest(); // apart, so a map move never cancels the totals
	let popup = /** @type {import('maplibre-gl').Popup | null} */ (null);
	let cardOpen = $state(false); // a map card (popup) is open; on phones the map tips step aside for it

	/** Open one map card, closing the one before. @param {{html: string, at: any, width: string}} card */
	function showCard(card) {
		popup?.remove();
		const p = openCard(map, card, () => { if (popup === p) { popup = null; cardOpen = false; keepFocus('.maplibregl-canvas'); } });
		popup = p;
		cardOpen = true;
	}

	const params = () => $state.snapshot(f);
	let place = $derived(f ? (f.geo === 'citywide' || !f.identifier ? (f.geo === 'citywide' ? 'Citywide' : `All ${GEO_LABEL[f.geo]}s`)
		: areaLabel(f.geo, f.identifier, meta?.boundaries)) : '');

	function hash() {
		if (!ready) return;
		const c = map.getCenter();
		history.replaceState(null, '', writeHash(params(), { center: [c.lng, c.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() }));
	}

	/** The years the filter covers: at once when they are here, else from the server. */
	const summons = (p, onProgress) => files.summons(p, meta.years, onProgress);

	/** Filters changed: load years, recount, redraw. */
	async function refresh() {
		if (!ready) return;
		const turn = totalsTurn.next();
		const p = params();
		const slow = setTimeout(() => { if (totalsTurn.isLatest(turn)) status = loading = 'Loading…'; }, 100); // years already here never flash
		let years;
		try {
			years = await summons(p, (at) => { if (loading && totalsTurn.isLatest(turn)) status = loading = wait(at); });
		} catch (e) {
			if (!totalsTurn.isLatest(turn)) return;
			loading = status = 'No total: the data could not load';
			fail('summons', 'The data', e, refresh);
			return;
		} finally { clearTimeout(slow); }
		if (!totalsTurn.isLatest(turn)) return;
		works('summons');
		loading = '';
		stats = count(years, p);
		status = `${fmt(stats.totals.n)} summonses`;
		said = `${status}, ${place}, ${monthSpan(f.startDate, f.endDate)}`;
		await draw();
		drawContext();
		drawStations();
		hash();
	}

	/** Draw the summonses. @param {boolean} [moved] only the map moved, not the filter */
	async function draw(moved = false) {
		if (!ready || !f) return;
		const turn = drawTurn.next(), p = params();
		// a move can end before the years are here (the camera flies to a picked area while they load)
		const years = await summons(p).catch(() => null);
		if (!years || !drawTurn.isLatest(turn)) return; // refresh() says so
		layers.summonses.update(years, p, moved);
		drawNote = layers.summonses.note;
	}

	/** Boundary type, and optionally one area of it. */
	async function setArea(geo, id = '') {
		if (geo !== f.geo || !areas.length) {
			if (geo !== f.geo) f.identifier = ''; // the old area is not one of the new kind; a filter can be pressed while the lines load
			f.geo = geo;
			if (geo === 'citywide') {
				areas = []; areaFC = null;
			} else {
				let fc;
				try { fc = await files.areas(geo); } catch (e) {
					if (f.geo !== geo) return; // another kind was picked meanwhile
					areas = []; areaFC = null;
					layers.area.remove();
					f.identifier = id; // the totals do not need the lines
					fail('areas', 'The district lines', e, () => setArea(geo, f.identifier));
					refresh();
					return;
				}
				if (f.geo !== geo) return;
				works('areas');
				areas = fc.features.map((x) => ({ id: String(x.properties.identifier), label: areaLabel(geo, x.properties.identifier, meta.boundaries) }))
					.sort((a, b) => (isNaN(+a.id) || isNaN(+b.id) ? a.label.localeCompare(b.label) : +a.id - +b.id));
				areaFC = fc;
			}
		}
		f.identifier = id;
		const shape = areaFC ? layers.area.update(areaFC, id) : layers.area.remove();
		// on a phone the open legend covers most of the map, so picking an area folds it away (not
		// remembered: the next visit opens it as the person left it)
		if (shape && phone && legendOpen) legendOpen = false;
		if (shape) layers.area.fit(shape, areaPadding());
		if (phone && sheet && id) closeSheet();
		refresh();
	}

	/** Room the area leaves for what sits over the map: the legend (top left), the zoom and 3D
	 * buttons (top right), the note (bottom). The filters panel is beside the map, not over it. */
	function areaPadding() {
		const note = /** @type {HTMLElement | null} */ (document.querySelector('.mapwrap .note, .mapwrap .note-min'));
		const bottom = note ? mapEl.clientHeight - note.offsetTop + 8 : 40;
		if (phone) return { top: 64, left: 16, right: 56, bottom };
		const lg = /** @type {HTMLElement | null} */ (document.querySelector('section.legend'));
		return { top: 56, left: lg ? lg.offsetLeft + lg.offsetWidth + 24 : 40, right: 64, bottom };
	}

	/** Draw the context layer when it is on: every located death and every ghost bike, whatever filters are set. */
	async function drawContext() {
		if (!ready || !f) return;
		if (!f.ctx) { ctxShown = layers.context.remove(); return; }
		let both;
		try { both = await Promise.all([files.deaths(), files.ghosts()]); } catch (e) { fail('context', 'The context layer', e, drawContext); return; }
		works('context');
		if (f.ctx) ctxShown = layers.context.update(both[0], both[1]); // it can be switched off while it loads
	}

	function toggleLayer() {
		f.ctx = !f.ctx;
		drawContext();
		hash();
	}

	/** Draw the station houses when the switch is on: every house, whatever filters are set. */
	async function drawStations() {
		if (!ready || !f) return;
		if (!f.sh) { shShown = layers.stations.remove(); return; }
		let houses;
		try { houses = await files.stations(); } catch (e) { fail('stations', 'The station houses', e, drawStations); return; }
		works('stations');
		if (f.sh) shShown = layers.stations.update(houses);
	}

	function toggleStations() {
		f.sh = !f.sh;
		drawStations();
		hash();
	}

	/** Draw the bike routes, or the retired ones when they are switched on. @param {'current' | 'retired'} kind */
	async function drawRoutes(kind) {
		const what = `routes-${kind}`;
		let lines;
		try { lines = await files.routeLines(kind); } catch (e) { fail(what, kind === 'current' ? 'The bike routes' : 'The retired bike routes', e, () => drawRoutes(kind)); return; }
		works(what);
		if (kind === 'retired' && !f.retired) return; // switched off while it loaded
		layers.routes.update(kind, lines);
		files.routeWords(kind).catch(() => {}); // for a tap later; a tap asks again if this fails
	}

	function toggleRetired() {
		f.retired = !f.retired;
		if (f.retired) drawRoutes('retired');
		else layers.routes.remove('retired');
		hash();
	}

	/** Open the card for what was tapped. The first of these wins: a marker, a station house, another area, a summons point, a bike route. */
	async function tap(e) {
		const reach = phone ? 10 : 4, turn = tapTurn.next();
		const marker = layers.context.tap(e) ?? layers.stations.tap(e);
		if (marker) { showCard(marker); return; }
		const area = f.geo !== 'citywide' && layers.area.at(e);
		if (area && area !== f.identifier) { popup?.remove(); setArea(f.geo, area); return; }
		const point = layers.summonses.tap(e, reach);
		if (point) { if (point.html) showCard(point); return; }
		let route;
		try { route = await layers.routes.tap(e, reach); } catch (err) { fail('routeWords', 'The words about this bike route', err, () => tap({ lngLat: e.lngLat, point: map.project(e.lngLat) })); return; }
		works('routeWords');
		if (route && tapTurn.isLatest(turn)) showCard(route);
	}

	async function download() {
		if (saving) return;
		saving = 'Loading…';
		let csv;
		try { csv = await makeCSV(files.csv(params(), meta.years), params(), (nta) => areaLabel('neighborhood', nta, meta.boundaries), (at) => { saving = wait(at); }); } catch (e) {
			fail('csv', 'The CSV file', e, download);
			return;
		} finally { saving = ''; }
		works('csv');
		if (!csv) return;
		const a = document.createElement('a');
		a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
		a.download = `bikestat_${f.startDate}_${f.endDate}.csv`;
		a.click();
	}

	onMount(() => {
		const mq = matchMedia('(max-width: 767px)');
		phone = mq.matches;
		// open on a desktop, closed on a phone, unless this device chose otherwise
		let saved = null;
		try { saved = localStorage.getItem(LEGEND_KEY); } catch { /* storage blocked */ }
		legendOpen = saved === 'open' ? true : saved === 'closed' ? false : !phone;
		try { filtersOpen = localStorage.getItem(FILTERS_KEY) !== 'closed'; } catch { /* storage blocked */ }
		try { tipsOpen = localStorage.getItem(TIPS_KEY) !== 'closed'; } catch { /* storage blocked */ }
		mq.addEventListener('change', (e) => (phone = e.matches));
		addEventListener('hashchange', () => location.reload());
		start();
	});

	/** Open the page: the notes about the data, then the numbers and the map. */
	async function start() {
		try { meta = await files.meta(); } catch (e) { fail('meta', 'The data', e, start); return; }
		works('meta');
		const h = readHash(location.hash, meta);
		f = h.f;
		// Start fetching the active years immediately in parallel with basemap probing and map init
		const first = summons(params()).catch(() => {}); // refresh() asks again and says what went wrong
		const base = await chooseBasemap();
		mapNote = base.kind === 'city' ? '' : 'The City street map did not load, so a backup map is shown.';
		map = makeMap(mapEl, base, h.view, { phone, onswitch: () => { mapNote = SWITCH_NOTE; } });
		map.on('load', async () => {
			layers = await addLayers(map, base.kind, { words: files.routeWords, names: meta.boundaries });
			first.then(() => drawRoutes('current')); // the numbers come first on a slow line
			map.on('click', tap);
			ready = true;
			if (f.retired) drawRoutes('retired');
			// `probe` marks the moves that only try where an area would fit (layers/area.js)
			map.on('moveend', (e) => { if (!e.probe) { draw(true); hash(); } });
			// pitch fires all through a tilt, so the chips stand up as soon as it passes C.TILT_ON;
			// zoomend makes the discs fit again
			for (const what of /** @type {const} */ (['pitch', 'zoomend'])) map.on(what, (e) => {
				if (/** @type {any} */ (e).probe) return;
				layers.summonses.tilt();
				drawNote = layers.summonses.note;
			});
			if (f.geo !== 'citywide') await setArea(f.geo, f.identifier);
			else refresh();
		});
	}
</script>

<svelte:window onkeydown={onEscape} />

{#snippet problems()}
	{#each failures as [kind, { text, again }] (kind)}
		<p class="error" role="alert">{text} <button type="button" onclick={again}>Try again</button></p>
	{/each}
{/snippet}
<svelte:head><title>BikeStat - a prototype visualizing moving violations &amp; maybe other things</title></svelte:head>

<a class="skip" href="#panel" onclick={skipToPanel}>Skip to filters and totals</a>
<div class="app" class:phone>
	<header class="top">
		<a class="brand" href="https://beta.nyc" aria-label="BetaNYC"><img src={LOGO} alt="BetaNYC" width="88" height="30" /></a>
		<div class="titles">
			<h1>BikeStat</h1>
			<p class="tag">a prototype visualizing moving violations &amp; maybe other things</p>
		</div>
		<a class="about-btn" href={ABOUT} data-sveltekit-reload onclick={saveView}>About the data</a>
	</header>

	<main class="body">
		<p class="vh" role="status">{said}</p>
		<!-- the open phone panel covers the map, so the keyboard skips the map until it closes -->
		<div class="mapwrap" inert={phone && sheet}>
			<div class="map" bind:this={mapEl} role="region" aria-label="Map of summonses and bike routes"></div>
			{#if f}
				{#if legendOpen}
					<section class="legend" aria-labelledby="legend-title">
						<div class="lg-head">
							<h2 id="legend-title">Legend</h2>
							<button type="button" class="lg-toggle" aria-expanded="true" aria-controls="legend-body" onclick={() => setLegend(false)}>
								Hide legend <svg class="chev" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 7.5 6 4l3.5 3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
							</button>
						</div>
						<div id="legend-body">
							<p class="lh">Summonses</p>
							<p class="row"><i class="dot grid" style:background={C.GRID_COLOR} style:border-color={C.GRID_EDGE} aria-hidden="true"></i>Zoomed out: summonses nearby (size = count)</p>
							<p class="sub">Zoomed in: one chip per summons, piled at its point</p>
							{#each CATEGORIES as c}
								<p class="row"><i class="chip" style:background={C.MARKED.includes(c) ? `radial-gradient(circle, ${C.MARK_COLOR} 0 1.6px, ${CATEGORY[c].color} 1.8px)` : CATEGORY[c].color} style:box-shadow={`0 0 0 1px ${C.CHIP_EDGE}, 0 0 0 2px rgba(0, 0, 0, .25)`} aria-hidden="true"></i>{categoryLabel(c)}</p>
							{/each}
							<p class="sub">Flat: a pile stops at {C.STACK_CAP} chips, its total written above.</p>
							<p class="sub">3D button (or tilt): each pile is a column, height = number of summonses (scaled to the tallest in view), total on top.</p>
							<p class="lh">NYC DOT bike routes</p>
							{#each Object.entries(FACILITY) as [k, s]}
								<p class="row"><i class="ln" class:dash={!!s.dash} style:border-color={s.color} style:border-top-width={`${Math.max(2, s.width)}px`} aria-hidden="true"></i>{s.name}</p>
							{/each}
							<p class="row"><i class="ln gw" aria-hidden="true"></i>Greenway</p>
							<label class="row ret"><input type="checkbox" checked={f.retired} onchange={toggleRetired} />Retired routes</label>
							{#if f.ctx}
								<p class="lh">{X.LAYER_LABEL}</p>
								<p class="row ctxrow"><span class="mk" aria-hidden="true">{@html X.markerSVG('deaths', 0.75)}</span>Crash in which a cyclist was killed ({fmt(ctxShown.deaths)}; NYPD crash records, 2012 on)</p>
								<p class="row ctxrow"><span class="mk" aria-hidden="true">{@html X.markerSVG('ghosts', 0.75)}</span>Ghost bike ({fmt(ctxShown.ghosts)}; OpenStreetMap)</p>
								<p class="row ctxrow"><i class="pl" aria-hidden="true"></i>One place: a crash and a ghost bike matched by place and date, a possible match, not proof ({fmt(ctxShown.links)})</p>
								<p class="sub">{X.LAYER_SCOPE} A crash record is not a summons. Neither one alone explains the other.</p>
							{/if}
							{#if f.sh}
								<p class="lh">{SH.LAYER_LABEL}</p>
								<p class="row ctxrow"><span class="mk" aria-hidden="true">{@html SH.shieldSVG(0.8)}</span>NYPD precinct station house ({fmt(shShown)}; addresses from NYPD, placed by BetaNYC)</p>
							{/if}
						</div>
					</section>
				{:else}
					<button type="button" class="legend-pill" aria-expanded="false" onclick={() => setLegend(true)}>
						Show legend <svg class="chev" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
					</button>
				{/if}
			{/if}
			<!-- with the panel closed, a problem is said on the map -->
			{#if failures.length && (phone ? !sheet : !filtersOpen)}<div class="fail">{@render problems()}</div>{/if}
			{#if !phone && !filtersOpen && f}
				<div class="fsum">
					<button type="button" class="panel-show" aria-expanded="false" aria-controls="panel" onclick={() => setFilters(true)}>
						<svg class="chev" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M7.5 2.5 4 6l3.5 3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg> Show filters
					</button>
					<p class="fs-total"><strong>{status}</strong><br /><small>{place} · {monthSpan(f.startDate, f.endDate)}</small></p>
					{#if meta}
						{@const chips = D.applied(f, meta)}
						{#if chips.length}
							<div class="fs-chips" role="group" aria-label="Filters applied">
								{#each chips as c (c.key)}
									<button type="button" class="fs-chip" onclick={() => clearChip(c.key)} aria-label={`Clear ${c.label}`}>{c.label} <span aria-hidden="true">×</span></button>
								{/each}
								<button type="button" class="fs-chip clear" onclick={() => clearChip('all')}>Clear all</button>
							</div>
						{/if}
					{/if}
				</div>
			{/if}
			<!-- On phones an open card would sit under the tips, so they step aside until it closes (Noel, 2026-12-04). -->
			{#if phone && cardOpen}
			{:else if tipsOpen}
				<!-- No box until there is a tip to show: while the data loads it was an empty box with only its × (2026-12-04). -->
				{#if drawNote || mapNote}
				<div class="note" id="map-tips">
					<p role="status">{drawNote}{mapNote ? ` ${mapNote}` : ''}</p>
					<button type="button" class="note-close" aria-label="Hide map tips" title="Hide map tips" onclick={() => setTips(false)}>
						<span aria-hidden="true">×</span>
					</button>
				</div>
				{/if}
			{:else}
				<div class="note-min">
					{#if mapNote}<p class="note-alert" role="status">{mapNote}</p>{/if}
					<button type="button" class="note-pill" aria-expanded="false" onclick={() => setTips(true)}>
						<span class="i" aria-hidden="true">i</span> Map tips
					</button>
				</div>
			{/if}
		</div>

		{#if phone && f}
			<button class="phonebar" aria-expanded={sheet} aria-controls="panel" onclick={() => (sheet = !sheet)}>
				<span><strong>{status}</strong><br /><small>{place} · {monthSpan(f.startDate, f.endDate)}</small></span>
				<span class="pb-btn">{sheet ? 'Show map' : 'Filters and totals'}</span>
			</button>
		{/if}

		<aside id="panel" class="panel" class:open={sheet} class:hidden={!phone && !filtersOpen} aria-label="Filters and totals" tabindex="-1">
			{#if !phone}
				<button type="button" class="panel-hide" aria-expanded="true" aria-controls="panel" onclick={() => setFilters(false)}>
					Hide filters <svg class="chev" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
				</button>
			{/if}
			{#if !phone || sheet}{@render problems()}{/if}
			{#if f && meta}
				<Filters {f} {meta} {areas} onlayer={toggleLayer} onstations={toggleStations} onchange={() => { datePrev = null; refresh(); }} onarea={(g, id) => setArea(g, id ?? '')} ondownload={download} {saving} />
				<hr />
				{#if stats}<Stats s={stats} {loading} {f} {meta} {place} chips={D.applied(f, meta)} about={ABOUT} onabout={saveView}
					onveh={(k) => { D.pickVehicle(f, k); refresh(); }}
					oncode={(k) => { D.pickCode(f, k); refresh(); }}
					onyear={(y) => { datePrev = D.pickYear(f, y, meta, datePrev); refresh(); }}
					onmonth={(y, m) => { datePrev = D.pickMonth(f, y, m, meta, datePrev); refresh(); keepFocus('#h-month'); }}
					onclear={clearChip} />{:else}<p>{status}</p>{/if}
				<hr />
				<!-- The long sources note moved to the About page (Noel, 2026-12-04). -->
				<p class="src"><a href={`${ABOUT}#sources`} data-sveltekit-reload onclick={saveView}>Sources and what BetaNYC changed</a></p>
			{:else if !failures.length}
				<p>Loading…</p>
			{/if}
		</aside>
	</main>
</div>

<style>
	.skip { position: absolute; left: 8px; top: -60px; background: var(--nys-color-theme); color: #fff; padding: 8px 14px; z-index: 100; }
	.skip:focus { top: 8px; }
	.app { position: fixed; inset: 0; display: flex; flex-direction: column; }
	.top { display: flex; align-items: center; gap: 12px; padding: 8px 16px; border-bottom: 4px solid var(--nys-color-theme); background: #fff; z-index: 5; }
	.brand { line-height: 0; }
	.brand img { height: 30px; width: auto; display: block; }
	.titles { display: flex; align-items: baseline; gap: 10px; min-width: 0; flex-wrap: wrap; }
	h1 { margin: 0; font: 700 1.35rem/1.2 var(--nys-font-family-heading); color: var(--nys-color-theme-strong); }
	.tag { margin: 0; font-size: 13px; color: var(--nys-color-text-weak); }
	.about-btn { display: inline-flex; align-items: center; text-decoration: none; margin-left: auto; min-height: 44px; padding: 0 14px; border: 1px solid var(--nys-color-theme); border-radius: var(--nys-radius-md, 4px);
		background: #fff; color: var(--nys-color-theme-strong); font: 600 15px var(--nys-font-family-ui); cursor: pointer; white-space: nowrap; }
	.body { flex: 1; min-height: 0; display: flex; position: relative; }
	.mapwrap { flex: 1; position: relative; min-width: 0; }
	.map { position: absolute; inset: 0; }
	.panel { width: 380px; flex: 0 0 380px; overflow-y: auto; padding: 16px; border-left: 1px solid var(--nys-color-neutral-100, #d0d0ce); background: #fff; }
	.panel.hidden { display: none; }
	.panel-hide, .panel-show, .fs-chip { display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 0 12px; cursor: pointer;
		border: 1px solid var(--nys-color-theme); border-radius: 18px; background: #fff; color: var(--nys-color-theme-strong);
		font: 600 14px var(--nys-font-family-ui); }
	.panel-hide { margin: -4px 0 12px auto; display: flex; }
	.panel-hide:hover, .panel-show:hover { background: #eef4f8; }
	.panel-hide:focus-visible, .panel-show:focus-visible, .fs-chip:focus-visible { outline: 3px solid var(--nys-color-focus, #004dd1); outline-offset: 2px; }
	/* hidden panel: a small summary on the map, left of MapLibre's zoom, compass and 3D buttons */
	.fsum { position: absolute; top: 10px; right: 56px; z-index: 3; max-width: 300px; display: flex; flex-direction: column; align-items: flex-end;
		gap: 6px; }
	.panel-show { box-shadow: 0 1px 4px rgba(0, 0, 0, .25); }
	.fs-total { margin: 0; background: rgba(255, 255, 255, .95); padding: 6px 10px; border-radius: 4px; box-shadow: 0 1px 4px rgba(0, 0, 0, .25);
		font-size: 13px; line-height: 1.35; text-align: right; }
	.fs-total small { color: #4a4d4f; }
	.fs-chips { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px; }
	.fs-chip { min-height: 30px; padding: 0 10px; font-size: 12.5px; background: #e5eef5; box-shadow: 0 1px 3px rgba(0, 0, 0, .2); }
	.fs-chip.clear { background: var(--nys-color-theme); color: #fff; }
	hr { border: 0; border-top: 1px solid var(--nys-color-neutral-100, #d0d0ce); margin: 20px 0; }
	.src { font-size: 13px; line-height: 1.5; color: var(--nys-color-text-weak); }
	.src a { color: var(--nys-color-link); }
	.error { color: #9b1c2c; font-weight: 600; }
	.error button { min-height: 32px; margin-left: 4px; padding: 0 12px; border: 1px solid currentColor; border-radius: 16px; background: #fff; color: inherit;
		font: 600 14px var(--nys-font-family-ui); cursor: pointer; }
	.error button:focus-visible { outline: 3px solid var(--nys-color-focus, #004dd1); outline-offset: 2px; }
	.fail { position: absolute; left: 50%; top: 40%; transform: translate(-50%, -50%); z-index: 4; width: max-content; max-width: min(340px, calc(100% - 32px)); padding: 4px 16px;
		background: #fff; border-radius: 4px; box-shadow: 0 1px 6px rgba(0, 0, 0, .35); }
	.legend { position: absolute; left: 10px; top: 10px; z-index: 2; background: rgba(255, 255, 255, .95); border-radius: var(--nys-radius-md, 4px);
		box-shadow: 0 1px 4px rgba(0, 0, 0, .25); padding: 8px 12px; font-size: 13px; max-width: 240px;
		max-height: calc(100% - 70px); overflow-y: auto; }
	.legend p { margin: 0; }
	.lg-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 2px; }
	.lg-head h2 { margin: 0; font: 700 14px var(--nys-font-family-ui); }
	.lg-toggle, .legend-pill { display: inline-flex; align-items: center; gap: 6px; min-height: 32px; padding: 0 10px; cursor: pointer;
		border: 1px solid var(--nys-color-theme); border-radius: 16px; background: #fff; color: var(--nys-color-theme-strong);
		font: 600 13px var(--nys-font-family-ui); }
	.lg-toggle:hover, .legend-pill:hover { background: #eef4f8; }
	.lg-toggle:focus-visible, .legend-pill:focus-visible { outline: 3px solid var(--nys-color-focus, #004dd1); outline-offset: 2px; }
	.legend-pill { position: absolute; left: 10px; top: 10px; z-index: 2; min-height: 40px; padding: 0 14px; box-shadow: 0 1px 4px rgba(0, 0, 0, .25); }
	.chev { flex: 0 0 12px; }
	.lh { font-weight: 700; margin-top: 4px !important; }
	.row { display: flex; align-items: center; gap: 8px; min-height: 22px; }
	.dot { width: 12px; height: 12px; border-radius: 50%; border: 1px solid; flex: 0 0 12px; }
	.dot.grid { opacity: .75; }
	.chip { width: 9px; height: 9px; border-radius: 50%; flex: 0 0 9px; margin: 0 1.5px; box-shadow: 0 0 0 1px #fff, 0 0 0 2px rgba(0, 0, 0, .25); }
	.legend .sub { font-size: 12px; color: #4a4d4f; margin: 2px 0 !important; line-height: 1.3; }
	:global(.tilt-btn) { font: 700 12px var(--nys-font-family-ui) !important; color: #1f1f1f; }
	:global(.tilt-btn.on) { background: var(--nys-color-theme) !important; color: #fff; }
	.ln { width: 24px; flex: 0 0 24px; border-top: 3px solid; }
	.ln.dash { border-top-style: dashed; }
	.ln.gw { border-top: 8px solid #9fd8b0; }
	.pl { flex: 0 0 18px; width: 18px; height: 18px; border-radius: 50%; background: rgba(200, 16, 46, .14); border: 1.2px solid rgba(138, 10, 31, .7); }
	.ctxrow { align-items: flex-start; line-height: 1.3; padding: 2px 0; }
	.mk { flex: 0 0 18px; display: inline-flex; justify-content: center; line-height: 0; }
	.mk :global(svg) { width: 18px; height: auto; max-height: 22px; }
	:global(.pop.ctx) { max-height: min(46vh, 420px); overflow-y: auto; }
	:global(.pop.ctx .link) { background: #fbeaec; border-left: 3px solid #c8102e; padding: 4px 6px; }
	.ret { cursor: pointer; min-height: 32px; }
	.ret input { width: 18px; height: 18px; margin: 0; accent-color: var(--nys-color-theme); }
	.note { position: absolute; left: 10px; bottom: 28px; z-index: 2; margin: 0; max-width: min(520px, calc(100% - 20px)); font-size: 12.5px;
		background: rgba(255, 255, 255, .92); padding: 4px 8px; border-radius: 4px; }
	.note { display: flex; align-items: flex-start; gap: 6px; padding-right: 2px !important; }
	.note p { margin: 0; }
	.note-close { flex: 0 0 28px; width: 28px; height: 28px; margin: -2px 0 -2px 0; padding: 0; border: 0; border-radius: 4px; background: none;
		color: #1f1f1f; font: 700 18px/1 var(--nys-font-family-ui); cursor: pointer; }
	.note-close:hover { background: #e9edf0; }
	.note-min { position: absolute; left: 10px; bottom: 28px; z-index: 2; display: flex; flex-direction: column; align-items: flex-start; gap: 6px;
		max-width: min(520px, calc(100% - 20px)); }
	.note-alert { margin: 0; font-size: 12.5px; background: rgba(255, 255, 255, .92); padding: 4px 8px; border-radius: 4px; }
	.note-pill { display: inline-flex; align-items: center; gap: 6px; min-height: 32px; padding: 0 12px 0 8px; cursor: pointer;
		border: 1px solid var(--nys-color-theme); border-radius: 16px; background: #fff; color: var(--nys-color-theme-strong);
		font: 600 13px var(--nys-font-family-ui); box-shadow: 0 1px 4px rgba(0, 0, 0, .25); }
	.note-pill:hover { background: #eef4f8; }
	.note-pill .i { display: inline-grid; place-items: center; width: 18px; height: 18px; border-radius: 50%; background: var(--nys-color-theme);
		color: #fff; font: 700 12px/1 Georgia, serif; font-style: italic; }
	.note-close:focus-visible, .note-pill:focus-visible { outline: 3px solid var(--nys-color-focus, #004dd1); outline-offset: 2px; }
	:global(.maplibregl-popup-content) { font-family: var(--nys-font-family-body); font-size: 13px; line-height: 1.4; }
	:global(.pop h4) { margin: 0 0 4px; font-size: 14px; }
	:global(.pop h5) { margin: 8px 0 2px; font-size: 13px; }
	:global(.pop ul) { margin: 0; padding-left: 16px; }
	:global(.pop p) { margin: 4px 0; }
	:global(.pop .muted) { color: #4a4d4f; font-size: 12px; }

	/* phone: map on top, a bar with the total, and the panel as a sheet over the map */
	.phone .top { padding: 6px 12px; gap: 8px; }
	.phone h1 { font-size: 1.15rem; }
	.phone .tag { font-size: 12px; }
	.phone .about-btn { padding: 0 10px; font-size: 14px; }
	.phone .brand img { height: 24px; }
	.phone .body { display: grid; grid-template: minmax(0, 1fr) auto / minmax(0, 1fr); }
	.phone .mapwrap, .phone .panel { grid-area: 1 / 1; }
	.phone .panel { width: auto; border-left: 0; z-index: 6; display: none; padding: 16px; }
	.phone .panel.open { display: block; }
	.phonebar { grid-area: 2 / 1; min-height: 64px; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 12px; border: 0;
		border-top: 1px solid var(--nys-color-neutral-100, #d0d0ce); background: #fff; color: var(--nys-color-ink); font: 14px var(--nys-font-family-ui);
		text-align: left; cursor: pointer; }
	.phonebar small { color: var(--nys-color-text-weak); }
	.pb-btn { flex: 0 0 auto; min-height: 44px; display: grid; place-items: center; padding: 0 12px; border-radius: var(--nys-radius-md, 4px);
		background: var(--nys-color-theme); color: #fff; font-weight: 600; }
	.phone .legend { font-size: 12px; max-width: 190px; padding: 6px 8px; }
	.phone .note { font-size: 12px; }
	/* phones and small tablets: the map credit wraps to two lines (10px up, 44px tall), so the tips sit above it */
	@media (max-width: 820px) { .note, .note-min { bottom: 62px; } }
</style>
