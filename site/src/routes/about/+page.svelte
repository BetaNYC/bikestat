<script>
	// "About the data" as its own page (Noel, 2026-12-04), with a link back to the map. The map
	// keeps its view in the URL hash and saves it when "About the data" is pressed, so "Back to the
	// map" returns to the same view. Both links load the page fresh (data-sveltekit-reload): the
	// map page sets itself up once, on load.
	import { onMount } from 'svelte';
	import { asset, resolve } from '$app/paths';
	import About from '#lib/ui/About.svelte';
	import { MAP_HASH_KEY } from '#lib/state.js';

	const LOGO = asset('/img/betanyc-logo.svg');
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
	<header class="top">
		<a class="brand" href="https://beta.nyc" aria-label="BetaNYC"><img src={LOGO} alt="BetaNYC" width="88" height="30" /></a>
		<p class="name">BikeStat</p>
		<a class="back" href={back} data-sveltekit-reload><span aria-hidden="true">←</span> Back to the map</a>
	</header>
	<main>
		<h1>About the data</h1>
		{#if meta}<About {meta} />{:else if failed}<p role="alert">{failed}</p>{:else}<p>Loading…</p>{/if}
		<p class="end"><a class="back" href={back} data-sveltekit-reload><span aria-hidden="true">←</span> Back to the map</a></p>
	</main>
</div>

<style>
	/* what gets focus or a #link stops below the header that stays at the top */
	:global(html) { scroll-padding-top: 72px; }
	.page { min-height: 100%; background: #fff; }
	.top { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; gap: 12px; padding: 8px 16px; background: #fff;
		border-bottom: 4px solid var(--nys-color-theme); }
	.brand { line-height: 0; }
	.brand img { height: 30px; width: auto; display: block; }
	.name { margin: 0; font: 700 1.35rem/1.2 var(--nys-font-family-heading); color: var(--nys-color-theme-strong); }
	.back { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; padding: 0 14px; border: 1px solid var(--nys-color-theme);
		border-radius: var(--nys-radius-md, 4px); background: #fff; color: var(--nys-color-theme-strong); font: 600 .9375rem var(--nys-font-family-ui);
		text-decoration: none; white-space: nowrap; }
	.top .back { margin-left: auto; }
	.back:hover { background: var(--nys-color-theme-weaker); }
	main { max-width: 760px; margin: 0 auto; padding: 8px 16px 40px; }
	h1 { font: 700 1.75rem/1.2 var(--nys-font-family-heading); margin: 1.25rem 0 .5rem; color: var(--nys-color-theme-strong); }
	.end { margin-top: 2rem; }
	@media (max-width: 480px) {
		.top { padding: 6px 12px; gap: 8px; }
		.brand img { height: 24px; }
		.name { font-size: 1.15rem; }
		.back { padding: 0 10px; font-size: .875rem; }
		.top .back { white-space: normal; }
	}
</style>
