# BikeStat Speed, Deploy, and Modularity Review

**Date:** 2026-12-25 · **Site:** <https://bikestat.beta.nyc/> · **Baseline commit:** `9283ec5`  
**Proof in this branch:** Plain-JS columnar store (`site/src/lib/store.js`, `pipeline/pack_summons.py`), removing DuckDB-WASM and Apache Arrow completely.

---

## 1. Recommendation

**Choose Option A (keep the SvelteKit codebase and replace the data engine, route encoding, and deploy coupling).** Do **not** rewrite BikeStat from scratch for speed.

- **BikeStat does not need DuckDB in the browser.** All nine years (2018–2026) total 240,561 summonses (46,774 in 2026) across 16,310 unique `(lat5, lon5, districts)` tuples. Aggregated to `(place, month, vehicle, law_code, command)` with exact `min`/`max` day-of-month, **2026 weighs 149 KB gzipped** (455 KB raw) and **all 9 years combined weigh 550 KB gzipped** (1.73 MB raw). Scanning typed arrays in plain JavaScript matches DuckDB 100% bit-for-bit in ~1–6 ms (desktop) and ~14 ms (4×-throttled phone), faster than DuckDB-WASM.
- **Measured proof on an identical local gzip build (3-run median, slow-4G phone):** removing DuckDB-WASM + starting data fetch in parallel with basemap probing cuts **first-visit usable time from 65.35 s to 10.25 s (6.4× faster)**, **first-visit wire size from 12.01 MB to 2.31 MB (-81%)**, **repeat-visit usable time from 40.73 s to 1.14 s (35.7× faster)** and **7.70 MB to 0.01 MB (-99.9%)**, and **"All years" from 26.22 s (5.10 MB) to 4.88 s (0.57 MB data + ~0.31 MB map tiles)**. It also removes a runtime single point of failure (`extensions.duckdb.org`, 668 KB per first visit) and shrinks `site/build/_app/` from **74 MB to 1.9 MB**.
- **Is BikeStat the best first pilot for shared patterns across the four sites?** **Yes — as an incremental extraction pilot, not a blank-slate rewrite.** BikeStat is the smallest, cleanest repo (2 routes, 15 `site/src/` files, 637 ms Vite build, 19/19 Playwright WCAG 2.2 AA checks, ~1.5 min CI deploy, no single-machine deploy). Merge Option A first so BikeStat is fast immediately, then use BikeStat as the first adopter when extracting shared packages (basemap, Socrata client, boundaries, WebGL2 3D towers for #27, and shared map chrome for #23/#28).

### Option A vs. Option B (phone 3-run medians)

| Dimension | Today (local BEFORE) | Option A: Keep code + fix bottlenecks | Option B: Full rebuild from scratch |
|---|---:|---|---|
| Phone first visit (usable / size) | 65.35 s / 12.01 MB | **10.25 s / 2.31 MB** measured (proof); **~6–7 s / ~1.7 MB** after route compaction | Same ~6–7 s / ~1.7 MB (MapLibre + basemap floor is ~1.2 MB) |
| Phone second visit (usable / size) | 40.73 s / 7.70 MB | **1.14 s / 0.01 MB** measured (proof) | Same ~1.1 s / 0.01 MB |
| Effort / risk | — | **1–2 days** (proof already built, passes all 59 pipeline + 19 a11y tests); **low risk** | **2–4 weeks** to re-verify 47 contract items & a11y edge cases; **medium-high risk** |
| Preserves existing Svelte 5 + a11y suite | Yes | **Yes (100%)** | Must rebuild or port every check |

---

## 2. Where the Time Goes and Why Visit 2 Re-downloads 7.87 MB

On live `https://bikestat.beta.nyc/` (phone, 1.6 Mbps, 150 ms RTT, 4× CPU), **the visitor waits 66.39 s before any total or grid circle appears** because four heavy steps run strictly in series (`site/src/routes/+page.svelte:712-795`, `site/src/lib/db.js:46-56`):
1. **0–4.3 s:** HTML + SvelteKit bundle (`nodes/2.*.js`, 365 KB gzipped) → FCP at 3.5–4.3 s.
2. **4.3–11.5 s:** `meta.json` (7.4 KB) → `chooseBasemap()` runs 2 sequential probe waves (~2.0 s) before creating MapLibre → `map.on('load')` waits for worker (152 KB), NYC OTI sprite/fonts/tiles (610 KB), and `routes/current.geojson` (950 KB wire / 7.63 MB raw JSON). Only **after** `map.on('load')` does `refresh()` start (`+page.svelte:789-793`).
3. **11.5–55.6 s (44.1 s):** `connect()` loads `duckdb-browser-eh.worker.js` (190 KB) and `duckdb-eh.*.wasm` (**7.85 MB gzipped / 34.2 MB raw**), and instantiates WebAssembly.
4. **55.6–66.4 s (10.8 s):** `loadYears()` awaits `connect()` *before* fetching `2026.parquet` (1.24 MB, 6.4 s), then DuckDB fetches `parquet.duckdb_extension.wasm` (**668 KB** from `extensions.duckdb.org`, ~3.4 s), ingests the Parquet, and runs 6 stats + 2 grid queries (20 ms query, 57 ms draw).

**Why the second visit downloads 7.87 MB again:** Per-URL CDP/Playwright traces prove **100% of the 7.87 MB re-download is `duckdb-eh.*.wasm` (7,847 KB)**; every other asset hits cache (`0 KB`). In Chromium's ephemeral/in-memory cache (`new_context()`, private browsing, or constrained mobile WebViews), a single 7.85 MB compressed / 34 MB uncompressed file exceeds the per-entry cache ceiling and misses every time. In a persistent desktop disk cache, `duckdb-eh.wasm` *does* cache—but only for **10 minutes** (`cache-control: max-age=600` is GitHub Pages' non-configurable ceiling), and every weekly Monday deploy or PR merge rewrites all static data files (`pipeline/build.py:224-230`), busting ETags even though summonses change only quarterly and bike routes annually.

