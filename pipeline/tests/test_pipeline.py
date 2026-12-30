"""Pipeline unit tests. Run from the repo root:

    uv run --no-project --with "duckdb>=1.3,<2" python -m unittest discover -s pipeline/tests -v

No network calls: the portal client is driven with a fake curl, clock and sleep. The build test
uses small real samples of the two summons datasets (pipeline/tests/fixtures, plates never
downloaded) and the committed 26d boundaries; DuckDB loads its spatial extension.
"""
import hashlib
import json
import os
import pathlib
import shutil
import sys
import tempfile
import types
import unittest

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

import build
import context
import fetch_boundaries
import fetch_crashes
import fetch_ghost_bikes
import fetch_routes
import fetch_station_houses
import fetch_summons
import soda

FIX = HERE / "fixtures"


def meta_with(*names, id="57p3-pdcj", name="Moving Violation B Summons (Year to Date)"):
    cols = [{"fieldName": n} for n in names] + [{"fieldName": ":@computed_region_abcd"}]
    return {"id": id, "name": name, "rowsUpdatedAt": 1700000000, "columns": cols}


SUMMONS_COLS = ["evnt_key", "violation_date", "violation_time", "chg_law_cd", "violation_code", "veh_category",
                "city_nm", "rpt_owning_cmd", "x_coord_cd", "y_coord_cd", "latitude", "longitude", "juris_cd"]


class FakeCurl:
    """Stands in for subprocess.run(curl ...): writes the body and headers curl would write."""

    def __init__(self, responses):
        self.responses = list(responses)  # (http_code, body, headers_text) or ("exit", code)
        self.calls = []

    def __call__(self, argv, **kw):
        self.calls.append(argv)
        r = self.responses.pop(0)
        if r[0] == "exit":
            return types.SimpleNamespace(returncode=r[1], stdout="", stderr="boom")
        code, body, head = r
        pathlib.Path(argv[argv.index("-o") + 1]).write_bytes(body)
        pathlib.Path(argv[argv.index("-D") + 1]).write_text(head)
        return types.SimpleNamespace(returncode=0, stdout=str(code), stderr="")


class FakeTime:
    def __init__(self):
        self.now, self.slept = 0.0, []

    def clock(self):
        return self.now

    def sleep(self, s):
        self.slept.append(s)
        self.now += s


class SodaTest(unittest.TestCase):
    def test_retry_after_seconds_and_missing(self):
        self.assertEqual(soda.retry_after({"Retry-After": "7"}), 7.0)
        self.assertIsNone(soda.retry_after({}))
        self.assertIsNone(soda.retry_after({"Retry-After": "soon"}))

    def test_parse_headers_takes_last_block(self):
        text = "HTTP/1.1 301 Moved\r\nLocation: x\r\n\r\nHTTP/2 429\r\nretry-after: 3\r\n\r\n"
        self.assertEqual(soda.parse_headers(text), {"Retry-After": "3"})

    def test_columns_skip_socrata_computed(self):
        self.assertEqual(soda.columns(meta_with("a", "b")), ["a", "b"])

    def test_url_keeps_soql_readable(self):
        u = soda.Portal.url("/resource/x.csv", {"$where": "veh_category in ('BIKE')", "$limit": 5})
        self.assertIn("$where=veh_category%20in%20('BIKE')", u)
        self.assertIn("$limit=5", u)

    def test_paces_two_seconds_and_sends_token_header_only_when_set(self):
        t = FakeTime()
        run = FakeCurl([(200, b"a", "HTTP/2 200\r\n\r\n"), (200, b"b", "HTTP/2 200\r\n\r\n")])
        p = soda.Portal("tok", sleep=t.sleep, clock=t.clock, run=run)
        self.assertEqual(p.get("/x"), b"a")
        self.assertEqual(p.get("/y"), b"b")
        self.assertEqual(t.slept, [2.0])
        self.assertIn("X-App-Token: tok", run.calls[0])
        none = soda.Portal(None, run=FakeCurl([]))
        self.assertFalse(any("X-App-Token" in h for h in none.headers))

    def test_honors_retry_after_on_429(self):
        t = FakeTime()
        run = FakeCurl([(429, b"", "HTTP/2 429\r\nRetry-After: 30\r\n\r\n"), (200, b"ok", "HTTP/2 200\r\n\r\n")])
        p = soda.Portal(None, sleep=t.sleep, clock=t.clock, run=run)
        self.assertEqual(p.get("/x"), b"ok")
        self.assertIn(30.0, t.slept)
        self.assertEqual(p.requests, 2)

    def test_stops_on_403(self):
        t = FakeTime()
        p = soda.Portal(None, sleep=t.sleep, clock=t.clock, run=FakeCurl([(403, b"no", "HTTP/2 403\r\n\r\n")]))
        with self.assertRaises(SystemExit):
            p.get("/x")

    def test_gives_up_after_tries(self):
        t = FakeTime()
        p = soda.Portal(None, sleep=t.sleep, clock=t.clock, run=FakeCurl([("exit", 28)] * soda.TRIES))
        with self.assertRaises(SystemExit):
            p.get("/x")


class FetchSummonsTest(unittest.TestCase):
    def test_plates_never_selected(self):
        cols = fetch_summons.select_columns(meta_with(*SUMMONS_COLS, "reg_plate_num", "reg_state_cd", "location_point"))
        self.assertEqual(cols, SUMMONS_COLS)
        for c in ("reg_plate_num", "reg_state_cd"):
            self.assertNotIn(c, cols)

    def test_only_named_columns_are_asked_for(self):
        new = ["REG_PLATE_NUM", "plate", "driver_license", "something_new"]
        cols = fetch_summons.select_columns(meta_with(*new, *SUMMONS_COLS))
        self.assertEqual(cols, SUMMONS_COLS)
        crash = fetch_crashes.select_columns(meta_with(*new, *fetch_crashes.COLUMNS, id="h9gi-nx95"))
        self.assertEqual(crash, list(fetch_crashes.COLUMNS))

    def test_missing_required_column_stops(self):
        with self.assertRaises(SystemExit):
            fetch_summons.select_columns(meta_with(*[c for c in SUMMONS_COLS if c != "veh_category"]))

    def test_where_names_the_five_categories(self):
        self.assertEqual(fetch_summons.where(), "veh_category in ('BIKE', 'EBIKE', 'ESCOOTER', 'DBIKE', 'MOPED')")

    def test_check_page(self):
        self.assertEqual(fetch_summons.check_page(b'"a","b"\n"1","2"\n"3","4"\n', ["a", "b"]), 2)
        self.assertEqual(fetch_summons.check_page(b"", ["a"]), 0)
        with self.assertRaises(SystemExit):
            fetch_summons.check_page(b'"a","reg_plate_num"\n', ["a", "b"])

    def test_up_to_date(self):
        with tempfile.TemporaryDirectory() as d:
            folder, meta = pathlib.Path(d), meta_with(*SUMMONS_COLS)
            self.assertFalse(fetch_summons.up_to_date(folder, meta, SUMMONS_COLS))
            (folder / "fetch.json").write_text(json.dumps(
                {"rowsUpdatedAt": meta["rowsUpdatedAt"], "columns": SUMMONS_COLS, "where": fetch_summons.where()}))
            self.assertTrue(fetch_summons.up_to_date(folder, meta, SUMMONS_COLS))
            self.assertFalse(fetch_summons.up_to_date(folder, {**meta, "rowsUpdatedAt": 1}, SUMMONS_COLS))


