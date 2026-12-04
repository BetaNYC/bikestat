<script>
	// Totals for the current filter: by vehicle type, top violation codes, by year and by month,
	// and the commands that issued them. Counts only; no rates and no reading of what they mean.
	import { categoryLabel, codeLabel, CATEGORY, fmt, monthSpan, MONTH_NAMES } from './labels.js';

	/** @type {{ s: any, f: any, place: string }} */
	let { s, f, place } = $props();

	const pct = (n, max) => (max > 0 ? Math.max(1, Math.round((n / max) * 100)) : 0);
	let maxCat = $derived(Math.max(0, ...s.cats.map((r) => r.n)));
	let maxCode = $derived(Math.max(0, ...s.codes.map((r) => r.n)));
	let maxYear = $derived(Math.max(0, ...s.years.map((r) => r.n)));
	let maxCmd = $derived(Math.max(0, ...s.commands.map((r) => r.n)));
	// Every month in the range, zeros included, for the month chart.
	let months = $derived.by(() => {
		const have = new Map(s.months.map((r) => [r.year * 100 + r.month, r.n]));
		const out = [];
		let y = +f.startDate.slice(0, 4), m = +f.startDate.slice(5, 7);
		const end = +f.endDate.slice(0, 4) * 100 + +f.endDate.slice(5, 7);
		while (y * 100 + m <= end && out.length < 400) {
			out.push({ y, m, n: have.get(y * 100 + m) ?? 0 });
			if (++m > 12) { m = 1; y++; }
		}
		return out;
	});
	let maxMonth = $derived(Math.max(0, ...months.map((r) => r.n)));
	const W = 300, H = 90;
</script>

<div class="stats" aria-live="polite">
	<p class="lede"><strong class="big">{fmt(s.totals.n)}</strong> summonses
		<span class="sub">{place} · {monthSpan(f.startDate, f.endDate)}</span></p>
	{#if s.totals.n > s.totals.mapped}
		<p class="hint">{fmt(s.totals.n - s.totals.mapped)} of them have no usable location, so they are counted here but not drawn on the map{f.geo !== 'citywide' ? ' (and cannot be placed in an area)' : ''}.</p>
	{/if}

	<h3>By vehicle type</h3>
	<ul class="bars">
		{#each s.cats as r}
			<li><span class="lbl">{categoryLabel(r.k)}</span><span class="num">{fmt(r.n)}</span>
				<span class="bar"><i style:width={`${pct(r.n, maxCat)}%`} style:background={CATEGORY[r.k]?.color ?? '#555'}></i></span></li>
		{:else}<li class="none">None</li>{/each}
	</ul>

	<h3>Top violation codes</h3>
	<ul class="bars">
		{#each s.codes as r}
			<li><span class="lbl">{codeLabel(r.law, r.code)}</span><span class="num">{fmt(r.n)}</span>
				<span class="bar"><i style:width={`${pct(r.n, maxCode)}%`}></i></span></li>
		{:else}<li class="none">None</li>{/each}
	</ul>

	<h3>By year</h3>
	<ul class="bars">
		{#each s.years as r}
			<li><span class="lbl">{r.k}</span><span class="num">{fmt(r.n)}</span>
				<span class="bar"><i style:width={`${pct(r.n, maxYear)}%`}></i></span></li>
		{:else}<li class="none">None</li>{/each}
	</ul>

	<h3 id="h-month">By month</h3>
	{#if months.length > 1}
		<svg viewBox={`0 0 ${W} ${H + 16}`} role="img" aria-labelledby="h-month" class="months">
			{#each months as r, i}
				{@const bw = W / months.length}
				{@const h = maxMonth ? Math.max(r.n ? 1 : 0, (r.n / maxMonth) * H) : 0}
				<rect x={i * bw + bw * 0.1} y={H - h} width={Math.max(0.5, bw * 0.8)} height={h}><title>{MONTH_NAMES[r.m - 1]} {r.y}: {fmt(r.n)}</title></rect>
			{/each}
			<text x="0" y={H + 13}>{MONTH_NAMES[months[0].m - 1].slice(0, 3)} {months[0].y}</text>
			<text x={W} y={H + 13} text-anchor="end">{MONTH_NAMES[months.at(-1).m - 1].slice(0, 3)} {months.at(-1).y}</text>
		</svg>
		<p class="hint">Highest month: {fmt(maxMonth)}. Hover or tap a bar for its count.</p>
	{:else}
		<p class="hint">One month: {fmt(months[0]?.n ?? 0)}.</p>
	{/if}

	<h3>Issuing command</h3>
	<p class="hint">The NYPD command that wrote the summons (NYPD's <code>rpt_owning_cmd</code>; NYPD says the 400s are Highway Units). It can differ from the precinct the point is in.</p>
	<ul class="bars">
		{#each s.commands as r}
			<li><span class="lbl">Command {r.k}</span><span class="num">{fmt(r.n)}</span>
				<span class="bar"><i style:width={`${pct(r.n, maxCmd)}%`}></i></span></li>
		{:else}<li class="none">None</li>{/each}
	</ul>
</div>

<style>
	.stats { display: flex; flex-direction: column; gap: var(--nys-space-100); }
	.lede { margin: 0; display: flex; flex-direction: column; }
	.big { font: 700 2rem/1.1 var(--nys-font-family-display); color: var(--nys-color-theme-strong); }
	.sub { font-size: var(--nys-font-size-sm, .875rem); color: var(--nys-color-text-weak, #4a4d4f); }
	h3 { margin: var(--nys-space-150) 0 0; font: 700 15px/1.3 var(--nys-font-family-heading); }
	.hint { margin: 0; font-size: var(--nys-font-size-sm, .875rem); color: var(--nys-color-text-weak, #4a4d4f); line-height: 1.45; }
	.bars { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
	.bars li { display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; font-size: 14px; }
	.lbl { overflow-wrap: anywhere; }
	.num { font-variant-numeric: tabular-nums; font-weight: 600; }
	.bar { grid-column: 1 / -1; height: 6px; background: var(--nys-color-neutral-50, #ededed); border-radius: 3px; overflow: hidden; }
	.bar i { display: block; height: 100%; background: var(--nys-color-theme); }
	.none { color: var(--nys-color-text-weak); }
	.months { width: 100%; height: auto; }
	.months rect { fill: var(--nys-color-theme); }
	.months text { font: 10px var(--nys-font-family-ui); fill: var(--nys-color-text-weak, #4a4d4f); }
</style>
