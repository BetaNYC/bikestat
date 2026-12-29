<script>
	// The filter panel. Boundary picking follows Crash Mapper's "Filter by Boundary" (Filters.svelte):
	// choose a type, then click an area on the map or choose it from the list.
	import { CATEGORIES, codeMenu } from '../filters.js';
	import { categoryLabel, codeLabel, GEO_LABEL, MONTH_NAMES, matchesArea } from '../labels.js';
	import { LAYER_LABEL, LAYER_SCOPE } from '../context.js';
	import * as SH from '../stations.js';

	/** @type {{ f: any, meta: any, areas: { id: string, label: string }[], onlayer: () => void, onstations: () => void,
	 *   onchange: () => void, onarea: (geo: string, id?: string) => void, ondownload: () => void, saving?: string, none?: boolean }} saving: what the download button says while the file is made. none: nothing to put in one */
	let { f, meta, areas, onlayer, onstations, onchange, onarea, ondownload, saving = '', none = false } = $props();
	// typed words narrow the area list; every word must be in the label, borough included
	let areaQ = $state('');
	let shownAreas = $derived(areaQ ? areas.filter((a) => matchesArea(a.label, areaQ)) : areas);
	$effect(() => { f.geo; areaQ = ''; }); // a new area type starts with the whole list

	let years = $derived.by(() => {
		const out = [];
		for (let y = +meta.max_month.slice(0, 4); y >= +meta.min_month.slice(0, 4); y--) out.push(y);
		return out;
	});
	let newest = $derived(meta.max_month.slice(0, 4));
	const pad = (m) => String(m).padStart(2, '0');

	function setDate(which, part, value) {
		let y = +f[which].slice(0, 4), m = +f[which].slice(5, 7);
		if (part === 'year') y = +value; else m = +value;
		let v = `${y}-${pad(m)}`;
		if (v < meta.min_month) v = meta.min_month;
		if (v > meta.max_month) v = meta.max_month;
		f[which] = v;
		if (f.startDate > f.endDate) f[which === 'startDate' ? 'endDate' : 'startDate'] = v;
		onchange();
	}
	function preset(kind) {
		const y = newest;
		if (kind === 'ytd') { f.startDate = `${y}-01`; f.endDate = meta.max_month; }
		if (kind === 'all') { f.startDate = meta.min_month; f.endDate = meta.max_month; }
		if (kind === 'last') { f.startDate = `${+y - 1}-01`; f.endDate = `${+y - 1}-12`; }
		onchange();
	}
	function toggle(c) { f.vehicles[c] = !f.vehicles[c]; onchange(); }
	function only(c) { for (const k of CATEGORIES) f.vehicles[k] = k === c; onchange(); }
	function all() { for (const k of CATEGORIES) f.vehicles[k] = true; onchange(); }
	// Picked code stays in the menu even when the dates leave it with no rows.
	// The same list whatever the filters (filters.js codeMenu). A code from a link that the data does
	// not have stays in the menu, so the menu shows what is picked.
	let menu = $derived(codeMenu(meta.codes));
	let codeOptions = $derived(f.code && !menu.some((c) => c.key === f.code)
		? [{ key: f.code, law: f.code.split(' ')[0], code: f.code.split(' ').slice(1).join(' ') }, ...menu] : menu);
</script>

