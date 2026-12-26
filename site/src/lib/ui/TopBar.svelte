<script>
	// The blue bar on top of both pages, the same as on BetaNYC's other maps (#49): the site's name, and its pages as tabs.
	import { asset, resolve } from '$app/paths';
	/** @type {{ page: 'map' | 'about' | 'under', map?: string, onabout?: () => void }} map: where the Map tab goes. onabout: About was pressed. 'under': a page under About */
	let { page, map = resolve('/'), onabout } = $props();
	const at = (k) => (page === k ? 'page' : page === 'under' && k === 'about' ? 'true' : undefined);
	/** The tab of the page you are on does nothing: following it would open the map without its filters. */
	const stay = (e, k) => { if (page === k) e.preventDefault(); };
</script>

<!-- both links load the page fresh (data-sveltekit-reload): the map page sets itself up once, on load -->
<header class="top">
	<div class="row">
		<a class="brand" href="https://beta.nyc" aria-label="BetaNYC"><img src={asset('/img/betanyc-logo.svg')} alt="BetaNYC" width="77" height="26" /></a>
		{#if page === 'map'}<h1>BikeStat</h1>{:else}<p>BikeStat</p>{/if}
	</div>
	<nav aria-label="Pages">
		<a href={map} aria-current={at('map')} data-sveltekit-reload onclick={(e) => stay(e, 'map')}>Map</a>
		<a href={resolve('/about/')} aria-current={at('about')} data-sveltekit-reload onclick={(e) => { stay(e, 'about'); onabout?.(); }}>About</a>
	</nav>
</header>

<style>
	.top { flex: none; display: flex; align-items: center; padding-right: 6px; background: var(--nys-color-theme); color: #fff; box-shadow: 0 1px 5px rgba(0, 0, 0, .27); z-index: 7; }
	.row { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; min-height: 52px; padding: 0 14px; }
	.brand { display: flex; align-items: center; min-height: 44px; }
	.brand img { display: block; width: auto; height: 26px; filter: brightness(0) invert(1); }
	h1, p { margin: 0; padding-left: 12px; border-left: 1px solid var(--nys-color-theme-weak); font: 700 1.25rem/1.25 var(--nys-font-family-heading); }
	nav { display: flex; }
	nav a { display: flex; align-items: center; min-height: 52px; padding: 0 9px; border: solid transparent; border-width: 3px 0; color: #fff; font-size: .9375rem; text-decoration: none; white-space: nowrap; }
	nav a:hover { text-decoration: underline; }
	nav a[aria-current] { font-weight: 700; border-bottom-color: #fff; }
	a:focus-visible { outline-color: #fff; outline-offset: -3px; }
	/* two rows on a phone */
	@media (max-width: 767px) {
		.top { display: block; padding: 0 var(--r) 0 0; }
		.row { min-height: 42px; padding: 0 12px; }
		.brand { min-height: 42px; }
		.brand img { height: 22px; }
		h1, p { font-size: 1.125rem; }
		nav { padding: 0 4px; }
		nav a { min-height: 44px; padding: 0 8px; border-top: 0; font-size: .875rem; }
	}
</style>
