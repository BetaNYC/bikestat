<script>
	// What the About page and the pages under it share (#51): the bar, the notes about the data, "On this page", and the way back.
	// The map keeps its view in the URL hash and saves it when "About" is pressed, so the Map tab and "Back to the map" return to it.
	import { onMount } from 'svelte';
	import { asset, resolve } from '$app/paths';
	import TopBar from './TopBar.svelte';
	import { MAP_HASH_KEY } from '../state.js';

	/** @type {{ title: string, page?: 'about' | 'under', toc: string[][], intro?: import('svelte').Snippet<[any]>, children: import('svelte').Snippet<[any]> }} toc: [id, words] or [address, words] */
	let { title, page = 'about', toc, intro, children } = $props();
	let meta = $state(/** @type {any} */ (null));
	let failed = $state('');
	let back = $state(resolve('/'));
	// Firefox leaves a link the keyboard is on partly under the bar; this brings all of it out
	const whole = (e) => { if (e.target.matches('a:focus-visible')) e.target.scrollIntoView({ block: 'nearest' }); };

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

<svelte:head><title>{title} - BikeStat</title></svelte:head>

<div class="page">
	<div class="bar"><TopBar {page} map={back} /></div>
	<main onfocusin={whole}>
		<div class="text head">
			{#if page === 'under'}<p class="up"><a href={resolve('/about/')} data-sveltekit-reload><span aria-hidden="true">←</span> About BikeStat</a></p>{/if}
			<h1>{title}</h1>
			{@render intro?.(meta)}
		</div>
		<!-- "Back to On this page" lands here, with the focus, so the next Tab is the first link. On a computer the list inside
		     stays in view, and this box starts at the top of the page. -->
		<nav class="contents" id="contents" tabindex="-1" aria-labelledby="toc"><div class="toc" class:box={page === 'about'}>
			<h2 id="toc">On this page</h2>
			<ul>{#each toc as [to, words] (to)}<li><a href={to.startsWith('/') ? to : `#${to}`} data-sveltekit-reload={to.startsWith('/') || undefined}>{words}</a></li>{/each}</ul>
		</div></nav>
		<div class="text body">
			{#if meta}{@render children(meta)}{:else if failed}<p role="alert">{failed}</p>{:else}<p>Loading…</p>{/if}
			<p class="end"><a class="back" href={back} data-sveltekit-reload><span aria-hidden="true">←</span> Back to the map</a></p>
		</div>
	</main>
</div>

<style>
	/* what gets focus or a #link stops below the header that stays at the top */
	:global(html) { scroll-padding-top: 4.5rem; }
	/* widths below are in the page's own text size, so very big text gets one column */
	.page { min-height: 100%; background: #fff; container-type: inline-size; }
	.bar { position: sticky; top: 0; z-index: 2; }
	main { max-width: 760px; margin: 0 auto; padding: 8px calc(16px + var(--r)) 40px 16px; }
	.contents:focus { outline: none; }
	.contents:focus .toc { outline: 3px solid var(--nys-color-theme); outline-offset: 2px; }
	.toc { margin: 1rem 0; }
	.toc:not(.box) { padding: .75rem 1rem; border-top: 3px solid var(--nys-color-theme); background: var(--nys-color-theme-weaker); }
	/* the About page's boxes, one for each section, as on BoardStat's About page */
	.page :global(.box) { padding: 1rem 1.25rem; border: 1px solid #949494; border-radius: 6px; background: #fff; }
	.text :global(section.box) { margin: 1rem 0; }
	main:has(.box) { max-width: max(760px, 28rem); } /* very big text: room for a word beside its meaning in a box */
	.toc h2 { margin: 0; font: 700 1.0625rem/1.4 var(--nys-font-family-heading); color: var(--nys-color-theme-strong); }
	.toc ul { list-style: none; margin: 0; padding: 0; }
	.toc a { display: flex; align-items: center; min-height: 44px; padding: 3px 0; line-height: 1.3; font-size: 1.0625rem; }
	.up { margin: 1.25rem 0 -.75rem; }
	.up a { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; }
	.back { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; padding: 0 14px; border: 1px solid var(--nys-color-theme);
		border-radius: var(--nys-radius-md, 4px); background: #fff; color: var(--nys-color-theme-strong); font: 600 .9375rem var(--nys-font-family-ui);
		text-decoration: none; white-space: nowrap; }
	.back:hover { background: var(--nys-color-theme-weaker); }
	/* the sizes of BetaNYC's style guide, as on SLAM's About page: title 51 px in Poppins, h2 32, h3 22, text 17/30. Headings shrink on a phone */
	h1 { font: 700 clamp(2rem, 1.5rem + 2.2vw, 3.1875rem)/1.3 var(--nys-font-family-body); margin: 1.25rem 0 .5rem; color: var(--nys-color-theme-strong); }
	.end { margin-top: 2rem; }
	/* the words of both pages */
	.text { line-height: 1.765; font-size: 1.0625rem; overflow-wrap: anywhere; }
	main a { color: var(--nys-color-link); }
	.body > :global(* > h2:first-child) { margin-top: 1rem; }
	.text :global(h2) { font: 700 clamp(1.5rem, 1.3rem + .9vw, 2rem)/1.4 var(--nys-font-family-heading); margin: 2.25rem 0 .75rem; color: var(--nys-color-theme-strong); }
	.text :global(.box > h2) { margin-top: 0; }
	.text :global(h3) { font: 700 clamp(1.2rem, 1.13rem + .3vw, 1.375rem)/1.36 var(--nys-font-family-heading); margin: 1.75rem 0 .5rem; padding-bottom: .25rem; border-bottom: 1px solid var(--nys-color-theme-weak); color: var(--nys-color-theme-strong); }
	.text :global(a) { color: var(--nys-color-link); }
	.text :global(li) { margin-bottom: .35rem; }
	.text :global(code) { font-size: .92em; }
	.text :global(dl) { margin: .5rem 0 0; }
	.text :global(dt) { font-weight: 700; margin-top: .75rem; }
	.text :global(dd) { margin: .1rem 0 0; }
	.text :global(dd > *) { margin: 0 0 .4rem; }
	.text :global(.to-top) { margin: 1rem 0 0; }
	.text :global(.to-top a) { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; }
	.text :global(.small) { font-size: .875rem; color: var(--nys-color-text-weak); }
	@media (max-width: 767px) { :global(html) { scroll-padding-top: 6.5rem; } } /* the bar has two rows there */
	@container (37.5rem <= width < 62.5rem) { .toc ul { columns: 2; column-gap: 1.5rem; } .toc li { break-inside: avoid; } }
	@container (width < 20rem) { .page :global(.box) { padding: .5rem .25rem; } } /* very big text on a phone: the words need the room */
	/* beside the text on a computer, and it stays in view */
	@container (width >= 62.5rem) {
		main, main:has(.box) { display: grid; grid-template-columns: 17rem minmax(0, 760px); column-gap: 2.5rem; align-items: start; max-width: 1104px; }
		.head { grid-column: 2; }
		.body { grid-column: 2; }
		.contents { grid-column: 1; grid-row: 1 / span 2; align-self: stretch; }
		.toc { position: sticky; top: 68px; max-height: calc(100vh - 84px); overflow-y: auto; margin-top: 1.25rem; }
		.toc a { min-height: 34px; }
		.text :global(section.box) { margin: 2rem 0; }
	}
	/* a word beside its meaning, where there is room */
	@container (width >= 37.5rem) {
		.text :global(dl) { display: grid; grid-template-columns: 10.5rem minmax(0, 1fr); gap: .6rem 1.25rem; }
		.text :global(dt), .text :global(dd) { margin: 0; }
	}
	@media print { .toc, .text :global(.to-top) { display: none; } .text :global(section.box) { padding: 0; border: 0; } }
</style>
