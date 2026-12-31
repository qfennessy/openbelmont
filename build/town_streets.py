"""The Town's pavement, sidewalks and crosswalks: python3 build/town_streets.py <raw> <data>

Run it after islands.py and before roof_levels.py. The Town drew these outlines from its survey pictures (2021; the crosswalks from pictures of
2019). They replace the street widths and the 5 ft sidewalks that are guessed from OpenStreetMap lines.

  data/city/sidewalks.json    the Town's sidewalks, cut into pieces without holes. `p.osm`: a sidewalk that only
                              OpenStreetMap has (outside the Town's map), 5 ft wide
  data/city/crosswalks.json   one outline for each painted crosswalk
  data/city/pavement.json     `p.part` tells what a feature is:
      road   the pavement from kerb to kerb, in pieces without holes. The small islands are filled in
      edge   the edge of the pavement. `kerb`: 1 where the Town has a sidewalk beside it, so a kerb is drawn
      rest   the middle line of a street outside the Town's outline (another town, or a private way)
      verge  the strip of grass between a street and the lots beside it. Worked out here and not a record
  data/walk/islands.json      the Town's outline for each island that it has, and the State's for the others
  data/osm/streets.json       each street line moved to the middle of its pavement, 12 ft at most. `town_ft`: the width there
  data/osm/crossings.json, signals.json   the points on those lines, moved with them
"""
import json, sys
from pathlib import Path
import numpy as np
import shapely
import shapely.ops
from scipy.sparse import coo_matrix
from scipy.sparse.linalg import lsqr
from shapely.geometry import LineString, Point, Polygon, box
from town_config import ORIGIN as TOWN_ORIGIN

RAW, OUT = Path(sys.argv[1]), Path(sys.argv[2])
ORIGIN = np.array(TOWN_ORIGIN)
TILE, FAR = 200, 12
WIDE = {"motorway": 44, "trunk": 40, "primary": 40, "secondary": 34, "tertiary": 30, "unclassified": 24, "residential": 24,
        "living_street": 20, "service": 12, "track": 10, "busway": 12}  # as ROAD_FT in style.mjs


def width(t):
    if t.get("drawn_ft") or t.get("pavement_ft"):
        return t.get("drawn_ft") or t["pavement_ft"]
    try:
        w = float(t.get("width", 0))
    except ValueError:
        w = 0
    return w * 3.2808 if 2 < w < 40 else WIDE.get(t.get("highway", "").replace("_link", ""), 0)


def parts(g, kind="Polygon"):
    return [p for p in shapely.get_parts(g, return_index=False) for p in (getattr(p, "geoms", None) or [p]) if p.geom_type == kind and not p.is_empty]


def outline(rings):
    """Rings to one shape, holes and all."""
    ps = [shapely.make_valid(Polygon(np.asarray(r) - ORIGIN)) for r in rings if len(r) > 3]
    g = ps[0]
    for p in ps[1:]:
        g = g.symmetric_difference(p)
    return g


def whole(p):
    """A shape cut until no piece has a hole."""
    if not p.interiors:
        return [p]
    h, (a, b, c, d) = p.interiors[0].centroid, p.bounds
    cut = (box(a - 1, b - 1, h.x, d + 1), box(h.x, b - 1, c + 1, d + 1)) if c - a > d - b else (box(a - 1, b - 1, c + 1, h.y), box(a - 1, h.y, c + 1, d + 1))
    return [q for half in cut for r in parts(p.intersection(half)) for q in whole(r)]


