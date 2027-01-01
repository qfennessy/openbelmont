#!/usr/bin/env python3
"""Draws the ground finer, and keeps each street as level from side to side as it was measured.

    level_streets.py <raw> <data>      run after town_streets.py, and before roof_levels.py and bridges.py

build_data.py writes a post every 50 ft. A street cut into a bank then had one post below it and the next one above it, and
tilted by as much as 7 ft in 20. This writes a post every 25 ft, the distance at which the viewer bends the streets. Each
post is not a reading at one point: all posts are set together, so that the drawn ground lies as close as it can to the
USGS ground survey (dem.tif, 10 ft). The survey's points on a street count WEIGHT times.

The survey blurs a wall at the edge of a street over 10 ft. So the slope across a street is read 6 ft to each side of its
middle, and carried out to the edge of the pavement. Steeper than STEEPEST, it is the wall itself and not the street.

The survey is of bare earth, without bridges. A street on a bridge runs straight between the ground at its two ends, and the
road below it is filled in there: the viewer has one ground. bridges.py then opens the railway's own bridges and cuttings.
"""
import json
import sys
from pathlib import Path

import numpy as np
import rasterio
from scipy.ndimage import map_coordinates
from scipy.sparse import csr_matrix, diags
from scipy.sparse.linalg import cg
from shapely import line_merge, points
from shapely.geometry import LineString, MultiLineString

RAW, DATA = Path(sys.argv[1]), Path(sys.argv[2])
STEP, WEIGHT = 25, 100
INNER, ALONG, STEEPEST = 6, 6, 0.15  # feet: to each side of the middle, and from one line across the street to the next
OX, OY, M = 743000, 2969000, 3937 / 1200  # the grid's origin, and US survey feet in a meter
NO_STREET = {"footway", "path", "steps", "cycleway", "pedestrian", "corridor", "proposed", "construction"}
HIGHWAY, LANES = {"motorway", "motorway_link", "trunk", "trunk_link"}, 15  # feet: only the middle lanes of Route 2, which has walls close by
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
spans, widest = [], 0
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
        half = min(half, LANES)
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
level[wall], weight[wall] = survey((middle + side * off[:, None])[wall]), 1

grid = np.stack(np.meshgrid(np.arange(W + 5, W + wide, 10), np.arange(N - 5, N - high, -10)), -1).reshape(-1, 2).astype(float)
edge = middle + side * off[:, None]
count, here, deck, at_deck = np.ones(len(grid)), points(edge), [], []
merged = line_merge(MultiLineString(spans))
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
town, street, heavy, count = survey(grid[ok]), level[on], diags(weight[on]), diags(count[ok])
at = survey(np.stack(np.meshgrid(W + np.arange(C) * STEP, N - np.arange(R) * STEP), -1).reshape(-1, 2).astype(float))
# A little pull to the survey at the post itself settles the posts at the edge of the grid.
z, failed = cg(A.T @ count @ A + B.T @ heavy @ B + 0.02 * diags(np.ones(R * C)), A.T @ (count @ town) + B.T @ (heavy @ street) + 0.02 * at, x0=at, rtol=1e-7, maxiter=1000)
assert not failed
V = np.rint(z * 10).astype(int)

kept = weight[on] > 1
for name, e in (("streets", B @ V / 10 - street), ("whole area", A @ V / 10 - town)):
    e = np.abs(e[kept] if name == "streets" else e)
    print(f"{name}: drawn within {np.median(e):.2f} ft of the survey at half the points, {np.percentile(e, 95):.1f} ft at 95 in 100, {np.percentile(e, 99):.1f} ft at 99 in 100")


def tilting(posts, step):
    """Places on streets, 20 ft apart or less, where the drawn ground rises or falls over 1 ft in 5 from the middle to 10 ft out."""
    pick = np.flatnonzero((weight[:len(off)] > 1) & (np.arange(len(off)) % 7 == 3))[::3]

    def ground(p):
        fc, fs = (p[:, 0] - W) / step, (p[:, 1] - N) / step
        c, s = np.floor(fc).astype(int), np.floor(fs).astype(int)
        u, w, at = fc - c, fs - s, lambda r, c: posts[np.clip(r, 0, len(posts) - 1), np.clip(c, 0, posts.shape[1] - 1)] / 10
        a, b, d, e = at(-s, c), at(-s, c + 1), at(-s - 1, c), at(-s - 1, c + 1)
        return np.where(u >= w, a + u * (b - a) + w * (e - b), a + w * (d - a) + u * (e - d))
    m, q = middle[pick], side[pick] * 10
    z = ground(m)
    return int((np.maximum(np.abs(ground(m + q) - z), np.abs(ground(m - q) - z)) > 2).sum()), len(pick)


old = np.array(T["values"])
print("places that tilt over 1 in 5: before", tilting(old, g["step"]), "after", tilting(V.reshape(R, C), STEP))
for k in ("was", "bridges"):  # bridges.py writes these again
    T.pop(k, None)
T["grid"] = dict(west=W, north=N, step=STEP, cols=C, rows=R)
T["min_ft"], T["max_ft"] = round(float(V.min()) / 10, 1), round(float(V.max()) / 10, 1)
T["values"] = V.reshape(R, C).tolist()
T["fit"] = "Posts are set together so that the drawn ground lies closest to the survey. Points on streets count 100 times (build/level_streets.py)"
path.write_text(json.dumps(T, separators=(",", ":"), ensure_ascii=False))
