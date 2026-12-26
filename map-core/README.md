# map-core

Small pieces that BetaNYC's maps share. Plain JavaScript modules: no build step, no framework, nothing to install.
A piece belongs here only when at least two maps use it the same way. This folder is the one place to change them.
Each site keeps a copy, pinned to one commit.

| File | What it does |
|---|---|
| `shapes.js` | Distance, circles, point in a shape, which district a point is in, the box around points |
| `near.js` | "Near me": one location reading on a tap, is it good enough, and keeping that spot out of links |
| `columns.js` | 3D columns on a tilted map: one disk for one record, no limit, drawn by the graphics card, with tap finding |
| `piles.js` | Chips and discs: when a tilted map stands them up, their size in meters, and how a full pile keeps its mix |
| `packed.js` | Reads a small packed data file into lists of numbers |
| `packed.py` | Writes that file in a data build (standard library only) |
| `load.js` | One request for each file, a few tries, honest progress, "Try again", and only the newest answer draws |
| `report.js` | Checks and sends a "Report a data problem" |
| `betanyc-count.js` | The visit counter. No cookies. It leaves the `?` and `#` parts of the page's link out. A plain script, not a module |
| `check_core.mjs` | Says if a copy was changed by hand |
| `sync_core.mjs` | Copies the core into another repo |

## Copy it into a site

From a checkout of this repo:

```sh
node map-core/sync_core.mjs <commit> ../SLAM --to site/src/lib/core \
  --put betanyc-count.js=site/static/betanyc-count.js --put packed.py=pipeline/packed.py
```

- It takes the files from that commit, never unsaved work, and writes `CORE.json`: the commit and a checksum for each file.
- `betanyc-count.js` and `packed.py` are copied only if `--put` says where: outside the core folder, under the same name.
  The next run remembers.
- It stops, and changes nothing, if a file it would replace was changed by hand or is not ours, or if a file cannot be
  written or would land outside the other repo.
- It never deletes. When a file left the core, or `--put` gives it a new place, the old one stays and the run says so.
  Delete it yourself: `check_core.mjs` complains until an old file in the core folder is gone.
- It does not commit. Look at the change, run the site's tests, then commit.

Add this to the site's own tests, so a change by hand fails the check:

```js
import { checkCore } from '../src/lib/core/check_core.mjs';
test('the shared core is an unchanged copy', () => assert.deepEqual(checkCore(), []));
```

## Use it

```js
import { createLoader, latest } from './core/load.js';
import { unpack } from './core/packed.js';
import { columnLayer, diskSize } from './core/columns.js';

const { load, loadAll } = createLoader(); // one for the whole page
const meta = await load('data/meta.json');
const years = await loadAll(meta.years.map((y) => ({ url: `data/${y.file}`, size: y.bytes, as: unpack })),
  ({ done, total }) => bar(total ? done / total : null)); // null: we do not know, so do not guess

const columns = columnLayer({ id: 'columns', colors: ['#d55e00', '#0072b2'], size: (most, h) => diskSize(most, h, 1) });
map.addLayer(columns);
columns.set(spots); // [{ lon, lat, n: 5, runs: [[0, 3], [1, 2]] }]: 3 disks of color 0, then 2 of color 1
map.on('click', (e) => open(columns.hit(e.point.x, e.point.y, 8))); // gives back your own object, or null
```

- **Progress:** a browser does not tell a page how big a gzipped file will be. Write each file's size, before gzip, in
  your `meta.json` and pass it as `size`. Without it, `total` is 0 for a gzipped file until the file is here: show
  "Loading", not a made-up percent.
- **Stop waiting:** pass `signal`. The request stops too, unless something else on the page waits for the same file.
- **Packed files** are not gzipped by `packed.py`. GitHub Pages does it for `.bin`. Check any other host.
- **Files kept in memory:** the loader keeps what your reader gives back, not the raw file.
- **Near me:** make one `privateSpots()` for the visit, `add` every reading, and leave the map's place out of a link
  while `hides(lon, lat)` is true.
- **Towers after a phone wakes up:** a phone may take the graphics card away from a page in the background. MapLibre
  builds its own layers again but not a custom one, so `columnLayer` puts itself back, in the same place. The page does nothing.
- **Reports:** `reportBody` cuts the `?` and `#` parts off `pageUrl`. Name the `?` parameters that are safe in `keep`.
  Name and email are cut at their longest. No referrer is sent: the intake checks the `Origin`, and Chromium, Firefox and
  WebKit still send that. It cannot see a street address in the path itself (`/address/123-main-st/`): send another page's address then.
- **Visit counter:** if a page passes its own `path` or `title`, that is sent as it is. Leave out a `?`, a `#` and any address.

## Known limits

- **A tap at the very edge of the screen:** with `slop`, `hit` can find a column that stands just off the screen, or miss
  one whose foot is behind the viewer.
- **One file read in two ways**, such as `json` and `text`, is two requests. Read it one way.
- **Packed files:** a damaged count in the notes is caught when the file's length no longer fits. A small change that
  hides in the zeros after a column (at most 7 bytes) is not.

## Left out on purpose

These look alike in several maps, but are not the same, so each site keeps its own:

- Street maps, colors, words, layouts, and which records count.
- The number tags on tall columns: tag size and what they must keep clear of differ.
- MapLibre-built 3D columns (`stackColumns`): height scale, rims and side-by-side piles differ. `piles.js` has the parts that match.
- BoardStat's `chipGroups`: it rounds a full pile in another way, so sharing `mixChips` would change its chips.
- Reading part of a Parquet file, drawn shapes, and address search: one site each, or different rules.

## Change it

Change it here, with a test, in its own pull request. Then each site copies the new commit when it is ready.
Merge with a merge commit, not a squash, so that the commits other sites name stay in the history.
`betanyc-count.js` has an earlier home (see its first lines): change that one first.

```sh
node --test "map-core/tests/*.test.mjs"
python3 -m unittest discover -s map-core/tests
```
