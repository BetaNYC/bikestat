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
	import { focusOn, forgetOpen, rememberOpen, wasOpen } from '#lib/remember.js';
	import { MAP_HASH_KEY, defaults, readHash, writeHash, yearTurned } from '#lib/state.js';
	import Filters from '#lib/ui/Filters.svelte';
	import Legend from '#lib/ui/Legend.svelte';
	import MapTips from '#lib/ui/MapTips.svelte';
	import MapTools from '#lib/ui/MapTools.svelte';
	import Problems from '#lib/ui/Problems.svelte';
	import Stats from '#lib/ui/Stats.svelte';
	import Summary from '#lib/ui/Summary.svelte';
	import TopBar from '#lib/ui/TopBar.svelte';

	const files = dataFiles(asset('/data/'));
	const ABOUT = resolve('/about/');
	/** Save the map's view for this tab, so the About page's links to the map return to it. */
	function saveView() { try { sessionStorage.setItem(MAP_HASH_KEY, location.hash); } catch { /* back goes to the default view */ } }

	let posted = /** @type {any} */ (null); // the notes about the data, as they came
	let meta = $state.raw(/** @type {any} */ (null)); // and what they mean today (yearTurned)
	let f = $state(/** @type {any} */ (null)); // the filter (state.js)
	let stats = $state.raw(/** @type {any} */ (null));
	let status = $state('Loading…'); // the total, or why there is none
	let loading = $state(''); // said in place of the total while a new one waits for data
	let said = $state(''); // the new total, for screen readers, whether the panel is open or not
	let saving = $state(''); // said on the download button while the file is made
	let areas = $state.raw(/** @type {{ id: string, label: string }[]} */ ([])); // the list for the picked kind
	let phone = $state(false), sheet = $state(false); // sheet: the phone's panel is open
	let legendOpen = $state(true), filtersOpen = $state(true), tipsOpen = $state(true);
	let panelOpen = $derived(phone ? sheet : filtersOpen);
	let note = $state(''), street = $state(''), cardOpen = $state(false);
	let shown = $state({ deaths: 0, ghosts: 0, links: 0, houses: 0 }); // markers on the map, for the legend
	let datePrev = $state.raw(/** @type {[string, string] | null} */ (null)); // the months before a year or month was clicked

	let mapEl, creditEl;
	let there = $state(false), tilted = $state(false); // the map is on the page; it is in 3D
	/** @type {Awaited<ReturnType<typeof import('#lib/drawing.js').openMap>> | null} */
	let map = null; // drawing.js, once it is here. The totals do not wait for it
	let areaLines = /** @type {any} */ (null);
	let look = /** @type {any} */ (null); // where the link says to look, until a picked area says otherwise
	let gone = $state(false); // the numbers for this filter could not load
	const totalsTurn = latest();
	const problems = problemList(() => keepFocus(panelOpen ? '#panel' : '.panel-show'), // "Try again" is gone
		async () => { await files.renew(); location.reload(); });

	const filter = () => $state.snapshot(f);
	/** The years a filter covers: at once when they are here, else from the server. */
	const summonses = (p, onProgress) => files.summons(p, meta.years, onProgress);
	const percent = ({ done, total }) => (total ? `Loading… ${Math.floor((100 * done) / total)}%` : 'Loading…');
	let place = $derived(!f ? '' : f.geo === 'citywide' ? 'Citywide' : !f.identifier ? allAreas(f.geo) : areaLabel(f.geo, f.identifier, meta.boundaries));
	let [, big, words, notYet] = $derived(/** @type {string[]} */ (status.match(/^([\d,]+(?= ))?(.*?)( \(.*\))?$/))); // the number in it, and the months not posted
	let stripEl = $state(/** @type {HTMLElement | null} */ (null)), stripHeight = $state(0), stripScrolls = $state(false);
	// the phone's strip is a stop for the keyboard only while its words do not fit
	$effect(() => { void [stripHeight, status, place, f?.startDate, f?.endDate]; stripScrolls = !!stripEl && stripEl.scrollHeight > stripEl.clientHeight; });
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
		if (phone && sheet && id) setPanel(false);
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
		await tick(); // the map measures what sits over it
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
	/** Escape closes the phone's panel, or a card on the map. In the search box, it clears the typed words first. */
	function onEscape(e) {
		if (e.key !== 'Escape' || (e.target.type === 'search' && e.target.value)) return;
		if (phone && sheet) setPanel(false);
		else map?.closeCard();
	}
	/** Open or close a box, remember it on this device, and move focus to the button that replaced the one pressed.
	 * The link does not change. */
	function setLegend(open) { legendOpen = open; rememberOpen('legend', open); focusOn(tick(), open ? '.lg-toggle' : '.legend-pill'); }
	function setTips(open) { tipsOpen = open; rememberOpen('tips', open); focusOn(tick(), open ? '.note-close' : '.note-pill'); }
	/** On a phone the panel starts closed at each visit, so that is not remembered. */
	function setPanel(open) {
		if (phone) sheet = open;
		else { filtersOpen = open; rememberOpen('filters', open); }
		if (phone && open) map?.closeCard(); // the panel would cover half of it
		const changed = tick();
		changed.then(() => map?.resize()); // the map's box changed size
		focusOn(changed, open ? '.panel-hide' : '.panel-show');
	}
	/** The skip link: open the panel if it is closed and move focus into it. Following the link itself
	 * would put #panel where the filters are kept in the URL, and the page would reload without them. */
	function skipToPanel(e) {
		e.preventDefault();
		if (!panelOpen) setPanel(true);
		focusOn(tick(), '#panel');
	}
	/** Clear one applied filter (or 'all'), from the totals or the floating summary. */
	function clearChip(k) {
		D.clearApplied(f, meta, k);
		if (k !== 'veh' && k !== 'code') datePrev = null;
		refresh();
		keepFocus(panelOpen ? '.lede' : '.panel-show');
	}

	/** Every setting back to the start: open the page again with nothing in the link and nothing remembered. The
	 * browser's Back button brings the old view back. */
	function reset() {
		forgetOpen();
		if (location.hash) location.hash = ''; else location.reload(); // hashchange opens it again
		saveView(); // About goes back to the start too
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
		setInterval(newDay, 60_000); // a sleeping tab catches up when it wakes
	});

	/** Open the page: the notes about the data, then the total, then the map. */
	async function start() {
		try { posted = await files.meta(); meta = yearTurned(posted); } catch (e) { problems.add('meta', 'The data', e, start); return; }
		problems.clear('meta');
		const { f: linked, view } = readHash(location.hash, meta);
		[f, look] = [linked, view];
		if (f.geo === 'citywide') refresh();
		else setArea(f.geo, f.identifier, !view);
		startMap();
	}

	/** A page left open into a new month or year (#56). Dates nobody changed move on with it; picked ones stay.
	 * ponytail: dates picked to be the same as the starting ones move too. The link always has dates, so nothing tells them
	 * apart, and the months added have no summonses yet: the total is the same. */
	function newDay() {
		if (!f) return;
		const now = yearTurned(posted), was = defaults(meta), start = defaults(now);
		if (now.max_month === meta.max_month) return;
		if (f.startDate === was.startDate && f.endDate === was.endDate) [f.startDate, f.endDate] = [start.startDate, start.endDate];
		meta = now;
		refresh();
	}

	let starting = false;
	/** Put the map on the page, looking at `look`. Again when it, or every street map, did not load. */
	async function startMap() {
		if (starting) return; // both the map's and the street map's "Try again" come here
		starting = true;
		let kind = '';
		/** Say it once the map is there: its "Try again" must not start another one in the middle of this one. */
		const say = () => { if (kind === 'none') problems.add('street', 'The street map', null, startMap); else problems.clear('street'); };
		if (map) { look = map.view(); map.remove(); map = null; there = false; }
		const first = summonses(filter()).catch(() => {}); // refresh() says what went wrong
		const base = chooseBasemap(); // asked while the map's code is on its way
		let ready;
		try {
			const { openMap } = await import('#lib/drawing.js');
			ready = await openMap(mapEl, creditEl, {
				street: base, files, meta, view: look, filter, summonses, problems, phone: () => phone,
				onnote: (t) => { note = t; }, onstreet: (k) => { kind = k; street = STREET_NOTE[k]; if (!starting) say(); }, onshown: (n) => { Object.assign(shown, n); }, onmove: link,
				oncard: (open) => { cardOpen = open; if (!open) keepFocus('.maplibregl-canvas'); else sheet = false; }, ontilt: (on) => { tilted = on; }, onpick: (area) => setArea(f.geo, area)
			});
		} catch (e) { console.error(e); problems.add('map', 'The map', e, startMap); return; } finally { starting = false; }
		say();
		problems.clear('map');
		map = ready;
		there = true;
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

<a class="skip" href="#panel" onclick={skipToPanel}>Skip to map options</a>
<div class="app" class:phone class:sheet={phone && sheet}>
	<TopBar page="map" onabout={saveView} />

	<main class="body">
		<p class="vh" role="status">{said}</p>
		<div class="mapwrap">
			<div class="map" bind:this={mapEl} role="region" aria-label="Map of summonses and bike routes"></div>
			<!-- What sits over the map, in rows that make room for each other: nothing here can cover anything else. -->
			<div class="over">
				<div class="hi">
					{#if there}<MapTools {tilted} onzoom={(by) => map?.zoom(by)} ontilt={() => map?.tilt()} />{/if}
					{#if f}<Legend {f} {phone} {shown} open={legendOpen} onopen={setLegend} onretired={() => toggle('retired')} />{/if}
					{#if !phone && !filtersOpen && f}<Summary {f} {place} {chips} total={status} onclear={clearChip} />{/if}
				</div>
				<div class="lo">
					<!-- On phones an open card would sit under the tips, so they step aside until it closes (Noel, 2026-12-04). -->
					{#if !(phone && cardOpen)}<MapTips {note} {street} {phone} open={tipsOpen} onopen={setTips} />{/if}
					<div class="foot">
						<div class="credit maplibregl-ctrl-bottom-left" bind:this={creditEl}></div>
						{#if !panelOpen}<button type="button" class="panel-show" aria-expanded="false" aria-controls="panel" onclick={() => setPanel(true)}>Map options</button>{/if}
					</div>
				</div>
			</div>
			{#if !panelOpen}<Problems list={problems.list} floating />{/if}
		</div>

		{#if phone && f}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex (a box that scrolls has to be a stop for the keyboard) -->
			<p class="strip" bind:this={stripEl} bind:clientHeight={stripHeight} role={stripScrolls ? 'group' : null} aria-label={stripScrolls ? 'Total' : null} tabindex={stripScrolls ? 0 : null}><strong>{#if big}<b>{big}</b>{/if}{words}</strong>{#if notYet}<small>{notYet}</small>{/if}<small>{place} · {monthSpan(f.startDate, f.endDate)}</small></p>
		{/if}

		<aside id="panel" class="panel" class:hidden={!panelOpen} aria-label="Map options" tabindex="-1">
			<div class="head">
				<h2>Map options</h2>
				<button type="button" class="reset" onclick={reset}>Reset all settings</button>
				<button type="button" class="panel-hide" aria-label="Close map options" aria-expanded="true" aria-controls="panel" onclick={() => setPanel(false)}><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
			</div>
			<div class="opts">
				<p class="tag">a prototype visualizing moving violations &amp; maybe other things</p>
				{#if panelOpen}<Problems list={problems.list} />{/if}
				{#if f && meta}
					<Filters {f} {meta} {areas} onlayer={() => toggle('ctx')} onstations={() => toggle('sh')} onchange={() => { datePrev = null; refresh(); }} onarea={(g, id) => setArea(g, id ?? '')} ondownload={download} {saving} none={!!stats && !loading && !gone && !stats.totals.n} />
					<hr />
					{#if stats}<Stats s={stats} {loading} {gone} {f} {meta} {place} {chips} back={D.canGoBack(f, meta, datePrev)} about={ABOUT} onabout={saveView}
						onveh={(k) => { D.pickVehicle(f, k); refresh(); }}
						oncode={(k) => { D.pickCode(f, k); refresh(); }}
						onyear={(y) => { datePrev = D.pickYear(f, y, meta, datePrev); refresh(); }}
						onmonth={(y, m) => { datePrev = D.pickMonth(f, y, m, meta, datePrev); refresh().then(() => keepFocus('#h-month')); }}
						onclear={clearChip} />{:else}<p>{status}</p>{/if}
					<hr />
					<!-- The long sources note moved to the About page (Noel, 2026-12-04). -->
					<p class="src"><a href={`${ABOUT}#sources`} data-sveltekit-reload onclick={saveView}>Sources</a> · <a href={`${ABOUT}changes/`} data-sveltekit-reload onclick={saveView}>What BetaNYC changed</a></p>
				{:else if !problems.list.length}
					<p>Loading…</p>
				{/if}
			</div>
		</aside>
	</main>
</div>

<style>
	.skip { position: absolute; left: 8px; top: -6rem; background: var(--nys-color-theme); color: #fff; padding: 8px 14px; z-index: 100; }
	.skip:focus { top: 8px; }
	.app { position: fixed; inset: 0; display: flex; flex-direction: column; }
	.body { flex: 1; min-height: 0; display: flex; position: relative; container: body / size; }
	.mapwrap { flex: 1; position: relative; min-width: 0; container: mapwrap / size; } /* what sits over the map goes by the map's size, not the window's */
	.map { position: absolute; inset: 0; }
	/* The legend gives way first, down to the height of the three buttons beside it; then the tips. The credit and "Map options" never do. */
	.over { position: absolute; inset: 10px calc(10px + var(--r)) 10px 10px; z-index: 2; display: flex; flex-direction: column; gap: 10px; pointer-events: none; }
	.hi { flex: none; display: flex; align-items: flex-start; gap: 10px; }
	.hi:has(:global(.legend)) { flex: 0 1000 auto; min-height: 144px; }
	.lo { flex: 0 1 auto; min-height: 0; margin-top: auto; display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
	.hi > :global(*), .lo > :global(:not(.foot)), .panel-show { pointer-events: auto; }
	.foot { flex: none; align-self: stretch; display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px; }
	.credit { position: static; flex: 1 1 10rem; font: 11px/20px var(--nys-font-family-body); }
	.credit :global(.maplibregl-ctrl-attrib.maplibregl-compact) { float: none; width: fit-content; margin: 0; }
	.panel-show { margin-left: auto; min-height: 44px; padding: 0 18px; border: 2px solid var(--nys-color-theme); border-radius: 22px; background: #fff; color: var(--nys-color-theme);
		font: 700 .9375rem/1.4 var(--nys-font-family-ui); box-shadow: 0 2px 8px rgba(0, 0, 0, .4); cursor: pointer; }
	@container mapwrap (max-height: 360px) { .hi:has(:global(.legend)) { min-height: 4rem; } }

	.panel { width: 380px; flex: 0 0 380px; display: flex; flex-direction: column; border-left: 3px solid var(--nys-color-theme); background: #fff; }
	.opts { flex: 1; min-height: 0; overflow-y: auto; padding: 0 16px 16px; }
	.panel.hidden { display: none; }
	.head { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 48px; padding: 0 4px 0 16px; border-bottom: 1px solid var(--nys-color-neutral-100, #d0d0ce); }
	h2 { margin: 0; color: var(--nys-color-theme); font: 700 1rem/1.25 var(--nys-font-family-heading); }
	.reset { margin-left: auto; min-height: 36px; padding: 0 12px; border: 1px solid var(--nys-color-theme); border-radius: 18px; background: #fff; color: var(--nys-color-theme-strong);
		font: 600 .8125rem/1.2 var(--nys-font-family-ui); cursor: pointer; }
	.reset:hover { background: var(--nys-color-theme-weaker); }
	.panel-hide { flex: none; width: 44px; height: 44px; padding: 0; border: 0; background: none; color: var(--nys-color-ink); cursor: pointer; }
	.panel-hide svg { display: block; margin: auto; fill: none; stroke: currentColor; stroke-width: 3; stroke-linecap: round; }
	.panel-hide:focus-visible { outline-offset: -3px; }
	.tag { margin: 10px 0 14px; font-size: .8125rem; color: var(--nys-color-text-weak); }
	hr { border: 0; border-top: 1px solid var(--nys-color-neutral-100, #d0d0ce); margin: 20px 0; }
	.src { font-size: .8125rem; line-height: 1.5; color: var(--nys-color-text-weak); }
	.src a { color: var(--nys-color-link); }

	/* A phone: the total in a strip under the map. The panel comes up over the map, half the screen at most, with the map's buttons above it and the total below. */
	.phone .body { display: grid; grid-template: minmax(0, 1fr) auto / minmax(0, 1fr); --sheet: min(50dvh, 100% - 164px); }
	.phone .mapwrap, .phone .panel { grid-area: 1 / 1; }
	.phone .panel { z-index: 6; align-self: end; width: auto; height: var(--sheet); padding-right: var(--r); overflow: hidden; border: 0; border-top: 3px solid var(--nys-color-theme); border-radius: 12px 12px 0 0;
		box-shadow: 0 -3px 14px rgba(0, 0, 0, .4); }
	.phone .hi > :global(.tools) { order: 1; margin-left: auto; }
	.sheet .over { bottom: calc(var(--sheet) + 10px); }
	.sheet .lo { display: none; }
	.strip { grid-area: 2 / 1; z-index: 6; margin: 0; padding: 6px calc(12px + var(--r)) 8px 12px; border-top: 3px solid var(--nys-color-theme); background: #fff; font-size: .9375rem; line-height: 1.4;
		max-height: 40cqh; overflow-y: auto; } /* very big text on a very small phone: it scrolls, and the map's buttons keep their room */
	.strip:focus-visible { outline-offset: -3px; }
	.strip strong { font-weight: 600; }
	.strip b { font: 700 1.25rem/1.25 var(--nys-font-family-heading); color: var(--nys-color-theme); }
	.strip small { display: block; font-size: .8125rem; line-height: 1.3; color: var(--nys-color-text-weak); }
	/* No room for both, on a phone on its side or with very big text: the panel takes all of it, and the keyboard skips the map. */
	@container body (max-height: 24rem) {
		.phone .panel { height: 100%; }
		.sheet .mapwrap { visibility: hidden; }
	}
</style>
