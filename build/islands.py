"""Islands down the middle of a street: python3 build/islands.py <data>

Run it after road_widths.py. OpenStreetMap has one line for each direction of a divided street, down the middle of a
traffic lane and not of the pavement, and no island. The islands here were read by eye from the State's aerial pictures
of spring 2025 (MassGIS, 15 cm), so an end may be a foot or two off. A gap in the list is a real opening.

  data/walk/islands.json  features [{kind: "planted" or "brick", street, g: [x, y, ...] in tenths of a foot}]
  data/osm/streets.json   `drawn_ft` on the lines beside them: how wide to draw the pavement so that it reaches the kerb.
                          It covers the middle of the street too, and the islands lie on top of it.
"""
import json, sys
from pathlib import Path
import numpy as np
from shapely.geometry import LineString, Point

OUT = Path(sys.argv[1])
SOURCE = "MassGIS, aerial pictures of Massachusetts, spring 2025"
# Each island is its two ends, on the grid of the map, in feet.
CONCORD = [
    ((948, 383), (1058, 342)), ((1065, 340), (1180, 299)), ((1225, 283), (1572, 157)), ((1643, 131), (1713, 104)),
    ((1753, 88), (2111, -63)), ((2151, -80), (2195, -98)), ((2216, -107), (2620, -276)),
    ((2695, -306), (3085, -455)), ((3093, -458), (3500, -616)), ((3547, -634), (3688, -688)),
    ((3727, -703), (3934, -783)), ((3972, -798), (4128, -857)), ((4177, -875), (4337, -934)),
    ((4401, -959), (4545, -1012)), ((4699, -1067), (4765, -1094)), ((4828, -1120), (4866, -1135)),
    ((4932, -1159), (5533, -1294)), ((5560, -1298), (5709, -1323)),
]
CUSHING = [((640, -4898), (719, -4928))]
TRAPELO = [
    ((1253, -5251), (1503, -5411)), ((1536, -5434), (1780, -5620)),
]
BEDS = [
    ((1253, -5251), (1326, -5298)), ((1433, -5366), (1450, -5377)),
    ((1675, -5537), (1696, -5554)),
]
# half: feet from the middle of the street to the kerb. wide: of the islands. aside: how far they lie to the left of the
# middle, looking east.
STREETS = [
    dict(street="Concord Avenue", half=32, wide=7, aside=1.3, runs={"planted": CONCORD}),
    dict(street="Trapelo Road", half=28, wide=11, aside=0, runs={"brick": CUSHING, "planted": [((682, -4913), (719, -4928))]}),
    dict(street="Trapelo Road", half=31, wide=11, aside=0, runs={"brick": TRAPELO, "planted": BEDS}),
]


def middle(lines):
    """The line halfway between the two directions, as points every 10 ft."""
    east, west = ([l for l in lines if (l.coords[-1][0] > l.coords[0][0]) == e] for e in (True, False))
    pts = []
    for l in east:
        for s in np.arange(0, l.length, 10):
            p = l.interpolate(s)
            o = min(west, key=lambda w: w.distance(p))
            if 10 < o.distance(p) < 45:
                q = o.interpolate(o.project(p))
                pts.append(((p.x + q.x) / 2, (p.y + q.y) / 2))
    return sorted(pts)


def island(mid, a, b, wide, aside):
    """A strip with round ends along the middle, from a to b."""
    line = LineString(mid)
    s0, s1 = line.project(Point(a)), line.project(Point(b))
    s = np.linspace(s0, s1, max(2, int((s1 - s0) / 25)))
    q = LineString([line.interpolate(t) for t in s]).offset_curve(aside) if aside else LineString([line.interpolate(t) for t in s])
    r = wide / 2
    q = LineString([q.interpolate(min(r, q.length / 3)), *[Point(c) for c in q.coords[1:-1]], q.interpolate(q.length - min(r, q.length / 3))])
    return q.buffer(r, quad_segs=4).simplify(0.1)


path = OUT / "osm/streets.json"
doc = json.load(open(path))
for f in doc["features"]:
    f["tags"].pop("drawn_ft", None)
found = []
for st in STREETS:
    ways = [f for f in doc["features"] if f["tags"].get("name") == st["street"] and f["tags"].get("oneway") == "yes"]
    lines = [(f, LineString(np.asarray(g).reshape(-1, 2) / 10)) for f in ways for g in f["g"]]
    here = [p for run in st["runs"].values() for pair in run for p in pair]
    near = [(f, l) for f, l in lines if min(l.distance(Point(p)) for p in here) < 40]
    mid = middle([l for _, l in near])
    for kind, run in st["runs"].items():
        for a, b in run:
            p = island(mid, a, b, st["wide"] - (0 if kind == "brick" or st["wide"] < 10 else 3), st["aside"])
            found.append(dict(kind=kind, street=st["street"], g=[round(v * 10) for c in p.exterior.coords[:-1] for v in c]))
    m = LineString(mid)
    for f, l in near:
        gap = np.median([m.distance(l.interpolate(t, normalized=True)) for t in np.linspace(0.1, 0.9, 9)])
        f["tags"]["drawn_ft"] = round(2 * (st["half"] - gap))
        print(st["street"], f["id"], "State", f["tags"].get("pavement_ft"), "drawn", f["tags"]["drawn_ft"])
path.write_text(json.dumps(doc, separators=(",", ":"), ensure_ascii=False))
(OUT / "walk/islands.json").write_text(json.dumps(dict(source=SOURCE, features=found), separators=(",", ":")))
listed = OUT / "walk/manifest.json"
man = json.load(open(listed))
next(l for l in man["osm"]["layers"] if l["key"] == "streets")["bytes"] = path.stat().st_size
listed.write_text(json.dumps(man, indent=1, ensure_ascii=False))
print(len(found), "islands")
