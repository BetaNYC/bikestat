<script>
	// The words of /about/changes/, the page under About (#51): what BetaNYC did to each dataset. README, "What BetaNYC changed", has the longer version.
	import { resolve } from '$app/paths';
	import { fmt } from '../labels.js';

	/** @type {{ meta: any }} */
	let { meta } = $props();
	const src = (id) => `https://data.cityofnewyork.us/d/${id}`;
	let b = $derived(meta.boundaries);
	let cx = $derived(meta.context);
	let sh = $derived(meta.station_houses);
</script>

<div class="changes">
		<h2 id="summonses">Summonses</h2>
		<ul>
			<li>Kept only the vehicle categories BIKE, EBIKE, ESCOOTER, DBIKE and MOPED.</li>
			<li>Grouped two law labels into one on the map. NYPD labels the New York City Traffic Rules "NYC" through 2024 and
				"NYCTRR" from 2024 on, so BikeStat lists each such code once, as NYC Traffic Rules, and counts both labels. The
				downloaded CSV keeps NYPD's own label. TBTA is shown as its own code.</li>
			<li>Left out the license plate number and plate state. BikeStat never downloads them. Every other field NYPD publishes is kept,
				except Socrata's own map-point column (latitude and longitude hold the same point).</li>
			<li>Took each year whole from one place: the historic dataset if it has that year, else the year-to-date one. If NYPD's files
				lose a year, or most of it, BikeStat uses its last copy of that year, and says so under
				<a href={`${resolve('/about/')}#sources`} data-sveltekit-reload>Sources</a>.</li>
			<li>Placed each point in NYC Planning's {b.release} community districts, council, Assembly, State Senate and police precinct
				districts, and neighborhoods (NTAs). A borough here is the borough of that community district. A neighborhood is shown
				with its borough, from NYC Planning's own borough field for that NTA.</li>
			<li>A point right on the line between two districts counts in only one of them.</li>
			<li>Added to the downloaded CSV: those districts, the neighborhood, and which NYPD dataset each summons came from.</li>
			<li>Summonses with no usable location ({fmt(meta.rows - meta.mapped)} of {fmt(meta.rows)}) are counted but not mapped.</li>
			<li>Joined map points a few meters apart. NYPD gives the same block or corner slightly different coordinates in different
				years, which drew two piles side by side, so points within about 3 meters of each other, and chains of such points, are drawn at the busiest one
				({fmt(meta.points_merged ?? 0)} points moved, none more than 7 meters). The latitude and longitude in the CSV keep
				NYPD's values.</li>
		</ul>
		<p>Source: NYPD, <a href={src('57p3-pdcj')}>Moving Violation B Summons (Year to Date)</a>{#if meta.summons_sources['bme5-7ty4']}{' '}and
			<a href={src('bme5-7ty4')}>(Historic)</a>{/if}, on NYC Open Data.</p>

		{#if cx}
			<h2 id="deaths">Cyclist deaths</h2>
			<ul>
				<li>Kept only crashes with a cyclist killed.</li>
				<li>Left out Socrata's own map-point column (latitude and longitude hold the same point). Every other field is kept as NYPD
					publishes it.</li>
				<li>Placed each crash in the same districts as the summonses, and noted the ghost bike linked to it, if there is one.</li>
				<li>Crashes with no location are counted but not mapped.</li>
			</ul>
			<p>This copy should not be considered the official record. Official record:
				<a href={src('h9gi-nx95')}>Motor Vehicle Collisions - Crashes</a>, NYPD, on NYC Open Data.</p>

			<h2 id="ghost-bikes">Ghost bikes</h2>
			<ul>
				<li>Kept OpenStreetMap's tags as published.</li>
				<li>Placed each ghost bike in the same districts as the summonses.</li>
				<li>Linked a crash to it where place and date agree (<a href="#matching">how</a>).</li>
			</ul>
			<p>Source: <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>, under the
				<a href={cx.ghost_bikes.license_url}>Open Database License (ODbL)</a>.</p>

			<h2 id="matching">Linking ghost bikes to crashes</h2>
			<p>NYPD's crash records carry no names, so a ghost bike and a crash can only be matched by place and date, never proven.</p>
			<ul>
				<li><strong>Linked:</strong> a date in the ghost bike's own text (inscription, description, subject or note) is the crash's date, and they are
					within {cx.links.tag_max_m} m. Pairs like this: {fmt(cx.links.by_method.tag)}.</li>
				<li><strong>Possible match:</strong> they are within {cx.links.near_max_m} m, and the ghost bike's start date, if it has one, is 0
					to {cx.links.window_days} days after the crash. Pairs like this: {fmt(cx.links.by_method.nearby)}.</li>
				<li>Each crash and each ghost bike is linked at most once: a date in the text goes first, then the closest. {fmt(cx.links.links)} pairs
					are linked.</li>
				<li>{fmt(cx.links.crashes_without_ghost_bike)} mapped crashes have no ghost bike nearby.
					{fmt(cx.links.ghost_bikes_without_crash)} ghost bikes have no crash in NYPD's data nearby (many are older than 2012, when this
					dataset starts, or their crash has no location).</li>
				<li>A linked pair is drawn as one place: a soft red circle around both markers and a thin dashed line between them. Either marker
					opens one card for both.</li>
			</ul>
		{/if}

		{#if sh}
			<h2 id="stations">NYPD station houses</h2>
			<ul>
				<li>Placed NYPD's addresses on the map with the City's own address file (PAD), as written first, then reading "64-2" in Queens as
					64-02, "19 1/2" as 19, and "2271-89" as 2271.</li>
				<li>The Central Park Precinct's address is a corner (86th Street and the Transverse Road), so its point is PAD's own place for
					it, "NYPD PRECINCT 22".</li>
				<li>On 2026-12-04, PAD named another building for the 40th Precinct, 257 Alexander Avenue, 1.2 km away. BikeStat uses the address
					NYPD lists, 567 East 149th Street.</li>
				{#if sh.unplaced?.length}<li>Not placed: {sh.unplaced.map((u) => `${u.precinct} (${u.address})`).join('; ')}.</li>{/if}
			</ul>
			<p>Source: <a href={sh.source_url}>NYPD, Precincts</a>, on nyc.gov.</p>
		{/if}

		<h2 id="lines">Bike routes and district lines</h2>
		<ul>
			<li>Bike routes: kept only the fields the map shows. Lines are simplified by about one meter and coordinates rounded to five
				decimals (about one meter), so the files load quickly.</li>
			<li>District outlines are simplified for drawing only. Points are placed using the full lines.</li>
		</ul>
		<p>Sources: <a href={src('mzxg-pwib')}>New York City Bike Routes</a>, NYC Department of Transportation, and district lines from the NYC
			Department of City Planning, release {b.release}, both on NYC Open Data.</p>
</div>