def pieces(g, least=4):
    """A big shape in squares, so that a street block near the walker loads only what it needs."""
    out = []
    for p in parts(g):
        a, b, c, d = p.bounds
        for i in range(int(a // TILE), int(c // TILE) + 1):
            for j in range(int(b // TILE), int(d // TILE) + 1):
                sq = box(i * TILE, j * TILE, (i + 1) * TILE, (j + 1) * TILE)
                if p.intersects(sq):
                    out += [w for q in parts(p.intersection(sq)) for w in whole(q) if w.area >= least]
    return out


def flat(coords):
    a = np.round(np.asarray(coords)[:, :2] * 10).astype(int)
    keep = np.r_[True, np.any(np.diff(a, axis=0) != 0, axis=1)]
    return a[keep].ravel().tolist()


ring = lambda p: flat(p.exterior.coords)[:-2]
load = lambda n: json.load(open(OUT / n))
line = lambda g: LineString(np.asarray(g).reshape(-1, 2) / 10)

raw = json.load(open(RAW / "town-streets.json"))
walk, road, cross = (shapely.union_all([outline(f) for f in raw[n]]) for n in ("SIDEWALKS", "Pavement__Curb_to_Curb", "CROSSWALKS"))
walk, road = walk.simplify(0.2), road.simplify(0.2)
walk = walk.difference(road)
state = [f for f in load("walk/islands.json")["features"] if f.get("by") != "Town"]
states = [Polygon(np.asarray(f["g"]).reshape(-1, 2) / 10) for f in state]

# ---------- islands ----------
solid, found, matched = [], [], set()
for p in parts(road):
    keep = []
    for h in p.interiors:
        q = Polygon(h)
        if q.area < 3500 and q.intersection(walk).area < 0.2 * q.area:
            on = [i for i, s in enumerate(states) if s.intersection(q.buffer(2)).area > 0.5 * min(s.area, q.area)]
            matched.update(on)
            thin = 2 * q.area / q.length  # about how wide it is
            if q.area >= 25:
                found.append(dict(kind="planted" if on or (thin > 5 and q.area > 250) else "paved", by="Town", g=ring(q.simplify(0.1))))
        else:
            keep.append(h)
    solid.append(Polygon(p.exterior, keep))
road = shapely.union_all(solid)
# A brick island stays. The Town's outline shows only the beds in it, because its top is paved.
left = [f for i, f in enumerate(state) if i not in matched or f["kind"] == "brick"]
near = shapely.union_all([Polygon(np.asarray(f["g"]).reshape(-1, 2) / 10) for f in left if f["kind"] == "brick"]).buffer(1)
found = [f if f["kind"] == "planted" or not near.contains(Polygon(np.asarray(f["g"]).reshape(-1, 2) / 10).centroid) else dict(f, kind="planted") for f in found]
print(len(found), "islands from the Town,", len(left), "from the State")

# ---------- street lines to the middle of the pavement ----------
doc = load("osm/streets.json")
F = [f for f in doc["features"] if width(f["tags"]) > 0 and f["tags"]["highway"] not in ("proposed", "construction", "raceway")]
nodes, seg = {}, []
for i, f in enumerate(F):
    f["tags"].pop("town_ft", None)
    for g in f["g"]:
        k = [nodes.setdefault((g[a], g[a + 1]), len(nodes)) for a in range(0, len(g), 2)]
        seg += [(i, a, b) for a, b in zip(k[:-1], k[1:]) if a != b]
XY = np.array(list(nodes)) / 10
edge = road.boundary
E = np.array([(*a, *b) for l in parts(edge, "LineString") for a, b in zip(l.coords[:-1], l.coords[1:])])
lines_tree = shapely.STRtree(shapely.linestrings(E.reshape(-1, 2, 2)))
S = np.array([(*XY[a], *XY[b]) for _, a, b in seg])
seg_tree = shapely.STRtree(shapely.linestrings(S.reshape(-1, 2, 2)))
shapely.prepare(road)


def ray(p, n, table, tree, reach=55, skip=None):
    """Feet from p along n to the first line of the table."""
    best = np.inf
    for k in tree.query(LineString([p, p + n * reach])):
        if skip is not None and skip(k):
            continue
        a, b = table[k, :2], table[k, 2:]
        d = b - a
        det = n[0] * d[1] - n[1] * d[0]
        if abs(det) < 1e-9:
            continue
        w = a - p
        t, u = (w[0] * d[1] - w[1] * d[0]) / det, (w[0] * n[1] - w[1] * n[0]) / det
        if 0 < t < best and 0 <= u <= 1:
            best = t
    return best


rows, cols, vals, rhs, widths = [], [], [], [], {}
def tell(pairs, value, weight):
    r = len(rhs)
    for c, v in pairs:
        rows.append(r), cols.append(c), vals.append(v * weight)
    rhs.append(value * weight)


for s, (i, a, b) in enumerate(seg):
    p, q = XY[a], XY[b]
    L = np.hypot(*(q - p))
    d = (q - p) / L
    n = np.array([-d[1], d[0]])
    usual, m = width(F[i]["tags"]), max(1, int(L // 15))
    for t in (np.arange(m) + 0.5) / m:
        x = p + (q - p) * t
        if not shapely.contains_xy(road, *x):
            continue
        l, r = ray(x, n, E, lines_tree), ray(x, -n, E, lines_tree)
        if l + r > min(70, usual * 1.7 + 6):
            continue  # a junction, or a street wide enough to ask twice about
        # The other direction of a divided street shares this pavement, so its middle is not ours.
        beside = lambda k: abs((S[k, 2] - S[k, 0]) * n[1] - (S[k, 3] - S[k, 1]) * n[0]) < 0.9 * np.hypot(S[k, 2] - S[k, 0], S[k, 3] - S[k, 1])
        if min(ray(x, n, S, seg_tree, l, beside), ray(x, -n, S, seg_tree, r, beside)) < np.inf:
            continue
        off = (l - r) / 2
        widths.setdefault(i, []).append(l + r)
        if abs(off) <= FAR:
            tell([(2 * a, n[0] * (1 - t)), (2 * a + 1, n[1] * (1 - t)), (2 * b, n[0] * t), (2 * b + 1, n[1] * t)], off, 1)
    for c in (0, 1):
        tell([(2 * a + c, 1), (2 * b + c, -1)], 0, 0.35)
for k in range(2 * len(XY)):
    tell([(k, 1)], 0, 0.15)
move = lsqr(coo_matrix((vals, (rows, cols)), shape=(len(rhs), 2 * len(XY))).tocsr(), np.array(rhs))[0].reshape(-1, 2)
far = np.hypot(*move.T)
move *= np.minimum(1, FAR / np.maximum(far, 1e-9))[:, None]
to = {k: tuple(int(v) for v in np.round(np.array(k) + move[i] * 10)) for k, i in nodes.items()}
print("street points moved: half by less than", round(float(np.median(far)), 1), "ft, the most", round(float(far.max()), 1))


def shift(g):
    return [v for a in range(0, len(g), 2) for v in to.get((g[a], g[a + 1]), (g[a], g[a + 1]))]


for i, f in enumerate(F):
    f["g"] = [shift(g) for g in f["g"]]
    if len(widths.get(i, [])) >= 2:
        f["tags"]["town_ft"] = round(float(np.median(widths[i])), 1)
sizes = {"osm/streets.json": doc}
for n in ("osm/crossings.json", "osm/signals.json"):
    d = load(n)
    for f in d["features"]:
        f["g"] = shift(f["g"]) if f["kind"] == "point" else [shift(g) for g in f["g"]]
    sizes[n] = d

# ---------- streets that the Town's outline leaves out ----------
inner, outer = road.buffer(-1), road.buffer(3)
rest, mouths = [], []
for f in F:
    t = f["tags"]
    for g in f["g"]:
        for l in parts(line(g).difference(inner), "LineString"):
            if l.length > 6 and not outer.contains(l):
                w = width(t) if not t.get("town_ft") else t["town_ft"]
                rest.append(dict(kind="line", p=dict(part="rest"), tags={k: t[k] for k in ("highway",) if k in t} | dict(town_ft=round(w, 1)), g=[flat(l.coords)]))
                mouths.append(l.buffer(w / 2 + 1, cap_style="flat"))
mouth = shapely.union_all(mouths)

# ---------- edges, and the grass between a street and the lots ----------
sidewalks = walk.buffer(14)
shapely.prepare(sidewalks)
edges = []
for g, kerb in ((edge.intersection(sidewalks).difference(mouth), 1), (edge.difference(sidewalks).difference(mouth), 0)):
    for l in parts(shapely.line_merge(shapely.union_all(parts(g, "LineString"))), "LineString"):
        if l.length < 1:
            continue
        n = max(1, round(l.length / 250))
        for k in range(n):
            c = shapely.ops.substring(l, l.length * k / n, l.length * (k + 1) / n) if n > 1 else l
            edges.append(dict(kind="line", p=dict(part="edge", kerb=kerb), g=[flat(c.coords)]))
lots = []
for f in sorted((OUT / "walk/tiles").glob("*.json")):
    for t in json.load(open(f)).values():
        lots += [shapely.make_valid(Polygon(np.asarray(poly[0]).reshape(-1, 2) / 10, [np.asarray(h).reshape(-1, 2) / 10 for h in poly[1:]]))
                 for q in t["p"] if q[2] in ("FEE", "TAX") for poly in q[3] if len(poly[0]) >= 6]
greens = [Polygon(h) for p in parts(road) for h in p.interiors if Polygon(h).area < 60000]
verge = shapely.union_all([road.buffer(24), *greens]).difference(shapely.union_all([road, mouth, shapely.union_all(lots).buffer(0.3), walk.buffer(-0.2)]))
verge = verge.buffer(-0.6).buffer(0.6, join_style="mitre").simplify(0.8).difference(road)

# ---------- sidewalks that only OpenStreetMap has ----------
known = shapely.union_all([walk.buffer(12), road.buffer(16)])
extra = [l.buffer(2.5, cap_style="flat") for f in load("osm/sidewalks.json")["features"] if f["kind"] == "line" for g in f["g"]
         for l in parts(line(g).difference(known), "LineString") if l.length > 15]
extra = shapely.union_all(extra).difference(shapely.union_all([walk, road])).simplify(0.2)

feature = lambda p, **k: dict(p=k, g=[ring(p)])
good = lambda fs: [f for f in fs if len(f["g"][0]) >= 6]
made = {
    "sidewalks": ("Sidewalks", good([feature(p) for p in pieces(walk)] + [feature(p, osm=1) for p in pieces(extra)])),
    "crosswalks": ("Crosswalks", good([feature(p.minimum_rotated_rectangle) for p in parts(cross) if p.area > 30])),
    "pavement": ("Pavement", good([feature(p, part="road") for p in pieces(road)] + [feature(p, part="verge") for p in pieces(verge, 15)]) + edges + rest),
}
for k, (label, fs) in made.items():
    sizes[f"city/{k}.json"] = dict(layer=k, label=label, kind="polygon", features=fs)
sizes["walk/islands.json"] = dict(source="Town of Belmont pavement outline of 2021, and the State's aerial pictures of spring 2025", features=found + left)
for k, d in sizes.items():
    (OUT / k).write_text(json.dumps(d, separators=(",", ":"), ensure_ascii=False))
listed = OUT / "walk/manifest.json"
man = json.load(open(listed))
for l in man["osm"]["layers"]:
    l["bytes"] = (OUT / l["path"].removeprefix("data/")).stat().st_size
layers = man["city"]["layers"] = [l for l in man["city"]["layers"] if l["key"] not in made]
for k, (label, fs) in made.items():
    layers.append(dict(path=f"data/city/{k}.json", bytes=(OUT / f"city/{k}.json").stat().st_size, key=k, count=len(fs), label=label, kind="polygon"))
    print(k, len(fs), layers[-1]["bytes"])
listed.write_text(json.dumps(man, indent=1, ensure_ascii=False))
