"""Pipeline unit tests. Run from the repo root:

    uv run --no-project --with "duckdb>=1.3,<2" python -m unittest discover -s pipeline/tests -v

No network calls: the portal client is driven with a fake curl, clock and sleep. The build test
uses small real samples of the two summons datasets (pipeline/tests/fixtures, plates never
downloaded) and the committed 26c boundaries; DuckDB loads its spatial extension.
"""
import json
import pathlib
import shutil
import sys
import tempfile
import types
import unittest

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

import build
import fetch_boundaries
import fetch_routes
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
        (bad / "57p3-pdcj" / "part-0000.csv").write_text(
            '"evnt_key","violation_date","veh_category","reg_plate_num"\n"1","2026-01-01T00:00:00.000","BIKE","X"\n')
        saved = build.RAW
        build.RAW = bad
        try:
            with self.assertRaises(SystemExit):
                build.build_summons(self.con)
        finally:
            build.RAW = saved


if __name__ == "__main__":
    unittest.main()
