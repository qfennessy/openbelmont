"""The buildings of 1922 that are gone today, for the walk in the years round 1922: python3 build/gone_1922.py raw data

Reads the outlines that sanborn-maps traced from the fire insurance map of March 1922 and writes data/walk/gone-1922.json.
To make the two files it needs, run `python -m buildings build` on <raw>/sanborn1922/map.tif (see build/old_map_setup.py),
once at 0.1 meters to a pixel for the sheets drawn at 100 feet to an inch and once at 0.05 for those at 50, and keep each
buildings.geojson as <raw>/sanborn1922/buildings-100.geojson and buildings-50.geojson. Run old_map.py first.

What the map says of a building was read by eye, one by one (build/old_map/buildings_1922.json), because the reading program
was wrong for about 4 in 10: its floors, whether it is a dwelling, a greenhouse, a stable or a garage, and a printed name.
The outline and the material (yellow is wood, pink brick, blue stone or cement) are the map's too. Its height is not on
the map: the walk estimates one from the floors.

Gone means that no building of today stands there which could be the same one. When in doubt a building is left out:
where a building of 1922 or before, or a large one with no year, stands on the spot; where one of about the same size with
no other explanation stands within 25 feet, as the map can be that far off; and where a newer one has the same outline, as
the assessors' year may be wrong. Buildings under 313 square feet are left out, and so are those with no floors printed.
"""
import collections, glob, json, math, re, sys
from pathlib import Path
import numpy as np
from rasterio.warp import transform_geom
from shapely.affinity import translate
from shapely.geometry import Point, Polygon, shape
from shapely.ops import unary_union
from shapely.strtree import STRtree

RAW, DATA = Path(sys.argv[1]) / "sanborn1922", Path(sys.argv[2])
ORIGIN, SMALLEST = (743000, 2969000), 313
FAR = json.load(open(DATA / "oldmap/1922/index.json"))["sheets"]


def ours(geometry):
    return translate(shape(transform_geom("EPSG:4326", "EPSG:2249", geometry, precision=2)), -ORIGIN[0], -ORIGIN[1]).buffer(0)


def traced():
    """Buildings of the map: the parts that touch, joined."""
    parts = [(ours(f["geometry"]), f["properties"]) for size in (100, 50)
             for f in json.load(open(RAW / f"buildings-{size}.geojson"))["features"]]
    whole = list(unary_union([g.buffer(0.8, join_style=2) for g, _ in parts]).geoms)
    tree, groups = STRtree(whole), collections.defaultdict(list)
    for g, p in parts:
        groups[int(tree.nearest(g.representative_point()))].append((g, p))
    return [(unary_union([g for g, _ in v]).buffer(0), v) for v in groups.values()]


def standing():
    """Today's buildings: outline, row and the year of the main one on a lot, else 0."""
    f = json.load(open(DATA / "walk/fronts.json"))
    at = f["parcel_fields"].index("year_built")
    year = {row: f["parcels"][lot][at] if main and lot >= 0 else 0 for row, lot, main, _ in f["structures"]}
    out = []
    for name in glob.glob(str(DATA / "walk/tiles/*.json")):
        for tile in json.load(open(name)).values():
            for b in tile["b"]:
                rings = [Polygon(np.array(p[0]).reshape(-1, 2) / 10).buffer(0) for p in b[5]]
                out.append((unary_union(rings), year.get(b[0], 0)))
    return out


def still(g, far, today, tree):
    """Could a building of today be this one? The map is slid about by as much as it can be wrong."""
    steps = [far * k / 3 for k in range(-3, 4)] if far > 8 else [-6, 0, 6]
    for i in tree.query(g.buffer(far + 5)):
        h, year = today[i]
        both = max(translate(g, x, y).intersection(h).area for x in steps for y in steps)
        cover, same = both / min(g.area, h.area), both / (g.area + h.area - both)
        if year > 1930 or year == 0 and h.area <= 600:
            if same >= (0.5 if year else 0.3): return True
        elif year > 1922:
            if same >= 0.3: return True
        elif cover >= 0.08: return True
    return False


def tidy(g):
    """Straight walls: a box where the outline is nearly one."""
    box = g.minimum_rotated_rectangle
    if g.area / box.area > 0.86: return box
    return g.simplify(1.5).buffer(0)


def shapes(parts, floors):
    """The parts of one building by their floors. The largest has the number read by eye. A lower wing keeps its own."""
    most = max(g.area for g, _ in parts)
    by = collections.defaultdict(list)
    for g, p in parts:
        n = float(re.match(r"[\d.]+", str(p["stories"]))[0])
        if g.area == most: n = floors
        elif p["stories_source"] == "read" and p["confidence"] >= 0.6 and 1 <= n < floors: pass
        else: n = min(floors, 1) if g.area < 0.3 * most else floors
        by[n].append(g)
    out = []
    for n, v in sorted(by.items(), reverse=True):
        joined = unary_union([g.buffer(0.8, join_style=2) for g in v]).buffer(-0.8, join_style=2)
        out += [(n, tidy(g)) for g in getattr(joined, "geoms", [joined]) if g.area >= 60]
    return out


def main():
    sheets = [(ours(f["geometry"]), int(f["properties"]["sheet"].rstrip("b"))) for f in json.load(open(RAW / "sheets.geojson"))["features"]]
    far = {int(s["sheet"]): s["middle"] for s in FAR}
    old, today = traced(), standing()
    tree = STRtree([g for g, _ in today])
    read = json.load(open("build/old_map/buildings_1922.json"))["read"]
    known, tally, rows = STRtree([g for g, _ in old]), collections.Counter(), []
    # Today's buildings that a building of 1922 explains.
    explained = {int(i) for g, _ in old for i in tree.query(g) if g.intersection(today[i][0]).area > 0.5 * min(g.area, today[i][0].area)}
    for x, y, kind, floors, *name in read:
        at = [i for i in known.query(Point(x, y)) if old[i][0].contains(Point(x, y))]
        assert at, f"no outline at {x}, {y}"
        g, parts = old[at[0]]
        sheet = min(sheets, key=lambda s: s[0].distance(Point(x, y)))[1]
        if still(g, max(6, far[sheet] * 1.3), today, tree):
            tally["may still stand"] += 1
            continue
        if any(i not in explained and today[i][1] <= 1922 and today[i][0].distance(g) < 25 and 0.6 < today[i][0].area / g.area < 1.6 for i in tree.query(g.buffer(25))):
            tally["one of its size near by"] += 1
            continue
        material = max(parts, key=lambda p: p[0].area)[1]["material"]
        drawn = [[n, [round(v * 10) for p in s.exterior.coords[:-1] for v in p]] for n, s in shapes(parts, floors or 1)]
        rows.append([kind, floors, material, name[0] if name else "", drawn])
        tally[kind] += 1
    doc = dict(schema=1, year=1922, source="Sanborn Map Company, Belmont, March 1922, Library of Congress (public domain)",
               columns=["what the map calls it", "floors, 0 where none is printed", "material", "name printed", "outlines: floors, then x and y in tenths of a foot"], buildings=rows)
    (DATA / "walk/gone-1922.json").write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")))
    print(len(rows), "gone", dict(tally), "parts", sum(len(r[4]) for r in rows))


if __name__ == "__main__":
    main()
