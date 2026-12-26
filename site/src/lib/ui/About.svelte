<script>
	// The words of the About page, /about/ (routes/about/+page.svelte). Section ids are link targets, from the map's panel and
	// from outside: #issuing-command, #sources, #changed, #dates, #visits. What BetaNYC changed has its own page (#51), Changes.svelte.
	import { asset, resolve } from '$app/paths';
	import { fmt, missingMonths } from '../labels.js';

	/** @type {{ meta: any }} */
	let { meta } = $props();
	const src = (id) => `https://data.cityofnewyork.us/d/${id}`;
	const day = (ts) => (ts ? new Date(ts * 1000).toISOString().slice(0, 10) : 'unknown');
	const CHANGES = resolve('/about/changes/');
	let b = $derived(meta.boundaries);
	let r = $derived(meta.routes);
	let cx = $derived(meta.context);
	let sh = $derived(meta.station_houses);
	const dataFile = (path) => asset(`/data/${path}`);
</script>

<div class="about">
		<h2 id="reading">How to read the map</h2>
		<ul>
			<li><strong>Zoomed out</strong>, the map adds up nearby summonses in a grid of circles.</li>
			<li><strong>Zoomed in</strong>, it draws one chip per summons, piled at its point and colored by vehicle type. A pile stops at
				12 chips with the total written above; past 12, the chips show the point's mix of vehicle types in proportion.</li>
			<li><strong>In 3D</strong> (press <strong>3D</strong> or tilt the map), each pile stands up as a column you can turn and look
				across. Its height is its number of summonses, with no cap, scaled so the tallest column in view stays readable; the total
				is on top. Press <strong>3D</strong> again to lay them flat.</li>
			<li><strong>Too many to draw?</strong> When a view holds too many summonses to pile up, the map shows the grid and asks you to
				zoom in or pick fewer months.</li>
			<li><strong>To narrow it down</strong>, click a vehicle type, code, year or month in the totals to show only that. Click it again
				to go back.</li>
		</ul>

		<h2 id="glossary">Glossary</h2>

		<h3 id="places">Summonses and places</h3>
		<dl>
			<dt id="summons">Summons</dt>
			<dd>A moving-violation summons (NYPD calls it a B summons). It is an enforcement record, not a record of a crash, an injury or
				a danger.</dd>
			<dt id="point">Point</dt>
			<dd>The one place NYPD gives each summons: the block or corner where it was issued, not the exact spot. Where on it
				the stop happened is not in the data. Many summonses on the
				same block share one point. NYPD's notes call it the midblock of the street segment, but most points sit on a street corner:
				checked against NYC Planning's LION street map (release 26D) on 2026-12-06, 85% of bike-type summonses from 2018 to 2026 are
				within 25 feet of a corner and 7% near the middle of a block.</dd>
			<dt id="issuing-command">Issuing command</dt>
			<dd>The NYPD command that wrote the summons, from NYPD's <code>rpt_owning_cmd</code> field. NYPD says the 400s are Highway
				Units. It can differ from the police precinct the point is in.</dd>
			<dt id="precinct">Police precinct</dt>
			<dd>The precinct the point falls in, by NYC Planning's precinct lines. It is not the command that wrote the summons.</dd>
			<dt id="neighborhood">Neighborhood (NTA)</dt>
			<dd>One of NYC Planning's Neighborhood Tabulation Areas, always shown with its borough.</dd>
			<dt id="no-location">No location</dt>
			<dd>{fmt(meta.rows - meta.mapped)} of {fmt(meta.rows)} summonses have no usable location. They are counted but not mapped.</dd>
		</dl>

		<h3 id="vehicles">Vehicle types</h3>
		<p>NYPD's data dictionary lists ATV, BIKE, CAR/SUV, MOTORCYCLE, OTHER and TRUCK/BUS. It does not define EBIKE, ESCOOTER, MOPED or
			DBIKE. The plain names here are BetaNYC's reading of the codes.</p>
		<dl>
			<dt>Bicycle (BIKE)</dt>
			<dd>Blue on the map.</dd>
			<dt>E-bike (EBIKE)</dt>
			<dd>Orange. The data has none before 2022.</dd>
			<dt>E-scooter (ESCOOTER)</dt>
			<dd>Hot pink. The data has none before 2022, except one in 2019.</dd>
			<dt>Moped (MOPED)</dt>
			<dd>Light cyan with dark dots. The data has none before 2025.</dd>
			<dt>DBIKE</dt>
			<dd>Black. NYPD does not say what it means, so it is shown as the code alone. The data has none before 2025.</dd>
		</dl>
		<p>Each color has a dark edge, and the colors were chosen to stay apart for people with red-green color blindness too. No summons is
			red: red is kept for cyclist deaths and ghost bikes.</p>

		<h3 id="codes">Violation codes</h3>
		<p>Codes are shown as NYPD publishes them, with their law. NYPD publishes no description for each code.</p>
		<dl>
			<dt>VTL</dt>
			<dd>The New York State Vehicle and Traffic Law.</dd>
			<dt>NYC Traffic Rules</dt>
			<dd>The New York City Traffic Rules. NYPD labels them NYC through 2024 and NYCTRR from 2024 on; BikeStat counts both together.</dd>
			<dt>TBTA</dt>
			<dd>NYPD does not describe it, so it is shown as the code.</dd>
		</dl>

		{#if cx || sh}
			<h3 id="layer-words">Extra layers</h3>
			<dl>
				{#if cx}
					<dt>Cyclist death</dt>
					<dd>A crash in which NYPD recorded at least one cyclist killed (<code>number_of_cyclist_killed</code> above 0).</dd>
					<dt>Ghost bike</dt>
					<dd>A memorial to a person killed while cycling, as mapped by OpenStreetMap's volunteers.</dd>
					<dt>Linked, possible match</dt>
					<dd>A ghost bike and a crash that may be about the same person, by date and place. It is never proven:
						<a href={`${CHANGES}#matching`} data-sveltekit-reload>how BetaNYC links them</a>.</dd>
				{/if}
				{#if sh}
					<dt>Station house</dt>
					<dd>The building of an NYPD precinct, a small blue shield on the map. The map has {fmt(sh.placed)}.</dd>
				{/if}
			</dl>
		{/if}

		{#if cx}
			<h2 id="deaths">Cyclist deaths and ghost bikes</h2>
			<p>One layer you can switch on under "Context layer", to compare by eye with the summonses and the bike routes. BikeStat computes no correlation
				between them. A summons is an enforcement record; a crash record is not a summons; neither one alone explains the other.</p>
			<p><strong>It ignores every filter.</strong> It always shows every crash with a location from 2012 on and every ghost bike, whatever
				dates, vehicle types, codes and areas are set. Picking an area still moves the map there.</p>
			<p><strong>Cyclist deaths:</strong> {fmt(cx.cyclist_deaths.crashes)} crashes, {cx.cyclist_deaths.min_date} to
				{cx.cyclist_deaths.max_date}, with {fmt(cx.cyclist_deaths.cyclists_killed)} cyclists killed.
				{fmt(cx.cyclist_deaths.not_mapped)} of these crashes have no location in NYPD's data, so they are counted here but not mapped.</p>
			<ul>
				<li>Who counts as a cyclist: NYPD's documentation for this dataset (its description and the attached data dictionary,
					MVCollisionsDataDictionary_20190813_ERD.xlsx) describes the column only as "Number of cyclists killed". It does not say
					whether people riding e-bikes, e-scooters or mopeds are counted as cyclists, as motorists ("vehicle occupants") or
					otherwise. Its vehicle types do list "ebike" and "escooter". BikeStat does not guess.</li>
				<li>Other totals: NYPD's dataset page says the data "is preliminary and subject to change when the MV-104AN forms are amended",
					and for "the most accurate, up to date statistics on traffic fatalities" points to NYPD's
					<a href="https://www1.nyc.gov/site/nypd/stats/traffic-data/traffic-data-collision.page">Motor Vehicle Collisions page</a> and
					<a href="http://www.nycvzv.info/">Vision Zero View</a>. So these counts can differ from those published totals. BikeStat
					does not change them to match.</li>
			</ul>
			<p><strong>Ghost bikes:</strong> {fmt(cx.ghost_bikes.ghost_bikes)} points in OpenStreetMap tagged <code>memorial=ghost_bike</code>
				inside the City of New York. OpenStreetMap has only the ones volunteers have added, so this is not a complete list. A ghost bike
				that was taken away may still be mapped, and its card says so when OpenStreetMap marks it removed. The file BikeStat publishes,
				<a href={dataFile('context/ghost_bikes.geojson')}>ghost_bikes.geojson</a>, is a derived database under the ODbL, not under
				BikeStat's code license (<a href={dataFile('context/ghost_bikes.LICENSE.txt')}>license notice</a>).</p>
		{/if}

		{#if sh}
			<h2 id="stations">NYPD station houses</h2>
			<p>A layer you can switch on under "Station houses". It ignores every filter. NYPD gives each summons a point for its block or corner, not the exact spot,
				so a pile of summonses on a station house's block may show where summonses were written up rather than where riders were
				stopped. The data does not say which. BikeStat shows the houses to compare by eye and computes no numbers from them.</p>
		{/if}

		<h2 id="sources">Sources</h2>
		<p id="changed">This is BetaNYC's copy, not the official record. BetaNYC modified the data:
			<a href={CHANGES} data-sveltekit-reload>see what BetaNYC changed</a>.</p>
		<ul>
			<li><a href={src('57p3-pdcj')}>Moving Violation B Summons (Year to Date)</a> (57p3-pdcj), NYPD, on NYC Open Data.
				Updated quarterly; last updated {day(meta.summons_sources['57p3-pdcj']?.rowsUpdatedAt)}.</li>
			{#if meta.summons_sources['bme5-7ty4']}
				<li><a href={src('bme5-7ty4')}>Moving Violation B Summons (Historic)</a> (bme5-7ty4), NYPD, on NYC Open Data.
					Last updated {day(meta.summons_sources['bme5-7ty4'].rowsUpdatedAt)}.</li>
			{/if}
			<li><a href={src('mzxg-pwib')}>New York City Bike Routes</a> (mzxg-pwib), NYC Department of Transportation, on NYC
				Open Data. Updated annually; last updated {day(r.rowsUpdatedAt)}.</li>
			<li>District lines from the NYC Department of City Planning, release {b.release}, on NYC Open Data:
				{#each Object.entries(b.datasets) as [k, id], i}{i ? ', ' : ''}<a href={src(id)}>{k.replace('_', ' ')}</a> ({id}){/each}.</li>
			{#each Object.entries(meta.kept_years ?? {}) as [year, updated] (year)}
				<li>{year}: NYPD's files do not have this year now, or have far fewer summonses for it than before. BikeStat uses its
					last copy of that year, from NYPD's file of {day(updated)}.</li>
			{/each}
			{#if cx}
				<li><a href={src('h9gi-nx95')}>Motor Vehicle Collisions - Crashes</a> (h9gi-nx95), NYPD, on NYC Open Data, for the cyclist
					deaths. Updated daily; last updated {day(cx.cyclist_deaths.rowsUpdatedAt)}. Terms: NYC Open Data's terms of use; the
					dataset states no license of its own.</li>
				<li>Ghost bikes: <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>, under the
					<a href={cx.ghost_bikes.license_url}>Open Database License (ODbL)</a>, read through the public Overpass API.
					Updated quarterly; OpenStreetMap data as of {cx.ghost_bikes.osm_base?.slice(0, 10) ?? 'unknown'}.</li>
			{/if}
			{#if sh}
				<li>NYPD station houses: the addresses on <a href={sh.source_url}>NYPD's Precincts page</a> (nyc.gov), read {sh.checked},
					all 77 precincts and the Central Park Precinct. BetaNYC geocoded them with NYC Planning's Property Address Directory
					(PAD, release {sh.pad_version}). Read again once a quarter.</li>
			{/if}
			<li>Street map: NYC Office of Technology and Innovation (NYC OTI) basemap, powered by Esri, drawn lighter and without
				transit icons so the summonses and bike routes stand out; OpenFreeMap (OpenStreetMap data) if it does not load.</li>
		</ul>

		<h2 id="dates">How current the data is</h2>
		<ul>
			<li>Summonses: {meta.min_date} to {meta.max_date}.{meta.gaps?.length ? ` NYPD's files have nothing for ${missingMonths(meta)}.` : ''} The build checks NYC Open Data every week.</li>
			{#if cx}
				<li>Context layer, cyclist deaths: crashes {cx.cyclist_deaths.min_date} to {cx.cyclist_deaths.max_date}, checked every week.</li>
				<li>Context layer, ghost bikes: OpenStreetMap data as of {cx.ghost_bikes.osm_base?.slice(0, 10) ?? 'unknown'}, downloaded once a quarter.</li>
			{/if}
			{#if sh}
				<li>NYPD station houses: NYPD's page read {sh.checked}, read again once a quarter.{#if sh.fallback} The last refresh did not work, so this is the copy from {sh.checked}.{/if}</li>
			{/if}
			<li>Bike routes: last updated {day(r.rowsUpdatedAt)}. District lines: NYC Planning release {b.release}.</li>
		</ul>

		<h2 id="visits">What we count about visits</h2>
		<p>BikeStat counts visits with <a href="https://www.goatcounter.com">GoatCounter</a>, an open-source visit counter that uses
			no cookies. For each page you open, your browser sends GoatCounter the page's address (without anything after a ? or #), the
			page title, the site you came from, your screen width, and your browser's name and version. GoatCounter works out your
			country from your IP address. It keeps only totals by hour and by day, and does not store your IP address. To tell a
			new visit from a repeat one, it holds your IP address and browser in memory for up to 8 hours. The map's view and filters
			live in the part of the address after the #, so they are never sent.
			<a href="https://www.goatcounter.com/help/privacy">GoatCounter's privacy notes</a> ·
			<a href="https://beta.nyc/privacy-policy">BetaNYC's privacy policy</a>.</p>

		<h2 id="ai">How we used AI tools</h2>
		<p>We are telling you this under <a href="https://beta.nyc/about/ai-policy">BetaNYC's AI policy</a>.</p>
		<p>BetaNYC staff built BikeStat with the help of Claude, an AI coding assistant made by Anthropic. BetaNYC staff set the
			goals, chose the data and the design, and decided what to publish. The AI tool read the City's dataset schemas, drafted
			the code, tests and documentation (including this page), and checked the site in a headless browser. Changes were checked
			by automated tests. As of December 4, 2026, BetaNYC staff have not yet reviewed the published site, as BetaNYC's AI
			policy asks for anything AI helped make.</p>

		<h2 id="inspiration">Inspiration</h2>
		<p>BikeStat was prompted by a <a href="https://x.com/sharpie_eraser/status/2128869449331826940">post on X by Tom Flaschen
			(@sharpie_eraser)</a> on December 4, 2026, about NYPD's enforcement of the e-bike speed limit under NYC Traffic Rule 4-06(b)(1).</p>

		<h2 id="code">Code and licenses</h2>
		<p>Source code: <a href="https://github.com/BetaNYC/bikestat">github.com/BetaNYC/bikestat</a>.
			Code: MIT License, Copyright (c) 2026 BetaNYC, a project of the Fund for the City of New York.
			Text and other content BetaNYC made for this site: <a href="https://creativecommons.org/licenses/by-sa/4.0/">Creative Commons
			Attribution-ShareAlike 4.0 (CC BY-SA 4.0)</a>, BetaNYC, a project of the Fund for the City of New York. The data stays under
			its publishers' terms (see <a href="#sources">Sources</a>).</p>
</div>
