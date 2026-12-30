---
title: BikeStat
created: 2026-12-04
updated: 2026-12-04
type: readme
status: prototype
tags: [project, nyc-open-data, nypd, transportation, map]
---

# BikeStat

*BikeStat - a prototype visualizing moving violations & maybe other things*

A BetaNYC prototype. BikeStat maps the moving-violation summonses (B summonses) that the New York
City Police Department (NYPD) issued to bicycles, e-bikes, e-scooters and mopeds, drawn over the
City's bike route network.

**Live prototype:** https://bikestat.beta.nyc/

- **Report generated:** 2026-12-04 (context layer added the same day)
- **Data current as of:** summonses 2018-01-01 to 2026-09-30 (NYPD's year-to-date dataset last
  updated 2026-11-05, the historic dataset 2026-04-28); bike routes last updated 2026-07-24;
  district lines NYC Planning release 26d. The published site rebuilds every Monday and shows its
  own dates on the About page.

A summons is an enforcement record. It shows where and when a summons was written. It is not a
record of a crash, an injury or a danger, and a count of summonses says as much about where
enforcement happens as about what people do.

## What it does

- Filter by community board, City Council district, Assembly district, State Senate district,
  neighborhood (NTA) or police precinct, or citywide. Pick an area by clicking the map or from a list;
  a search box narrows the long lists, matching every word typed. Neighborhoods read "Name
  (Borough)", for example "Bay Terrace-Clearview (Queens)", with the borough from NYC Planning's
  own `boroname` field in the NTA dataset (9nt8-h7nd). Links and filters still use the NTA name
  alone, so older links keep working.
- Filter by month range (year first, then month; 2018 to the newest month), vehicle type (a toggle for each of BIKE,
  EBIKE, ESCOOTER, DBIKE and MOPED) and violation code, for example NYC Traffic Rule 4-06(b)(1),
  which NYPD publishes as `NYCTRR 406B1` (listed as NYC Traffic Rules; see below).
- Totals by vehicle type, the most common codes, counts by year and by month, and the issuing
  command (what an issuing command is, on the About page). Click a vehicle type, a code, a year or a month bar to show only that (map, totals and
  link follow); click it again to go back. "Applied" chips above the totals show what is set, each
  clears on its own, and **Clear all** resets them. The rows and bars are buttons, so they work
  from the keyboard too.
- **Reset all settings**, at the top of the panel, opens the page again with nothing set: dates, area, vehicle
  types, code, layers, the map's place and tilt, and the boxes this device remembers. The browser's Back button brings the settings
  back (the boxes stay as they start).
- Every area's line is dark with a white edge, over the bike routes, the chips and the columns (#56). Picking an area
  flies the map to it, keeping the tilt and turn, and draws its line heavier over a light dim outside it.
- A **Hide legend** button folds the legend into a **Show legend** pill. It starts open on a
  desktop and folded on a phone, and the device remembers the choice.
