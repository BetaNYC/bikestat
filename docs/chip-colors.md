# Chip colors: the numbered list

The colors of the five vehicle-type chips, every set we have used or tried, numbered so we can go
back to any of them. The code is `site/src/lib/palettes.js`; this page is the record of why each
set changed. **Never renumber or delete a set. Add the next number.**

- **Everyone sees:** set **8** (since 2026-12-05) (`DEFAULT_PALETTE` in `palettes.js`).
- **Try any set on the live site:** add `pal=<number>` to the link, for example
  <https://betanyc.github.io/bikestat/#/?pal=5>. The link keeps it while you move around.
- **Switch the default:** change `DEFAULT_PALETTE`, run `npm test` in `site/`, open a PR.

The tests (`site/tests/chips.test.mjs`) check the default and every later set: each chip reaches
3:1 contrast on every basemap fill the page draws, by its fill or by its outline (WCAG 2.2 SC
1.4.11); every pair of colors stays apart (CIE76 deltaE at least 15) in normal vision,
deuteranopia and protanopia; and no color is red, which is kept for the context layers. Sets 1 to
3 are kept as a record and are not tested.

| Set | Date | Where | Bicycle | E-bike | E-scooter | Moped | DBIKE | Outline | Why |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 2026-12-04 | commit 936e678 | `#2359a8` mid blue | `#b3261e` red | `#7b3fa0` purple | `#a15c00` amber-brown | `#4a4d4f` gray | white | First site |
| 2 | 2026-12-04 | commit 6b12a43 | `#1a4380` dark blue | `#8e1b14` dark red | `#5e2a85` purple | `#6e3e00` brown | `#222222` near-black | white | Darkened to reach 3:1 on every basemap fill, including the parks and water the page never draws |
| 3 | 2026-12-04 | commit b67a66f (#4) | `#1a4380` dark blue | `#005461` dark teal | `#5e2a85` purple | `#6e3e00` brown | `#222222` near-black | white | Red kept for the context layers (cyclist deaths, ghost bikes) |
| 4 | 2026-12-05 | PR #15 | `#2b5fd9` blue | `#a04800` orange | `#a0208f` magenta | `#400078` deep purple | `#151515` near-black | white | In set 3, Bicycle and E-scooter looked the same for red-green color-blind readers (deltaE 2.0), and blue, teal and black ran together on a phone. Set 4 keeps every pair apart, but the colors are still dark and hard to tell apart on a phone |
| 5 | 2026-12-05 | experiment | `#2f80ed` blue | `#f08c00` orange | `#e80098` hot pink | `#50e8f8` light cyan | `#1b1b1b` black | dark `#1b1b1b`, 1 px | A dark outline carries the 3:1 contrast, so the fills can be bright. Easier to tell apart for everyone, including blue-yellow color-blind readers (set 4's weak spot) |
| 6 | 2026-12-05 | experiment | `#2f80ed` blue | `#f08c00` orange | `#e80098` hot pink | `#50e8f8` light cyan **with dark dots** | `#1b1b1b` black | dark `#1b1b1b`, 1 px | Set 5 plus dark dots on the Moped chips: a dot in the middle of each flat chip and a dotted pattern on each 3D column (which has no outline). The light cyan stands out from the map, and Moped is told by more than its color |
| 7 | 2026-12-05 | experiment | `#2f80ed` blue | `#f08c00` orange | `#e80098` hot pink | `#50e8f8` light cyan with dark dots; **3D columns `#14b8d0` deeper cyan, denser dots** | `#1b1b1b` black | dark `#1b1b1b`, 1 px | On a phone the 3D Moped columns washed out: the map's light makes column tops paler than flat chips. The 3D pattern alone gets a deeper cyan (lit sides 3.7:1 on the street fills) and a dot every 5 px. Any deeper and it starts to read as the Bicycle blue |
| 8 | 2026-12-05 | experiment | `#2f80ed` blue | `#f08c00` orange | `#e80098` hot pink | `#50e8f8` light cyan with dark dots; 3D columns `#14b8d0` | `#1b1b1b` black | dark `#1b1b1b`, 1 px; **3D: a dark rim on every disc** | 3D columns cannot have an outline, so a thin dark ring (1 px wider than the disc, 0.75 px tall) sits over the top edge of every disc and every solid segment. Chips in a pile read apart, and every color gets an edge against the map |

## Checks, closest pair in each set

From the dataviz palette validator (OKLab, all pairs, light map surface `#f2f3f0`; 8 is the
target for color-blind separation, 15 the floor for normal vision).

| Set | Red-green color-blind | Blue-yellow color-blind | Normal vision |
|---|---|---|---|
| 4 | 11.1 | 4.7 | 20.6 |
| 5 | 15.8 | 13.1 | 28.5 |
| 6 | 15.8 | 13.1 | 28.5 (same colors as 5; the dots add a second cue) |
| 7, 8 | 15.8 | 13.1 | 28.5 (same flat colors as 5; 3D cyan deeper, and set 8 adds the 3D rims) |

## History of the 3D problem (sets 5 to 8)

- 3D columns cannot have outlines (MapLibre's fill-extrusion layer draws none), so a light cyan
  or orange column stands out less from the light map than its flat chip does. Seen on the map
  2026-12-05: readable, but cyan is the faintest. The 3D contrast test still covers the default
  set only. Set 6's dotted pattern was meant to fix the faint cyan columns; on a phone they still washed out, so set 7 deepens the 3D cyan. Set 8 adds a dark rim on every 3D disc and became the default on 2026-12-05.
