<script>
	import { onMount, tick } from 'svelte';
	import { asset, resolve } from '$app/paths';
	import { STREET_NOTE, chooseBasemap } from '#lib/basemap.js';
	import { stats as count } from '#lib/data/summons.js';
	import { dataFiles, latest } from '#lib/data/files.js';
	import { makeCSV } from '#lib/data/csv.js';
	import * as D from '#lib/drill.js';
	import { allAreas, areaLabel, fmt, missingMonths, monthSpan } from '#lib/labels.js';
	import { problemList } from '#lib/problems.svelte.js';
	import { focusOn, rememberOpen, wasOpen } from '#lib/remember.js';
	import { MAP_HASH_KEY, readHash, writeHash } from '#lib/state.js';
	import Filters from '#lib/ui/Filters.svelte';
	import Legend from '#lib/ui/Legend.svelte';
	import MapTips from '#lib/ui/MapTips.svelte';
	import Problems from '#lib/ui/Problems.svelte';
	import Stats from '#lib/ui/Stats.svelte';
	import Summary from '#lib/ui/Summary.svelte';

	const files = dataFiles(asset('/data/'));
	const LOGO = asset('/img/betanyc-logo.svg');
	const ABOUT = resolve('/about/');
	/** Save the map's view for this tab, so the About page's "Back to the map" returns to it. */
	function saveView() { try { sessionStorage.setItem(MAP_HASH_KEY, location.hash); } catch { /* back goes to the default view */ } }

	let meta = $state.raw(/** @type {any} */ (null));
	let f = $state(/** @type {any} */ (null)); // the filter (state.js)
	let stats = $state.raw(/** @type {any} */ (null));
	let status = $state('Loading…'); // the total, or why there is none
	let loading = $state(''); // said in place of the total while a new one waits for data
	let said = $state(''); // the new total, for screen readers, whether the panel is open or not
	let saving = $state(''); // said on the download button while the file is made
	let areas = $state.raw(/** @type {{ id: string, label: string }[]} */ ([])); // the list for the picked kind
	let phone = $state(false), sheet = $state(false); // sheet: the phone's panel is open
	let legendOpen = $state(true), filtersOpen = $state(true), tipsOpen = $state(true);
	let note = $state(''), street = $state(''), cardOpen = $state(false);
	let shown = $state({ deaths: 0, ghosts: 0, links: 0, houses: 0 }); // markers on the map, for the legend
	let datePrev = $state.raw(/** @type {[string, string] | null} */ (null)); // the months before a year or month was clicked

	let mapEl;
	/** @type {Awaited<ReturnType<typeof import('#lib/drawing.js').openMap>> | null} */
	let map = null; // drawing.js, once it is here. The totals do not wait for it
	let areaLines = /** @type {any} */ (null);
	let look = /** @type {any} */ (null); // where the link says to look, until a picked area says otherwise
	let gone = $state(false); // the numbers for this filter could not load
	const totalsTurn = latest();
	const problems = problemList(() => keepFocus(phone ? (sheet ? '#panel' : '.phonebar') : filtersOpen ? '#panel' : '.panel-show'), // "Try again" is gone
		async () => { await files.renew(); location.reload(); });

	const filter = () => $state.snapshot(f);
	/** The years a filter covers: at once when they are here, else from the server. */
	const summonses = (p, onProgress) => files.summons(p, meta.years, onProgress);
	const percent = ({ done, total }) => (total ? `Loading… ${Math.floor((100 * done) / total)}%` : 'Loading…');
	let place = $derived(!f ? '' : f.geo === 'citywide' ? 'Citywide' : !f.identifier ? allAreas(f.geo) : areaLabel(f.geo, f.identifier, meta.boundaries));
	let chips = $derived(f ? D.applied(f, meta) : []);

	/** Put the filter and the map's place in the link. */
	function link() { history.replaceState(null, '', writeHash(filter(), map ? map.view() : look)); }

	/** The filter changed: count again, then draw. */
	async function refresh() {
		link(); // at once: somebody may open About, and come back, before there is a total or a map
		const turn = totalsTurn.next(), p = filter();
		const mine = () => totalsTurn.isLatest(turn);
		const slow = setTimeout(() => { if (mine()) status = loading = 'Loading…'; }, 100); // years already here never flash
		let years;
		try {
			years = await summonses(p, (at) => { if (loading && mine()) status = loading = percent(at); });
		} catch (e) {
			if (!mine()) return;
			loading = status = 'No total: the data could not load';
			gone = true;
			map?.clear();
			problems.add('summons', 'The data', e, refresh);
			return;
		} finally { clearTimeout(slow); }
		if (!mine()) return;
		problems.clear('summons');
		loading = '';
		gone = false;
		stats = { ...count(years, p), start: p.startDate, end: p.endDate };
		const missing = missingMonths(meta, p.startDate, p.endDate); // else the 0 looks like nobody got one
		status = `${fmt(stats.totals.n)} summonses${missing && ` (NYPD has not posted ${missing} yet)`}`;
		said = `${status}, ${place}, ${monthSpan(f.startDate, f.endDate)}`;
		await map?.summonses();
	}

	/** Set the kind of area, and optionally one of them. `fly`: go there. */
	async function setArea(geo, id = '', fly = true) {
		const load = geo !== f.geo || !areas.length;
		if (geo !== f.geo) { areaLines = null; areas = []; map?.area(null, '', false); } // the old lines and list are not of the new kind
		[f.geo, f.identifier] = [geo, id];
		if (id && fly) look = null;
		if (phone && sheet && id) closeSheet();
		refresh(); // the total does not need the lines
		if (load) {
			let lines = null;
			if (geo !== 'citywide') {
				try { lines = await files.areas(geo); } catch (e) { if (f.geo === geo) problems.add('areas', 'The district lines', e, () => setArea(geo, f.identifier, fly)); }
				if (f.geo !== geo) return; // another kind was picked meanwhile
			}
			if (lines || geo === 'citywide') problems.clear('areas');
			areaLines = lines;
			areas = (lines?.features ?? []).map(({ properties: { identifier } }) => ({ id: String(identifier), label: areaLabel(geo, identifier, meta.boundaries) }))
				.sort((a, b) => (isNaN(+a.id) || isNaN(+b.id) ? a.label.localeCompare(b.label) : +a.id - +b.id));
		}
		// on a phone the open legend covers most of the map, so picking an area folds it away (not
		// remembered: the next visit opens it as the person left it)
		if (id && areaLines && phone) legendOpen = false;
		map?.area(areaLines, f.identifier, fly);
	}

	/** Turn a layer on or off. @param {'ctx' | 'sh' | 'retired'} key */
	function toggle(key) {
		f[key] = !f[key];
		if (key === 'ctx') map?.context();
		else if (key === 'sh') map?.stations();
		else map?.routes('retired');
		link();
	}

	async function download() {
		if (saving) return;
		saving = 'Loading…';
		const p = filter();
		let csv;
		try { csv = await makeCSV(files.csv(p, meta.years), p, (nta) => areaLabel('neighborhood', nta, meta.boundaries), (at) => { saving = percent(at); }); } catch (e) {
			problems.add('csv', 'The CSV file', e, download);
			return;
		} finally { saving = ''; }
		problems.clear('csv');
		if (!csv) return;
		const a = document.createElement('a');
		a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
		a.download = `bikestat_${p.startDate}_${p.endDate}.csv`;
		a.click();
	}

	/** When the thing just pressed is gone from the page, move focus close by, not back to the top. */
	function keepFocus(sel) {
		const changed = tick();
		changed.then(() => { if (document.activeElement === document.body) focusOn(changed, sel); });
	}
	/** Close the phone's panel and put focus back on its button, so the keyboard keeps its place. */
	function closeSheet() {
		sheet = false;
		/** @type {HTMLElement | null} */ (document.querySelector('.phonebar'))?.focus();
	}
	/** Escape closes the phone's panel, or a card on the map. In the search box, it clears the typed words first. */
	function onEscape(e) {
		if (e.key !== 'Escape' || (e.target.type === 'search' && e.target.value)) return;
		if (phone && sheet) closeSheet();
		else map?.closeCard();
	}
	/** Open or close a box, remember it on this device, and move focus to the button that replaced the one pressed.
	 * The link does not change. */
	function setLegend(open) { legendOpen = open; rememberOpen('legend', open); focusOn(tick(), open ? '.lg-toggle' : '.legend-pill'); }
	function setTips(open) { tipsOpen = open; rememberOpen('tips', open); focusOn(tick(), open ? '.note-close' : '.note-pill'); }
	function setFilters(open) {
		filtersOpen = open;
		rememberOpen('filters', open);
		const changed = tick();
		changed.then(() => map?.resize()); // the map's box changed size
		focusOn(changed, open ? '.panel-hide' : '.panel-show');
	}
	/** The skip link: open the panel if it is closed and move focus into it. Following the link itself
	 * would put #panel where the filters are kept in the URL, and the page would reload without them. */
	function skipToPanel(e) {
		e.preventDefault();
		if (phone) sheet = true;
		else if (!filtersOpen) setFilters(true);
		focusOn(tick(), '#panel');
	}
	/** Clear one applied filter (or 'all'), from the totals or the floating summary. */
	function clearChip(k) {
		D.clearApplied(f, meta, k);
		if (k !== 'veh' && k !== 'code') datePrev = null;
		refresh();
		keepFocus(phone || filtersOpen ? '.lede' : '.panel-show');
	}

	onMount(() => {
		const mq = matchMedia('(max-width: 767px)');
		phone = mq.matches;
		mq.addEventListener('change', (e) => (phone = e.matches));
		legendOpen = wasOpen('legend') ?? !phone; // open on a desktop, closed on a phone, unless this device chose otherwise
		filtersOpen = wasOpen('filters') ?? true;
		tipsOpen = wasOpen('tips') ?? true;
		addEventListener('hashchange', () => location.reload());
		start();
	});

	/** Open the page: the notes about the data, then the total, then the map. */
	async function start() {
		try { meta = await files.meta(); } catch (e) { problems.add('meta', 'The data', e, start); return; }
		problems.clear('meta');
		const { f: linked, view } = readHash(location.hash, meta);
		[f, look] = [linked, view];
		if (f.geo === 'citywide') refresh();
		else setArea(f.geo, f.identifier, !view);
		startMap();
	}

	let starting = false;
	/** Put the map on the page, looking at `look`. Again when it, or every street map, did not load. */
	async function startMap() {
		if (starting) return; // both the map's and the street map's "Try again" come here
		starting = true;
		let kind = '';
		/** Say it once the map is there: its "Try again" must not start another one in the middle of this one. */
		const say = () => { if (kind === 'none') problems.add('street', 'The street map', null, startMap); else problems.clear('street'); };
		if (map) { look = map.view(); map.remove(); map = null; }
		const first = summonses(filter()).catch(() => {}); // refresh() says what went wrong
		const base = chooseBasemap(); // asked while the map's code is on its way
		let ready;
		try {
			const { openMap } = await import('#lib/drawing.js');
			ready = await openMap(mapEl, {
				street: base, files, meta, view: look, filter, summonses, problems, phone: () => phone,
				onnote: (t) => { note = t; }, onstreet: (k) => { kind = k; street = STREET_NOTE[k]; if (!starting) say(); }, onshown: (n) => { Object.assign(shown, n); }, onmove: link,
				oncard: (open) => { cardOpen = open; if (!open) keepFocus('.maplibregl-canvas'); }, onpick: (area) => setArea(f.geo, area)
			});
		} catch (e) { console.error(e); problems.add('map', 'The map', e, startMap); return; } finally { starting = false; }
		say();
		problems.clear('map');
		map = ready;
		// on a phone the tips cover the bottom of the map: with them there first, the area is put clear of them
		if (phone) { await map.summonses(); await tick(); }
		map.area(areaLines, f.identifier, !look);
		await map.summonses();
		link();
		map.context();
		map.stations();
		first.then(() => { map?.routes('current'); map?.routes('retired'); }); // the total comes first on a slow line
	}