class FetchRoutesTest(unittest.TestCase):
    def test_check_meta(self):
        fetch_routes.check_meta(meta_with(*fetch_routes.FIELDS, name="New York City Bike Routes"))
        with self.assertRaises(SystemExit):
            fetch_routes.check_meta(meta_with(*fetch_routes.FIELDS[1:], name="New York City Bike Routes"))
        with self.assertRaises(SystemExit):
            fetch_routes.check_meta(meta_with(*fetch_routes.FIELDS, name="Something else"))


class RoundGeomTest(unittest.TestCase):
    def test_rounds_and_keeps_empty(self):
        g = build.round_geom({"type": "LineString", "coordinates": [[-73.123456789, 40.987654321]]})
        self.assertEqual(g["coordinates"], [[-73.12346, 40.98765]])
        self.assertEqual(build.round_geom({"type": "MultiLineString", "coordinates": []})["coordinates"], [])


class NtaBoroughsTest(unittest.TestCase):
    """Neighborhood boroughs come from 9nt8-h7nd's own boroname field, by NTA name."""

    def write(self, rows):
        feats = [{"type": "Feature", "properties": {"ntaname": n, "boroname": b},
                  "geometry": {"type": "Polygon", "coordinates": [[[0, 0], [1, 0], [1, 1], [0, 0]]]}} for n, b in rows]
        path = pathlib.Path(tempfile.mkdtemp()) / "nta.geojson"
        path.write_text(json.dumps({"type": "FeatureCollection", "features": feats}))
        con = build.duckdb.connect()
        con.execute("INSTALL spatial; LOAD spatial;")
        return con, path

    def test_name_to_borough(self):
        con, path = self.write([("Bay Terrace-Clearview", "Queens"), ("Midtown-Times Square", "Manhattan")])
        self.assertEqual(fetch_boundaries.nta_boroughs(con, path),
                         {"Bay Terrace-Clearview": "Queens", "Midtown-Times Square": "Manhattan"})

    def test_a_name_in_two_boroughs_stops(self):
        con, path = self.write([("Bay Terrace", "Queens"), ("Bay Terrace", "Staten Island")])
        with self.assertRaises(SystemExit):
            fetch_boundaries.nta_boroughs(con, path)

    def test_a_missing_borough_stops(self):
        con, path = self.write([("Somewhere", "")])
        with self.assertRaises(SystemExit):
            fetch_boundaries.nta_boroughs(con, path)


class MergePointsTest(unittest.TestCase):
    def test_close_points_join_the_busiest(self):
        pts = [(4071135, -7396142, 13), (4071136, -7396142, 200), (4071139, -7396145, 5),  # one cluster
               (4071200, -7396142, 9),  # 65 units away: its own point
               (4070000, -7300000, 1)]
        moved = build.merge_points(pts)
        self.assertEqual(moved, {(4071135, -7396142): (4071136, -7396142), (4071139, -7396145): (4071136, -7396142)})

    def test_ties_and_edges(self):
        self.assertEqual(build.merge_points([(10, 10, 2), (13, 14, 2)]), {(10, 10): (13, 14)})  # exactly at the limit
        self.assertEqual(build.merge_points([(10, 10, 2), (14, 10, 2)]), {})  # one unit past it
        self.assertEqual(build.merge_points([]), {})


