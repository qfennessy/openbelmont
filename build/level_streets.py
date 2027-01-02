#!/usr/bin/env python3
"""Draws the ground finer, and keeps each street as level from side to side as it was measured.

    level_streets.py <raw> <data>      run after town_streets.py, and before roof_levels.py and bridges.py

build_data.py writes a post every 50 ft. A street cut into a bank then had one post below it and the next one above it, and
tilted by as much as 7 ft in 20. This writes a post every 25 ft, the distance at which the viewer bends the streets. Each
post is not a reading at one point: all posts are set together, so that the drawn ground lies as close as it can to the
USGS ground survey (dem.tif, 10 ft). The survey's points on a street count WEIGHT times.

The survey blurs a wall at the edge of a street over 10 ft. So the slope across a street is read 6 ft to each side of its
middle, and carried out to the edge of the pavement. Steeper than STEEPEST, it is the wall itself and not the street.

Route 2 has walls and steep banks close to its edge, and 25 ft is too coarse for them: its outer lanes climbed the bank. In the
squares beside it that cannot follow the survey, this writes a post every FINE feet ("fine" in terrain.json, read by geo.mjs).
The same is done where a sidewalk leans from side to side: level_walks.py gives its height, and the grass behind it takes the climb.

The survey is of bare earth, without bridges. A street on a bridge over the railway runs straight between the ground at its two
ends, and bridges.py then opens the railway's bridges and cuttings. Under a bridge over Route 2 the ground stays as surveyed,
and road_bridges.py measures the deck.
"""
import json
import sys
from pathlib import Path

import numpy as np
import rasterio
from scipy.ndimage import map_coordinates
from scipy.sparse import csr_matrix, diags
from scipy.sparse.linalg import cg
from scipy.spatial import cKDTree
from shapely import distance, line_merge, make_valid, points, prepare, union_all
from shapely.geometry import LineString, MultiLineString, Polygon

from ground import Ground, surface
from level_walks import Walks

RAW, DATA = Path(sys.argv[1]), Path(sys.argv[2])
STEP, WEIGHT = 25, 100
INNER, ALONG, STEEPEST = 6, 6, 0.15  # feet: to each side of the middle, and from one line across the street to the next
OX, OY, M = 743000, 2969000, 3937 / 1200  # the grid's origin, and US survey feet in a meter
NO_STREET = {"footway", "path", "steps", "cycleway", "pedestrian", "corridor", "proposed", "construction"}
HIGHWAY = {"motorway", "motorway_link", "trunk", "trunk_link"}
FINE, BESIDE, MISS, NEARLY = 5, 110, (1, 5), 0.7  # feet: between fine posts, from the middle of Route 2, and off the survey on a street and elsewhere
CLOSE = 0.08  # feet: as NEARLY, away from Route 2
APPROACH = 200  # feet from a bridge over Route 2: there the ground is kept as Route 2's own rules made it, because its walls stand between a sidewalk and the ground below
RIM = 3  # feet past the edge of the Town's pavement and sidewalks
JOINT = 65  # feet: every square this close to a bridge over Route 2 is a fine one, so that the two ends of its deck meet the ground
EDGE = 2.5  # feet
FEW = 10  # squares: stop when a turn adds no more than this
LEAN = 1 / 12  # a sidewalk that leans more than this from side to side gets fine posts
SMALL = {"service", "track"}  # driveways and tracks count once, as lawns do

with rasterio.open(RAW / "dem.tif") as ds:
    Z, t = ds.read(1).astype(float) * M, ds.transform
path = DATA / "layers/terrain.json"
T = json.loads(path.read_text())
g = T["grid"]
W, N, wide, high = g["west"], g["north"], (g["cols"] - 1) * g["step"], (g["rows"] - 1) * g["step"]
R, C = high // STEP + 1, wide // STEP + 1


def survey(p):
    return map_coordinates(Z, [(p[:, 1] + OY - t.f) / t.e - 0.5, (p[:, 0] + OX - t.c) / t.a - 0.5], order=1, mode="nearest")