- The blue bar, the map's buttons (zoom in, zoom out, 3D) and the **Map options** panel are the same as
  on SLAM and BoardStat (#49). The × closes the panel and a round **Map options** button at the bottom right
  opens it. On a desktop, closing it gives the map the full width; the total and the applied filters
  stay at the top right, where they can still be cleared. The device remembers the choice; the link does
  not change. On a phone the panel starts closed and comes up over half of the map, which Escape also
  closes; the total stays in the strip at the bottom.
- The map tips at the bottom left (what the circles, chips or columns mean) close with their ×
  button ("Hide map tips"); a **Map tips** button in the same corner brings them back. The device
  remembers the choice. A notice that the backup street map is in use, or that no street map loaded, stays
  visible either way.
- Download the summonses in view as CSV. It keeps NYPD's fields and the `neighborhood` NTA name,
  and adds `neighborhood_label` ("Name (Borough)") next to it.
- The view is kept in the URL, so a link opens the same filters. A link with a place and zoom opens there, also
  when it has an area; a link with only an area flies to it.
- **About** in the bar opens "About BikeStat", its own page, `/about/`. The **Map** tab there goes back to the
  same view. It has a table of contents, how to read the map, a glossary, the extra layers, the sources and
  their dates, and how AI tools were used. The summons dates are under the title; each thing is said in full once.
  "What BetaNYC changed" is a page under it, `/about/changes/`, by dataset (#51).
  The panel keeps one line linking to both. A change to the data goes on that page and in this file.
- **Context layer, "Cyclist deaths and ghost bikes"** (one switch, off by default, kept in the
  link as `ctx=1`): crashes in which NYPD recorded a cyclist killed, and ghost bikes from
  OpenStreetMap. The layer ignores every filter (dates, vehicle types, codes and areas): it always
  shows every crash with a location from 2012 on and every ghost bike. Picking an area still flies
  the map there; the layer is just not narrowed. A red ring with an "x" marks a death, a red pin with a bicycle a ghost bike, drawn
  above the chips and columns, flat or in 3D. Where a ghost bike and a crash agree on place and
  date, they are drawn as one place (a soft red circle around both, a dashed line between them) and
  either marker opens one short card for both, as a possible match, never as fact. A card gives
  only what happened, the date, the street address, the match and the source. On a phone the map
  tips step aside while a card is open. BikeStat computes no correlation between any of these. A summons
  is an enforcement record; a crash record is not a summons; neither one alone explains the other.
- **NYPD station houses** (its own switch, on by default since #56, kept in the link as `sh=1` or `sh=0`; a link
  from before that, with neither, opens without them, as it was sent; #8): a small
  blue shield (the site's NYS Design System theme blue, never red) at each of NYPD's 78 precinct
  station houses, the 77 numbered precincts and the Central Park Precinct. It ignores every filter
  and draws above the chips and columns, flat or in 3D. A card gives "NYPD 19th Precinct station
  house", the address and one source line. Why: NYPD puts each summons at one point for its block or
  corner (see below), and some of the tallest piles sit on a station house's block (the 19th's house is
  18 m from a pile of 1,357), so they may show where summonses were written up, not where riders
  were stopped. The data does not say which. BikeStat shows the houses to compare by eye and
  publishes no numbers about them.

Each summons point is NYPD's point for the block or corner where it was issued, not the exact spot.
NYPD's column notes call it "the midblock of the street segment where the violation was issued",
but most points sit on a street corner: checked against NYC Planning's LION street map, release 26D,
on 2026-12-06, 85% of the 240,458 bike-type summonses (2018 to 2026) are within 25 feet of a
corner and 7% within 25 feet of the middle of a block. The split is about the same for 2018 to 2021
and for 2022 on. Where on the block or corner the stop happened is not in the data. Method and
script: [`docs/summons-point-position.md`](docs/summons-point-position.md). How the map draws them:

- **Zoomed out:** a grid. Nearby summonses are added up in one circle, sized by count.
- **Zoomed in (zoom 12.6, or 12.5 with an area picked):** one chip per summons, piled at its point
  and colored by vehicle type. A pile stops at 12 chips with the total written above; past 12, the
  chips show the point's mix of vehicle types in proportion. Where two totals would overlap, the
  bigger one is shown.
- **3D:** the **3D** button under the zoom buttons (blue when on) tilts the map, and each pile stands up as a
  column. Its height is its number of summonses, with no cap, so a pile of 400 is ten times as tall
  as a pile of 40. The height is scaled so the tallest column in view stays readable (at most about
  300 pixels); a pile of 12 or fewer is one disc per summons, and a bigger one is one band of color
  per vehicle type. The total is on top. Turn and tilt with a right-click drag (or Ctrl and drag),
  Shift and the arrow keys, or two fingers. Pressing **3D** again lays them flat and
  turns the map back north. A tilted link opens tilted.
- **Too many to pile up** (flat: more than 40,000 chips in and around the view; 3D: more than
  12,000 points): the grid again, with a note to zoom in or pick fewer months.

Click a chip or a column for that point's summonses by vehicle type and code. The method is
Crash Mapper's illegal parking layer, which takes its stacked chips from SLAM.

Colors by vehicle type: Bicycle blue, E-bike orange, E-scooter hot pink, Moped light cyan with dark
dots, DBIKE black, each chip with a dark outline (in 3D, a dark rim on every disc, since 3D columns
cannot have an outline). Each chip reaches 3:1 contrast on every basemap fill by its fill or its
outline, and every pair stays apart in normal vision and in simulated deuteranopia and protanopia (`site/tests/chips.test.mjs`). Every set of chip colors we
have used or tried is numbered in `docs/chip-colors.md` (code: `site/src/lib/palettes.js`); add
`pal=<number>` to a link to try one.
No summons color is red: red is kept for the context layer (cyclist deaths and ghost bikes).
E-bike was red until 2026-12-04.

Measured 2026-12-04 on the office Mac mini (Apple M4), Chromium and WebKit, 1400x900, at zoom 13:
turning a tilted map of Williamsburg for 2018 to 2026 (9,397 points, 30,844 column pieces) and of
East Harlem for 2026 (3,656 points), and panning the flat chips (35,129 chips), all held about 60
frames a second (16.7 to 16.9 ms a frame; 19 ms at the 95th percentile in WebKit). In software
rendering (no GPU) the 3D views drew at about 3 (Williamsburg) and 6 (East Harlem) frames a second.

The street map is the City's own (NYC OTI), drawn lighter: its land, park, water, building and
road colors are moved toward white and grayed, road edges are lightened, and transit icons and
labels for paths, ferries and airports are hidden, so the chips and bike routes lead. Street names
keep the City's color.

**Precinct, two ways.** The "Police Precinct" area filter uses NYC Planning's precinct lines: the
precinct the point is in. The "Issuing command" breakdown uses NYPD's `rpt_owning_cmd`, the command
that wrote the summons. They can differ; NYPD's data dictionary says commands in the 400s are
Highway Units.

## Sources

| Data | Dataset | Publisher |
|---|---|---|
| Moving Violation B Summons (Year to Date) | [57p3-pdcj](https://data.cityofnewyork.us/d/57p3-pdcj) | NYPD, on NYC Open Data |
| Moving Violation B Summons (Historic) | [bme5-7ty4](https://data.cityofnewyork.us/d/bme5-7ty4) | NYPD, on NYC Open Data |
| New York City Bike Routes | [mzxg-pwib](https://data.cityofnewyork.us/d/mzxg-pwib) | NYC Department of Transportation |
| City Council districts | [872g-cjhh](https://data.cityofnewyork.us/d/872g-cjhh) | NYC Department of City Planning, release 26d |
| Community districts | [5crt-au7u](https://data.cityofnewyork.us/d/5crt-au7u) | NYC Department of City Planning, release 26d |
| Neighborhood Tabulation Areas | [9nt8-h7nd](https://data.cityofnewyork.us/d/9nt8-h7nd) | NYC Department of City Planning, release 26d |
| Police precincts | [y76i-bdw7](https://data.cityofnewyork.us/d/y76i-bdw7) | NYC Department of City Planning, release 26d |
| State Senate districts | [afns-vxeu](https://data.cityofnewyork.us/d/afns-vxeu) | NYC Department of City Planning, release 26d |
| State Assembly districts | [5yfv-9hkp](https://data.cityofnewyork.us/d/5yfv-9hkp) | NYC Department of City Planning, release 26d |
| Motor Vehicle Collisions - Crashes (cyclist deaths layer) | [h9gi-nx95](https://data.cityofnewyork.us/d/h9gi-nx95) | NYPD, on NYC Open Data (updated daily; terms: NYC Open Data's terms of use, no license stated on the dataset) |
| Ghost bikes (`memorial=ghost_bike`) | [OpenStreetMap](https://www.openstreetmap.org/copyright), read through the [Overpass API](https://overpass-api.de/) | © OpenStreetMap contributors, [ODbL](https://opendatacommons.org/licenses/odbl/1-0/) |
| NYPD station houses (addresses) | [NYPD, Precincts](https://www.nyc.gov/site/nypd/bureaus/patrol/precincts-landing.page) on nyc.gov, read 2026-12-04; geocoded by BetaNYC with NYC Planning's Property Address Directory (PAD 26d, always the same release as the district lines) | NYPD; BetaNYC placed the points |
| Street map | NYC OTI basemap, powered by Esri; [OpenFreeMap](https://openfreemap.org) positron if it does not load | NYC Office of Technology and Innovation |

NYPD's data dictionary (`NYPD_B-Summons_DataDictionary.xlsx`, attached to both summons datasets)
lists the vehicle categories ATV, BIKE, CAR/SUV, MOTORCYCLE, OTHER and TRUCK/BUS. It does not
define EBIKE, ESCOOTER, MOPED or DBIKE, and it publishes no description for each violation code.
The plain names on the map (Bicycle, E-bike, E-scooter, Moped) are BetaNYC's reading of the codes
and are always shown next to the code. DBIKE is shown as the code alone.

The categories changed over time. The data has no EBIKE or ESCOOTER rows before 2022 (one
ESCOOTER row in 2019) and no MOPED or DBIKE rows before 2025, so compare years with that in mind.

### Context layer: what the sources say

Data current as of 2026-12-04: crashes 2012-07-13 to 2026-11-24 (h9gi-nx95 last updated
2026-12-04); ghost bikes as of OpenStreetMap's 2026-12-04T19:58:51Z state. The site shows its own
dates on the About page.

- **Cyclist deaths.** Crashes with `number_of_cyclist_killed` above 0: 273 crashes, 274 cyclists
  killed. By year, 2012 to 2026: 6, 11, 20, 15, 18, 26, 10, 31, 29, 19, 19, 31, 22, 10, 6 (2026
  through November 24). 32 of them have no location in NYPD's data, so they are counted
  (`meta.json`, by year) but not mapped. Every mapped crash is drawn, 2012 on.
- **Who counts as a cyclist.** NYPD's own documentation (the dataset's description and its
  attachment `MVCollisionsDataDictionary_20190813_ERD.xlsx`, read 2026-12-04) describes the column
  only as "Number of cyclists killed", and the motorist columns as "vehicle occupants". It does not
  say whether e-bike, e-scooter or moped riders count as cyclists, motorists or neither. The
  vehicle type columns list "ebike" and "escooter" among the categories. BikeStat does not guess.
- **Other totals.** The dataset's description says the data "is preliminary and subject to change
  when the MV-104AN forms are amended based on revised crash details", and for "the most accurate,
  up to date statistics on traffic fatalities" points to NYPD's
  [Motor Vehicle Collisions page](https://www1.nyc.gov/site/nypd/stats/traffic-data/traffic-data-collision.page)
  and [Vision Zero View](http://www.nycvzv.info/). So these counts can differ from those totals.
  BikeStat does not change them to match.
- **Ghost bikes.** 74 OpenStreetMap nodes tagged `memorial=ghost_bike` inside OSM relation 175905
  (official_name "City of New York", area 3600175905, checked on every query). OpenStreetMap has
  only the ghost bikes that mappers have added: this is not a complete list. Updated quarterly:
  the weekly build reuses the cached answer and asks Overpass only when it is more than 90 days old
  (a manual run of the workflow with `refresh_osm` asks now). One request, User-Agent "BetaNYC BikeStat (https://github.com/BetaNYC/bikestat)", backing
  off on 429, 502, 503 and 504. The main Overpass server's policy discourages websites that only use
  OSM data; BikeStat queries it about four times a year at build time, never from a visitor's browser.
- **Linked pairs.** Crash records carry no names, so a link is a match on place and date, not
  proof. "Linked" (method `tag`): a date in the ghost bike's own text (inscription, description,
  subject or note) is the crash date, within 300 m. "Possible match" (`nearby`): within 50 m, and
  the ghost bike's `start_date`, if it has one, 0 to 120 days after the crash. The 50 m comes from
  the data: the distances from each ghost bike to its nearest crash run 10 to 39 m for 35 of them,
  then jump to 56 m. Best pairs first, each crash and each ghost bike at most once; each link
  records its method, meters, days apart and how many candidates each side had. On 2026-12-04:
  33 links (1 by tag, 32 nearby); 208 mapped crashes with no ghost bike; 41 ghost bikes with no
  crash in the data (many are older than 2012, when the dataset starts). No ghost bike carried
  `wikidata`, `subject:wikidata` or `wikipedia`.

## Licenses

- Code: MIT (below).
- **`data/context/ghost_bikes.geojson`, which the site publishes, is OpenStreetMap data and stays
  under the [Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/1-0/),
  © OpenStreetMap contributors ([copyright](https://www.openstreetmap.org/copyright)).** It is a
  derived database: share it under the ODbL and credit OpenStreetMap contributors. The build
  writes `ghost_bikes.LICENSE.txt` beside it, and the file itself carries `license` and
  `attribution` fields. The map credits OpenStreetMap contributors whenever the layer is on.
- NYC Open Data files: NYC Open Data's terms of use.
- Fonts: Poppins and Roboto, served by the site itself (`site/static/fonts/`), under the SIL Open Font License 1.1;
  the license files are beside them.

## What BetaNYC changed

This is BetaNYC's copy, not the official record. BetaNYC modified the data. The site has a shorter version for
readers, `/about/changes/` (`site/src/lib/ui/Changes.svelte`); change both together.

- Kept only the vehicle categories BIKE, EBIKE, ESCOOTER, DBIKE and MOPED.
- Grouped two law labels on the map. NYPD's `chg_law_cd` for the New York City Traffic Rules is
  `NYC` through 2024 and `NYCTRR` from 2024 on (in the built data: `NYC` every year 2018 to 2024,
  `NYCTRR` 374 rows in 2024, then 6,188 in 2025 and 5,319 in 2026 through September). BikeStat
  lists each such code once, as NYC Traffic Rules, counts both labels, and opens old links with
  either label. The data files and the CSV download keep NYPD's own `chg_law_cd`. `TBTA` stays its
  own code.
- Left out the license plate number and plate state (`reg_plate_num`, `reg_state_cd`). They are
  never downloaded. Every other field NYPD publishes is kept, except Socrata's map-point column
  (`latitude` and `longitude` hold the same point). A field added later is not downloaded until somebody
  has read what is in it (`COLUMNS` in `pipeline/fetch_summons.py`).
- Took each year whole from one place: the historic dataset if it has that year, else the year-to-date
  one, else our last copy of it (`choose_years` in `pipeline/build.py`). They are never mixed.
- Placed each point in the release 26d districts: inside a district first, then on its line; on a
  tie, the lowest `cartodb_id`. A borough is the borough of that community district.
- Summonses with no usable location are counted but not mapped.
- Joined map points a few meters apart. NYPD gives the same block or corner slightly different
  coordinates in different years (2018 to 2021 against 2022 on), which drew two piles side by
  side. Points within about 3.4 meters of each other (3 units of the fifth decimal north-south, 4
  east-west), and points chained that way, are drawn at the busiest one: 5,175 points move, at
  most 6.7 meters. The
  `latitude` and `longitude` fields keep NYPD's values; only the map point moves.
- Cyclist deaths: only crashes with a cyclist killed (filtered on the portal); Socrata's `location`
  column left out (latitude and longitude hold the same point); every other field kept as
  published; counts read as numbers and `crash_date` as a date; each crash placed in the same 26d
  districts as the summonses; crashes with no location counted but not mapped; a `ghost_link`
  added where a ghost bike was linked. This copy should not be considered the official record.
  Official record: [Motor Vehicle Collisions - Crashes](https://data.cityofnewyork.us/d/h9gi-nx95) (NYPD).
- Ghost bikes: tags kept as published; a way is drawn at the center Overpass gives it (none on
  2026-12-04); each placed in the 26d districts; a `crash_link` added where a crash was linked.
- NYPD station houses: NYPD's addresses as published, geocoded by BetaNYC with the City's own
  address file (PAD, as normalized for NYC Planning Labs' GeoSearch), in DuckDB, without a web
  geocoder. The address is read as written first; then "64-2" in Queens is read as 64-02, "19 1/2"
  as 19, and a range such as "2271-89" as its first number. The Central Park Precinct's address is a
  corner (86th Street and the Transverse Road), so its point is PAD's own place "NYPD PRECINCT 22".
  Each match is checked against PAD's "NYPD PRECINCT n" place: they agree on the building for 75
  houses; the 116th (new) has no PAD place; for the 40th, PAD's place is 257 Alexander Avenue, 1.2 km
  from the 567 East 149th Street that NYPD lists, and BikeStat uses NYPD's address. On 2026-12-04
  all 78 were placed. NYC Open Data has no station house dataset; NYC Planning's Facilities
  Database (`ji82-xba5`) lists City property, not current station houses, so it is not used.
- Bike routes: only the fields the map shows; lines simplified by about one meter and coordinates
  rounded to five decimals. District outlines are simplified for drawing only; points are placed
  using the full lines.

## Inspiration

This prototype was prompted by a [post on X by Tom Flaschen (@sharpie_eraser)](https://x.com/sharpie_eraser/status/2128869449331826940)
on 2026-12-04 about NYPD's enforcement of the e-bike speed limit under NYC Traffic Rule 4-06(b)(1).

## How we used AI tools

We are telling you this under [BetaNYC's AI policy](https://beta.nyc/about/ai-policy).

BetaNYC staff built BikeStat with the help of Claude, an AI coding assistant made by Anthropic.
BetaNYC staff set the goals, chose the data and the design, and decided what to publish. The AI
tool read the City's dataset schemas, drafted the code, tests and documentation (including this
README and the site's About page), and checked the site in a headless browser. Changes were
checked by automated tests. BetaNYC staff tested this version of BikeStat (2.0) before it was
published, and finished on December 26, 2026.

## Run it

Needs [uv](https://docs.astral.sh/uv/) (Python 3.11 or newer) and Node.js 22 or newer.

```sh
# 1. Data (from the repo root). Set SOCRATA_APP_TOKEN in your environment if you have one.
uv run pipeline/fetch_routes.py      # bike routes -> data/raw/mzxg-pwib (gitignored)
uv run pipeline/fetch_summons.py     # both summons datasets -> data/raw/ (gitignored)
uv run pipeline/fetch_crashes.py     # crashes with a cyclist killed -> data/raw/h9gi-nx95
uv run pipeline/fetch_ghost_bikes.py # ghost bikes, one Overpass query -> data/raw/osm-ghost-bikes
uv run pipeline/fetch_station_houses.py  # NYPD's precincts page + PAD -> data/raw/nypd-station-houses
uv run pipeline/build.py             # -> site/static/data (gitignored)

# 2. Site
cd site
npm ci
npm test
npm run dev                          # or: npm run build && npm run preview
```

No need to ask the City for anything just to work on the site: `uv run pipeline/repack.py` makes the
small packed files from the Parquet and GeoJSON files the site publishes (`/data/...`), once they are in
`site/static/data`.

What the map loads is in `data/packed/`: one small file of counts per year and the bike routes, in the
layout of [`map-core/packed.js`](map-core/packed.js). The browser counts them in memory
(`site/src/lib/data/`). The Parquet and GeoJSON files next to them hold the same facts, for people. The
CSV files are read only when someone presses the download button. For now there is also
`summons/<year>.bin`, for people who still have BikeStat 1.1 open when 2.0 goes live (#45).

The fetch scripts make one request at a time, at least two seconds apart, honor `Retry-After`,
and skip a dataset whose `rowsUpdatedAt` has not changed (`--force` fetches anyway).
`fetch_station_houses.py` makes one request to NYPD's precincts page and downloads PAD (about 709
MB, deleted after use; `--pad DIR` uses a local copy) once a quarter; a manual run of the workflow
with `refresh_station_houses` does it now. nyc.gov answers 403 to any User-Agent but a desktop
browser's, so that one request sends one. If the refresh fails, the build keeps the last copy, or
the committed `data/reference/nypd_station_houses.json`, and says so. `--reference` rewrites the
committed copy. District lines
are committed in `data/reference/boundaries_wkb/`; `uv run pipeline/fetch_boundaries.py` rebuilds
them.

Tests:

```sh
uv run --no-project --with "duckdb>=1.1,<3" python -m unittest discover -s pipeline/tests -v
cd site && npm test && npm run build
npx playwright install chromium      # once
npm run test:a11y                    # needs the data (step 1) and a fresh build
ALL_BROWSERS=1 npm run test:a11y     # also in Firefox and WebKit (npx playwright install firefox webkit)
cd .. && node scripts/parity.mjs     # the same numbers as version 1.0's SQL, for 2,000 random filters
node scripts/same_site.mjs OLD NEW   # two builds side by side: 33 links, every word, the picture, the CSV
```

`npm run test:a11y` opens the built site in a browser and runs [axe](https://github.com/dequelabs/axe-core)
(WCAG 2.0, 2.1 and 2.2, A and AA) on the map at seven window sizes, with the panel open and hidden, and on the About
page, at 1440x900 and 390x844. It also checks what axe cannot see: the map tip does not cover the map
credit; every keyboard stop on the map page shows where focus is; focus stays close by when a panel, chip,
bar or card goes away; Tab never reaches what the phone panel covers; the skip link keeps the filters; a new
total is said even when the panel is hidden; and the About page fits a 320 px screen. `npm run build` stops
on an accessibility warning from Svelte, such as a click on something the keyboard cannot reach. Every pull
request runs both, and any serious or critical problem fails it. An automated scan finds only some problems; it does not replace
testing with people who use assistive technology.

The small modules that BetaNYC's maps share are in [`map-core/`](map-core/README.md), with their own tests. This site
reads them where they are; other sites copy them. It uses `load`, `packed`, `piles`, `shapes` and the visit counter.

Where things are in `site/src/lib/`:

| Part | What |
|---|---|
| `data/` | Loads the files and counts in memory. No drawing |
| `state.js` | Reads and writes the link |
| `layers/` | One module per map layer: `area`, `routes`, `summonses`, `context`, `stations`. Each has `add`, `update`, `remove`, and `tap` where a tap opens a card |
| `drawing.js` | Draws the filter on the map: gets what each layer needs and says what did not load. It brings the map's code, so the page loads it after the total |
| `map.js`, `basemap.js` | The map, its buttons, the order of the layers, the street map under it |
| `ui/` | The panels and controls: filters, totals, legend, tips, summary, problems, About |
| `filters.js`, `labels.js`, `chips.js`, `grid.js`, `palettes.js`, `context.js`, `stations.js`, `drill.js` | The rules: what counts, what things are called, sizes and colors, what the cards say |

`routes/+page.svelte` only wires these together.

## Quarterly refresh

NYPD updates the summons data quarterly. The data is built again every Monday
(`.github/workflows/data.yml`), and a run picks up new data on its own. After NYPD posts an update:

1. Check the run in the Actions tab: its summary line gives the newest date and the row count.
2. Open the site and check the newest month, the totals by vehicle type, and the About page.
3. If NYPD added or renamed a column, `fetch_summons.py` stops and says which; read the data
   dictionary before changing the script.
4. On January 1, New York time, the site turns the year by itself (`yearTurned` in `site/src/lib/state.js`, #56): the
   old year reads as a full one, and the new one can be picked, with a note that NYPD has not posted it yet. The map
   still opens on the newest year with data. The historic dataset (`bme5-7ty4`) takes the old year's rows later. The build
   keeps one copy of each summons, so nothing is counted twice.
5. When NYC Planning publishes a new district release, run `fetch_boundaries.py`, commit
   `data/reference/`, and update the release named here.

## Deploy

GitHub Pages, published from Actions at <https://bikestat.beta.nyc>. Anyone can open it, and search engines may
list it. Three workflows:

| Workflow | When | What |
|---|---|---|
| Build the data (`data.yml`) | Mondays, or by hand | Asks the City, builds the data, saves it, then starts the next one |
| Build and deploy (`deploy.yml`) | Every push to `main`, or by hand | Builds the site with the data saved last, and publishes it |
| Put back a saved version (`put-back.yml`) | By hand | The undo button: a whole old site, data included |

The saved data is in this repository's release named `data`, which does not expire. The newest five copies are
kept. So a change to a page goes live without asking the City for anything, also when its servers are down. If
a data run fails, the site stays as it is.

Nothing is saved, and the run fails, when a year is missing or has lost more than a tenth of its summonses since the
last copy (`scripts/check_data.py`), or when a file has a plate column (`scripts/no_plates.sh`). If NYPD really did
take that many back, run "Build the data" by hand with "Use what NYPD has now...". It is for fewer summonses, never
for a year that is all gone. Only `main` saves and publishes data.
Once a year NYPD takes the finished year out of its year-to-date file, months before it is in the historic one: our
last copy fills that gap (`pipeline/fetch_summons.py`), and the About page says so. If the end of the old year was
never posted, the page names those months, so a zero does not look like nobody got a summons.

**To change the data code** (`pipeline/`): after the merge, run "Build the data" by hand, or wait for Monday. A
push alone only packs the saved data again (`pipeline/repack.py`).

**To undo a release:** Actions tab > "Put back a saved version" > Run workflow > type the version, such as
`release-1.1`. It turns "Build and deploy" off, so nothing replaces the old site. To go on: fix the code, then
Actions tab > "Build and deploy" > Enable workflow > Run workflow. How to save a version is at the top of
`put-back.yml`.

Add the repository secret `SOCRATA_APP_TOKEN` for the City's higher rate limit. Built data is never committed.

Link previews use `site/static/img/social-card.png` (1200×630), named in the Open Graph and
`twitter:` tags in `site/src/app.html`. Its source is `design/social-card/`: `index.html` lays out
the card and `map.png` is a 3D shot of the live map (Midtown, all years, 2026-12-04). To redo it,
replace `map.png`, open `index.html` at 1200×630 in a browser, and screenshot the page.

Visits are counted with [GoatCounter](https://www.goatcounter.com) (open source, no cookies), on
BetaNYC's shared account at <https://betanyc.goatcounter.com>, through `site/static/js/betanyc-count.js`,
a copy of the canonical file in BetaNYC/betanyc-ai-workspace (`team/engineering/goatcounter/`). It
sends host + path only, never the `?` query or the `#`, so the map view and filters are never sent,
and it skips `localhost`. Not GoatCounter's own `count.js`, which always sends the query. What
it collects is on the About page, under "What we count about visits".

## Credits and license

A BetaNYC prototype. Built on patterns from BetaNYC's Crash Mapper (boundaries pipeline, app and
workflows), SLAM (basemap), and the POPS map (design tokens from the New York State Design System,
`@nysds/styles`, themed in BetaNYC colors and fonts).

Code: [MIT License](LICENSE), Copyright (c) 2026 BetaNYC, a project of the Fund for the City of
New York.

Text and other content BetaNYC made for BikeStat (this README, the site's words and About page):
[Creative Commons Attribution-ShareAlike 4.0 (CC BY-SA 4.0)](https://creativecommons.org/licenses/by-sa/4.0/),
BetaNYC, a project of the Fund for the City of New York.

The data stays under its publishers' terms. NYPD's and NYC DOT's datasets are NYC Open Data, and
the City basemap is NYC OTI's. BetaNYC's changes are listed under "What BetaNYC changed."
