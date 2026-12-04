<script>
	// NYS Design System tokens (@nysds/styles 1.24.0, tokens only: no element styles, no web
	// components), bundled with the site rather than loaded from a CDN, as on the POPS site
	// (BetaNYC/pops-map code/nysds.py). License: public domain in the U.S. and CC0; the npm package
	// says MIT. Not used, by design: the Universal Navigation header and footer (for official NYS
	// sites on ny.gov only) and the State's fonts (licensed to NYS agencies only).
	import '@nysds/styles';
	import '../app.css';
	let { children } = $props();
</script>

{@render children()}