class BuildSummonsTest(unittest.TestCase):
    """build_summons on the two samples: no plates out, both datasets in, districts assigned."""

    @classmethod
    def setUpClass(cls):
        import duckdb
        cls.tmp = pathlib.Path(tempfile.mkdtemp())
        raw, site = cls.tmp / "raw", cls.tmp / "site"
        for ds in ("57p3-pdcj", "bme5-7ty4"):
            (raw / ds).mkdir(parents=True)
            shutil.copy(FIX / f"{ds}-sample.csv", raw / ds / "part-0000.csv")
            (raw / ds / "fetch.json").write_text(json.dumps(
                {"dataset": ds, "name": ds, "rowsUpdatedAt": 1, "rows": 0, "url": ds}))
        cls.saved = (build.RAW, build.SITE)
        build.RAW, build.SITE = raw, site
        cls.con = duckdb.connect()
        cls.con.execute("INSTALL spatial; LOAD spatial;")
        cls.meta = build.build_summons(cls.con)

    @classmethod
    def tearDownClass(cls):
        build.RAW, build.SITE = cls.saved
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_rows_and_years(self):
        self.assertEqual(self.meta["rows"], 150 + 50)  # no evnt_key in both samples
        self.assertEqual(set(self.meta["summons_sources"]), {"57p3-pdcj", "bme5-7ty4"})
        self.assertEqual(sorted(self.meta["years"]), self.meta["years"])

    def test_parquet_has_no_plate_columns(self):
        files = list((build.SITE / "summons").glob("*.parquet"))
        self.assertTrue(files)
        cols = {r[0] for r in self.con.execute(f"DESCRIBE SELECT * FROM read_parquet({[str(f) for f in files]})").fetchall()}
        self.assertFalse(cols & {"reg_plate_num", "reg_state_cd"})
        self.assertTrue({"city_council", "nypd_precinct", "community_board", "lat5", "lon5"} <= cols)
        # one packed file and one CSV for each year, also with no plate columns
        packed = sorted((build.SITE / "packed").glob("summons-*.bin"))
        self.assertEqual([f.stem.removeprefix("summons-") for f in packed], [str(y) for y in self.meta["years"]])
        self.assertTrue(all(f.read_bytes()[:4] == b"BMC1" for f in packed))
        csvs = list((build.SITE / "summons").glob("*.csv"))
        self.assertEqual(len(csvs), len(files))
        for f in packed + csvs:
            for plate in build.PLATES:
                self.assertNotIn(plate.encode(), f.read_bytes())

    def test_known_point_lands_in_precinct_23(self):
        # evnt_key 318223798: 40.7849422, -73.94658891 (East 96th St area, Manhattan), issued by command 023.
        row = self.con.execute(
            "SELECT nypd_precinct, rpt_owning_cmd, community_board FROM summons WHERE evnt_key = '318223798'").fetchone()
        self.assertEqual(row[0], 23)
        self.assertEqual(row[1], 23)
        self.assertEqual(row[2] // 100, 1)

    def test_no_two_map_points_within_the_merge_distance(self):
        n = self.con.execute(f"""WITH p AS (SELECT DISTINCT lat5, lon5 FROM summons WHERE lat5 IS NOT NULL)
          SELECT count(*) FROM p a JOIN p b ON (a.lat5, a.lon5) < (b.lat5, b.lon5)
          AND abs(a.lat5 - b.lat5) <= {build.MERGE_LAT5} AND abs(a.lon5 - b.lon5) <= {build.MERGE_LON5}""").fetchone()[0]
        self.assertEqual(n, 0)

    def test_map_points_move_a_few_meters_at_most(self):
        far = self.con.execute("""SELECT max(sqrt(pow((lat5 / 1e5 - latitude) * 111320, 2) + pow((lon5 / 1e5 - longitude) * 84300, 2)))
          FROM summons WHERE has_geom""").fetchone()[0]
        self.assertLess(far, 8)

    def test_plate_column_in_raw_stops_the_build(self):
        bad = self.tmp / "bad"
        (bad / "57p3-pdcj").mkdir(parents=True)
        saved = build.RAW
        build.RAW = bad
        try:
            for name in ("reg_plate_num", "REG_PLATE_NUM", "something_new"):
                (bad / "57p3-pdcj" / "part-0000.csv").write_text(
                    f'"evnt_key","violation_date","veh_category","{name}"\n"1","2026-01-01T00:00:00.000","BIKE","X"\n')
                with self.assertRaisesRegex(SystemExit, f"raw input has .*{name}"):
                    build.build_summons(self.con)
        finally:
            build.RAW = saved

    def test_no_retired_routes_is_fine_and_no_routes_at_all_is_not(self):
        raw, saved = self.tmp / "routes-raw", (build.RAW, build.SITE)
        (raw / "mzxg-pwib").mkdir(parents=True)
        build.RAW, build.SITE = raw, self.tmp / "routes-site"
        (raw / "mzxg-pwib/fetch.json").write_text(json.dumps({"dataset": "x", "name": "x", "rowsUpdatedAt": 1, "url": "x"}))
        line = {"properties": {"facilitycl": "I"}, "geometry": {"type": "LineString", "coordinates": [[-73.9, 40.7], [-73.9, 40.8]]}}
        try:
            for current, retired in (([line], []), ([], [line])):
                for st, feats in (("current", current), ("retired", retired)):
                    (raw / f"mzxg-pwib/{st}.geojson").write_text(json.dumps({"features": feats}))
                if current:
                    self.assertEqual({k: v["features"] for k, v in build.build_routes(self.con)["files"].items()}, {"current": 1, "retired": 0})
                else:
                    with self.assertRaisesRegex(SystemExit, "no bike routes"):
                        build.build_routes(self.con)
        finally:
            build.RAW, build.SITE = saved


class YearGapTest(unittest.TestCase):
    """NYPD takes a finished year out of Year to Date months before it is in Historic. It must not leave the map."""

    HEAD = "HTTP/2 200\r\n\r\n"

    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        for mod, names in ((fetch_summons, ("RAW",)), (build, ("RAW", "SITE"))):
            for name in names:
                self.addCleanup(setattr, mod, name, getattr(mod, name))
        fetch_summons.RAW = build.RAW = pathlib.Path(t.name) / "raw"
        build.SITE = pathlib.Path(t.name) / "site"
        self.con = build.duckdb.connect()
        self.con.execute("INSTALL spatial; LOAD spatial;")
        self.stamp = 0

    def city(self, ds, rows, kind="BIKE"):
        """The City's file now holds these rows [(key, date) or (key, date, kind)], and we fetch it."""
        self.stamp += 1
        meta = {**meta_with(*SUMMONS_COLS, id=ds, name=fetch_summons.DATASETS[ds]), "rowsUpdatedAt": self.stamp}
        values = {"violation_code": "406B1", "latitude": "40.7849", "longitude": "-73.9466"}
        page = "\n".join([",".join(SUMMONS_COLS), *(",".join({**values, "evnt_key": k, "violation_date": d, "veh_category": (*v, kind)[0]}.get(c, "")
                                                             for c in SUMMONS_COLS) for k, d, *v in rows)])
        curl = FakeCurl([(200, b, self.HEAD) for b in (json.dumps(meta).encode(), json.dumps([{"n": str(len(rows))}]).encode(), page.encode())])
        t = FakeTime()
        fetch_summons.fetch(soda.Portal(None, sleep=t.sleep, clock=t.clock, run=curl), ds)

    def built(self):
        meta = build.build_summons(self.con)
        self.kinds = meta["counts"]
        return {int(y): sum(n.values()) for y, n in meta["counts"].items()}, list(meta["kept_years"])

    @staticmethod
    def of(y, n, *kind):
        return [(f"{y}-{i}", f"{y}-{i % 12 + 1:02d}-05", *kind) for i in range(n)]

    def test_the_year_in_neither_file_stays_until_historic_has_it(self):
        ytd, hist, of = "57p3-pdcj", "bme5-7ty4", self.of
        self.city(hist, of(2025, 30))
        self.city(ytd, of(2026, 20))
        self.assertEqual(self.built(), ({2025: 30, 2026: 20}, []))
        self.city(ytd, of(2026, 24))  # an ordinary update
        self.assertEqual(self.built(), ({2025: 30, 2026: 24}, []))
        self.city(ytd, [])  # January: nothing in it yet
        self.assertEqual(self.built(), ({2025: 30, 2026: 24}, ["2026"]))
        self.city(ytd, of(2027, 5))  # 2026 is in neither
        self.assertEqual(self.built(), ({2025: 30, 2026: 24, 2027: 5}, ["2026"]))
        self.city(ytd, of(2027, 9) + of(2026, 2) + [("late", "2026-12-31")])  # still, and three late rows of 2026, not mixed in
        self.assertEqual(self.built(), ({2025: 30, 2026: 24, 2027: 9}, ["2026"]))
        self.city(ytd, of(2027, 9))  # the late rows are gone: our copy is still the whole one
        self.assertEqual(self.built(), ({2025: 30, 2026: 24, 2027: 9}, ["2026"]))
        self.city(hist, of(2025, 30) + of(2026, 23))  # NYPD took one back
        self.assertEqual(self.built(), ({2025: 30, 2026: 23, 2027: 9}, []), "Historic has it: the copy is not used any more")
        self.city(ytd, of(2027, 12))
        self.assertEqual(self.built(), ({2025: 30, 2026: 23, 2027: 12}, []))
        self.city(hist, [])  # the City's mistake: our copy stays
        self.assertEqual(self.built(), ({2025: 30, 2026: 23, 2027: 12}, ["2025", "2026"]))

    def new_year(self, *months):
        """December 2026: Historic has 2025, Year to Date has these months of 2026."""
        self.city("bme5-7ty4", self.of(2025, 24))
        self.city("57p3-pdcj", [(f"2026-{m}", f"2026-{m:02d}-05") for m in months])
        return build.build_summons(self.con)

    def facts(self):
        """The years, the last month and the empty months; and each summons is in one year file, once."""
        meta = build.build_summons(self.con)
        keys = [line.split(",")[0] for f in (build.SITE / "summons").glob("*.csv") for line in f.read_text().splitlines()[1:]]
        self.assertEqual((len(keys), len(set(keys))), (meta["rows"], meta["rows"]))
        self.assertEqual(sorted(f.name for f in (build.SITE / "packed").glob("summons-*")), [f"summons-{y}.bin" for y in meta["years"]])
        return {int(y): sum(n.values()) for y, n in meta["counts"].items()}, meta["max_month"], meta["gaps"]

    def test_new_year_a_nothing_new_is_posted(self):
        before = self.new_year(*range(1, 10))
        for ds, stamp in (("bme5-7ty4", 1), ("57p3-pdcj", 2)):  # a Monday in January: the City only says "not changed"
            meta = {**meta_with(*SUMMONS_COLS, id=ds, name=fetch_summons.DATASETS[ds]), "rowsUpdatedAt": stamp}
            fetch_summons.fetch(soda.Portal(None, run=FakeCurl([(200, json.dumps(meta).encode(), self.HEAD)])), ds)
        self.assertEqual(build.build_summons(self.con), before)
        self.assertEqual(self.facts(), ({2025: 24, 2026: 9}, "2026-09", []))

    def test_new_year_b_year_to_date_starts_over_and_historic_has_no_2026(self):
        self.new_year(*range(1, 13))
        self.city("57p3-pdcj", [("new", "2027-01-20")])
        self.assertEqual(self.facts(), ({2025: 24, 2026: 12, 2027: 1}, "2027-01", []))

    def test_new_year_b_and_the_end_of_2026_was_never_posted(self):
        self.new_year(*range(1, 10))
        self.city("57p3-pdcj", [("new", "2027-01-20")])
        self.assertEqual(self.facts(), ({2025: 24, 2026: 9, 2027: 1}, "2027-01", ["2026-10", "2026-11", "2026-12"]))

    def test_new_year_c_historic_has_2026(self):
        self.new_year(*range(1, 10))
        self.city("57p3-pdcj", [("new", "2027-01-20")])
        self.built()
        self.city("bme5-7ty4", self.of(2025, 24) + self.of(2026, 12))
        self.assertEqual(self.facts(), ({2025: 24, 2026: 12, 2027: 1}, "2027-01", []))
        self.assertFalse((build.RAW / fetch_summons.KEPT / "2026").exists(), "our copy is not needed any more")

    def test_a_year_is_never_a_mix_of_old_and_new(self):
        ytd, hist, of = "57p3-pdcj", "bme5-7ty4", self.of
        self.city(hist, of(2025, 2))
        self.city(ytd, of(2026, 100))
        self.city(ytd, of(2027, 4))
        self.city(hist, of(2025, 2) + of(2026, 101, "EBIKE"))  # corrected
        self.built()
        self.assertEqual(self.kinds["2026"], {"EBIKE": 101})
        self.city(hist, of(2025, 2) + of(2026, 35, "EBIKE"))  # and then most of it is gone
        self.assertEqual(self.built()[1], ["2026"])
        self.assertEqual(self.kinds["2026"], {"EBIKE": 101}, "our last whole copy, not the one from before it")

    def test_historic_wins_over_a_year_to_date_that_is_empty_or_has_the_same_year(self):
        ytd, hist, of = "57p3-pdcj", "bme5-7ty4", self.of
        self.city(ytd, of(2026, 100))
        self.city(hist, of(2025, 2) + of(2026, 1, "MOPED"))  # one stray row is not the year
        self.built()
        self.assertEqual(self.kinds["2026"], {"BIKE": 100})
        self.city(hist, of(2025, 2) + of(2026, 100, "EBIKE"))
        self.built()
        self.assertEqual(self.kinds["2026"], {"EBIKE": 100})
        self.city(hist, of(2025, 2) + of(2026, 101, "EBIKE"))  # corrected, and the old rows are still in Year to Date
        self.built()
        self.assertEqual(self.kinds["2026"], {"EBIKE": 101})
        self.city(hist, of(2025, 2) + of(2026, 100, "EBIKE"))
        self.city(ytd, [])
        self.assertEqual(self.built()[1], [])
        self.assertEqual(self.kinds["2026"], {"EBIKE": 100})

    def test_a_drop_a_person_accepts_is_the_citys_rows_only_and_stays(self):
        ytd, hist, of = "57p3-pdcj", "bme5-7ty4", self.of
        self.city(hist, of(2025, 2))
        self.city(ytd, of(2026, 100))
        self.city(ytd, of(2027, 4))
        self.addCleanup(os.environ.pop, "ACCEPT_FEWER", None)
        os.environ["ACCEPT_FEWER"] = "true"
        self.assertEqual(self.built(), ({2025: 2, 2026: 100, 2027: 4}, ["2026"]), "all gone is never accepted")
        del os.environ["ACCEPT_FEWER"]
        self.city(hist, of(2025, 2) + of(2026, 49, "EBIKE"))
        self.built()
        self.assertEqual(self.kinds["2026"], {"BIKE": 100}, "nobody looked yet")
        os.environ["ACCEPT_FEWER"] = "true"
        self.assertEqual(self.built()[1], [])
        self.assertEqual(self.kinds["2026"], {"EBIKE": 49})
        del os.environ["ACCEPT_FEWER"]  # the next Monday
        self.built()
        self.assertEqual(self.kinds["2026"], {"EBIKE": 49})

    def test_an_empty_first_answer_stops(self):
        with self.assertRaisesRegex(SystemExit, "no copy from before"):
            self.city("bme5-7ty4", [])


class PackedFilesTest(unittest.TestCase):
    """The small files the map loads. The site's tests read the same samples (site/tests/data.test.mjs), so this
    checks that Python still writes what JavaScript is tested on. To make them again after a change on purpose:
    WRITE_SAMPLES=1 with the command at the top of this file."""

    SAMPLES = HERE.parent.parent / "site/tests/fixtures/packed"

    def same(self, name, data):
        if os.environ.get("WRITE_SAMPLES"):
            (self.SAMPLES / name).write_bytes(data)
        self.assertEqual((self.SAMPLES / name).read_bytes(), data, name)

    def test_routes(self):
        features = json.loads((self.SAMPLES / "routes.geojson").read_text())["features"]
        lines, words = build.pack_routes.pack_routes(features, build.ROUTE_PROPS)
        self.same("routes.bin", lines)
        self.same("route-words.bin", words)

    def test_a_route_that_is_not_a_line_stops_the_build(self):
        with self.assertRaises(SystemExit):
            build.pack_routes.pack_routes([{"properties": {}, "geometry": {"type": "Point", "coordinates": [0, 0]}}], [])

    def summonses(self):
        con = build.duckdb.connect()
        con.execute(f"""CREATE TABLE s AS SELECT *, month(violation_date) AS month FROM read_json('{self.SAMPLES / "summons.json"}',
          columns={{evnt_key: 'VARCHAR', violation_date: 'DATE', chg_law_cd: 'VARCHAR', violation_code: 'VARCHAR', veh_category: 'VARCHAR',
            rpt_owning_cmd: 'INTEGER', lat5: 'INTEGER', lon5: 'INTEGER', community_board: 'INTEGER', city_council: 'INTEGER',
            assembly: 'INTEGER', senate: 'INTEGER', nypd_precinct: 'INTEGER', neighborhood: 'VARCHAR'}})""")
        return con

    def test_summonses(self):
        self.same("summons.bin", build.pack_summons.encode_year(self.summonses(), "SELECT * FROM s", 2026))

    def test_the_file_for_a_1_1_page(self):
        """A 1.1 page that is still open asks for summons/<year>.bin. The checksum is of what 1.1's own packer (tag
        release-1.1) made of these rows. #45 takes this out."""
        with tempfile.TemporaryDirectory() as t:
            con = self.summonses()
            for c in ("violation_time", "city_nm", "x_coord_cd", "y_coord_cd", "latitude", "longitude", "juris_cd", "source_dataset"):
                con.execute(f"ALTER TABLE s ADD COLUMN {c} INTEGER")
            build.pack_summons.write_year_files(con, "SELECT * FROM s", 2026, pathlib.Path(t))
            self.assertEqual(hashlib.sha256((pathlib.Path(t) / "summons/2026.bin").read_bytes()).hexdigest(),
                             "7bb91bba8beaf1d7a9e90c23919915b0fca44d875dfba2cf64bd34fa7501da1e")

    def test_sizes_of_every_file_the_site_loads(self):
        with tempfile.TemporaryDirectory() as t:
            site = pathlib.Path(t)
            for name, n in (("packed/a.bin", 3), ("summons/2026.csv", 5), ("summons/2026.parquet", 7), ("meta.json", 9)):
                (site / name).parent.mkdir(exist_ok=True)
                (site / name).write_bytes(b"x" * n)
            about = build.about_files(site)
            self.assertEqual(about["bytes"], {"packed/a.bin": 3, "summons/2026.csv": 5})
            self.assertEqual(about["sums"], {"packed/a.bin": "cd2eb0837c9b4c96", "summons/2026.csv": hashlib.sha256(b"xxxxx").hexdigest()[:16]})


class FetchCrashesTest(unittest.TestCase):
    """The h9gi-nx95 pull: columns from the metadata, location left out, filter on the portal."""

    COLS = list(fetch_crashes.REQUIRED) + ["zip_code", "location", "contributing_factor_vehicle_1", "vehicle_type_code1"]

    def test_location_never_selected_and_required_checked(self):
        cols = fetch_crashes.select_columns(meta_with(*self.COLS, id="h9gi-nx95", name="Motor Vehicle Collisions - Crashes"))
        self.assertNotIn("location", cols)
        self.assertIn("number_of_cyclist_killed", cols)
        with self.assertRaises(SystemExit):
            fetch_crashes.select_columns(meta_with("crash_date", "latitude", id="h9gi-nx95"))

    def test_fetch_counts_pages_and_writes(self):
        head = "HTTP/2 200\r\n\r\n"
        cols = fetch_crashes.select_columns(meta_with(*self.COLS, id="h9gi-nx95", name="Motor Vehicle Collisions - Crashes"))
        meta = json.dumps({"id": "h9gi-nx95", "name": "Motor Vehicle Collisions - Crashes", "rowsUpdatedAt": 5,
                           "columns": [{"fieldName": c} for c in self.COLS], "metadata": {"attachments": [{"filename": "dd.xlsx"}]}})
        page = ",".join(cols) + "\n" + "\n".join(",".join("1" for _ in cols) for _ in range(2)) + "\n"
        curl = FakeCurl([(200, meta.encode(), head), (200, b'[{"n":"2"}]', head), (200, page.encode(), head)])
        t = FakeTime()
        portal = soda.Portal(None, sleep=t.sleep, clock=t.clock, run=curl)
        raw = pathlib.Path(tempfile.mkdtemp())
        rec = fetch_crashes.fetch(portal, raw=raw)
        self.assertEqual(rec["rows"], 2)
        self.assertEqual(rec["attachments"], ["dd.xlsx"])
        url = curl.calls[2][-1]
        self.assertIn("$where=number_of_cyclist_killed%20%3E%200", url)
        self.assertNotIn("location", url.split("$select=")[1].split("&")[0].split(","))
        self.assertTrue((raw / "h9gi-nx95" / "crashes.csv").exists())
        # same rowsUpdatedAt: only the metadata is asked again
        curl2 = FakeCurl([(200, meta.encode(), head)])
        fetch_crashes.fetch(soda.Portal(None, sleep=t.sleep, clock=t.clock, run=curl2), raw=raw)
        self.assertEqual(len(curl2.calls), 1)

    def test_no_rows_stops(self):
        head = "HTTP/2 200\r\n\r\n"
        meta = json.dumps({"id": "h9gi-nx95", "name": "Motor Vehicle Collisions - Crashes", "rowsUpdatedAt": 5,
                           "columns": [{"fieldName": c} for c in self.COLS]})
        curl = FakeCurl([(200, meta.encode(), head), (200, b'[{"n":"0"}]', head)])
        t = FakeTime()
        with self.assertRaises(SystemExit):
            fetch_crashes.fetch(soda.Portal(None, sleep=t.sleep, clock=t.clock, run=curl), raw=pathlib.Path(tempfile.mkdtemp()))


class FetchGhostBikesTest(unittest.TestCase):
    """The Overpass pull, on a trimmed real answer (2026-12-04): NYC relation 175905 and three nodes."""

    def doc(self):
        return json.loads((FIX / "overpass-ghost-bikes-sample.json").read_text())

    def test_query_names_the_nyc_area_and_both_element_types(self):
        q = fetch_ghost_bikes.QUERY
        self.assertIn("area(id:3600175905)", q)
        self.assertIn('node["memorial"="ghost_bike"](area.nyc)', q)
        self.assertIn('way["memorial"="ghost_bike"](area.nyc)', q)
        self.assertIn("[out:json]", q)

    def test_check_keeps_tags_as_published(self):
        bikes = fetch_ghost_bikes.check(self.doc())
        self.assertEqual(len(bikes), 3)
        robyn = [b for b in bikes if b["osm_id"] == 8390776327][0]
        self.assertEqual(robyn["tags"]["removed:historic"], "memorial")
        self.assertEqual((robyn["lat"], robyn["lon"]), (40.7431494, -73.9924884))

    def test_check_stops_on_wrong_boundary_empty_answer_or_pointless_way(self):
        d = self.doc()
        d["elements"][0]["tags"]["official_name"] = "Somewhere else"
        with self.assertRaises(SystemExit):
            fetch_ghost_bikes.check(d)
        d = self.doc()
        d["elements"] = d["elements"][:1]
        with self.assertRaises(SystemExit):
            fetch_ghost_bikes.check(d)
        d = self.doc()
        d["elements"].append({"type": "way", "id": 1, "tags": {"memorial": "ghost_bike"}})
        with self.assertRaises(SystemExit):
            fetch_ghost_bikes.check(d)
        d = self.doc()
        d["remark"] = "runtime error: Query timed out"
        with self.assertRaises(SystemExit):
            fetch_ghost_bikes.check(d)

    def test_post_sends_user_agent_and_backs_off_on_busy(self):
        body = (FIX / "overpass-ghost-bikes-sample.json").read_bytes()
        curl = FakeCurl([(429, b"", "HTTP/1.1 429\r\n\r\n"), (502, b"at capacity", "HTTP/1.1 502\r\n\r\n"),
                         (504, b"", "HTTP/1.1 504\r\nRetry-After: 40\r\n\r\n"), (200, body, "HTTP/1.1 200\r\n\r\n")])
        t = FakeTime()
        self.assertEqual(fetch_ghost_bikes.post("q", run=curl, sleep=t.sleep), body)
        self.assertEqual(t.slept, [15.0, 30.0, 40.0])
        argv = curl.calls[0]
        self.assertIn("User-Agent: BetaNYC BikeStat (https://github.com/BetaNYC/bikestat)", argv)
        self.assertIn("data=q", argv)
        self.assertEqual(argv[-1], "https://overpass-api.de/api/interpreter")

    def test_post_stops_on_other_errors_and_after_tries(self):
        with self.assertRaises(SystemExit):
            fetch_ghost_bikes.post("q", run=FakeCurl([(400, b"bad query", "HTTP/1.1 400\r\n\r\n")]), sleep=lambda s: None)
        busy = [(429, b"", "HTTP/1.1 429\r\n\r\n")] * fetch_ghost_bikes.TRIES
        with self.assertRaises(SystemExit):
            fetch_ghost_bikes.post("q", run=FakeCurl(busy), sleep=lambda s: None)

    def test_cache_is_used_for_about_a_quarter(self):
        import datetime as dt
        raw = pathlib.Path(tempfile.mkdtemp())
        body = (FIX / "overpass-ghost-bikes-sample.json").read_bytes()
        t0 = dt.datetime(2026, 12, 4, tzinfo=dt.UTC)
        rec = fetch_ghost_bikes.fetch(raw=raw, run=FakeCurl([(200, body, "HTTP/1.1 200\r\n\r\n")]), now=lambda: t0)
        self.assertEqual(rec["ghost_bikes"], 3)
        fetch_ghost_bikes.fetch(raw=raw, run=FakeCurl([]), now=lambda: t0 + dt.timedelta(days=89))  # no request
        curl = FakeCurl([(200, body, "HTTP/1.1 200\r\n\r\n")])
        fetch_ghost_bikes.fetch(raw=raw, run=curl, now=lambda: t0 + dt.timedelta(days=91))
        self.assertEqual(len(curl.calls), 1)
        curl = FakeCurl([(200, body, "HTTP/1.1 200\r\n\r\n")])
        fetch_ghost_bikes.fetch(force=True, raw=raw, run=curl, now=lambda: t0 + dt.timedelta(days=92))  # forced
        self.assertEqual(len(curl.calls), 1)


class BuildContextTest(unittest.TestCase):
    """context.py on the samples: parsing, the points left off the map, and district placement
    with the committed 26d lines."""

    @classmethod
    def setUpClass(cls):
        import duckdb
        cls.tmp = pathlib.Path(tempfile.mkdtemp())
        raw, cls.site = cls.tmp / "raw", cls.tmp / "site"
        (raw / "h9gi-nx95").mkdir(parents=True)
        shutil.copy(FIX / "h9gi-nx95-sample.csv", raw / "h9gi-nx95" / "crashes.csv")
        (raw / "h9gi-nx95" / "fetch.json").write_text(json.dumps({"dataset": "h9gi-nx95", "name": "x", "rowsUpdatedAt": 1, "url": "u"}))
        (raw / "osm-ghost-bikes").mkdir(parents=True)
        shutil.copy(FIX / "overpass-ghost-bikes-sample.json", raw / "osm-ghost-bikes" / "overpass.json")
        (raw / "osm-ghost-bikes" / "fetch.json").write_text(json.dumps({"fetched_at": "2026-12-04T00:00:00+00:00"}))
        cls.con = duckdb.connect()
        cls.con.execute("INSTALL spatial; LOAD spatial;")
        build.load_boundaries(cls.con)
        cls.meta = context.build_context(cls.con, raw, cls.site, build.place)
        cls.crashes, cls.ghosts = cls.meta["cyclist_deaths"], cls.meta["ghost_bikes"]
        cls.cfc = json.loads((cls.site / "context" / "cyclist_deaths.geojson").read_text())
        cls.gfc = json.loads((cls.site / "context" / "ghost_bikes.geojson").read_text())

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_crash_rows_parse(self):
        rows = context.crash_rows(FIX / "h9gi-nx95-sample.csv")
        self.assertEqual(len(rows), 5)
        r = rows[0]
        self.assertEqual(r["crash_date"], "2019-03-14")
        self.assertIsInstance(r["number_of_cyclist_killed"], int)
        self.assertIsNone(rows[-1]["latitude"])

    def test_crash_with_no_point_is_counted_not_drawn(self):
        self.assertEqual(self.crashes["crashes"], 5)
        self.assertEqual(self.crashes["mapped"], 4)
        self.assertEqual(self.crashes["not_mapped"], 1)
        self.assertEqual(self.crashes["by_year"]["2020"]["not_mapped"], 1)
        self.assertEqual(len(self.cfc["features"]), 4)
        self.assertNotIn("location", self.cfc["features"][0]["properties"])

    def test_crash_placed_in_districts(self):
        # collision 01b2b2821840a84dfebdc523d010aa54: 40.7942333, -73.9469462, BOROUGH MANHATTAN
        p = [f["properties"] for f in self.cfc["features"] if f["properties"]["collision_id"] == "01b2b2821840a84dfebdc523d010aa54"][0]
        self.assertEqual(p["community_board"] // 100, 1)
        self.assertEqual(p["nypd_precinct"], 23)
        self.assertEqual(p["ym"], 201408)
        for f in self.cfc["features"]:
            boro = {1: "MANHATTAN", 2: "BRONX", 3: "BROOKLYN", 4: "QUEENS", 5: "STATEN ISLAND"}[f["properties"]["community_board"] // 100]
            self.assertEqual(boro, f["properties"]["borough"])

    def test_ghost_bikes_placed_and_licensed(self):
        self.assertEqual(self.ghosts["ghost_bikes"], 3)
        self.assertEqual(self.gfc["license"], context.OSM_LICENSE)
        self.assertIn("OpenStreetMap contributors", self.gfc["attribution"])
        lic = (self.site / "context" / "ghost_bikes.LICENSE.txt").read_text()
        self.assertIn("ODbL", lic)
        self.assertIn("not a complete list", lic)
        robyn = [f["properties"] for f in self.gfc["features"] if f["properties"]["osm_id"] == 8390776327][0]
        self.assertEqual(robyn["tags"]["name"], "Robyn Hightman")
        self.assertEqual(robyn["community_board"] // 100, 1)
        self.assertTrue(all("community_board" in f["properties"] for f in self.gfc["features"]))

    def test_empty_inputs_stop_the_build(self):
        empty = self.tmp / "empty"
        (empty / "h9gi-nx95").mkdir(parents=True)
        (empty / "h9gi-nx95" / "crashes.csv").write_text(",".join(fetch_crashes.REQUIRED) + "\n")
        (empty / "h9gi-nx95" / "fetch.json").write_text("{}")
        with self.assertRaises(SystemExit):
            context.crash_layer(self.con, empty, build.place)
        with self.assertRaises(SystemExit):
            context.ghost_layer(self.con, empty, build.place)

    def test_links_are_written_on_both_sides_and_counted(self):
        links = self.meta["links"]
        self.assertEqual(links["near_max_m"], 50)
        self.assertEqual(links["crashes_without_ghost_bike"] + links["links"], self.crashes["mapped"])
        self.assertEqual(links["ghost_bikes_without_crash"] + links["links"], self.ghosts["ghost_bikes"])


# 1 m north is about 1 / 110574 of a degree of latitude; 1 m east about 1 / 84300 of a degree of
# longitude at 40.7 N.
N, E = 1 / 110574, 1 / 84300
CRASH = {"id": "c1", "date": "2020-09-07", "lon": -73.95, "lat": 40.70}


def ghost(gid, north_m=0.0, east_m=0.0, **tags):
    return {"id": gid, "lon": CRASH["lon"] + east_m * E, "lat": CRASH["lat"] + north_m * N, "tags": {"memorial": "ghost_bike", **tags}}


class MatchTest(unittest.TestCase):
    """Linking crashes and ghost bikes (context.match), on small made-up fixtures."""

    def test_two_candidates_pick_the_nearest_and_say_two(self):
        links = context.match([CRASH], [ghost("far", north_m=35), ghost("near", east_m=20)])
        self.assertEqual(len(links), 1)
        l = links[0]
        self.assertEqual((l["ghost"], l["method"], l["distance_m"], l["crash_candidates"]), ("near", "nearby", 20, 2))

    def test_near_miss_on_distance(self):
        self.assertEqual(context.match([CRASH], [ghost("g", north_m=55)]), [])
        self.assertEqual(len(context.match([CRASH], [ghost("g", north_m=49)])), 1)

    def test_start_date_window(self):
        self.assertEqual(context.match([CRASH], [ghost("g", north_m=10, start_date="2020-09-06")]), [])  # before the crash
        self.assertEqual(context.match([CRASH], [ghost("g", north_m=10, start_date="2021-01-15")]), [])  # 130 days after
        l = context.match([CRASH], [ghost("g", north_m=10, start_date="2020-09-19")])[0]
        self.assertEqual(l["days_apart"], 12)
        # a month-only start_date is any day of that month: the same month links, with no day count
        self.assertIsNone(context.match([CRASH], [ghost("g", north_m=10, start_date="2020-09")])[0]["days_apart"])
        self.assertEqual(context.match([CRASH], [ghost("g", north_m=10, start_date="2020-08")]), [])
        self.assertEqual(context.start_range("2024-02"), (context.dt.date(2024, 2, 1), context.dt.date(2024, 2, 29)))
        self.assertEqual(context.start_range("2023-12")[1], context.dt.date(2023, 12, 31))
        self.assertIsNone(context.start_range("spring 2020"))

    def test_date_in_the_memorial_text_links_by_tag_and_wins(self):
        tagged = ghost("t", north_m=200, description="Ghost bike in memory of Sarah Pitts, 35, struck on Sep 7, 2020.")
        links = context.match([CRASH], [tagged, ghost("n", north_m=10)])
        self.assertEqual((links[0]["ghost"], links[0]["method"], links[0]["crash_candidates"]), ("t", "tag", 2))
        # a date one day off is not a tag link, and 200 m is too far for nearby
        off = ghost("t", north_m=200, inscription="10/13/2022")
        self.assertEqual(context.match([dict(CRASH, date="2022-10-12")], [off]), [])

    def test_each_side_linked_once(self):
        c2 = dict(CRASH, id="c2", lat=CRASH["lat"] + 30 * N)
        links = context.match([CRASH, c2], [ghost("g", north_m=5)])
        self.assertEqual([(l["crash"], l["ghost_candidates"]) for l in links], [("c1", 2)])

    def test_text_dates(self):
        self.assertEqual(context.text_dates("struck on October 11, 2021"), {"2021-10-11"})
        self.assertEqual(context.text_dates("Nov. 28, 2017 and 7/7/2014"), {"2017-11-28", "2014-07-07"})
        self.assertEqual(context.text_dates("Sept 3, 2019; 2021-10-20"), {"2019-09-03", "2021-10-20"})
        self.assertEqual(context.text_dates("Cyclist killed here"), set())
        self.assertEqual(context.text_dates("Madison 5, 2020"), set())


if __name__ == "__main__":
    unittest.main()


class StationHousesTest(unittest.TestCase):
    """NYPD station houses (#8): NYPD's precincts table (a trimmed real copy, 2026-12-04) and a tiny
    PAD with the real rows for the hard addresses."""

    PAD_ROWS = [  # num, street, lon, lat, bin, bbl, version (PAD 26c)
        ("16", "ERICSSON PLACE", -74.0072, 40.7202, "1002168", "1001900033", "26c"),
        ("19", "PITT STREET", -73.9839, 40.7165, "1004078", "1003420060", "26c"),
        ("2271", "8 AVENUE", -73.9526, 40.8088, "1059240", "1019490029", "26c"),
        ("64-02", "CATALPA AVENUE", -73.8936, 40.7043, "4088186", "4036320001", "26c"),
        ("168-02", "PO EDWARD BYRNE AVENUE", -73.7926, 40.7071, "4209646", "4097990027", "26c"),
        ("567", "EAST 149 STREET", -73.9124, 40.8162, "2128228", "2022760101", "26c"),
        ("357", "WEST 35 STREET", -73.9948, 40.7539, "1013564", "1007590008", "26c"),
    ]
    PLACES = [  # name, lon, lat, bin, bbl
        ("NYPD PRECINCT 22", -73.96554, 40.78249, "1083813", "1011110001"),
        ("NYPD PRECINCT 7", -73.9839, 40.7165, "1004078", "1003420060"),
        ("NYPD PRECINCT 40", -73.9253, 40.8104, "2000700", "2023140030"),
    ]

    def setUp(self):
        self.tmp = pathlib.Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.page = (FIX / "nypd-precincts-sample.html").read_bytes()
        self.old_expected = fetch_station_houses.EXPECTED
        fetch_station_houses.EXPECTED = 20
        self.addCleanup(setattr, fetch_station_houses, "EXPECTED", self.old_expected)

    def pad(self, con=None):
        import duckdb
        con = con or duckdb.connect()
        con.execute("CREATE TABLE a (num VARCHAR, street VARCHAR, lon DOUBLE, lat DOUBLE, bin VARCHAR, bbl VARCHAR, version VARCHAR)")
        con.executemany("INSERT INTO a VALUES (?,?,?,?,?,?,?)", self.PAD_ROWS)
        con.execute("CREATE TABLE p (name VARCHAR, lon DOUBLE, lat DOUBLE, bin VARCHAR, bbl VARCHAR)")
        con.executemany("INSERT INTO p VALUES (?,?,?,?,?)", self.PLACES)
        con.execute(f"COPY a TO '{self.tmp / 'pad.parquet'}' (FORMAT parquet)")
        con.execute(f"COPY p TO '{self.tmp / 'places.parquet'}' (FORMAT parquet)")
        return fetch_station_houses.Pad(con, str(self.tmp / "pad.parquet"), str(self.tmp / "places.parquet"), "26c")

    def test_parse_page_reads_every_row_with_its_borough(self):
        houses = fetch_station_houses.parse_page(self.page.decode())
        self.assertEqual(len(houses), 20)
        by = {h["precinct"]: h for h in houses}
        self.assertEqual(by[1]["address"], "16 Ericsson Place")
        self.assertEqual(by[1]["borough"], "Manhattan")
        self.assertEqual(by[14]["name"], "Midtown South Precinct")
        self.assertEqual(by[22]["address"], "86th St & Transverse Road")
        self.assertEqual(by[116]["borough"], "Queens")
        self.assertEqual(by[121]["borough"], "Staten Island")
        self.assertEqual(by[7]["page_url"], "https://www.nyc.gov/site/nypd/bureaus/patrol/precincts/7th-precinct.page")

    def test_parse_page_stops_on_a_short_list_or_no_table(self):
        fetch_station_houses.EXPECTED = 78
        with self.assertRaises(SystemExit):
            fetch_station_houses.parse_page(self.page.decode())
        with self.assertRaises(SystemExit):
            fetch_station_houses.parse_page("<html>Access Denied</html>")
        with self.assertRaises(SystemExit):
            fetch_station_houses.precinct_number("Harbor Unit")

    def test_names_and_ordinals(self):
        f = fetch_station_houses
        self.assertEqual([f.precinct_number(n) for n in ("1st Precinct", "103rd Precinct", "Midtown North Precinct", "Central Park Precinct")],
                         [1, 103, 18, 22])
        self.assertEqual([f.ordinal(n) for n in (1, 2, 3, 11, 12, 13, 22, 101, 111, 123)],
                         ["1st", "2nd", "3rd", "11th", "12th", "13th", "22nd", "101st", "111th", "123rd"])

    def test_street_key_is_the_same_on_both_sides(self):
        k = fetch_station_houses.street_key
        self.assertEqual(k("P.O Edward Byrne Ave."), k("PO EDWARD BYRNE AVENUE"))
        self.assertEqual(k("E 149th Street"), k("EAST 149 STREET"))
        self.assertEqual(k("West 35th Street"), k("WEST 35 STREET"))

    def test_candidates_try_as_written_first(self):
        c = fetch_station_houses.candidates
        self.assertEqual([r for _, _, r in c("64-2 Catalpa Avenue", "Queens")], ["as written", "Queens number padded"])
        self.assertEqual(c("64-2 Catalpa Avenue", "Queens")[1][0], "64-02")
        self.assertEqual([n for n, _, _ in c("19 1/2 Pitt Street", "Manhattan")], ["19 1/2", "19"])
        self.assertEqual([n for n, _, _ in c("2271-89 8th Avenue", "Manhattan")], ["2271-89", "2271"])
        self.assertEqual(c("86th St & Transverse Road", "Manhattan"), [])  # a corner: no house number

    def test_geocode_reads_addresses_falls_back_to_pad_places_and_lists_the_rest(self):
        houses = fetch_station_houses.parse_page(self.page.decode())
        placed, unplaced = fetch_station_houses.geocode(houses, self.pad())
        by = {h["precinct"]: h for h in placed}
        self.assertEqual(by[1]["bin"], "1002168")
        self.assertIn("as written", by[1]["geocode"])
        self.assertIn("half number", by[7]["geocode"])
        self.assertTrue(by[7]["pad_place"]["same_building"])
        self.assertIn("range", by[28]["geocode"])
        self.assertIn("padded", by[104]["geocode"])
        self.assertEqual(by[103]["bin"], "4209646")
        self.assertEqual(by[14]["bin"], "1013564")
        self.assertIn("NYPD PRECINCT 22", by[22]["geocode"])
        self.assertEqual((by[22]["lon"], by[22]["lat"]), (-73.96554, 40.78249))
        # The 40th: NYPD's address wins; PAD's place (the old house) is reported, not used.
        self.assertEqual(by[40]["bin"], "2128228")
        self.assertFalse(by[40]["pad_place"]["same_building"])
        self.assertGreater(by[40]["pad_place"]["distance_m"], 1000)
        self.assertNotIn(116, by)
        self.assertIn(116, [h["precinct"] for h in unplaced])
        self.assertEqual(len(placed) + len(unplaced), 20)

    def test_get_page_sends_a_browser_user_agent_and_retries_only_busy(self):
        curl = FakeCurl([(429, b"", "HTTP/1.1 429\r\nRetry-After: 7\r\n\r\n"), (200, self.page, "HTTP/1.1 200\r\n\r\n")])
        t = FakeTime()
        self.assertEqual(fetch_station_houses.get_page(run=curl, sleep=t.sleep), self.page)
        self.assertEqual(t.slept, [7.0])
        self.assertIn(f"User-Agent: {fetch_station_houses.BROWSER_UA}", curl.calls[0])
        self.assertEqual(curl.calls[0][-1], fetch_station_houses.PAGE_URL)
        with self.assertRaises(RuntimeError):
            fetch_station_houses.get_page(run=FakeCurl([(403, b"Access Denied", "HTTP/1.1 403\r\n\r\n")]), sleep=lambda s: None)

    def fake_open_pad(self, con, pad_dir, tmp, run=None, release=None):
        return self.pad(con)

    def test_pad_release_matches_the_district_lines(self):
        # #10: PAD comes from the district release's own folder, never "latest", and a PAD of
        # another release stops the run.
        rel = fetch_station_houses.district_release()
        self.assertEqual(rel, json.loads(fetch_station_houses.BOUNDARIES.read_text())["release"].lower())
        self.assertIn(f"/geosearch-data/{rel}/", fetch_station_houses.pad_url(rel))
        self.assertNotIn("latest", fetch_station_houses.pad_url("26C"))
        fetch_station_houses.check_release("26c", "26C")
        with self.assertRaises(RuntimeError):
            fetch_station_houses.check_release("26d", "26c")

    def test_cached_copy_from_another_release_is_refreshed(self):
        import datetime as dt
        raw, ref = self.tmp / "raw", self.tmp / "ref.json"
        t0 = dt.datetime(2026, 12, 4, tzinfo=dt.UTC)
        kw = dict(raw=raw, reference=ref, open_pad=self.fake_open_pad, release="26c")
        rec = fetch_station_houses.fetch(run=FakeCurl([(200, self.page, "HTTP/1.1 200\r\n\r\n")]), now=lambda: t0, **kw)
        path = raw / fetch_station_houses.FOLDER / "station_houses.json"
        path.write_text(json.dumps({**rec, "pad_version": "26d"}))
        curl = FakeCurl([(200, self.page, "HTTP/1.1 200\r\n\r\n")])
        rec = fetch_station_houses.fetch(run=curl, now=lambda: t0 + dt.timedelta(days=1), **kw)
        self.assertEqual(len(curl.calls), 1)  # refreshed though only a day old
        self.assertEqual(rec["pad_version"], "26c")
        info = fetch_station_houses.layer(raw, self.tmp / "site", reference=ref, release="26c")
        self.assertTrue(info["same_release"])
        self.assertEqual((info["pad_version"], info["district_release"]), ("26c", "26c"))
        path.write_text(json.dumps({**rec, "pad_version": "26d"}))
        self.assertFalse(fetch_station_houses.layer(raw, self.tmp / "site", reference=ref, release="26c")["same_release"])

    def test_cache_quarterly_force_and_fallback(self):
        import datetime as dt
        raw, ref = self.tmp / "raw", self.tmp / "ref.json"
        ok = lambda: FakeCurl([(200, self.page, "HTTP/1.1 200\r\n\r\n")])
        t0 = dt.datetime(2026, 12, 4, tzinfo=dt.UTC)
        kw = dict(raw=raw, reference=ref, open_pad=self.fake_open_pad, release="26c")
        rec = fetch_station_houses.fetch(run=ok(), now=lambda: t0, **kw)
        self.assertEqual((rec["listed"], rec["checked"]), (20, "2026-12-04"))
        self.assertEqual(rec["houses"][0]["source_url"], fetch_station_houses.PAGE_URL)
        fetch_station_houses.fetch(run=FakeCurl([]), now=lambda: t0 + dt.timedelta(days=89), **kw)  # no request
        curl = ok()
        fetch_station_houses.fetch(force=True, run=curl, now=lambda: t0 + dt.timedelta(days=1), **kw)
        self.assertEqual(len(curl.calls), 1)
        # A refused refresh keeps the old copy and says so.
        blocked = FakeCurl([(403, b"", "HTTP/1.1 403\r\n\r\n")])
        rec = fetch_station_houses.fetch(run=blocked, now=lambda: t0 + dt.timedelta(days=91), **kw)
        self.assertIn("failed", rec["fallback"])
        self.assertEqual(rec["checked"], "2026-12-05")  # the forced refresh
        # With no cached copy, the committed one; with neither, the run stops.
        shutil.rmtree(raw)
        ref.write_text(json.dumps({k: v for k, v in rec.items() if k != "fallback"}))
        rec = fetch_station_houses.fetch(run=FakeCurl([(403, b"", "HTTP/1.1 403\r\n\r\n")]), now=lambda: t0, **kw)
        self.assertIn("using the copy checked 2026-12-05", rec["fallback"])
        shutil.rmtree(raw)
        ref.unlink()
        with self.assertRaises(SystemExit):
            fetch_station_houses.fetch(run=FakeCurl([(403, b"", "HTTP/1.1 403\r\n\r\n")]), now=lambda: t0, **kw)

    def test_layer_writes_points_with_labels_and_no_empty_layer(self):
        import datetime as dt
        raw, site = self.tmp / "raw", self.tmp / "site"
        fetch_station_houses.fetch(raw=raw, reference=self.tmp / "none.json", open_pad=self.fake_open_pad,
                                   run=FakeCurl([(200, self.page, "HTTP/1.1 200\r\n\r\n")]),
                                   now=lambda: dt.datetime(2026, 12, 4, tzinfo=dt.UTC))
        info = fetch_station_houses.layer(raw, site, reference=self.tmp / "none.json")
        fc = json.loads((site / "context" / "station_houses.geojson").read_text())
        self.assertEqual(len(fc["features"]), info["placed"])
        p = [f["properties"] for f in fc["features"] if f["properties"]["precinct"] == 22][0]
        self.assertEqual(p["label"], "22nd Precinct")
        self.assertEqual(p["name"], "Central Park Precinct")
        self.assertIn(116, [u["precinct"] for u in info["unplaced"]])
        shutil.rmtree(raw)
        with self.assertRaises(SystemExit):
            fetch_station_houses.layer(raw, site, reference=self.tmp / "none.json")

    def test_committed_copy_has_every_precinct_placed(self):
        rec = json.loads(fetch_station_houses.REFERENCE.read_text())
        nums = sorted(h["precinct"] for h in rec["houses"])
        self.assertEqual(len(nums), 78)
        self.assertIn(22, nums)
        self.assertEqual(rec["unplaced"], [])
        for h in rec["houses"]:
            self.assertTrue(context.in_box(h["lat"], h["lon"]), h["precinct"])
            self.assertEqual(h["source_url"], fetch_station_houses.PAGE_URL)
