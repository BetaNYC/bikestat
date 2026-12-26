<script>
	// With the panel hidden: the total, the place and dates, and the filters that are set, on the map.
	import { monthSpan } from '../labels.js';
	/** @type {{ f: any, total: string, place: string, chips: { key: string, label: string }[], onshow: () => void, onclear: (key: string) => void }} */
	let { f, total, place, chips, onshow, onclear } = $props();
</script>

<div class="fsum">
	<button type="button" class="panel-show" aria-expanded="false" aria-controls="panel" onclick={() => onshow()}>
		<svg class="chev" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M7.5 2.5 4 6l3.5 3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg> Show filters
	</button>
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
	/* left of MapLibre's zoom, compass and 3D buttons */
	.fsum { position: absolute; top: 10px; right: 56px; z-index: 3; max-width: 18.75rem; display: flex; flex-direction: column; align-items: flex-end;
		gap: 6px; }
	.fs-total { margin: 0; background: rgba(255, 255, 255, .95); padding: 6px 10px; border-radius: 4px; box-shadow: 0 1px 4px rgba(0, 0, 0, .25);
		font-size: .8125rem; line-height: 1.35; text-align: right; }
	.fs-total small { color: #4a4d4f; }
	.fs-chips { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px; }
	.fs-chip { min-height: 30px; padding: 0 10px; font-size: .78125rem; background: #e5eef5; box-shadow: 0 1px 3px rgba(0, 0, 0, .2); }
	.fs-chip.clear { background: var(--nys-color-theme); color: #fff; }
	.chev { flex: 0 0 12px; }
	.panel-show, .fs-chip { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; border: 1px solid var(--nys-color-theme); border-radius: 18px;
		color: var(--nys-color-theme-strong); font: 600 .875rem var(--nys-font-family-ui); }
	.panel-show { min-height: 36px; padding: 0 12px; background: #fff; box-shadow: 0 1px 4px rgba(0, 0, 0, .25); }
	.panel-show:hover { background: #eef4f8; }
	.panel-show:focus-visible, .fs-chip:focus-visible { outline: 3px solid var(--nys-color-focus, #004dd1); outline-offset: 2px; }
</style>