</script>

<svelte:window onkeydown={onEscape} />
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
			{#if f}<Legend {f} {phone} {shown} open={legendOpen} onopen={setLegend} onretired={() => toggle('retired')} />{/if}
			{#if phone ? !sheet : !filtersOpen}<Problems list={problems.list} floating />{/if}
			{#if !phone && !filtersOpen && f}<Summary {f} {place} {chips} total={status} onshow={() => setFilters(true)} onclear={clearChip} />{/if}
			<!-- On phones an open card would sit under the tips, so they step aside until it closes (Noel, 2026-12-04). -->
			{#if !(phone && cardOpen)}<MapTips {note} {street} {phone} open={tipsOpen} onopen={setTips} />{/if}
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
			{#if !phone || sheet}<Problems list={problems.list} />{/if}
			{#if f && meta}
				<Filters {f} {meta} {areas} onlayer={() => toggle('ctx')} onstations={() => toggle('sh')} onchange={() => { datePrev = null; refresh(); }} onarea={(g, id) => setArea(g, id ?? '')} ondownload={download} {saving} />
				<hr />
				{#if stats}<Stats s={stats} {loading} {gone} {f} {meta} {place} {chips} back={D.canGoBack(f, meta, datePrev)} about={ABOUT} onabout={saveView}
					onveh={(k) => { D.pickVehicle(f, k); refresh(); }}
					oncode={(k) => { D.pickCode(f, k); refresh(); }}
					onyear={(y) => { datePrev = D.pickYear(f, y, meta, datePrev); refresh(); }}
					onmonth={(y, m) => { datePrev = D.pickMonth(f, y, m, meta, datePrev); refresh().then(() => keepFocus('#h-month')); }}
					onclear={clearChip} />{:else}<p>{status}</p>{/if}
				<hr />
				<!-- The long sources note moved to the About page (Noel, 2026-12-04). -->
				<p class="src"><a href={`${ABOUT}#sources`} data-sveltekit-reload onclick={saveView}>Sources and what BetaNYC changed</a></p>
			{:else if !problems.list.length}
				<p>Loading…</p>
			{/if}
		</aside>
	</main>
</div>

<style>
	.skip { position: absolute; left: 8px; top: -6rem; background: var(--nys-color-theme); color: #fff; padding: 8px 14px; z-index: 100; }
	.skip:focus { top: 8px; }
	.app { position: fixed; inset: 0; display: flex; flex-direction: column; }
	.top { display: flex; align-items: center; gap: 12px; padding: 8px 16px; border-bottom: 4px solid var(--nys-color-theme); background: #fff; z-index: 5; }
	.brand { line-height: 0; }
	.brand img { height: 30px; width: auto; display: block; }
	.titles { display: flex; align-items: baseline; gap: 10px; min-width: 0; flex-wrap: wrap; }
	h1 { margin: 0; font: 700 1.35rem/1.2 var(--nys-font-family-heading); color: var(--nys-color-theme-strong); }
	.tag { margin: 0; font-size: .8125rem; color: var(--nys-color-text-weak); }
	.about-btn { display: inline-flex; align-items: center; text-decoration: none; margin-left: auto; min-height: 44px; padding: 0 14px; border: 1px solid var(--nys-color-theme); border-radius: var(--nys-radius-md, 4px);
		background: #fff; color: var(--nys-color-theme-strong); font: 600 .9375rem var(--nys-font-family-ui); cursor: pointer; white-space: nowrap; }
	.body { flex: 1; min-height: 0; display: flex; position: relative; }
	.mapwrap { flex: 1; position: relative; min-width: 0; container-type: size; } /* the tips and the legend go by the map's size, not the window's */
	.map { position: absolute; inset: 0; }
	.panel { width: 380px; flex: 0 0 380px; overflow-y: auto; padding: 16px; border-left: 1px solid var(--nys-color-neutral-100, #d0d0ce); background: #fff; }
	.panel.hidden { display: none; }
	hr { border: 0; border-top: 1px solid var(--nys-color-neutral-100, #d0d0ce); margin: 20px 0; }
	.src { font-size: .8125rem; line-height: 1.5; color: var(--nys-color-text-weak); }
	.src a { color: var(--nys-color-link); }
	.phone .top { padding: 6px 12px; gap: 8px; flex-wrap: wrap; } /* a second line only when the text is very big; so does .phonebar */
	.phone .titles { flex: 1 1 6rem; }
	.phone h1 { font-size: 1.15rem; }
	.phone .tag { font-size: .75rem; }
	.phone .about-btn { padding: 0 10px; font-size: .875rem; }
	.phone .brand img { height: 24px; }
	.phone .body { display: grid; grid-template: minmax(0, 1fr) auto / minmax(0, 1fr); }
	.phone .mapwrap, .phone .panel { grid-area: 1 / 1; }
	.phone .panel { width: auto; border-left: 0; z-index: 6; display: none; padding: 16px; }
	.phone .panel.open { display: block; }
	.phonebar { grid-area: 2 / 1; min-height: 64px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 12px; border: 0;
		border-top: 1px solid var(--nys-color-neutral-100, #d0d0ce); background: #fff; color: var(--nys-color-ink); font: .875rem var(--nys-font-family-ui);
		text-align: left; cursor: pointer; }
	.phonebar > :first-child { flex: 1 1 8rem; }
	.phonebar small { color: var(--nys-color-text-weak); }
	.pb-btn { flex: 0 0 auto; min-height: 44px; display: grid; place-items: center; padding: 0 12px; border-radius: var(--nys-radius-md, 4px);
		background: var(--nys-color-theme); color: #fff; font-weight: 600; }
	.panel-hide { display: flex; align-items: center; gap: 6px; min-height: 36px; margin: -4px 0 12px auto; padding: 0 12px; cursor: pointer;
		border: 1px solid var(--nys-color-theme); border-radius: 18px; background: #fff; color: var(--nys-color-theme-strong);
		font: 600 .875rem var(--nys-font-family-ui); }
	.panel-hide:hover { background: #eef4f8; }
	.panel-hide:focus-visible { outline: 3px solid var(--nys-color-focus, #004dd1); outline-offset: 2px; }
	.chev { flex: 0 0 12px; }
</style>
