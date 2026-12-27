<script>
	// "About the data" as its own page (Noel, 2026-12-04), with its contents and a glossary (#51).
	import { resolve } from '$app/paths';
	import { longDate } from '#lib/context.js';
	import { missingMonths } from '#lib/labels.js';
	import About from '#lib/ui/About.svelte';
	import AboutShell from '#lib/ui/AboutShell.svelte';
	const TOC = [['reading', 'How to read the map'], ['glossary', 'Glossary'], ['deaths', 'Cyclist deaths and ghost bikes'], ['stations', 'NYPD station houses'],
		['sources', 'Sources'], [resolve('/about/changes/'), 'What BetaNYC changed (its own page)'],
		['visits', 'What we count about visits'], ['ai', 'How we used AI tools'], ['inspiration', 'Inspiration'], ['code', 'Code and licenses']];
</script>

<AboutShell title="About BikeStat" toc={TOC}>
	{#snippet intro(meta)}
		<!-- the one place with the summons dates; the space holds the line until they load -->
		<p class="summons-dates">{#if meta}Summonses from {longDate(meta.min_date)} to {longDate(meta.max_date)}.{#if meta.gaps?.length}{' '}NYPD's files have nothing for
			{missingMonths(meta)}.{/if}{:else}&nbsp;{/if}</p>
		<p>BikeStat maps the moving-violation summonses that the New York City Police Department (NYPD) issued to bicycles, e-bikes,
			e-scooters and mopeds, over the City's bike route network. It is a BetaNYC prototype.</p>
		<p><strong>A summons is an enforcement record.</strong> It shows where and when a summons was written. It is not a record of a
			crash, an injury or a danger. A count of summonses says as much about where enforcement happens as about what people do.</p>
	{/snippet}
	{#snippet children(meta)}<About {meta} />{/snippet}
</AboutShell>
