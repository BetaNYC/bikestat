<script>
	// The words of the About page, /about/ (routes/about/+page.svelte, which has the summons dates at the top). Section ids are link
	// targets, from the map's panel and from outside: #issuing-command, #sources, #changed, #dates (now Sources), #visits.
	// What BetaNYC changed has its own page (#51), Changes.svelte. Each thing is said in full once; other places link to it.
	import { asset, resolve } from '$app/paths';
	import { longDate } from '../context.js';
	import { fmt } from '../labels.js';

	/** @type {{ meta: any }} */
	let { meta } = $props();
	const src = (id) => `https://data.cityofnewyork.us/d/${id}`;
	const day = (ts) => (ts ? longDate(new Date(ts * 1000).toISOString().slice(0, 10)) : 'unknown');
	const CHANGES = resolve('/about/changes/');
	let b = $derived(meta.boundaries);
	let r = $derived(meta.routes);
	let cx = $derived(meta.context);
	let sh = $derived(meta.station_houses);
	const dataFile = (path) => asset(`/data/${path}`);
</script>

{#snippet up()}<p class="to-top"><a href="#contents"><span aria-hidden="true">↑</span> Back to “On this page”</a></p>{/snippet}

<div class="about">
		<section class="box">
			<h2 id="reading">How to read the map</h2>
			<ul>
				<li><strong>Zoomed out</strong>, the map adds up nearby summonses and shows them as a grid of circles.</li>
				<li><strong>Zoomed in</strong>, each summons is one chip, colored by vehicle type and piled at its <a href="#point">point</a>. A pile
					stops at 12 chips, with the total written above. Past 12, the chips show the point's mix of vehicle types in proportion.</li>
				<li><strong>In 3D</strong>, each pile stands up as a column you can turn and look across. Press <strong>3D</strong> or tilt the map.
					A column's height is its number of summonses, with no cap, scaled so the tallest one in view stays readable. The total is on
					top. Press <strong>3D</strong> again to lay them flat.</li>
				<li><strong>Too many to draw?</strong> The map goes back to the grid and asks you to zoom in or pick fewer months.</li>
				<li><strong>To narrow it down</strong>, click a vehicle type, code, year or month in the totals. The map shows only that. Click it
					again to go back.</li>
			</ul>
			{@render up()}
		</section>

		<section class="box">
			<h2 id="glossary">Glossary</h2>

			<h3 id="places">Summonses and places</h3>
			<dl>
				<dt id="summons">Summons</dt>
				<dd>A moving-violation summons. NYPD calls it a B summons.</dd>
				<dt id="point">Point</dt>
				<dd>
					<p>The one place NYPD gives each summons: the block or corner where it was issued, not the exact spot. Where on it the stop
						happened is not in the data. Many summonses on the same block share one point.</p>
					<p>NYPD's notes call it the midblock of the street segment, but most points sit on a street corner. Checked on December 6,
						2026, against NYC Planning's LION street map (release 26D): of the bike-type summonses from 2018 to 2026, 85% are within 25
						feet of a corner and 7% are near the middle of a block.</p>
				</dd>
				<dt id="issuing-command">Issuing command</dt>
				<dd>The NYPD command that wrote the summons, from NYPD's <code>rpt_owning_cmd</code> field. It can differ from the police
					precinct the point is in. NYPD says the 400s are Highway Units.</dd>
				<dt id="precinct">Police precinct</dt>
				<dd>The precinct the point is in, by NYC Planning's precinct lines.</dd>
				<dt id="neighborhood">Neighborhood (NTA)</dt>
				<dd>One of NYC Planning's Neighborhood Tabulation Areas, always shown with its borough.</dd>
				<dt id="no-location">No location</dt>
				<dd>{fmt(meta.rows - meta.mapped)} of {fmt(meta.rows)} summonses have no usable location. They are counted but not mapped.</dd>
			</dl>

			<h3 id="vehicles">Vehicle types</h3>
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
			<ul>
				<li><strong>The names:</strong> NYPD's data dictionary lists ATV, BIKE, CAR/SUV, MOTORCYCLE, OTHER and TRUCK/BUS. It does not define
					EBIKE, ESCOOTER, MOPED or DBIKE. The plain names here are BetaNYC's reading of the codes.</li>
				<li><strong>The colors:</strong> each has a dark edge. They were chosen to stay apart for people with red-green color blindness
					too. No summons is red: red is kept for cyclist deaths and ghost bikes.</li>
			</ul>

			<h3 id="codes">Violation codes</h3>
			<p>Codes are shown as NYPD publishes them, with their law. NYPD publishes no description for each code.</p>
			<dl>
				<dt>VTL</dt>
				<dd>The New York State Vehicle and Traffic Law.</dd>
				<dt>NYC Traffic Rules</dt>
				<dd>The New York City Traffic Rules. NYPD labels them NYC through 2024 and NYCTRR from 2024 on. BikeStat counts both together.</dd>
				<dt>TBTA</dt>
				<dd>NYPD does not describe it, so it is shown as the code.</dd>
			</dl>

			{#if cx || sh}
				<h3 id="layer-words">Extra layers</h3>
				<p>You can switch these on and off in the map options. {#if sh}The station houses are on at the start. {/if}<strong>They ignore every filter.</strong> They show everything that has a location,
					whatever dates, vehicle types, codes and areas you set. Picking an area still moves the map there.</p>
				<dl>
					{#if cx}
						<dt>Cyclist death</dt>
						<dd>A crash in which NYPD recorded at least one cyclist killed (<code>number_of_cyclist_killed</code> above 0).</dd>
						<dt>Ghost bike</dt>
						<dd>A memorial to a person killed while cycling.</dd>
						<dt>Linked, possible match</dt>
						<dd>A ghost bike and a crash that may be about the same person, by date and place. It is never proven:
							<a href={`${CHANGES}#matching`} data-sveltekit-reload>how BetaNYC links them</a>.</dd>
					{/if}
					{#if sh}
						<dt>Station house</dt>
						<dd>The building of an NYPD precinct.</dd>
					{/if}
				</dl>
			{/if}
			{@render up()}
		</section>

		{#if cx}
			<section class="box">
				<h2 id="deaths">Cyclist deaths and ghost bikes</h2>
				<p>This is the "Context layer", one of the <a href="#layer-words">extra layers</a>. Use it to compare by eye with the summonses and the
					bike routes. BikeStat computes no correlation between them. A crash record is not a summons, and neither one alone explains
					the other.</p>

				<h3 id="death-counts">Cyclist deaths</h3>
				<p>The data has {fmt(cx.cyclist_deaths.crashes)} crashes, from {longDate(cx.cyclist_deaths.min_date)} to
					{longDate(cx.cyclist_deaths.max_date)}, with {fmt(cx.cyclist_deaths.cyclists_killed)} cyclists killed.
					{fmt(cx.cyclist_deaths.not_mapped)} of these crashes have no location in NYPD's data. They are counted here but not mapped.</p>
				<p>These counts can differ from the totals NYPD publishes. BikeStat does not change them to match.</p>
				<ul>
					<li>NYPD's dataset page says the data "is preliminary and subject to change when the MV-104AN forms are amended".</li>
					<li>For "the most accurate, up to date statistics on traffic fatalities", it points to NYPD's
						<a href="https://www1.nyc.gov/site/nypd/stats/traffic-data/traffic-data-collision.page">Motor Vehicle Collisions page</a> and
						<a href="http://www.nycvzv.info/">Vision Zero View</a>.</li>
				</ul>

				<h3 id="who-counts">Who counts as a cyclist</h3>
				<p>NYPD's documentation for this dataset does not say whether people riding e-bikes, e-scooters or mopeds are counted as cyclists,
					as motorists ("vehicle occupants") or otherwise. BikeStat does not guess. What the documentation does say:</p>
				<ul>
					<li>It describes the column only as "Number of cyclists killed".</li>
					<li>Its vehicle types list "ebike" and "escooter".</li>
				</ul>
				<p>The documentation is the dataset's description and the data dictionary attached to it,
					MVCollisionsDataDictionary_20190813_ERD.xlsx.</p>

				<h3 id="ghost-counts">Ghost bikes</h3>
				<p>The map has {fmt(cx.ghost_bikes.ghost_bikes)} points that OpenStreetMap tags <code>memorial=ghost_bike</code> inside the City of New
					York. This is not a complete list: OpenStreetMap has only the ones its volunteers have added.</p>
				<p>A ghost bike that was taken away may still be mapped. Its card says so when OpenStreetMap marks it removed.</p>
				{@render up()}
			</section>
		{/if}

		{#if sh}
			<section class="box">
				<h2 id="stations">NYPD station houses</h2>
				<p>This is the "Station houses" switch, one of the <a href="#layer-words">extra layers</a>. Each house is a small blue shield. The map has
					{fmt(sh.placed)}.</p>
				<p>A summons is mapped at its block or corner (see <a href="#point">Point</a>). So a pile on a station house's block may show where
					summonses were written up rather than where riders were stopped. The data does not say which.</p>
				<p>BikeStat shows the houses to compare by eye. It computes no numbers from them.</p>
				{@render up()}
			</section>
		{/if}

		<section class="box">
			<h2 id="sources"><span id="dates">Sources</span></h2>
			<p id="changed">This is BetaNYC's copy, not the official record. BetaNYC modified the data:
				<a href={CHANGES} data-sveltekit-reload>see what BetaNYC changed</a>.</p>
			<dl class="sources">
				<dt>Summonses</dt>
				<dd>
					<p>NYPD, on NYC Open Data. BikeStat checks for new data every week.</p>
					<ul>
						<li><a href={src('57p3-pdcj')}>Moving Violation B Summons (Year to Date)</a> (57p3-pdcj). NYPD updates it quarterly. Last updated
							{day(meta.summons_sources['57p3-pdcj']?.rowsUpdatedAt)}.</li>
						{#if meta.summons_sources['bme5-7ty4']}
							<li><a href={src('bme5-7ty4')}>Moving Violation B Summons (Historic)</a> (bme5-7ty4). Last updated
								{day(meta.summons_sources['bme5-7ty4'].rowsUpdatedAt)}.</li>
						{/if}
						{#each Object.entries(meta.kept_years ?? {}) as [year, updated] (year)}
							<li>{year}: NYPD's files do not have this year now, or have far fewer summonses for it than before. BikeStat uses its
								last copy of that year, from NYPD's file of {day(updated)}.</li>
						{/each}
					</ul>
				</dd>
				<dt>Bike routes</dt>
				<dd><a href={src('mzxg-pwib')}>New York City Bike Routes</a> (mzxg-pwib), NYC Department of Transportation, on NYC Open Data.
					Updated annually. Last updated {day(r.rowsUpdatedAt)}. Checked every week.</dd>
				<dt>District lines</dt>
				<dd>NYC Department of City Planning, on NYC Open Data, release {b.release}:
					{#each Object.entries(b.datasets) as [k, id], i}{i ? ', ' : ''}<a href={src(id)}>{k.replace('_', ' ')}</a> ({id}){/each}.
					BetaNYC moves to a new release by hand, not every week.</dd>
				{#if cx}
					<dt>Cyclist deaths</dt>
					<dd>
						<p><a href={src('h9gi-nx95')}>Motor Vehicle Collisions - Crashes</a> (h9gi-nx95), NYPD, on NYC Open Data. Updated daily. Last
							updated {day(cx.cyclist_deaths.rowsUpdatedAt)}. Checked every week.</p>
						<p>Terms: NYC Open Data's terms of use. The dataset states no license of its own.</p>
					</dd>
					<dt>Ghost bikes</dt>
					<dd>
						<p><a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>, under the
							<a href={cx.ghost_bikes.license_url}>Open Database License (ODbL)</a>. Read through the public Overpass API once a quarter.
							OpenStreetMap data as of {longDate(cx.ghost_bikes.osm_base?.slice(0, 10) ?? 'unknown')}.</p>
						<p>The file BikeStat publishes, <a href={dataFile('context/ghost_bikes.geojson')}>ghost_bikes.geojson</a>, is a derived database
							under the ODbL, not under BikeStat's code license (<a href={dataFile('context/ghost_bikes.LICENSE.txt')}>license
							notice</a>).</p>
					</dd>
				{/if}
				{#if sh}
					<dt>Station houses</dt>
					<dd>
						<p>The addresses on <a href={sh.source_url}>NYPD's Precincts page</a> (nyc.gov): all 77 numbered precincts and the Central Park
							Precinct. Read {longDate(sh.checked)}, and read again once a quarter.{#if sh.fallback}{' '}The last refresh did not work, so this
							is the older copy.{/if}</p>
						<p>BetaNYC geocoded them (found their place on the map) with NYC Planning's Property Address Directory (PAD, release
							{sh.pad_version}).</p>
					</dd>
				{/if}
				<dt>Street map</dt>
				<dd>
					<p>NYC Office of Technology and Innovation (NYC OTI) basemap, powered by Esri. BikeStat draws it lighter and without transit
						icons, so the summonses and bike routes stand out.</p>
					<p>If it does not load: OpenFreeMap (OpenStreetMap data).</p>
				</dd>
			</dl>
			{@render up()}
		</section>

		<section class="box">
			<h2 id="visits">What we count about visits</h2>
			<p>BikeStat counts visits with <a href="https://www.goatcounter.com">GoatCounter</a>, an open-source visit counter that uses no
				cookies.</p>
			<p>For each page you open, your browser sends GoatCounter:</p>
			<ul>
				<li>the page's address, without anything after a ? or #;</li>
				<li>the page title;</li>
				<li>the site you came from: only its name, not the page. If you came from another BikeStat page, it sends that page's address,
					also without anything after a ? or #;</li>
				<li>your screen width;</li>
				<li>your browser's name and version;</li>
				<li>a mark, if your browser says a program is running it and not a person;</li>
				<li>a random number, new each time, so the request is never answered from a saved copy.</li>
			</ul>
			<p>The map's view and filters are in the part of the address after the #, so they are never sent.</p>
			<p>What GoatCounter does with it:</p>
			<ul>
				<li>It works out your country from your IP address. It does not store your IP address.</li>
				<li>To tell a new visit from a repeat one, it holds your IP address and browser in memory for up to 8 hours.</li>
				<li>It keeps only totals, by hour and by day.</li>
			</ul>
			<p>On the map page, your browser also asks for the City's street map from Esri's map server (tiles.arcgis.com), or for
				OpenFreeMap's (tiles.openfreemap.org) if that fails. Like any website, those servers see your IP address, and they can tell
				roughly which area is on your screen.</p>
			<p>BikeStat's own pages, data and fonts come from GitHub Pages, so GitHub sees your IP address too.</p>
			<p>Read more: <a href="https://www.goatcounter.com/help/privacy">GoatCounter's privacy notes</a> and
				<a href="https://beta.nyc/privacy-policy">BetaNYC's privacy policy</a>.</p>
			{@render up()}
		</section>

		<section class="box">
			<h2 id="ai">How we used AI tools</h2>
			<p>We are telling you this under <a href="https://beta.nyc/about/ai-policy">BetaNYC's AI policy</a>.</p>
			<p>BetaNYC staff built BikeStat with the help of Claude, an AI coding assistant made by Anthropic.</p>
			<ul>
				<li><strong>BetaNYC staff</strong> set the goals, chose the data and the design, and decided what to publish.</li>
				<li><strong>The AI tool</strong> read the City's dataset schemas (their lists of columns), drafted the code, tests and documentation
					(including this page), and checked the site in a headless browser (one with no window).</li>
			</ul>
			<p>Changes were checked by automated tests. BetaNYC staff tested this version of BikeStat (2.0) before it was published, and
				finished on December 26, 2026.</p>
			{@render up()}
		</section>

		<section class="box">
			<h2 id="inspiration">Inspiration</h2>
			<p>BikeStat was prompted by a <a href="https://x.com/sharpie_eraser/status/2128869449331826940">post on X by Tom Flaschen
				(@sharpie_eraser)</a> on December 4, 2026. It was about NYPD's enforcement of the e-bike speed limit under NYC Traffic Rule
				4-06(b)(1).</p>
			{@render up()}
		</section>

		<section class="box">
			<h2 id="code">Code and licenses</h2>
			<ul>
				<li><strong>Source code:</strong> <a href="https://github.com/BetaNYC/bikestat">github.com/BetaNYC/bikestat</a>.</li>
				<li><strong>Code license:</strong> MIT License, Copyright (c) 2026 BetaNYC, a project of the Fund for the City of New York.</li>
				<li><strong>Text and other content BetaNYC made for this site:</strong>
					<a href="https://creativecommons.org/licenses/by-sa/4.0/">Creative Commons Attribution-ShareAlike 4.0 (CC BY-SA 4.0)</a>, BetaNYC,
					a project of the Fund for the City of New York.</li>
				<li><strong>Fonts:</strong> <a href="https://github.com/itfoundry/Poppins">Poppins</a>
					(<a href={asset('/fonts/OFL-Poppins.txt')}>SIL Open Font License</a>) and
					<a href="https://github.com/googlefonts/roboto-classic">Roboto</a> (<a href={asset('/fonts/OFL-Roboto.txt')}>SIL Open Font
					License</a>). They load from BikeStat itself.</li>
				<li><strong>The data</strong> stays under its publishers' terms (see <a href="#sources">Sources</a>).</li>
			</ul>
			{@render up()}
		</section>
</div>