<div class="filters">
	<section>
		<h2 id="h-dates">Dates</h2>
		<div class="dates" role="group" aria-labelledby="h-dates">
			{#each [['startDate', 'From'], ['endDate', 'To']] as [which, word]}
				<label>{word} year
					<select value={+f[which].slice(0, 4)} onchange={(e) => setDate(which, 'year', e.currentTarget.value)}>
						{#each years as y}<option value={y}>{y}</option>{/each}
					</select>
				</label>
				<label>{word} month
					<select value={+f[which].slice(5, 7)} onchange={(e) => { setDate(which, 'month', e.currentTarget.value); e.currentTarget.value = String(+f[which].slice(5, 7)); }}><!-- a month the data does not have becomes the nearest one: show that -->
						{#each MONTH_NAMES as name, i}<option value={i + 1}>{name}</option>{/each}
					</select>
				</label>
			{/each}
		</div>
		<div class="chips">
			<button class="chip" onclick={() => preset('ytd')}>{newest}{meta.max_date === `${newest}-12-31` ? '' : ' so far'}</button>
			<button class="chip" onclick={() => preset('last')}>{+newest - 1}</button>
			<button class="chip" onclick={() => preset('all')}>All years</button>
		</div>
	</section>

	<section>
		<h2 id="h-area">Area</h2>
		<p class="hint">Choose a type, then click an area on the map or pick it from the list. Points are placed in NYC Planning's district lines (release {meta.boundaries.release}).</p>
		<div class="geo-grid" role="group" aria-labelledby="h-area">
			{#each Object.entries(GEO_LABEL) as [k, label]}
				<button class="opt" aria-pressed={f.geo === k} onclick={() => onarea(k)}>{label}</button>
			{/each}
		</div>
		{#if f.geo !== 'citywide'}
			{#if areas.length > 40}
				<label class="pick">Search the list
					<input type="search" class="area-q" bind:value={areaQ} placeholder={f.geo === 'neighborhood' ? 'Name or borough, e.g. Bay Terrace Queens' : 'Name or number'} autocomplete="off" />
				</label>
			{/if}
			<label class="pick">{GEO_LABEL[f.geo]}{areaQ ? ` (${shownAreas.length} of ${areas.length})` : ''}
				<select value={f.identifier} onchange={(e) => onarea(f.geo, e.currentTarget.value)}>
					<option value="">All (click the map to pick one)</option>
					{#each shownAreas as a}<option value={a.id}>{a.label}</option>{/each}
					{#if f.identifier && !shownAreas.some((a) => a.id === f.identifier)}
						{@const cur = areas.find((a) => a.id === f.identifier)}
						{#if cur}<option value={cur.id}>{cur.label}</option>{/if}
					{/if}
				</select>
			</label>
		{/if}
	</section>

	<section>
		<h2 id="h-veh">Vehicle type</h2>
		<ul class="veh" aria-labelledby="h-veh">
			{#each CATEGORIES as c}
				<li>
					<label class="check">
						<input type="checkbox" checked={f.vehicles[c]} onchange={() => toggle(c)} />
						{categoryLabel(c)}
					</label>
					<button class="linkish" onclick={() => only(c)} aria-label={`Only ${categoryLabel(c)}`}>only</button>
				</li>
			{/each}
		</ul>
		<button class="linkish" onclick={all}>All types</button>
		<p class="hint">NYPD's data has no E-bike or E-scooter rows before 2022 (one E-scooter row in 2019) and no Moped or DBIKE rows before 2025. Compare years with that in mind. NYPD does not define DBIKE.</p>
	</section>

	<section>
		<h2><label for="code">Violation code</label></h2>
		<select id="code" value={f.code} onchange={(e) => { f.code = e.currentTarget.value; onchange(); }}>
			<option value="">All codes</option>
			{#each codeOptions as c (c.key)}<option value={c.key}>{codeLabel(c.law, c.code)}</option>{/each}
		</select>
		<p class="hint">Codes as NYPD publishes them, with the law they come from, most common first across all the data; NYPD's two labels for the NYC Traffic Rules (NYC, then NYCTRR from 2024) are shown as one. NYPD publishes no description for each code.</p>
	</section>

	<section>
		<h2 id="h-ctx">Context layer</h2>
		<label class="check">
			<input type="checkbox" role="switch" checked={f.ctx} onchange={() => onlayer()} aria-describedby="ctx-hint" />
			{LAYER_LABEL}
		</label>
		<p class="hint" id="ctx-hint">Crashes in which NYPD recorded a cyclist killed (2012 on), and ghost bikes, the white bicycles placed where a cyclist died, as mapped by OpenStreetMap volunteers (not a complete list). Where a crash and a ghost bike agree on place and date, they are shown as one place: a possible match, not proof. {LAYER_SCOPE}</p>
		<p class="hint">For comparing by eye. A summons is an enforcement record; a crash record is not a summons; neither one alone explains the other.</p>
	</section>

	<section>
		<h2 id="h-sh">Station houses</h2>
		<label class="check">
			<input type="checkbox" role="switch" checked={f.sh} onchange={() => onstations()} aria-describedby="sh-hint" />
			{SH.LAYER_LABEL}
		</label>
		<p class="hint" id="sh-hint">Each NYPD precinct station house, at the address NYPD lists, as a blue shield. NYPD puts each summons at the middle of its block, so a pile on a station house's block may show where summonses were written up, not where riders were stopped; the data does not say which. {SH.LAYER_SCOPE}</p>
	</section>

	<section>
		<h2>Data</h2>
		<button class="opt wide" onclick={() => none || ondownload()} aria-disabled={!!saving || none}>{saving || (none ? 'No summonses to download' : 'Download these summonses (CSV)')}</button>
	</section>
</div>

<style>
	.filters { display: flex; flex-direction: column; gap: var(--nys-space-250); }
	section { display: flex; flex-direction: column; gap: var(--nys-space-100); }
	h2 { font: 700 var(--nys-font-size-md, 1rem) / 1.3 var(--nys-font-family-heading); margin: 0; color: var(--nys-color-ink); }
	.hint { margin: 0; font-size: var(--nys-font-size-sm, .875rem); color: var(--nys-color-text-weak, #4a4d4f); line-height: 1.45; }
	.dates, .geo-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(max(9rem, 50% - var(--nys-space-100)), 1fr)); gap: var(--nys-space-100); } /* two by two; one by one when the text is very big */
	label { display: flex; flex-direction: column; gap: 4px; font-size: var(--nys-font-size-sm, .875rem); font-weight: 600; }
	select, .area-q { min-height: 44px; padding: 0 8px; border: 1px solid var(--nys-color-neutral-600, #62666a); border-radius: var(--nys-radius-md, 4px);
		background: #fff; color: var(--nys-color-ink); font: 400 1rem var(--nys-font-family-ui); max-width: 100%; }
	.chips { display: flex; flex-wrap: wrap; gap: var(--nys-space-100); }
	.chip, .opt { min-height: 44px; padding: 0 12px; border: 1px solid var(--nys-color-theme); border-radius: var(--nys-radius-md, 4px);
		background: #fff; color: var(--nys-color-theme-strong); font: 600 .9375rem var(--nys-font-family-ui); cursor: pointer; text-align: left; }
	.chip:hover, .opt:hover { background: var(--nys-color-theme-weaker); }
	.opt[aria-pressed='true'] { background: var(--nys-color-theme); color: #fff; }
	.opt.wide { width: 100%; text-align: center; }
	.opt[aria-disabled='true'] { border-color: var(--nys-color-neutral-600, #62666a); background: #fff; color: var(--nys-color-text-weak, #4a4d4f); cursor: default; }
	.geo-grid .opt { font-size: .875rem; line-height: 1.2; padding: 6px 10px; }
	.veh { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
	.veh li { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
	.check { flex-direction: row; align-items: center; gap: 8px; min-height: 40px; font-weight: 500; font-size: .9375rem; cursor: pointer; }
	.check input { width: 20px; height: 20px; margin: 0; accent-color: var(--nys-color-theme); }
	.linkish { border: 0; background: none; padding: 6px 4px; font: 500 .875rem var(--nys-font-family-ui); color: var(--nys-color-link);
		text-decoration: underline; cursor: pointer; align-self: flex-start; min-height: 32px; }
	#code { width: 100%; }
</style>
