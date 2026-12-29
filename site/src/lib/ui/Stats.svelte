<script>
	// Totals for the current filter: by vehicle type, top violation codes, by year and by month,
	// and the commands that issued them. Counts only; no rates and no reading of what they mean.
	// A vehicle type, code, year or month is a button that sets the filter to it (drill.js); a second
	// click puts back what was there. The Applied chips show what is set.
	import { categoryLabel, codeLabel, CATEGORY, fmt, missingMonths, monthSpan, MONTH_NAMES } from '../labels.js';
	import { codeKey } from '../filters.js';
	import { onlyVehicle, yearRange } from '../drill.js';

	/** @type {{ s: any, loading: string, gone: boolean, f: any, meta: any, place: string, chips: { key: string, label: string }[], back: boolean,
	 *   onveh: (k: string) => void, oncode: (key: string) => void, onyear: (y: number) => void,
	 *   onmonth: (y: number, m: number) => void, onclear: (key: string) => void, about: string, onabout: () => void }} */
	let { s, loading, gone, f, meta, place, chips, back, onveh, oncode, onyear, onmonth, onclear, about, onabout } = $props();
	const isYear = (y) => { const [a, b] = yearRange(y, meta); return f.startDate === a && f.endDate === b; };
	const isMonth = (r) => f.startDate === f.endDate && f.startDate === `${r.y}-${String(r.m).padStart(2, '0')}`;
	/** Enter or Space on an SVG bar acts as a click. */
	const key = (fn) => (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } };

	const pct = (n, max) => (max > 0 ? Math.max(1, Math.round((n / max) * 100)) : 0);
	let maxCat = $derived(Math.max(0, ...s.cats.map((r) => r.n)));
	let maxCode = $derived(Math.max(0, ...s.codes.map((r) => r.n)));
	let maxYear = $derived(Math.max(0, ...s.years.map((r) => r.n)));
	let maxCmd = $derived(Math.max(0, ...s.commands.map((r) => r.n)));
	// Every month these numbers are for, zeros included, for the month chart. While new ones load, the filter is ahead.
	let months = $derived.by(() => {
		const have = new Map(s.months.map((r) => [r.year * 100 + r.month, r.n]));
		const out = [];
		let y = +s.start.slice(0, 4), m = +s.start.slice(5, 7);
		const end = +s.end.slice(0, 4) * 100 + +s.end.slice(5, 7);
		while (y * 100 + m <= end && out.length < 400) {
			const n = have.get(y * 100 + m) ?? 0;
			out.push({ y, m, n, said: !n && meta.gaps?.includes(`${y}-${String(m).padStart(2, '0')}`) ? 'not posted' : fmt(n) });
			if (++m > 12) { m = 1; y++; }
		}
		return out;
	});
	let missing = $derived(missingMonths(meta, s.start, s.end));
	let maxMonth = $derived(Math.max(0, ...months.map((r) => r.n)));
	const W = 300, H = 90;
</script>

