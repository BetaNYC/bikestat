# Where NYPD's summons points sit

**Checked:** 2026-12-06, against LION release 26D. **Script:** `pipeline/check_point_position.py`
(run by hand, not in CI).

## The question

NYPD describes `latitude`, `longitude`, `x_coord_cd` and `y_coord_cd` as "the midblock of the
street segment where the violation was issued": in the column descriptions of
[57p3-pdcj](https://data.cityofnewyork.us/d/57p3-pdcj) (year to date), and in the data dictionary
attached to [bme5-7ty4](https://data.cityofnewyork.us/d/bme5-7ty4) (historic), whose column
descriptions on the portal are blank. BikeStat's map and About page used to repeat that. We
checked it.

## What we found

All 240,458 bike-type summonses BikeStat maps (BIKE, EBIKE, ESCOOTER, DBIKE, MOPED; 2018 to 2026):

| Where the point sits | Summonses | Share |
|---|---:|---:|
| Within 25 ft of a street corner | 204,613 | 85% |
| Within 25 ft of the middle of a street segment | 17,243 | 7% |
| Elsewhere | 18,602 | 8% |

Counted by map point, the median distance from a corner point to its corner is half a foot, so
these sit on the corner itself. The split is about the same for 2018 to 2021 (87% corner, 9%
mid-block) and for 2022 on (84% corner, 6% mid-block). By dataset: 2018 to 2025 (`bme5-7ty4`)
83% corner, 8% mid-block; 2026 (`57p3-pdcj`) 93% corner, 4% mid-block.

So most points are a corner, not a midblock. The data does not say which kind a given point is,
or why NYPD places them this way. Where on the block or corner the stop happened is not in the data.

## Method

- **Streets:** LION segments that are built streets (`FeatureTyp` 0, 6 or C; `Status` 2;
  `RW_TYPE` 1, 2, 3, 4 or 9, or a faux link to a divided street's centerline, `SegmentTyp` F with
  `RW_TYPE` 12) with a street name.
- **Corner:** a LION node where two or more differently named streets meet, using the generic view
  (`RB_Layer` G or B).
- **Middle of a segment:** the point halfway along each segment (any view).
- **Each NYPD point** is measured once, in feet (EPSG:2263), to the nearest corner and the nearest
  segment middle within 300 ft. A point within 25 ft of a corner, and no closer to a middle, is a
  corner; otherwise within 25 ft of a middle is mid-block; the rest are elsewhere.

## Run it again

1. Download LION from NYC Planning (Bytes of the Big Apple), for example
   `https://s-media.nyc.gov/agencies/dcp/assets/files/zip/data-tools/bytes/lion/nyclion_26d.zip`.
   Keep it out of git (46 MB).
2. DuckDB cannot read LION's curved line shapes, so convert once with pyogrio:

   ```
   uv run --with pyogrio --with geopandas --with pyarrow python -c "
   import pyogrio, sys
   for l in ['lion', 'node']:
       pyogrio.read_dataframe('lion/lion.gdb', layer=l).to_parquet(f'{sys.argv[1]}/{l}.parquet')
   " /path/to/lion_parquet
   ```

3. Build the summonses (`pipeline/build.py`), then:

   ```
   uv run --with duckdb python pipeline/check_point_position.py /path/to/lion_parquet
   ```
