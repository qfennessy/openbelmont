"""The shore of a pond, drawn in to the trees on the Town's list: venv/bin/python build/shores.py data

OpenStreetMap's outline of Clay Pit Pond has 29 corners, and in places it lies up to 18 ft out on the land. The Town's list has each
tree on the bank, and the State's aerial picture of 2025 shows them there. So the drawn shore passes PAST feet outside each of those
trees. Run after town_trees.py, and before trunks.mjs.

  data/osm/water.json   `shore`: the outline that Illustrated draws. `g` stays as OpenStreetMap has it, and Geometry shows that one.
"""
import json
import sys
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import LineString, Point, Polygon

FILE = Path(sys.argv[1] if len(sys.argv) > 1 else "data") / "osm/water.json"
PAST, FAR, ALONG = 3, 25, 80  # feet: water past a trunk; the farthest that a tree may be from the mapped shore; the longest gap between two trees on one piece of bank
doc, trees = json.load(open(FILE)), json.load(open(FILE.parents[1] / "city/trees.json"))["trees"]
points = [Point(t[1] / 10, t[2] / 10) for t in trees]
index = shapely.STRtree(points)
for f in doc["features"]:
    f.pop("shore", None)
    flat = isinstance(f["g"][0], (int, float))
    if f.get("kind") == "line" or flat and len(f["g"]) < 8 or not flat and isinstance(f["g"][0][0], list):
        continue
    rings = [np.array(r, float).reshape(-1, 2) / 10 for r in ([f["g"]] if flat else f["g"])]
    water = Polygon(rings[0], rings[1:]).buffer(0)
    edge = LineString([*rings[0], rings[0][0]])
    inside = sorted((edge.project(points[i]), points[i]) for i in index.query(water, "contains") if edge.distance(points[i]) < FAR)
    if not inside or water.geom_type != "Polygon":
        continue
    bank = [p.buffer(PAST) for _, p in inside]
    foot = lambda s: edge.interpolate(s % edge.length)
    for (a, p), (b, q) in zip(inside, inside[1:] + [(inside[0][0] + edge.length, inside[0][1])]):
        if b - a < ALONG:
            bank.append(Polygon([foot(a), *[foot(s) for s in np.arange(a, b, 5)], foot(b), q, p]).buffer(0).buffer(PAST))
    for s, p in inside:  # the bank runs out to the mapped shore on both sides of a tree
        bank.append(Polygon([foot(s - 2 * edge.distance(p) - 6), foot(s), foot(s + 2 * edge.distance(p) + 6), p]).buffer(0).buffer(PAST))
    left = water.difference(shapely.union_all(bank)).buffer(-4).buffer(8).buffer(-4).intersection(water).simplify(0.7)
    left = max(getattr(left, "geoms", [left]), key=lambda g: g.area)
    f["shore"] = [np.round(np.array(r.coords)[:-1] * 10).astype(int).ravel().tolist() for r in [left.exterior, *left.interiors]]
    wet = sum(left.buffer(-1).contains(p) for p in points)
    print(f"{(f.get('tags') or {}).get('name')}: {len(inside)} listed trees stood in the water, now {wet}; the pond is {100 * (1 - left.area / water.area):.1f} in 100 smaller, {len(f['shore'][0]) // 2} corners")
FILE.write_text(json.dumps(doc, separators=(",", ":"), ensure_ascii=False))
