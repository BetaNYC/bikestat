<script>
	// The buttons on the map: zoom in, zoom out and 3D. The same three, in the same place, as on BetaNYC's other maps (#49).
	/** @type {{ tilted: boolean, onzoom: (by: 1 | -1) => void, ontilt: () => void }} */
	let { tilted, onzoom, ontilt } = $props();
</script>

<div class="tools">
	<button type="button" aria-label="Zoom in" onclick={() => onzoom(1)}><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg></button>
	<button type="button" aria-label="Zoom out" onclick={() => onzoom(-1)}><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M5 12h14" /></svg></button>
	<!-- there is no compass, so off also turns the map back north (drawing.js) -->
	<button type="button" class="tilt" aria-pressed={tilted} title="Tilt the map to see the piles in 3D" onclick={ontilt}>3D</button>
</div>

<style>
	.tools { flex: none; display: grid; gap: 6px; }
	button { width: 44px; height: 44px; padding: 0; border: 1px solid #949494; border-radius: 4px; background: #fff; color: var(--nys-color-theme); font: 700 .9375rem/1 var(--nys-font-family-ui); cursor: pointer; }
	button[aria-pressed=true] { background: var(--nys-color-theme); color: #fff; }
	svg { display: block; margin: auto; fill: none; stroke: currentColor; stroke-width: 3; stroke-linecap: round; }
	/* a very short map: side by side, so the tips and the credit still fit under them */
	@container mapwrap (max-height: 360px) { .tools { grid-auto-flow: column; } }
</style>