def drawn(p):
    """The share of each post in the drawn ground at p: each cell is split from its south-west to its north-east corner (geo.mjs)."""
    fc, fs = (p[:, 0] - W) / STEP, (p[:, 1] - N) / STEP
    c, s = np.floor(fc).astype(int), np.floor(fs).astype(int)
    u, w, r = fc - c, fs - s, -s
    ok = (c >= 0) & (c < C - 1) & (r >= 1) & (r < R)
    c, r, u, w = c[ok], r[ok], u[ok], w[ok]
    low, n, sw = u >= w, np.arange(len(c)), r * C + c
    post = np.r_[sw, np.where(low, sw + 1, sw - C), sw - C + 1]
    share = np.r_[np.where(low, 1 - u, 1 - w), np.where(low, u - w, w - u), np.where(low, w, u)]
    return csr_matrix((share, (np.r_[n, n, n], post)), (len(c), R * C)), ok


def lines(f):
    return [np.reshape(r, (-1, 2)) / 10 for r in (f["g"] if isinstance(f["g"][0], list) else [f["g"]])]


middle, side, off, weight = [], [], [], []
spans, widest, route = [], 0, []
for f in json.loads((DATA / "osm/streets.json").read_text())["features"]:
    tags = f["tags"]
    if tags.get("highway") in NO_STREET or tags.get("tunnel", "no") != "no":
        continue
    half = float(tags.get("pavement_ft") or 24) / 2 + 2
    if tags.get("bridge", "no") != "no":
        if tags["highway"] not in HIGHWAY | SMALL:
            spans += [LineString(p) for p in lines(f)]
            widest = max(widest, half)
        continue
    if tags["highway"] in HIGHWAY:
        route.extend(LineString(p) for p in lines(f) if len(p) > 1)
    for p in lines(f):
        for a, b in zip(p, p[1:]):
            n = np.hypot(*(b - a))
            if n < 1:
                continue
            u = (b - a) / n
            for s in np.arange(min(3, n / 2), n, ALONG):
                for o in np.linspace(-half, half, 7):
                    middle.append(a + u * s)
                    side.append((-u[1], u[0]))
                    off.append(o)
                    weight.append(1 if tags["highway"] in SMALL else WEIGHT)
middle, side, off, weight = np.array(middle), np.array(side), np.array(off), np.array(weight, float)
left, right = survey(middle + side * INNER), survey(middle - side * INNER)
level = (left + right) / 2 + (left - right) / (2 * INNER) * off
wall = np.abs(left - right) > STEEPEST * 2 * INNER
street = weight > 1
level[wall], weight[wall] = survey((middle + side * off[:, None])[wall]), 1



def own(k, out):
    """The height of a street at each point k, `out` feet to the side of its middle."""
    return (left[k] + right[k]) / 2 + np.clip((left[k] - right[k]) / (2 * INNER), -STEEPEST, STEEPEST) * out


main = np.flatnonzero(street & (np.arange(len(off)) % 7 == 3))  # the middle one of each seven across a street
walks = Walks(DATA / "city", (W, N, wide, high), middle[main], side[main], np.abs(off[main - 3]) - 2, lambda k, out: own(main[k], out), survey)
grid = np.stack(np.meshgrid(np.arange(W + 5, W + wide, 10), np.arange(N - 5, N - high, -10)), -1).reshape(-1, 2).astype(float)
edge = middle + side * off[:, None]
count, here, deck, at_deck = np.ones(len(grid)), points(edge), [], []
highway = union_all(route)
over = union_all([s for s in spans if s.distance(highway) <= 1])  # road_bridges.py measures these, over Route 2
merged = line_merge(MultiLineString([s for s in spans if s.distance(highway) > 1]))
for line in merged.geoms if hasattr(merged, "geoms") else [merged]:  # a bridge is often several pieces in a row
    c = np.array(line.coords)
    ends = [a + (a - b) / np.hypot(*(a - b)) * 20 for a, b in ((c[0], c[1]), (c[-1], c[-2]))]
    line, (first, last) = LineString([ends[0], *c, ends[1]]), survey(np.array(ends))
    below = lambda p, z: (line.distance(p) < widest + 12) & (z < first + (last - first) * line.project(p, normalized=True) - 4)  # noqa: E731
    weight[below(here, level)] = 0
    count[below(points(grid), survey(grid))] = 0
    print(f"bridge of {line.length - 40:.0f} ft at {c[0].round().tolist()}: {first:.0f} to {last:.0f} ft")
    for s in np.arange(0, line.length, ALONG):
        a, b = (np.array(line.interpolate(v).coords[0]) for v in (max(0, s - 1), min(line.length, s + 1)))
        u = (b - a) / np.hypot(*(b - a))
        for o in np.linspace(-widest, widest, 7):
            deck.append((a + b) / 2 + np.array((-u[1], u[0])) * o)
            at_deck.append(first + (last - first) * s / line.length)
