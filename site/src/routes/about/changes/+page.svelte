<script>
	// What BetaNYC changed in the data: its own page under About (Noel, 2026-12-26, #51).
	import AboutShell from '#lib/ui/AboutShell.svelte';
	import Changes from '#lib/ui/Changes.svelte';
	const TOC = [['summonses', 'Summonses'], ['deaths', 'Cyclist deaths'], ['ghost-bikes', 'Ghost bikes'], ['matching', 'Linking ghost bikes to crashes'],
		['stations', 'NYPD station houses'], ['lines', 'Bike routes and district lines']];
</script>

<AboutShell title="What BetaNYC changed" page="under" toc={TOC}>
	{#snippet intro()}
		<p>This is BetaNYC's copy, not the official record. BetaNYC modified the data. Here is what we changed, by dataset.</p>
	{/snippet}
	{#snippet children(meta)}<Changes {meta} />{/snippet}
</AboutShell>
