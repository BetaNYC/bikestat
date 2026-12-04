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
import context
import fetch_boundaries
import fetch_crashes
import fetch_ghost_bikes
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
    with the committed 26c lines."""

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
