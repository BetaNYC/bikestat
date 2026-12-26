<script>
	// About this map: what it shows, where the data comes from, what BetaNYC changed. Shown on its
	// own page, /about/ (routes/about/+page.svelte); it was a dialog until Noel asked for a page
	// (2026-12-04). Section ids are link targets from the map's panel: #issuing-command, #sources.
	import { asset } from '$app/paths';
	import { fmt, missingMonths } from '../labels.js';

	/** @type {{ meta: any }} */
	let { meta } = $props();
	const src = (id) => `https://data.cityofnewyork.us/d/${id}`;
	const day = (ts) => (ts ? new Date(ts * 1000).toISOString().slice(0, 10) : 'unknown');
	let b = $derived(meta.boundaries);
	let r = $derived(meta.routes);
	let cx = $derived(meta.context);
	let sh = $derived(meta.station_houses);
	const dataFile = (path) => asset(`/data/${path}`);
</script>

<div class="about">
		<p>BikeStat maps the moving-violation summonses (B summonses) that the New York City Police Department (NYPD) issued
			to bicycles, e-bikes, e-scooters and mopeds, over the City's bike route network. It is a BetaNYC prototype.</p>
		<p><strong>A summons is an enforcement record.</strong> It shows where and when a summons was written. It is not a
			record of a crash, an injury or a danger, and a count of summonses says as much about where enforcement happens
			as about what people do.</p>

		<h2>Where each point is</h2>
		<p>NYPD gives each summons one point for the block or corner where it was issued, not the exact spot.
			NYPD's notes call it the midblock of the street segment, but most points sit on a street corner: checked against
			NYC Planning's LION street map (release 26D) on 2026-12-06, 85% of bike-type summonses from 2018 to 2026 are within
			25 feet of a corner and 7% near the middle of a block. Where on the block or corner the stop happened is
			not in the data. Many summonses on the same block share one point. Zoomed out, the map adds up nearby summonses in a grid of circles.
			Zoomed in, it draws one chip per summons, piled at its point and colored by vehicle type. A pile stops at 12 chips
			with the total written above; past 12, the chips show the point's mix of vehicle types in proportion.</p>
		<p>Press <strong>3D</strong> (or tilt the map) and each pile stands up as a column you can turn and look across. Its
			height is its number of summonses, with no cap, scaled so the tallest column in view stays readable; the colors are
			its vehicle types and the total is on top. Press <strong>3D</strong> again to lay them flat. When a view holds too many
			summonses to pile up, the map shows the grid and asks you to zoom in or pick fewer months.</p>
		<p>Click a vehicle type, code, year or month in the totals to show only that, and click it again to go back.</p>

		<h2 id="issuing-command">Issuing command</h2>
		<p>The totals list the NYPD command that wrote each summons. That is NYPD's <code>rpt_owning_cmd</code> field; NYPD says the
			400s are Highway Units. The issuing command can differ from the precinct the point is in: the "Police Precinct" area filter
			uses NYC Planning's precinct lines, the precinct the point falls in, not the command that wrote the summons.</p>
		<p>The vehicle types are blue (Bicycle), orange (E-bike), hot pink (E-scooter), light cyan with dark dots (Moped) and black (DBIKE), each with a dark edge,
			chosen to stay apart for people with red-green color blindness too. No summons color is red: red is kept for the
			context layer.</p>

		<h2 id="sources">Sources</h2>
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

		<h2 id="changed">What BetaNYC changed</h2>
		<p>This is BetaNYC's copy, not the official record. BetaNYC modified the data:</p>
		<ul>
			<li>Kept only the vehicle categories BIKE, EBIKE, ESCOOTER, DBIKE and MOPED.</li>
			<li>Grouped two law labels into one on the map. NYPD labels the New York City Traffic Rules "NYC" through 2024 and
				"NYCTRR" from 2024 on, so BikeStat lists each such code once, as NYC Traffic Rules, and counts both labels. The
				downloaded CSV keeps NYPD's own label. TBTA is shown as its own code.</li>
			<li>Left out the license plate number and plate state. Every other field NYPD publishes is kept, except Socrata's
				own map-point column (latitude and longitude hold the same point).</li>
			<li>Took each year whole from one place: the historic dataset if it has that year, else the year-to-date one.</li>
			<li>Placed each point in NYC Planning's {b.release} community districts, council, Assembly, State Senate and police precinct
				districts, and neighborhoods (NTAs). A borough here is the borough of that community district. A neighborhood is shown
				with its borough, from NYC Planning's own borough field for that NTA.</li>
			<li>Summonses with no usable location ({fmt(meta.rows - meta.mapped)} of {fmt(meta.rows)}) are counted but not mapped.</li>
			<li>Joined map points a few meters apart. NYPD gives the same block or corner slightly different coordinates in different
				years, which drew two piles side by side, so points within about 3 meters of each other are drawn at the busiest one
				({fmt(meta.points_merged ?? 0)} points moved, none more than 7 meters). The latitude and longitude in the CSV keep
				NYPD's values.</li>
			{#if cx}
				<li>Cyclist deaths: only crashes with a cyclist killed; Socrata's own map-point column left out (latitude and longitude hold
					the same point); every other field kept as NYPD publishes it; each crash placed in the same districts as the summonses;
					crashes with no location counted but not mapped. This copy should not be considered the official record. Official record:
					<a href={src('h9gi-nx95')}>Motor Vehicle Collisions - Crashes (NYPD)</a>.</li>
				<li>Ghost bikes: OpenStreetMap tags kept as published; each placed in the same districts as the summonses; a crash linked to it
					where place and date agree (above). Source: <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>.</li>
			{/if}
			{#if sh}
				<li>NYPD station houses: BetaNYC geocoded NYPD's addresses with the City's own address file (PAD), as written first, then
					reading "64-2" in Queens as 64-02, "19 1/2" as 19, and "2271-89" as 2271. The Central Park Precinct's address is a
					corner (86th Street and the Transverse Road), so its point is PAD's own place for it, "NYPD PRECINCT 22".
					{#if sh.unplaced?.length}Not placed: {sh.unplaced.map((u) => `${u.precinct} (${u.address})`).join('; ')}.{/if}
					Source: <a href={sh.source_url}>NYPD, Precincts</a>.</li>
			{/if}
			<li>Bike routes: only the fields the map shows; lines simplified by about one meter and coordinates rounded to five decimals (about one meter),
				so the files load quickly. District outlines are simplified for drawing only; points are placed using the full lines.</li>
		</ul>

		{#if cx}
			<h2>Context layer: cyclist deaths and ghost bikes</h2>
			<p>One layer you can switch on under "Context layer", to compare by eye with the summonses and the bike routes. BikeStat
				computes no correlation between them. A summons is an enforcement record; a crash record is not a summons; neither
				one alone explains the other.</p>
			<p><strong>What it follows: nothing.</strong> The layer ignores every filter. It always shows every crash with a location
				from 2012 on and every ghost bike, whatever dates, vehicle types, codes and areas are set. Picking an area still moves the
				map there; the layer is just not narrowed to it.</p>
			<p><strong>Cyclist deaths</strong> are crashes in which NYPD recorded at least one cyclist killed
				(<code>number_of_cyclist_killed</code> above 0): {fmt(cx.cyclist_deaths.crashes)} crashes, {cx.cyclist_deaths.min_date} to
				{cx.cyclist_deaths.max_date}, with {fmt(cx.cyclist_deaths.cyclists_killed)} cyclists killed, all drawn.
				{fmt(cx.cyclist_deaths.not_mapped)} of these crashes have no location in NYPD's data, so they
				are counted here but not mapped.</p>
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
			<p><strong>Ghost bikes</strong> are memorials to people killed while cycling: {fmt(cx.ghost_bikes.ghost_bikes)} points in
				OpenStreetMap tagged <code>memorial=ghost_bike</code> inside the City of New York. OpenStreetMap has only the ghost bikes that
				volunteers have added, so this is not a complete list; a ghost bike that was taken away may still be mapped, and its card says
				so when OpenStreetMap marks it removed. BikeStat downloads them again once a quarter. The file BikeStat publishes,
				<a href={dataFile('context/ghost_bikes.geojson')}>ghost_bikes.geojson</a>, is a derived database under the ODbL, not under
				BikeStat's code license (<a href={dataFile('context/ghost_bikes.LICENSE.txt')}>license notice</a>).</p>
			<p><strong>One place.</strong> NYPD's crash records carry no names, so a ghost bike and a crash can only be matched by place and
				date, never proven. BikeStat links a pair when a date in the ghost bike's own text (inscription or description) is the crash's
				date and they are within {cx.links.tag_max_m} m ("linked"), or otherwise when they are within {cx.links.near_max_m} m and the
				ghost bike's start date, if it has one, is 0 to {cx.links.window_days} days after the crash ("possible match"). Each crash and
				each ghost bike is linked at most once, the closest first. {fmt(cx.links.links)} pairs are linked
				({fmt(cx.links.by_method.tag)} by date in the text, {fmt(cx.links.by_method.nearby)} possible matches by place).
				{fmt(cx.links.crashes_without_ghost_bike)} mapped crashes have no ghost bike nearby, and {fmt(cx.links.ghost_bikes_without_crash)}
				ghost bikes have no crash in NYPD's data nearby (many are older than 2012, when this dataset starts, or their crash has no
				location). A linked pair is drawn as one place: a soft red circle around both markers and a thin dashed line between
				them, and either marker opens one card for both.</p>
		{/if}

		{#if sh}
			<h2>NYPD station houses</h2>
			<p>A layer you can switch on under "Station houses": a small blue shield at each of NYPD's {fmt(sh.placed)} precinct station
				houses. It ignores every filter. NYPD puts each summons at the middle of its street segment, not where it was written, so a
				pile of summonses on a station house's block may show where summonses were written up rather than where riders were
				stopped. The data does not say which. BikeStat shows the houses to compare by eye and computes no numbers from them.</p>
		{/if}

		<h2>Reading the categories and codes</h2>
		<p>NYPD's data dictionary lists the vehicle categories ATV, BIKE, CAR/SUV, MOTORCYCLE, OTHER and TRUCK/BUS. It does not
			define EBIKE, ESCOOTER, MOPED or DBIKE. The plain names on this map (Bicycle, E-bike, E-scooter, Moped) are BetaNYC's
			reading of the codes, shown next to each code. DBIKE is shown as the code alone.</p>
		<p>The data has no E-bike or E-scooter rows before 2022 (one E-scooter row in 2019), and no Moped or DBIKE rows before 2025.</p>
		<p>Violation codes are shown as NYPD publishes them, with their law: VTL is the New York State Vehicle and Traffic Law and
			NYC is the New York City Traffic Rules (from NYPD's column description); NYCTRR, used from 2024 on, is shown as NYC
			Traffic Rules too (above). NYPD does not describe TBTA, so it is shown as the code. NYPD publishes no description for each code.</p>

		<h2 id="dates">Data current as of</h2>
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

		<h2>Inspiration</h2>
		<p>BikeStat was prompted by a <a href="https://x.com/sharpie_eraser/status/2128869449331826940">post on X by Tom Flaschen
			(@sharpie_eraser)</a> on December 4, 2026, about NYPD's enforcement of the e-bike speed limit under NYC Traffic Rule 4-06(b)(1).</p>

		<h2 id="visits">What we count about visits</h2>
		<p>BikeStat counts visits with <a href="https://www.goatcounter.com">GoatCounter</a>, an open-source visit counter that uses
			no cookies. For each page you open, your browser sends GoatCounter the page's address (without anything after a ? or #), the
			page title, the site you came from, your screen width, and your browser's name and version. GoatCounter works out your
			country from your IP address. It keeps only totals by hour and by day, and does not store your IP address. To tell a
			new visit from a repeat one, it holds your IP address and browser in memory for up to 8 hours. The map's view and filters
			live in the part of the address after the #, so they are never sent.
			<a href="https://www.goatcounter.com/help/privacy">GoatCounter's privacy notes</a> ·
			<a href="https://beta.nyc/privacy-policy">BetaNYC's privacy policy</a>.</p>

		<h2>How we used AI tools</h2>
		<p>We are telling you this under <a href="https://beta.nyc/about/ai-policy">BetaNYC's AI policy</a>.</p>
		<p>BetaNYC staff built BikeStat with the help of Claude, an AI coding assistant made by Anthropic. BetaNYC staff set the
			goals, chose the data and the design, and decided what to publish. The AI tool read the City's dataset schemas, drafted
			the code, tests and documentation (including this page), and checked the site in a headless browser. Changes were checked
			by automated tests. As of December 4, 2026, BetaNYC staff have not yet reviewed the published site, as BetaNYC's AI
			policy asks for anything AI helped make.</p>

		<p class="small">Source code: <a href="https://github.com/BetaNYC/bikestat">github.com/BetaNYC/bikestat</a>.
			Code: MIT License, Copyright (c) 2026 BetaNYC, a project of the Fund for the City of New York.
			Text and other content BetaNYC made for this site: <a href="https://creativecommons.org/licenses/by-sa/4.0/">Creative Commons
			Attribution-ShareAlike 4.0 (CC BY-SA 4.0)</a>, BetaNYC, a project of the Fund for the City of New York. The data stays under
			its publishers' terms (see Sources above).</p>
</div>

<style>
	.about { line-height: 1.6; font-size: 1rem; overflow-wrap: anywhere; }
	h2 { font: 700 1.2rem var(--nys-font-family-heading); margin: 2rem 0 .4rem; color: var(--nys-color-theme-strong); scroll-margin-top: 16px; }
	a { color: var(--nys-color-link); }
	code { font-size: .92em; }
	.small { font-size: .875rem; color: var(--nys-color-text-weak); margin-top: 2rem; }
</style>
