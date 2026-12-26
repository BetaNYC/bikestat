<script>
	// "About the data" as its own page (Noel, 2026-12-04). The map keeps its view in the URL hash and
	// saves it when "About" is pressed, so the Map tab and "Back to the map" return to the same view.
	import { onMount } from 'svelte';
	import { asset, resolve } from '$app/paths';
	import About from '#lib/ui/About.svelte';
	import TopBar from '#lib/ui/TopBar.svelte';
	import { MAP_HASH_KEY } from '#lib/state.js';

	let meta = $state(/** @type {any} */ (null));
	let failed = $state('');
	let back = $state(resolve('/'));

	onMount(async () => {
		try { const h = sessionStorage.getItem(MAP_HASH_KEY); if (h?.startsWith('#/')) back = `${resolve('/')}${h}`; } catch { /* plain link */ }
		try {
			const res = await fetch(asset('/data/meta.json'));
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			meta = await res.json();
			// a link to a section (#sources) can only scroll once the page is drawn
			if (location.hash) requestAnimationFrame(() => document.getElementById(location.hash.slice(1))?.scrollIntoView());
		} catch (e) { failed = `The data notes could not load (${/** @type {Error} */ (e).message}). Try reloading the page.`; }
	});
</script>

<svelte:head><title>About the data - BikeStat</title></svelte:head>

<div class="page">
	<div class="bar"><TopBar page="about" map={back} /></div>
	<main>
		<h1>About the data</h1>
		{#if meta}<About {meta} />{:else if failed}<p role="alert">{failed}</p>{:else}<p>Loading…</p>{/if}
		<p class="end"><a class="back" href={back} data-sveltekit-reload><span aria-hidden="true">←</span> Back to the map</a></p>
	</main>
</div>

<style>
	/* what gets focus or a #link stops below the header that stays at the top */
	:global(html) { scroll-padding-top: 4.5rem; }
	.page { min-height: 100%; background: #fff; }
	.bar { position: sticky; top: 0; z-index: 2; }
	.back { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; padding: 0 14px; border: 1px solid var(--nys-color-theme);
		border-radius: var(--nys-radius-md, 4px); background: #fff; color: var(--nys-color-theme-strong); font: 600 .9375rem var(--nys-font-family-ui);
		text-decoration: none; white-space: nowrap; }
	.back:hover { background: var(--nys-color-theme-weaker); }
	main { max-width: 760px; margin: 0 auto; padding: 8px calc(16px + var(--r)) 40px 16px; }
	h1 { font: 700 1.75rem/1.2 var(--nys-font-family-heading); margin: 1.25rem 0 .5rem; color: var(--nys-color-theme-strong); }
	.end { margin-top: 2rem; }
	@media (max-width: 767px) { :global(html) { scroll-padding-top: 6.5rem; } } /* the bar has two rows there */
</style>
