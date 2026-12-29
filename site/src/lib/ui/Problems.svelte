<script>
	// What did not load, each with its "Try again" (problems.svelte.js). `floating`: on the map, when the panel is closed.
	/** @type {{ list: [string, { text: string, again: () => any, button?: string, busy?: boolean }][], floating?: boolean }} */
	let { list, floating = false } = $props();
</script>

{#if list.length}
	<div class:floating>
		{#each list as [kind, { text, again, button = 'Try again', busy }] (kind)}
			<p role="alert">{text} <button type="button" aria-disabled={busy} onclick={() => again()}>{busy ? 'Trying…' : button}</button></p>
		{/each}
	</div>
{/if}

<style>
	p { color: #9b1c2c; font-weight: 600; }
	button { min-height: 32px; margin-left: 4px; padding: 0 12px; border: 1px solid currentColor; border-radius: 16px; background: #fff; color: inherit;
		font: 600 .875rem var(--nys-font-family-ui); cursor: pointer; }
	button[aria-disabled=true] { opacity: .7; cursor: default; }
	button:focus-visible { outline: 3px solid var(--nys-color-focus, #004dd1); outline-offset: 2px; }
	.floating { position: absolute; left: 50%; top: 40%; transform: translate(-50%, -50%); z-index: 4; width: max-content; max-width: min(340px, calc(100% - 32px)); padding: 4px 16px;
		background: #fff; border-radius: 4px; box-shadow: 0 1px 6px rgba(0, 0, 0, .35);
		max-height: calc(120% - 132px); overflow-y: auto; } /* its middle is at 40%, so it ends 66px above the bottom, over "Map options": on a very small map it scrolls */
</style>
