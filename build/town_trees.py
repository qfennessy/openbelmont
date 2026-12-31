"""The Town's public trees: python3 build/town_trees.py <raw> <data>

Run it after build_data.py. The Town's list gives each tree's place, species, trunk and a range for its height. The
crowns seen from space (walk/canopy.json) are older and name no species. So each crown near a listed tree is tied to
that tree, and the list decides where the trunk stands and what kind of tree it is.

  data/city/trees.json    the Town's trees, then the OpenStreetMap trees that the Town does not list
  data/walk/canopy.json   the fifth number of a row is the tree a crown belongs to, or 0. city_clear: for each tree near
                          a building, the distance to it in tenths of a foot
"""
import json, re, sys
from pathlib import Path
import numpy as np
import shapely
from pyproj import Transformer
from shapely.geometry import Point, Polygon
from town_config import KIND, NAME, OX, OY

RAW, OUT = Path(sys.argv[1]), Path(sys.argv[2])
TOWN = f"{KIND} of {NAME} tree inventory"
FIELDS = ["OBJECTID", "east", "north", "Common_Name", "Diameter_at_Breast_Height", "Scientific_Name", "Height_From", "Height_To"]
HEIGHTS = {"Less than 10 feet": (0, 10), "Greater than 80 feet": (80, 0)}


def plain(label):
    """"Maple, Norway 'Crimson King' (Acer ...)" -> ("Norway Maple 'Crimson King'", "Acer ...")."""
    common, sci = re.fullmatch(r"(.*?)\s*\((.*)\)", label.strip()).groups()
    common = common.replace("Chery", "Cherry").replace("; Saucer", "")
    kind = re.search(r"\s*'[^']*'", common)
    common = re.sub(r"\s*'[^']*'", "", common).strip()
    if "," in common:
        a, b = [t.strip() for t in common.split(",", 1)]
        common = f"{b} {a}".strip()
    if common in ("Unknown Tree",):
        return "", ""
    return common + (" " + kind.group().strip() if kind else ""), sci.replace(" species", "")


def span(text):
    if text in HEIGHTS:
        return HEIGHTS[text]
    m = re.match(r"(\d+)-(\d+) feet", text or "")
    return (int(m[1]), int(m[2])) if m else (0, 0)


names, sciences = [], []
def index(table, v):
    if not v:
        return None
    if v not in table:
        table.append(v)
    return table.index(v)


strings = []
sites = json.load(open(RAW / "trees.json"))
to = Transformer.from_crs(4326, 2249, always_xy=True)
trees, skipped = [], 0
for s in sorted(sites, key=lambda s: s["id"]):
    if re.match(r"vacant|stump", s["species"], re.I):
        skipped += 1
        continue
    name, sci = plain(s["species"])
    x, y = to.transform(s["lon"], s["lat"])
    lo, hi = span(s["height"])
    trees.append([s["id"], round((x - OX) * 10), round((y - OY) * 10), index(strings, name), s["trunk_in"] or 0, index(strings, sci), lo, hi])
at = np.array([[t[1], t[2]] for t in trees]) / 10
near = shapely.STRtree(shapely.points(at))

# OpenStreetMap trees: only the ones the Town does not list.
path = OUT / "city/trees.json"
old = json.load(open(path))
if "OpenStreetMap" in old["source"] and TOWN not in old["source"]:
    (RAW / "osm-trees.json").write_text(json.dumps(old))
old = json.load(open(RAW / "osm-trees.json"))
town = len(trees)
kept = [t for t in old["trees"] if not len(near.query(Point(t[1] / 10, t[2] / 10), "dwithin", distance=15))]
for t in kept:
    trees.append([t[0], t[1], t[2], index(strings, old["strings"][t[3]] if t[3] is not None else ""), 0, None, 0, 0])

# Crowns. A crown belongs to the nearest listed tree within reach: 20 ft, or less for a small tree.
canopy = json.load(open(OUT / "walk/canopy.json"))
rows, tied = canopy["rows"], set()
allpts = np.array([[t[1], t[2]] for t in trees]) / 10
index_all = shapely.STRtree(shapely.points(allpts))
for r in rows:
    r[4] = 0
    p = Point(r[0] / 10, r[1] / 10)
    best = None
    for i in index_all.query(p, "dwithin", distance=20):
        t, d = trees[i], float(np.hypot(allpts[i][0] - p.x, allpts[i][1] - p.y))
        reach = 20 if t[4] == 0 or t[4] >= 10 else 8 + t[4]
        if d <= reach and (best is None or d < best[0]):
            best = (d, t[0])
    if best:
        r[4] = best[1]
        tied.add(best[1])

# How far each tree stands from a building, so that its crown is not drawn through a wall.
walls = {}
for f in (OUT / "walk/tiles").glob("*.json"):
    for tile in json.load(open(f)).values():
        for b in tile.get("b", []):
            walls[b[0]] = [Polygon(np.asarray(poly[0]).reshape(-1, 2) / 10) for poly in b[5] if len(poly[0]) >= 6]
parts = [p.buffer(0) for v in walls.values() for p in v]
wall = shapely.STRtree(parts)
i, d = wall.query_nearest(shapely.points(allpts), max_distance=60, return_distance=True, all_matches=False)
canopy["city_clear"] = [[trees[a][0], round(float(b) * 10)] for a, b in zip(i[0], d)]

dump = lambda p, v: (OUT / p).write_text(json.dumps(v, separators=(",", ":"), ensure_ascii=False))
dump("walk/canopy.json", canopy)
dump("city/trees.json", dict(source=f"{TOWN}, and OpenStreetMap natural=tree (ODbL) for {len(kept)} more", town=town, fields=FIELDS, strings=strings, trees=trees))
print("Town trees", town, "sites without a tree", skipped, "from OpenStreetMap", len(kept), "of", len(old["trees"]))
print("trees with a crown seen from space", len(tied), "crowns tied", sum(1 for r in rows if r[4]), "of", len(rows), "no species", sum(1 for t in trees[:town] if t[3] is None))
