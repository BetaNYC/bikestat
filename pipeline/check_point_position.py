"""Where do NYPD's summons points sit: on a street corner or mid-block? (Not run in CI.)

NYPD's column notes for 57p3-pdcj and bme5-7ty4 say latitude/longitude are "the midblock of the
street segment where the violation was issued". This checks that against NYC Planning's LION street
map. Method and the 2026-12-06 result: docs/summons-point-position.md.

Usage (LION converted to Parquet once, per docs/summons-point-position.md; summonses from build.py):
  uv run --with duckdb python pipeline/check_point_position.py <lion_parquet_dir> [site/static/data/summons]
"""
import sys

import duckdb

lion = sys.argv[1]
summ = sys.argv[2] if len(sys.argv) > 2 else "site/static/data/summons"
con = duckdb.connect()
con.sql("INSTALL spatial; LOAD spatial;")
# Built streets: LION feature types 0/6/C, status 2 (constructed), street roadway types.
con.sql(f"""CREATE TABLE seg AS
SELECT CAST(NodeIDFrom AS INTEGER) nf, CAST(NodeIDTo AS INTEGER) nt, upper(trim(Street)) name,
       trim(RB_Layer) rb, geometry g
FROM '{lion}/lion.parquet'
WHERE trim(FeatureTyp) IN ('0','6','C') AND trim(Status)='2'
  AND (trim(RW_TYPE) IN ('1','2','3','4','9') OR (trim(SegmentTyp)='F' AND trim(RW_TYPE)='12'))
  AND trim(coalesce(Street,''))<>''""")
# A corner: a LION node where 2 or more differently named streets meet (generic view: RB_Layer G or B).
con.sql(f"""CREATE TABLE corner AS
WITH ends AS (SELECT nf node_id, name FROM seg WHERE rb IN ('G','B')
              UNION ALL SELECT nt, name FROM seg WHERE rb IN ('G','B'))
SELECT e.node_id, any_value(n.geometry) g FROM ends e JOIN '{lion}/node.parquet' n ON n.NODEID = e.node_id
GROUP BY e.node_id HAVING count(DISTINCT name) >= 2""")
# A segment's middle: the point halfway along it (any view).
con.sql("""CREATE TABLE mid AS
SELECT ST_LineInterpolatePoint(ST_LineMerge(g), 0.5) g FROM seg
WHERE ST_GeometryType(ST_LineMerge(g)) = 'LINESTRING'""")
# One row per distinct NYPD point, in feet (EPSG:2263, LION's own projection).
con.sql(f"""CREATE TABLE pt AS
SELECT latitude lat, longitude lon, (year(violation_date) >= 2022) recent, count(*) n,
       ST_Transform(ST_Point(longitude, latitude), 'EPSG:4326', 'EPSG:2263', always_xy := true) g
FROM '{summ}/*.parquet' WHERE has_geom GROUP BY ALL""")
con.sql("""CREATE TABLE near AS
SELECT p.*, (SELECT min(ST_Distance(p.g, c.g)) FROM corner c WHERE ST_DWithin(p.g, c.g, 300)) dc,
            (SELECT min(ST_Distance(p.g, m.g)) FROM mid m WHERE ST_DWithin(p.g, m.g, 300)) dm
FROM pt p""")
q = """SELECT period, kind, sum(n) summonses, round(100.0 * sum(n) / sum(sum(n)) OVER (PARTITION BY period), 1) pct
FROM (SELECT {grp} period, n,
        CASE WHEN dc <= 25 AND (dm IS NULL OR dc <= dm) THEN '1 corner (within 25 ft)'
             WHEN dm <= 25 THEN '2 mid-block (within 25 ft of a segment middle)'
             ELSE '3 elsewhere' END kind
      FROM near)
GROUP BY period, kind ORDER BY 1, 2"""
for grp in ["'all years'", "CASE WHEN recent THEN '2022 on' ELSE '2018-2021' END"]:
    print(con.sql(q.format(grp=grp)))
print(con.sql("SELECT round(median(dc), 1) median_ft_to_corner FROM near WHERE dc <= 25"))