edge, level, weight = np.vstack([edge, deck]), np.r_[level, at_deck], np.r_[weight, np.full(len(deck), WEIGHT)]
A, ok = drawn(grid)
B, on = drawn(edge)
town, street = survey(grid[ok]), level[on]
at = survey(np.stack(np.meshgrid(W + np.arange(C) * STEP, N - np.arange(R) * STEP), -1).reshape(-1, 2).astype(float))


def square(p):
    """The number of the square that each point is in, by the row and column of its north-west post."""
    c, r = np.floor((p[:, 0] - W) / STEP).astype(int), np.floor((N - p[:, 1]) / STEP).astype(int)
    return r * C + c


def fit(finer):
    """All posts, set together. Points in the squares that get finer posts of their own do not count."""
    few, heavy = diags(count[ok] * ~np.isin(square(grid[ok]), finer)), diags(weight[on] * ~np.isin(square(edge[on]), finer))
    # A little pull to the survey at the post itself settles the posts at the edge of the grid.
    z, failed = cg(A.T @ few @ A + B.T @ heavy @ B + 0.02 * diags(np.ones(R * C)), A.T @ (few @ town) + B.T @ (heavy @ street) + 0.02 * at, x0=at, rtol=1e-7, maxiter=1000)
    assert not failed
    return np.rint(z * 10).astype(int)


# ---------- finer posts beside Route 2 ----------
n = STEP // FINE
tree, reach = cKDTree(middle[main]), np.abs(off[main - 3])


class Outlines:
    """The Town's pavement and sidewalks near Route 2."""

    def __init__(self, folder, near):
        pavement, walks = (json.loads((folder / f"{k}.json").read_text())["features"] for k in ("pavement", "sidewalks"))
        rings = [[np.reshape(r, (-1, 2)) / 10 for r in f["g"]] for f in [f for f in pavement if f["p"]["part"] == "road"] + walks]
        shapes = [make_valid(Polygon(r[0], [h for h in r[1:] if len(h) > 2])) for r in rings if len(r[0]) > 2]
        self.shape = union_all([s for s in shapes if s.distance(near) < 300]).intersection(near.buffer(250))
        prepare(self.shape)

    def distance_to(self, p):
        return distance(points(p), self.shape)


town_road = Outlines(DATA / "city", highway)


def target(p):
    """The height that a fine post should have: the survey, held within NEARLY feet of a street's own level on a street. And whether it is on one."""
    z, paved = survey(p), np.zeros(len(p), bool)
    nearly = np.where(distance(points(p), highway) < BESIDE + STEP, NEARLY, CLOSE)
    for far, k in zip(*(v.T for v in tree.query(p, 12, distance_upper_bound=45))):  # the nearest street that is wide enough to hold the post
        here = np.flatnonzero((far < 45) & ~paved)
        m = main[k[here]]
        d = p[here] - middle[m]
        out, along = (d * side[m]).sum(1), np.abs(d[:, 0] * side[m][:, 1] - d[:, 1] * side[m][:, 0])
        on = (np.abs(out) <= reach[k[here]]) & (along < ALONG)
        here, m, out = here[on], m[on], out[on]
        z[here], paved[here] = np.clip(z[here], own(m, out) - nearly[here], own(m, out) + nearly[here]), True
    bridge = distance(points(p), over) < APPROACH
    flat, on = walks.height(p)
    on &= ~paved & ~bridge
    z[on], paved[on] = flat[on], True
    # The Town's pavement can be wider than that, and sidewalks lie beside it. Their edge, and RIM feet past it, is as high as the street it belongs to: the one whose
    # side is nearest. So a wall beside the pavement rises outside it.
    left_over = np.flatnonzero(~paved & ((town_road.distance_to(p) < RIM) | walks.look(walks.road, p).astype(bool) & ~bridge))
    if len(left_over):
        q, best, level_at = p[left_over], np.full(len(left_over), 15.0), np.full(len(left_over), np.nan)
        for far, k in zip(*(v.T for v in tree.query(q, 24, distance_upper_bound=50))):
            here = np.flatnonzero(far < 50)
            m = main[k[here]]
            d = q[here] - middle[m]
            out, along = (d * side[m]).sum(1), np.abs(d[:, 0] * side[m][:, 1] - d[:, 1] * side[m][:, 0])
            past = np.abs(out) - reach[k[here]]
            on = (along < ALONG) & (past < best[here])
            here, m, out = here[on], m[on], out[on]
            edge_of = np.sign(out) * np.minimum(np.abs(out), reach[k[here]])
            best[here], level_at[here] = past[on], own(m, edge_of)
        ok = ~np.isnan(level_at)
        z[left_over[ok]], paved[left_over[ok]] = np.clip(z[left_over[ok]], level_at[ok] - nearly[left_over[ok]], level_at[ok] + nearly[left_over[ok]]), True
    off = np.flatnonzero(~paved & ~bridge)
    z[off] = walks.bank(p[off], z[off])
    return z, paved