**Bonus correctness bug found during parity testing:** `site/src/lib/sql.js:58` filters boroughs with `CAST(community_board / 100 AS INTEGER)`. In DuckDB, `/` is floating-point division and `CAST` rounds half-to-even, so Joint Interest Areas above `x50` land in the wrong borough: **1,982 Central Park summonses (CB 164) are counted in the Bronx**, **219 Prospect Park/Gateway summonses (CB 355, 356) in Queens**, and **734 Queens JIA summonses (CB 481, 482, 484) in Staten Island** (2,935 rows total). `pipeline/build.py:259` uses integer `// 100` for the borough polygons, and `sql.js:55` documents first-digit semantics. `store.js` uses `Math.floor(cb / 100)` to match the polygons and documentation.

---

## 3. Ranked Fixes by Phone Time Saved

| Rank | Fix | Phone time saved (first / repeat) | Wire saved (first) | Effort | Risk | Status |
|---:|---|---|---|---|---|---|
| 1 | **Drop DuckDB-WASM + Parquet → `BKS1` binary cube (`store.js`) + lazy per-year CSV + parallel startup** | **-55.1 s / -39.6 s** (65.4 → 10.3 s; 40.7 → 1.1 s) | **-9.70 MB** (12.01 → 2.31 MB) | 1 day | Low (100% parity verified, 19/19 a11y pass) | **Built & measured in this branch** |
| 2 | **Compact `routes/current.geojson` (915 KB gzip / 7.63 MB raw JSON) → delta-varint binary or PMTiles** | **~2.7–3.7 s** (est. from 544–733 KB at 1.6 Mbps) | **-544 KB** (all fields, 0-loss) to **-733 KB** (draw-only + lazy popups) | 1 day | Low | Measured file size (371 KB / 182 KB gzip); not wired in UI |
| 3 | **Parallelize `chooseBasemap()` with `meta.json` and drop serial probe wave 2 (`basemap.js:211-218`)** | **~1.5–2.0 s** (est. from 1.6 s phone probe trace) | 0 KB (eliminates 2 serial RTT chains before MapLibre starts) | 0.5 day | Low (keep `basemapSwitcher` error fallback) | Estimated from trace |
| 4 | **Content-hash data URLs in `meta.json` + decouple code deploys from data rebuilds (or serve via Cloudflare Pages free tier for `immutable` headers)** | **0 s first / ~1–8 s** on returning visits >10 min or post-deploy | Saves re-downloading unchanged JS/routes/summons after 10 min or Monday builds | 1 day | Low | Estimated (GitHub Pages caps `max-age=600`) |
| 5 | **Compress committed `data/reference/boundaries_wkb/*.csv` (~19 MB → ~5 MB `.csv.gz`, #17)** | 0 s (repo & CI only) | 0 KB visitor; faster CI checkout | 0.5 day | Very low | Tracked in #17 |

---

## 4. Deploy Review

- **Merge to live:** 1 min 15 s – 1 min 44 s across recent runs (median ~1 min 30 s; e.g., PR #30 took 97 s).
- **What can break deploy:** `.github/workflows/deploy.yml:59-101` runs every upstream fetch and `build.py` on **every push to `main`**. An NYC Open Data outage/schema change blocks even a 1-line CSS fix. Worse, `actions/cache` evicts `data/raw` after 7 days of inactivity—if a Monday cron misses by minutes or fails once, the cache expires and forces a cold download of all 240k summonses, routes, crashes, Overpass ghost bikes, and the 709 MB PAD file. Only station houses have a committed fallback (`data/reference/nypd_station_houses.json`); summonses, routes, crashes, and ghost bikes fail hard.
- **When a data source is down:** During a build, failure stops before `deploy-pages`, so **the existing live site stays up untouched**. At runtime today, if NYC OTI ArcGIS fails, `basemap.js` cleanly switches to OpenFreeMap Positron; however, if `extensions.duckdb.org` is down, **the current live site breaks completely** (fixed by our proof).
- **Undo a bad release:** `git revert` + push to `main` (~1.5 min if NYC Open Data is up; blocked if an upstream API is simultaneously failing). Separating data builds (weekly/manual workflow uploading a data artifact or branch) from site builds makes code deploys and rollbacks independent and <45 s.
- **Single-computer dependencies:** None for routine deploys (all in GitHub Actions). Only manual boundary-release updates (`fetch_boundaries.py`), social-card screenshots (`design/social-card/`), and LION corner audits (`check_point_position.py`) are run locally.

---

## 5. Modularity & Cross-Site Sharing

- **Mixed responsibilities inside BikeStat:** `site/src/routes/+page.svelte` (1,040 lines) combines map setup, 25+ MapLibre layers, data queries, popups, CSV export, legend, desktop summary, phone sheet, and CSS. `site/src/lib/chips.js` mixes SQL builders, palette constants, 3D polygon geometry, and UI copy; `site/src/lib/palettes.js:66` reads `location.hash` at module import time (global side effect); `pipeline/build.py` + `deploy.yml` couple code deploys with data fetches.
- **Shared across the four BetaNYC sites (`bikestat`, `SLAM`, `BoardStat`, and a sister site):**
  - `site/src/lib/basemap.js` (copied nearly verbatim from `SLAM`, adding `positron` + `lighten()`; `BoardStat` uses self-hosted Protomaps PMTiles instead).
  - `pipeline/soda.py` (polite 2 s Socrata client duplicated in `SLAM`'s `net.py`, `BoardStat`'s `Soda`, and a sister site).
  - `pipeline/fetch_boundaries.py`, `assign_sql`, and `areaLabel`/`matchesArea` (NYC Planning 26c boundaries & labels, duplicated across all four).
  - `site/src/lib/chips.js` tilt/disc math (shared with `BoardStat`'s `piles.js`, `SLAM`'s `c311Display.js`/`columns.js`, and a sister site).
  - BetaNYC NYSDS CSS theme (`app.css`), GoatCounter privacy counter (`betanyc-count.js`), and Playwright/axe test harness (`site/e2e/a11y.spec.js`, copied from `SLAM`).
- **Best shared packages & what sharing would cost:** Extract two small, framework-agnostic packages: (1) a Python `betanyc-nyc-data` package (Socrata client, release-pinned boundary fetcher, DuckDB `assign_sql`, geocoder) and (2) a plain-JS `@betanyc/map-core` package (`basemap.js`, `areaLabel`/`matchesArea`, WebGL2 3D columns, `betanyc-count.js`, NYSDS theme tokens). **What is lost by sharing:** single-PR iteration speed (tweaks like BikeStat's `LIGHTEN_FILL` or Moped 3D rims require package versioning/bumps), bundler assumptions (`BoardStat` v2 uses bundler-free ES modules + import maps, so shared JS must avoid Svelte-only exports), and premature data-layer coupling (BikeStat's 240k quarterly rows fit in a 149 KB/yr plain-JS binary cube, whereas larger daily datasets need different storage/tiling).

## Second Check (same day, separate test)

- **Counting:** 400 random filter mixes, 13 queries each, run in DuckDB and in `store.js` over all 240,561 summonses: 5,200 of 5,200 match, with the borough rule corrected in both.
- **Borough error confirmed on today's site:** Bronx, January 2018 to September 2026, says 13,813 and should say 11,831 (Central Park was counted in the Bronx). 2,935 summonses are affected in all.
- **Speed (one run, all traffic slowed, web workers too):** first visit to first total 63.0 s today, 9.1 s here; 12.0 MB today, 2.3 MB here.
- **Looks:** the zoomed-in and 3D views are the same, pixel for pixel, at 1440x900.
- **CSV download:** same rows, columns and values as today in a real browser. The first version wrote x and y as `994794.0`; fixed to `994794`.
- GitHub Pages does compress files of this type (`application/octet-stream`).

## 6. What Was Not Tested

- Real mobile hardware (iOS Safari / Android Chrome) and real cellular networks; all phone timings use Chromium 1.6 Mbps / 150 ms / 4× CPU throttling.
- Screen readers (VoiceOver, NVDA, TalkBack) beyond automated axe-core + Playwright focus/ARIA checks.
- End-to-end browser click of "Download these summonses (CSV)" (the lazy `downloadRows` engine was parity-verified in Node against DuckDB over the real 2024–2026 data, not via browser download dialog).
- OpenFreeMap fallback rendering and runtime ArcGIS-failure switching in the live benchmark (covered by unit tests in `site/tests/basemap.test.mjs`).
- Full 7-viewport visual layout sweep (`377x580`, `466x678`, `669x820`, `820x1180`, `951x537` — Playwright a11y ran `1440x900`, `768x1024`, `390x844`, and `320x568`).

---

## Appendix A: Behavioral Contract (47 Items)

Every behavior BikeStat provides today and the test covering it. Any rebuild or refactor must preserve all 47.

| # | Behavior | Source (`file:line`) | Current test coverage |
|---:|---|---|---|
| 1 | Map page (`/`) fills viewport with header (BetaNYC logo, title, subtitle, "About the data" link), map, right-hand panel (desktop), bottom bar + sheet (phone) | `site/src/routes/+page.svelte:799-907` | `site/e2e/a11y.spec.js` (partial: layout/axe) |
| 2 | About page (`/about/`) shows methodology, data sources & dates, "What BetaNYC changed", context/station-house caveats, visit privacy, AI disclosure, licenses, and "Back to the map" returning to saved `#/` view | `site/src/routes/about/+page.svelte:1-40`, `site/src/lib/About.svelte:1-212` | `site/e2e/a11y.spec.js:50,217` (axe, 320 px, `#sources` scroll) |
| 3 | Default initial filter: newest year's months (`YYYY-01` to `max_month`), citywide, all 5 vehicle types on, no code, retired/ctx/sh off | `site/src/lib/state.js:11-26` | `site/tests/state.test.mjs:9` |
| 4 | Date filter: From/To month & year selects clamped to `[min_month, max_month]` and auto-ordered when `startDate > endDate` | `site/src/lib/Filters.svelte:25-33,55-68` | `site/tests/state.test.mjs:29` (hash clamp only; UI: no test) |
| 5 | Date presets: "`<year>` so far", previous full year, and "All years" | `site/src/lib/Filters.svelte:34-40,70-74` | no test |
| 6 | Area types: Citywide, Borough, Community Board, City Council, State Assembly, State Senate, Police Precinct (spatial), Neighborhood (NTA) | `site/src/lib/sql.js:52`, `site/src/lib/Filters.svelte:77-102` | `site/tests/sql.test.mjs:53`, `site/e2e/a11y.spec.js:114,135` (partial) |
| 7 | Pick an area by clicking its polygon on the map or selecting from dropdown; lists >40 items show multi-word search matching every word including borough | `site/src/routes/+page.svelte:470-496,753-755`, `site/src/lib/Filters.svelte:85-100`, `site/src/lib/labels.js:85-88` | `site/tests/labels.test.mjs:40` (matcher only; map click: no test) |
| 8 | Neighborhoods display `"Name (Borough)"` using NYC Planning `boroname` (stripping duplicate trailing borough) while keeping NTA name as filter/link ID; JIAs show names from `jia_names` | `site/src/lib/labels.js:61-82`, `pipeline/fetch_boundaries.py:114-147` | `site/tests/labels.test.mjs:21,32`, `pipeline/tests/test_pipeline.py:165` |
| 9 | Picking an area flies map to bounds (accounting for pitch via `probe` jumps), dims outside (`area-dim`), and draws white halo + dark outline over chips/columns | `site/src/routes/+page.svelte:486-548,681-686` | no test |
| 10 | Switching area type clears old `identifier` immediately so concurrent filter clicks never report totals for the old area | `site/src/routes/+page.svelte:473` | `site/e2e/a11y.spec.js:135` |
| 11 | Vehicle type toggles (`BIKE`, `EBIKE`, `ESCOOTER`, `DBIKE`, `MOPED`), per-type `only`, and `All types`; all unchecked returns 0 rows, never all rows | `site/src/lib/Filters.svelte:41-43,104-119`, `site/src/lib/sql.js:21-26` | `site/tests/sql.test.mjs:14` (SQL), `site/tests/store.test.mjs` |
| 12 | Vehicle labels show plain name + code (`Bicycle (BIKE)`), except `DBIKE` shown as code alone (undefined by NYPD) | `site/src/lib/labels.js:12-27` | `site/tests/labels.test.mjs:6` |
| 13 | Violation code dropdown lists all codes citywide across all years, ordered by frequency, no counts, grouping `NYC` and `NYCTRR` as one "NYC Traffic Rules" law while preserving unknown codes from links | `site/src/lib/sql.js:32-50,82-92`, `site/src/lib/Filters.svelte:44-50,121-128` | `site/tests/sql.test.mjs:27,40`, `site/tests/labels.test.mjs:12` |
| 14 | Stats panel shows total summonses, unmapped count notice when `n > mapped`, and 5 breakdowns: by vehicle type, top 10 violation codes, by year, by month SVG bar chart (with 0-count months filled), top 10 issuing commands (`rpt_owning_cmd`) | `site/src/lib/Stats.svelte:1-123` | `site/tests/sql.test.mjs`, `site/tests/store.test.mjs` (UI rendering: partial in `a11y.spec.js`) |
| 15 | Interactive drill-down: clicking a vehicle row, violation code row, year row, or month SVG bar filters to it; clicking again restores prior range/all; works via Enter/Space on keyboard | `site/src/lib/drill.js:1-65`, `site/src/lib/Stats.svelte:16,58-107` | `site/tests/drill.test.mjs:1-58`, `site/e2e/a11y.spec.js:173` |
| 16 | "Applied" filter chips above totals (and in desktop floating summary when panel hidden) clear individual filters (`veh`, `code`, `dates`) or `Clear all` | `site/src/lib/drill.js:44-65`, `site/src/lib/Stats.svelte:43-50`, `site/src/routes/+page.svelte:850-867` | `site/tests/drill.test.mjs:43`, `site/e2e/a11y.spec.js:173` |
| 17 | Grid mode zoomed out (`zoom < 12.6`, or `< 12.5` with area picked) or when dense (>40,000 flat chips or >12,000 3D points): count-weighted circles sized by `sqrt((n-1)/(max-1))` against citywide/filter max; clicking circle zooms in | `site/src/lib/sql.js:100-163`, `site/src/lib/chips.js:167-177`, `site/src/routes/+page.svelte:758-763` | `site/tests/sql.test.mjs:69-85`, `site/tests/chips.test.mjs:13,273` |
| 18 | Flat stacked chips mode zoomed in: up to 12 chips per NYPD point in `CATEGORIES` order (proportional largest-remainder mix past 12, rare categories keep ≥1 chip), Moped dark center dot, collision-sorted total label above full stacks | `site/src/lib/chips.js:187-237`, `site/src/routes/+page.svelte:649-665` | `site/tests/chips.test.mjs:25-56,313` |
| 19 | 3D extruded columns mode (`pitch >= 10°`, flat again `<= 5°`, 3D/2D button eases to 60°/0°): uncapped proportional column height (scaled to ≤300 px tallest in view), individual discs ≤12 / solid category bands >12, Moped dotted pattern (`#14b8d0`), 3D dark rims on every disc/segment, elevated total labels | `site/src/lib/chips.js:100-163,254-298`, `site/src/routes/+page.svelte:432-468,666-685` | `site/tests/chips.test.mjs:58-97,273-311`, `site/e2e/a11y.spec.js:232` |
| 20 | Color palettes: numbered list (sets 1–8, default 8), selectable via `#/?pal=<n>`, WCAG 1.4.11 3:1 contrast on all lightened basemap fills, CIE76 ΔE ≥ 15 in normal/deuteranopia/protanopia, no red summons color | `site/src/lib/palettes.js:1-66`, `docs/chip-colors.md` | `site/tests/chips.test.mjs:119-256` |
| 21 | Point detail popup: tapping a chip/column shows count, exact `first` to `last` date, block/corner caveat, breakdown by vehicle type and top 8 violation codes, and district names | `site/src/routes/+page.svelte:559-570`, `site/src/lib/sql.js:139-149` | `site/tests/store.test.mjs` (popup HTML: no test) |
| 22 | Bike routes overlay: NYC DOT `current.geojson` drawn by facility class (`I`, `II`, `III`, `L`) + Greenway casing; click opens route popup; `retired.geojson` off by default, lazy-loaded when checked (`retired=1`) | `site/src/routes/+page.svelte:572-583,617-644`, `site/src/lib/labels.js:90-96` | no test |
| 23 | Context layer ("Cyclist deaths and ghost bikes", `ctx=1`, off by default): lazy-loaded, ignores ALL filters (dates/vehicles/codes/areas), draws red ring-with-X deaths (2012 on), red pin ghost bikes, and linked-pair soft circle + dashed line; clicking either opens single pair card; never computes correlation numbers | `site/src/lib/context.js:1-169`, `site/src/routes/+page.svelte:585-623` | `site/tests/context.test.mjs:1-118`, `pipeline/tests/test_pipeline.py:345-467` |
| 24 | Station houses layer ("NYPD station houses", `sh=1`, off by default): lazy-loaded 78 precinct houses as theme-blue shields (never red), ignores ALL filters, card shows name/address/single nyc.gov source link and no summons counts | `site/src/lib/stations.js:1-66`, `site/src/routes/+page.svelte:625-652` | `site/tests/stations.test.mjs:1-62`, `pipeline/tests/test_pipeline.py:473-620` |
| 25 | Street basemap: NYC OTI `NYC_Basemap_v3` with relative URLs absolutized, busy/transit layers hidden, fills/lines lightened & desaturated (street names stay ≥4.5:1); falls back to OpenFreeMap Positron on startup timeout/error or mid-visit City tile/sprite error, preserving overlays & swapping label font | `site/src/lib/basemap.js:1-298`, `site/src/routes/+page.svelte:724-740` | `site/tests/basemap.test.mjs:1-262` |
| 26 | URL hash state (`#/?start=&end=&geo=&id=&veh=&code=&retired=&ctx=&sh=&pal=&lat=&lng=&zoom=&pitch=&bearing=`): round-trips all filters & 3D camera, accepts legacy `NYCTRR` code links and legacy `ctx=deaths,ghosts` links, ignores invalid/out-of-NYC values | `site/src/lib/state.js:1-87` | `site/tests/state.test.mjs:1-73` |
| 27 | CSV download: exports filtered summonses with all 20 published/placed fields + `neighborhood_label`, keeping NYPD's raw `chg_law_cd`, sorted by `violation_date, evnt_key`, never containing plate columns | `site/src/routes/+page.svelte:675-692`, `site/src/lib/sql.js:165-171`, `site/src/lib/store.js:341-394` | `site/tests/sql.test.mjs:88`, `pipeline/tests/test_pipeline.py:210` (browser download: no test) |
| 28 | Collapsible Legend ("Hide legend" / "Show legend"): starts open on desktop, folded on phone, remembered in `localStorage` (`bikestat.legend`), auto-folds on phone when picking an area | `site/src/routes/+page.svelte:113-118,492,704-707,810-848` | no test |
| 29 | Collapsible Desktop Filters panel ("Hide filters" / "Show filters"): gives map full width, calls `map.resize()`, shows floating summary + applied chips, remembered in `localStorage` (`bikestat.filters`) | `site/src/routes/+page.svelte:81-88,708,850-867` | `site/e2e/a11y.spec.js:42,90,173` |
| 30 | Dismissible Map tips ("Hide map tips" / "Map tips" pill): hidden until a note exists, steps aside on phone while a popup card is open, remembered in `localStorage` (`bikestat.tips`); backup-basemap notice stays visible when tips closed | `site/src/routes/+page.svelte:60-66,709,869-887` | `site/e2e/a11y.spec.js:56` (credit overlap only) |
| 31 | Phone behavior (`<768px`): panel is full-height sheet toggled by bottom bar showing total + place + dates; picking an area closes sheet and focuses bar; bottom bar grows to show long wrapped NTA names without clipping | `site/src/routes/+page.svelte:494,890-900,1010-1039` | `site/e2e/a11y.spec.js:68,99,114` |
| 32 | Keyboard & focus accessibility: skip link opens panel & keeps URL filters; Escape closes phone sheet (clearing search box first); `inert` blocks Tab behind phone sheet; focus stays nearby when chip/bar/panel/card disappears; visible focus rings on all stops; map credit never covered by map tip | `site/src/routes/+page.svelte:69-105,137,805` | `site/e2e/a11y.spec.js:56-215` |
| 33 | Screen-reader live region (`main > p.vh[role=status]`) announces updated total, place, and date span even when panel is hidden | `site/src/routes/+page.svelte:201,804` | `site/e2e/a11y.spec.js:135,191` |
| 34 | WCAG 2.0, 2.1, and 2.2 Level A & AA automated axe checks pass with 0 serious/critical violations on map (open & hidden) and About page at desktop & phone; Svelte build fails on any `a11y*` compiler warning | `site/vite.config.js:15`, `site/e2e/a11y.spec.js:42-54` | `site/e2e/a11y.spec.js:42-54`, `npm run build` |
| 35 | Privacy: license plates (`reg_plate_num`, `reg_state_cd`) are excluded in Socrata `$select`, blocked in `build.py`, blocked in `pack_summons.py`, and guarded by `grep` before Pages upload | `pipeline/fetch_summons.py:42`, `pipeline/build.py:194-196`, `.github/workflows/deploy.yml:116-120` | `pipeline/tests/test_pipeline.py:114,210,242` |
| 36 | Privacy-safe visit counter: GoatCounter via `betanyc-count.js`, no cookies, sends host + path only (strips `?` and `#`), skips `localhost`/frames/prerender | `site/static/js/betanyc-count.js:1-95`, `site/src/app.html:32` | no test in this repo |
| 37 | Data credits & ODbL license: NYC OTI + Powered by Esri basemap credit; OSM ODbL attribution on map when `ctx=1`, in `ghost_bikes.geojson`, and in `ghost_bikes.LICENSE.txt`; NYC Open Data dataset links in About & popups | `site/src/lib/basemap.js:24`, `site/src/lib/context.js:116-169`, `pipeline/context.py:165-179` | `site/tests/basemap.test.mjs:39`, `site/tests/context.test.mjs:70`, `pipeline/tests/test_pipeline.py:390` |
| 38 | Disclaimers & methodological honesty: summonses are enforcement records (not crash/danger); 85% corner / 7% midblock LION audit; no correlation numbers; `DBIKE` undefined; preliminary crash counts; station-house block caveat; "BetaNYC modified" notice | `site/src/lib/About.svelte:20-169`, `site/src/lib/Filters.svelte:117-146` | `site/tests/context.test.mjs:96`, `site/tests/stations.test.mjs:60` (partial) |
| 39 | Deduplication across YTD (`57p3-pdcj`) and Historic (`bme5-7ty4`) summonses keeping YTD copy per `evnt_key` | `pipeline/build.py:98-107` | `pipeline/tests/test_pipeline.py:204` |
| 40 | Point merging: nearby NYPD map points within 3/4 `lat5`/`lon5` units (~3.4 m) merge to busiest point for drawing while preserving raw `latitude`/`longitude` | `pipeline/build.py:148-183` | `pipeline/tests/test_pipeline.py:182,228` |
| 41 | Spatial district placement: `ST_Within` before boundary touch, tie-break by lowest `cartodb_id`, pinned to one NYC Planning release (`26c`), validated against PAD release | `pipeline/build.py:67-87`, `pipeline/fetch_boundaries.py:72-83`, `pipeline/fetch_station_houses.py:287-300` | `pipeline/tests/test_pipeline.py:220,382,566` |
| 42 | Polite upstream fetching: 2 s Socrata spacing, `Retry-After` honored, exponential backoff, `rowsUpdatedAt` skip, quarterly Overpass & NYPD/PAD caching with validation stops | `pipeline/soda.py`, `pipeline/fetch_*.py` | `pipeline/tests/test_pipeline.py:62-340,473-610` |
| 43 | Ghost bike ↔ crash linking (`tag` ≤300 m exact date; `nearby` ≤50 m within 0–120 d), 1-to-1 greedy best-first matching | `pipeline/context.py:194-281` | `pipeline/tests/test_pipeline.py:418-467` |
| 44 | Social preview card (`og:*` and `twitter:*` meta tags, 1200×630 PNG) and `noindex, nofollow` prototype meta tag | `site/src/app.html:6-24` | no test |
| 45 | NYSDS tokens (`@nysds/styles`) themed with BetaNYC blue and Poppins/Roboto fonts (NYS agency fonts not used) | `site/src/routes/+layout.svelte:1-12`, `site/src/app.css:1-18` | `site/tests/stations.test.mjs:14` (blue token only) |
| 46 | Error alerts (`role="alert"`) when `meta.json`, summons data, context layer, or station houses fail to load | `site/src/routes/+page.svelte:208,601,636,716,907`, `site/src/routes/about/+page.svelte:24` | no test |
| 47 | Map zoom/compass controls (`NavigationControl`) + custom 3D/2D `TiltControl` | `site/src/routes/+page.svelte:446-468,729-730` | `site/e2e/a11y.spec.js:232` (3D label only) |

---

## Appendix B: Raw Benchmark Numbers

All benchmarks run on a 15-core Apple Silicon Mac with Chromium (`--use-angle=metal --disable-quic`), 3 runs each (medians reported). Phone = 390×844, 1.6 Mbps, 150 ms RTT, 4× slower CPU; Desktop = 1440×900, unthrottled.

### B.1 Live Site (`measure.py`, 3-run medians)

| Page | Device | First visit: FCP / LCP / last byte / size / reqs | Repeat visit: FCP / LCP / last byte / size |
|---|---|---|---|
| `https://bikestat.beta.nyc/` | Phone | 3.52 s / 65.55 s / 65.20 s / **12.23 MB** / 45 | 0.10 s / 42.42 s / 41.49 s / **7.87 MB** |
| `https://bikestat.beta.nyc/` | Desktop | 0.24 s / 0.27 s / 1.60 s / **12.30 MB** / 49 | 0.04 s / 0.04 s / 0.43 s / **7.87 MB** |
| `https://bikestat.beta.nyc/about/` | Phone | 1.64 s / 1.88 s / 2.54 s / **0.18 MB** / 26 | 0.06 s / 0.07 s / 0.29 s / **0.00 MB** |
| `https://bikestat.beta.nyc/about/` | Desktop | 0.30 s / 0.38 s / 0.67 s / **0.17 MB** / 26 | 0.04 s / 0.04 s / 0.14 s / **0.00 MB** |

*Note vs. baseline table:* Phone numbers match almost identically (12.23 MB / 65.2 s vs. 12.23 MB / 65 s; repeat 7.87 MB / 41.5 s vs. 7.87 MB / 41 s). Desktop `last_byte_s` measured 1.60 s (3-run median) vs. 4.4 s in the single-run baseline, attributable to CDN edge cache warmth; transfer sizes are identical (12.30 MB / 7.87 MB).

### B.2 Local BEFORE vs. Local AFTER (`scripts/bench.py`, identical gzip static server + throttling proxy, 3-run medians)

| Metric | Live (`bench.py`) | Local BEFORE (DuckDB-WASM) | Local AFTER (Plain-JS `BKS1`) | Delta (Local BEFORE → AFTER) |
|---|---:|---:|---:|---:|
| **Phone first visit — FCP** | 4.35 s | 4.22 s | 3.90 s | -0.32 s |
| **Phone first visit — usable** (totals + map tips) | 66.39 s | **65.35 s** | **10.25 s** | **-55.10 s (6.4× faster)** |
| **Phone first visit — last byte** | 66.11 s | 65.05 s | 15.11 s | -49.94 s (4.3× faster) |
| **Phone first visit — wire size** | 12.23 MB | **12.01 MB** | **2.31 MB** | **-9.70 MB (-81%)** |
| **Phone repeat visit — usable** | 42.42 s* | **40.73 s** | **1.14 s** | **-39.59 s (35.7× faster)** |
| **Phone repeat visit — last byte** | 41.49 s* | 40.16 s | 0.95 s | -39.21 s (42.3× faster) |
| **Phone repeat visit — wire size** | 7.87 MB* | **7.70 MB** | **0.01 MB** | **-7.69 MB (-99.9%)** |
| **Desktop first visit — usable** | 1.82 s | **2.18 s** | **0.63 s** | **-1.55 s (3.5× faster)** |
| **Desktop first visit — wire size** | 12.30 MB | **12.08 MB** | **2.38 MB** | **-9.70 MB (-80%)** |
| **Desktop repeat visit — usable** | 0.94 s | **0.86 s** | **0.27 s** | **-0.59 s (3.2× faster)** |
| **Desktop repeat visit — wire size** | 7.87 MB | **7.70 MB** | **0.01 MB** | **-7.69 MB (-99.9%)** |
| **Phone action: Pick Community Board → MN11** | 1.27 s (174 KB) | 1.34 s (173 KB) | 1.32 s (173 KB) | -0.02 s (bounded by `community_board.geojson`) |
| **Phone action: Drill down E-bike bar** | 0.08 s | 0.10 s | 0.08 s | -0.02 s |
| **Phone action: "All years" (2018–2026)** | 26.65 s (5.12 MB) | **26.22 s (5.10 MB)** | **4.88 s (0.88 MB†)** | **-21.34 s (5.4× faster)** |
| **Phone action: Toggle Context layer** | 0.47 s (34 KB) | 0.59 s (33 KB) | 0.54 s (33 KB) | -0.05 s |
| **Phone action: Toggle 3D columns (zoom 14)** | 0.57 s | 0.53 s | 0.50 s | -0.03 s |
| **Desktop action: "All years" (2018–2026)** | 0.58 s (5.50 MB) | **0.42 s (5.49 MB)** | **0.06 s (0.57 MB)** | **-0.36 s (7.0× faster)** |
| **Phone initial grid query (`query_ms`)** | 20 ms | 20 ms | 14 ms | -6 ms |

\* From `measure.py` live phone repeat run. † On phone, 0.57 MB is the 8 `.bin` files (2018–2025) and ~0.31 MB is basemap tiles still streaming after flying to MN11; desktop measures the pure 568.7 KB data transfer.

### B.3 Data Size Comparison (Measured on Live 2018–2026 Data)

| File / Layer | Current (raw / gzip) | Compact `BKS1` / binary (raw / gzip) | Savings (gzip) |
|---|---:|---:|---:|
| Summons 2026 (46,774 rows → 29,826 facts, 7,346 places) | 1,258 KB / **1,241 KB** | 455 KB / **149 KB** | **-88.0%** |
| Summons 2018–2025 (8 older years, per-year files) | 4,629 KB / **4,565 KB** | 1,668 KB / **568 KB** | **-87.6%** |
| Summons all 9 years combined (1 file: 132,356 facts, 16,310 places) | 5,887 KB / **5,806 KB** | 1,728 KB / **550 KB** | **-90.5%** |
| DuckDB-WASM runtime (`wasm` + worker + `parquet` ext + JS) | ~36,500 KB / **~8,850 KB** | **0 KB / 0 KB** | **-100%** |
| Bike routes `current.geojson` (24,461 features, 58,111 vertices) | 7,625 KB / **915 KB** | 828 KB / **371 KB** (0-loss) or **182 KB** (draw-only) | **-59% to -80%** |
| Built `site/build/_app/` total | **74 MB** | **1.9 MB** | **-97.4%** |

---

## Appendix C: Ideas for Future Work (Out of Scope for Speed Fix)

- **Shared WebGL2 3D towers (#27), shared map layout (#23), NYSDS controls (#24), and privacy-safe "Near me" (#28):** implement once BikeStat is on the DuckDB-free store (in-memory `lat5`/`lon5` typed arrays make a 1,000-foot "Near me" query a <1 ms local scan with zero network requests).
- **Decouple data builds from code deploys:** run data fetches on a dedicated weekly/manual workflow that publishes a versioned data artifact; push-to-`main` deploys only rebuild SvelteKit (~30–45 s) and never fail on NYC Open Data hiccups.
- **Evaluate Cloudflare Pages (free tier)** if long-lived `immutable` caching beyond GitHub Pages' 10-minute `max-age=600` ceiling is wanted across all BetaNYC static maps.