<div class="stats" aria-busy={!!loading}>
	<p class="lede" tabindex="-1"><!-- never the old total next to the new place and dates -->
		{#if loading}<strong class="wait">{loading}</strong>{:else}<strong class="big">{fmt(s.totals.n)}</strong> summonses{/if}
		<span class="sub">{place} · {monthSpan(f.startDate, f.endDate)}</span></p>
	{#if chips.length}
		<div class="applied" role="group" aria-label="Filters applied">
			<span class="ap-h">Applied:</span>
			{#each chips as c (c.key)}
				<button type="button" class="ap" onclick={() => onclear(c.key)} aria-label={`Clear ${c.label}`}>{c.label} <span aria-hidden="true">×</span></button>
			{/each}
			<button type="button" class="ap clear" onclick={() => onclear('all')}>Clear all</button>
		</div>
	{/if}
	{#if !gone}<!-- the numbers from before are not for these dates, and nobody knows the new ones -->
	{#if missing}<p class="hint">NYPD's files have nothing for {missing}. It does not mean there were no summonses.</p>{/if}
	{#if s.totals.n > s.totals.mapped}
		<p class="hint">{fmt(s.totals.n - s.totals.mapped)} of them have no usable location, so they are counted here but not drawn on the map{f.geo !== 'citywide' ? ' (and cannot be placed in an area)' : ''}.</p>
	{/if}

	<p class="hint">Click a vehicle type, code, year or month to show only that; click it again to go back.</p>

	<h3>By vehicle type</h3>
	<ul class="bars">
		{#each s.cats as r (r.k)}
			{@const on = onlyVehicle(f, r.k)}
			<li><button type="button" class="pick" aria-pressed={on} onclick={() => onveh(r.k)}
				title={on ? 'Show every vehicle type' : `Show only ${categoryLabel(r.k)}`}>
				<span class="lbl">{categoryLabel(r.k)}</span><span class="num">{fmt(r.n)}</span>
				<span class="bar"><i style:width={`${pct(r.n, maxCat)}%`} style:background={CATEGORY[r.k]?.color ?? '#555'}></i></span></button></li>
		{:else}<li class="none">None</li>{/each}
	</ul>

	<h3>Top violation codes</h3>
	<ul class="bars">
		{#each s.codes as r (`${r.law}|${r.code}`)}
			{@const k = codeKey(r.law, r.code)}
			<li><button type="button" class="pick" aria-pressed={f.code === k} onclick={() => oncode(k)}
				title={f.code === k ? 'Show every code' : 'Show only this code'}>
				<span class="lbl">{codeLabel(r.law, r.code)}</span><span class="num">{fmt(r.n)}</span>
				<span class="bar"><i style:width={`${pct(r.n, maxCode)}%`}></i></span></button></li>
		{:else}<li class="none">None</li>{/each}
	</ul>

	<h3>By year</h3>
	<ul class="bars">
		{#each s.years as r (r.k)}
			<li><button type="button" class="pick" aria-pressed={isYear(r.k)} onclick={() => onyear(+r.k)}
				title={isYear(r.k) ? (back ? 'Go back to the months before' : `Showing only ${r.k}`) : `Show only ${r.k}`}>
				<span class="lbl">{r.k}</span><span class="num">{fmt(r.n)}</span>
				<span class="bar"><i style:width={`${pct(r.n, maxYear)}%`}></i></span></button></li>
		{:else}<li class="none">None</li>{/each}
	</ul>

	<h3 id="h-month" tabindex="-1">By month</h3>
	{#if months.length > 1}
		<svg viewBox={`0 0 ${W} ${H + 16}`} role="group" aria-labelledby="h-month" class="months">
			{#each months as r, i}
				{@const bw = W / months.length}
				{@const h = maxMonth ? Math.max(r.n ? 1 : 0, (r.n / maxMonth) * H) : 0}
				{@const on = isMonth(r)}
				<!-- the whole column is the target, so a short bar is as easy to hit as a tall one -->
				<g class="mbar" class:on role="button" tabindex="0" aria-pressed={on}
					aria-label={`${MONTH_NAMES[r.m - 1]} ${r.y}: ${r.said}. ${on ? 'Go back to the months before' : 'Show only this month'}`}
					onclick={() => onmonth(r.y, r.m)} onkeydown={key(() => onmonth(r.y, r.m))}>
					<rect class="hit" x={i * bw} y="0" width={bw} height={H}></rect>
					<rect x={i * bw + bw * 0.1} y={H - h} width={Math.max(0.5, bw * 0.8)} height={h}></rect>
					<title>{MONTH_NAMES[r.m - 1]} {r.y}: {r.said}</title>
				</g>
			{/each}
			<text x="0" y={H + 13}>{MONTH_NAMES[months[0].m - 1].slice(0, 3)} {months[0].y}</text>
			<text x={W} y={H + 13} text-anchor="end">{MONTH_NAMES[months.at(-1).m - 1].slice(0, 3)} {months.at(-1).y}</text>
		</svg>
		<p class="hint">{maxMonth || !missing ? `Highest month: ${fmt(maxMonth)}. ` : ''}Hover a bar for its count; click or tap it to show only that month.</p>
	{:else}
		<p class="hint">One month: {months[0]?.said ?? 0}.{#if back} <button type="button" class="back" onclick={() => onmonth(months[0].y, months[0].m)}>Go back to the months before</button>{/if}</p>
	{/if}

	<h3>Issuing command</h3>
	<!-- The explanation is on the About page (Noel, 2026-12-04). -->
	<p class="hint"><a href={`${about}#issuing-command`} data-sveltekit-reload onclick={onabout}>What an issuing command is</a></p>
	<ul class="bars">
		{#each s.commands as r}
			<li><span class="lbl">Command {r.k}</span><span class="num">{fmt(r.n)}</span>
				<span class="bar"><i style:width={`${pct(r.n, maxCmd)}%`}></i></span></li>
		{:else}<li class="none">None</li>{/each}
	</ul>
	{/if}
</div>

<style>
	.stats[aria-busy='true'] :is(.bars, .months) { opacity: .4; } /* still the numbers from before */
	.stats { display: flex; flex-direction: column; gap: var(--nys-space-100); }
	.lede { margin: 0; display: flex; flex-direction: column; }
	.big { font: 700 2rem/1.1 var(--nys-font-family-display); color: var(--nys-color-theme-strong); }
	.wait { font: 700 1.25rem/1.76 var(--nys-font-family-display); color: var(--nys-color-theme-strong); }
	.sub { font-size: var(--nys-font-size-sm, .875rem); color: var(--nys-color-text-weak, #4a4d4f); }
	h3 { margin: var(--nys-space-150) 0 0; font: 700 .9375rem/1.3 var(--nys-font-family-heading); }
	.hint { margin: 0; font-size: var(--nys-font-size-sm, .875rem); color: var(--nys-color-text-weak, #4a4d4f); line-height: 1.45; }
	.bars { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
	.bars li { display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; font-size: .875rem; }
	.bars li:has(.pick) { display: block; }
	.pick { display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; width: 100%; min-height: 36px; padding: 4px 6px;
		box-sizing: border-box; border: 1px solid transparent; border-radius: 4px; background: none; font: inherit; color: inherit;
		text-align: left; cursor: pointer; }
	.pick:hover { background: #f1f5f8; border-color: #c9d5de; }
	.pick:focus-visible { outline: 3px solid var(--nys-color-focus, #004dd1); outline-offset: 1px; }
	.pick[aria-pressed='true'] { background: #e5eef5; border-color: var(--nys-color-theme); }
	.applied { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
	.ap-h { font-size: .8125rem; font-weight: 700; }
	.ap { min-height: 32px; padding: 0 10px; border: 1px solid var(--nys-color-theme); border-radius: 16px; background: #e5eef5;
		color: var(--nys-color-theme-strong); font: 600 .8125rem var(--nys-font-family-ui); cursor: pointer; }
	.ap.clear { background: var(--nys-color-theme); color: #fff; }
	.ap:focus-visible { outline: 3px solid var(--nys-color-focus, #004dd1); outline-offset: 2px; }
	.lbl { overflow-wrap: anywhere; }
	.num { font-variant-numeric: tabular-nums; font-weight: 600; }
	.bar { grid-column: 1 / -1; height: 6px; background: var(--nys-color-neutral-50, #ededed); border-radius: 3px; overflow: hidden; }
	.bar i { display: block; height: 100%; background: var(--nys-color-theme); }
	.none { color: var(--nys-color-text-weak); }
	.hint a, .back { color: var(--nys-color-link); }
	.back { min-height: 32px; padding: 0 4px; border: 0; background: none; font: inherit; text-decoration: underline; cursor: pointer; }
	.back:focus-visible { outline: 3px solid var(--nys-color-focus, #004dd1); outline-offset: 1px; }
	.months { width: 100%; height: auto; }
	.months rect { fill: var(--nys-color-theme); }
	.months .hit { fill: transparent; }
	.mbar { cursor: pointer; outline: none; }
	.mbar:hover .hit, .mbar:focus-visible .hit { fill: #dfe8ef; }
	.mbar:focus-visible .hit { stroke: var(--nys-color-focus, #004dd1); stroke-width: 1.5; }
	.mbar.on rect:not(.hit) { fill: var(--nys-color-theme-strong); }
	.mbar.on .hit { fill: #e5eef5; }
	.months text { font: .625rem var(--nys-font-family-ui); fill: var(--nys-color-text-weak, #4a4d4f); }
</style>
