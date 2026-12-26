<script>
	// With the panel hidden: the total, the place and dates, and the filters that are set, on the map.
	import { monthSpan } from '../labels.js';
	/** @type {{ f: any, total: string, place: string, chips: { key: string, label: string }[], onclear: (key: string) => void }} */
	let { f, total, place, chips, onclear } = $props();
</script>

<div class="fsum">
	<p class="fs-total"><strong>{total}</strong><br /><small>{place} · {monthSpan(f.startDate, f.endDate)}</small></p>
	{#if chips.length}
		<div class="fs-chips" role="group" aria-label="Filters applied">
			{#each chips as c (c.key)}
				<button type="button" class="fs-chip" onclick={() => onclear(c.key)} aria-label={`Clear ${c.label}`}>{c.label} <span aria-hidden="true">×</span></button>
			{/each}
			<button type="button" class="fs-chip clear" onclick={() => onclear('all')}>Clear all</button>
		</div>
	{/if}
</div>

<style>
	.fsum { flex: 0 1 auto; min-width: 0; max-width: 18.75rem; margin-left: auto; display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
	.fs-total { margin: 0; background: rgba(255, 255, 255, .95); padding: 6px 10px; border-radius: 4px; box-shadow: 0 1px 4px rgba(0, 0, 0, .25);
		font-size: .8125rem; line-height: 1.35; text-align: right; }
	.fs-total small { color: #4a4d4f; }
	.fs-chips { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px; }
	.fs-chip { min-height: 30px; padding: 0 10px; font-size: .78125rem; background: #e5eef5; box-shadow: 0 1px 3px rgba(0, 0, 0, .2); }
	.fs-chip.clear { background: var(--nys-color-theme); color: #fff; }
	.fs-chip { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; border: 1px solid var(--nys-color-theme); border-radius: 18px;
		color: var(--nys-color-theme-strong); font: 600 .875rem var(--nys-font-family-ui); }
	.fs-chip:focus-visible { outline: 3px solid var(--nys-color-focus, #004dd1); outline-offset: 2px; }
</style>