rows, cols = np.divmod(np.arange(R * C), C)
centers = np.c_[W + (cols + 0.5) * STEP, N - (rows + 0.5) * STEP]
beside = np.flatnonzero((cols < C - 1) & (rows < R - 1) & ((distance(points(centers), highway) < BESIDE) | (distance(points(centers), over) < JOINT)))
at_bridge = distance(points(centers), over) < APPROACH
i, j = np.meshgrid(np.arange(n + 1), np.arange(n + 1))  # from the north-west post: east, and south


def posts(squares):
    """Where the fine posts of these squares stand, and the height that each should have."""
    p = np.stack([centers[squares][:, :1] - STEP / 2 + i.ravel() * FINE, centers[squares][:, 1:] + STEP / 2 - j.ravel() * FINE], -1)
    return p, *(v.reshape(len(squares), -1) for v in target(p.reshape(-1, 2)))


def finest(V, finer):
    """The fine posts of each square. One inside the finer ground lies on the survey. One on its edge stays as fitted, and the fine posts
    between two of those lie on a straight line, so there is no gap to the larger squares around it."""
    mine, out = set(finer.tolist()), []
    inside = [q for q in range(C, R * C) if q % C and {q, q - 1, q - C, q - C - 1} <= mine]
    V[inside] = np.rint(target(np.array([[W + q % C * STEP, N - q // C * STEP] for q in inside], float))[0] * 10)
    for q, z in zip(finer.tolist(), posts(finer)[1]):
        z = np.rint(z * 10).astype(int).reshape(n + 1, n + 1)
        nw, ne, sw, se = V[q], V[q + 1], V[q + C], V[q + C + 1]
        for line, a, b, next_to in ((z[0], nw, ne, q - C), (z[n], sw, se, q + C), (z[:, 0], nw, sw, q - 1), (z[:, n], ne, se, q + 1)):
            line[0], line[n] = a, b
            if next_to not in mine:
                line[:] = np.rint(np.linspace(a, b, n + 1))
        out.append([*divmod(q, C), z.ravel().tolist()])
    return out


def leaning(V, fine):
    """The points on sidewalks where the drawn ground leans more than LEAN from side to side."""
    ground = surface(dict(grid=dict(west=W, north=N, step=STEP), values=V.reshape(R, C), fine=dict(step=FINE, squares=fine)))
    return np.abs(ground(walks.points + walks.across * 0.05) - ground(walks.points - walks.across * 0.05)) / 0.1 > LEAN


def cramped(V, finer):
    """The squares next to the finer ground, and close to a sidewalk, that need finer posts too. The edge between the two is a straight line, and where that lies
    more than EDGE feet off, the bank behind a sidewalk stood as a wall along it, 25 ft to one side and then 25 ft to the other."""
    z, mine, near = posts(finer)[1].reshape(-1, n + 1, n + 1), np.isin(np.arange(R * C), finer), []
    t = np.arange(n + 1) / n
    for line, a, b, next_to in ((z[:, 0], 0, 1, -C), (z[:, n], C, C + 1, C), (z[:, :, 0], 0, C, -1), (z[:, :, n], 1, C + 1, 1)):
        a, b, q = V[finer + a, None] / 10, V[finer + b, None] / 10, finer + next_to
        near.append(q[(np.abs(line - a - (b - a) * t).max(1) > EDGE) & ~mine[q]])
    near = np.unique(np.concatenate(near))
    return near[(walks.look(walks.far, centers[near]) < STEP * 1.4) & ~at_bridge[near]]


inner, want, paved = posts(beside)
joint = distance(points(centers[beside]), over) < JOINT
finer, fine = np.zeros(0, int), []
for turn in range(8):  # a square that is fitted again without its neighbors may need finer posts too
    V = fit(np.intersect1d(finer, beside))
    off_by = np.abs((drawn(inner.reshape(-1, 2) + [0.01, -0.01])[0] @ V).reshape(want.shape) / 10 - want)
    fine = finest(V, finer) if turn else []
    lean = walks.points[leaning(V, fine)]
    where, several = np.unique(square(lean), return_counts=True)
    lean = lean[np.isin(square(lean), where[several > 2]) & ~at_bridge[square(lean)]]
    # A leaning sidewalk in a fine square leans because of the larger square beside it, which is the one it is nearest to.
    d = (lean - centers[square(lean)]) / STEP
    beyond = square(lean) + np.where(np.abs(d[:, 0]) > np.abs(d[:, 1]), np.sign(d[:, 0]), -C * np.sign(d[:, 1])).astype(int)
    more = np.unique(np.r_[finer, beside[(np.where(paved, off_by / MISS[0], off_by / MISS[1]) > 1).any(1) | joint], np.where(np.isin(square(lean), finer), np.where(np.abs(d).max(1) > 0.3, beyond, square(lean)), square(lean))])
    more = np.union1d(more, cramped(V, finer)) if turn else more
    print(f"   {len(finer)} finer squares, {len(lean)} of {len(walks.points)} points on sidewalks lean")
    few = len(more) - len(finer) <= FEW
    finer = more
    if few:
        break
V = fit(np.intersect1d(finer, beside))
fine = finest(V, finer)
print(f"finer posts in {len(fine)} squares, {np.isin(finer, beside).sum()} of them beside Route 2; {leaning(V, fine).mean():.2%} of the sidewalks lean more than 1 ft in 12")

kept = (weight[on] > 1) & ~np.isin(square(edge[on]), finer)
for name, e in (("streets", B @ V / 10 - street), ("whole area", A @ V / 10 - town)):
    e = np.abs(e[kept] if name == "streets" else e)
    print(f"{name}: drawn within {np.median(e):.2f} ft of the survey at half the points, {np.percentile(e, 95):.1f} ft at 95 in 100, {np.percentile(e, 99):.1f} ft at 99 in 100")


def tilting(T):
    """Places on streets, 20 ft apart or less, where the drawn ground rises or falls over 1 ft in 5 from the middle to 10 ft out."""
    pick, ground = np.flatnonzero((weight[:len(off)] > 1) & (np.arange(len(off)) % 7 == 3))[::3], np.vectorize(Ground(T))
    m, q = middle[pick], side[pick] * 10
    a, z, b = (ground(*p.T) for p in (m + q, m, m - q))
    return int((np.maximum(np.abs(a - z), np.abs(b - z)) > 2).sum()), len(pick)


before = tilting(T)
for k in ("was", "was_fine", "bridges"):  # bridges.py writes these again
    T.pop(k, None)
T["grid"] = dict(west=W, north=N, step=STEP, cols=C, rows=R)
T["min_ft"], T["max_ft"] = round(float(V.min()) / 10, 1), round(float(V.max()) / 10, 1)
T["values"] = V.reshape(R, C).tolist()
highway_first = sorted(zip(~np.isin(finer, beside), fine), key=lambda f: bool(f[0]))
T["fine"] = dict(step=FINE, beside=int(np.isin(finer, beside).sum()), squares=[f for _, f in highway_first])  # the first `beside` lie beside Route 2. Each: row and column of the north-west post, then the posts from there: east, then south
T["fit"] = "Posts are set together so that the drawn ground lies closest to the survey. Points on streets count 100 times (build/level_streets.py)"
print("places that tilt over 1 in 5: before", before, "after", tilting(T))
path.write_text(json.dumps(T, separators=(",", ":"), ensure_ascii=False))
