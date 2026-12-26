<script>
	// What the colors and shapes on the map mean, and the switch for the retired bike routes.
	import * as C from '../chips.js';
	import * as X from '../context.js';
	import * as SH from '../stations.js';
	import { CATEGORIES } from '../filters.js';
	import { CATEGORY, FACILITY, categoryLabel, fmt } from '../labels.js';

	/** @type {{ f: any, open: boolean, phone: boolean, shown: { deaths: number, ghosts: number, links: number, houses: number },
	 *   onopen: (open: boolean) => void, onretired: () => void }} shown: how many of each marker are on the map */
	let { f, open, phone, shown, onopen, onretired } = $props();
</script>

{#if open}
	<section class="legend" class:phone aria-labelledby="legend-title">
		<div class="lg-head">
			<h2 id="legend-title">Legend</h2>
			<button type="button" class="lg-toggle" aria-expanded="true" aria-controls="legend-body" onclick={() => onopen(false)}>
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
			<label class="row ret"><input type="checkbox" checked={f.retired} onchange={onretired} />Retired routes</label>
			{#if f.ctx}
				<p class="lh">{X.LAYER_LABEL}</p>
				<p class="row ctxrow"><span class="mk" aria-hidden="true">{@html X.markerSVG('deaths', 0.75)}</span>Crash in which a cyclist was killed ({fmt(shown.deaths)}; NYPD crash records, 2012 on)</p>
				<p class="row ctxrow"><span class="mk" aria-hidden="true">{@html X.markerSVG('ghosts', 0.75)}</span>Ghost bike ({fmt(shown.ghosts)}; OpenStreetMap)</p>
				<p class="row ctxrow"><i class="pl" aria-hidden="true"></i>One place: a crash and a ghost bike matched by place and date, a possible match, not proof ({fmt(shown.links)})</p>
				<p class="sub">{X.LAYER_SCOPE} A crash record is not a summons. Neither one alone explains the other.</p>
			{/if}
			{#if f.sh}
				<p class="lh">{SH.LAYER_LABEL}</p>
				<p class="row ctxrow"><span class="mk" aria-hidden="true">{@html SH.shieldSVG(0.8)}</span>NYPD precinct station house ({fmt(shown.houses)}; addresses from NYPD, placed by BetaNYC)</p>
			{/if}
		</div>
	</section>
{:else}
	<button type="button" class="legend-pill" aria-expanded="false" onclick={() => onopen(true)}>
		Show legend <svg class="chev" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
	</button>
{/if}

<style>
	.legend { position: absolute; left: 10px; top: 10px; z-index: 2; background: rgba(255, 255, 255, .95); border-radius: var(--nys-radius-md, 4px);
		box-shadow: 0 1px 4px rgba(0, 0, 0, .25); padding: 8px 12px; font-size: .8125rem; max-width: min(15rem, calc(100% - 20px));
		max-height: calc(100% - 8.125rem); overflow-y: auto; } /* room for the tips under it */
	@container (max-width: 960px) { .legend { max-height: calc(100% - 10.3125rem); } }
	.legend p { margin: 0; }
	.lg-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 2px; }
	.lg-head h2 { margin: 0; font: 700 .875rem var(--nys-font-family-ui); }
	.lg-toggle, .legend-pill { display: inline-flex; align-items: center; gap: 6px; min-height: 32px; padding: 0 10px; cursor: pointer;
		border: 1px solid var(--nys-color-theme); border-radius: 16px; background: #fff; color: var(--nys-color-theme-strong);
		font: 600 .8125rem var(--nys-font-family-ui); }
	.lg-toggle:hover, .legend-pill:hover { background: #eef4f8; }
	.lg-toggle:focus-visible, .legend-pill:focus-visible { outline: 3px solid var(--nys-color-focus, #004dd1); outline-offset: 2px; }
	.legend-pill { position: absolute; left: 10px; top: 10px; z-index: 2; min-height: 40px; padding: 0 14px; box-shadow: 0 1px 4px rgba(0, 0, 0, .25); }
	.chev { flex: 0 0 12px; }
	.lh { font-weight: 700; margin-top: 4px !important; }
	.row { display: flex; align-items: center; gap: 8px; min-height: 22px; }
	.dot { width: 12px; height: 12px; border-radius: 50%; border: 1px solid; flex: 0 0 12px; }
	.dot.grid { opacity: .75; }
	.chip { width: 9px; height: 9px; border-radius: 50%; flex: 0 0 9px; margin: 0 1.5px; box-shadow: 0 0 0 1px #fff, 0 0 0 2px rgba(0, 0, 0, .25); }
	.legend .sub { font-size: .75rem; color: #4a4d4f; margin: 2px 0 !important; line-height: 1.3; }
	.ln { width: 24px; flex: 0 0 24px; border-top: 3px solid; }
	.ln.dash { border-top-style: dashed; }
	.ln.gw { border-top: 8px solid #9fd8b0; }
	.pl { flex: 0 0 18px; width: 18px; height: 18px; border-radius: 50%; background: rgba(200, 16, 46, .14); border: 1.2px solid rgba(138, 10, 31, .7); }
	.ctxrow { align-items: flex-start; line-height: 1.3; padding: 2px 0; }
	.mk { flex: 0 0 18px; display: inline-flex; justify-content: center; line-height: 0; }
	.mk :global(svg) { width: 18px; height: auto; max-height: 22px; }
	.ret { cursor: pointer; min-height: 32px; }
	.ret input { width: 18px; height: 18px; margin: 0; accent-color: var(--nys-color-theme); }
	.legend.phone { font-size: .75rem; max-width: min(11.875rem, calc(100% - 20px)); padding: 6px 8px; }
</style>
