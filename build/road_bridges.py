#!/usr/bin/env python3
"""Measures the two bridges that carry Park Avenue and Pleasant Street over Route 2.

    road_bridges.py <raw> <data>       run after level_streets.py

The ground survey leaves bridges out, so Route 2 runs on below them. This reads the top of each deck in the USGS lidar of 2021
(public domain), which marks the points on a bridge, and writes <data>/walk/road-bridges.json for deck.mjs. Across the deck there are
six lines: the outer edge of each sidewalk, the two kerbs of each roadway, and the strip between the roadways. Each kerb is found where
the height jumps. The ends of a deck are the outline in OpenStreetMap. The laser cannot see the underside, the railings or the walls.
"""
import json
import sys
from pathlib import Path

import numpy as np
import pyproj
from scipy.spatial import cKDTree

import roof_levels as L

RAW, DATA = Path(sys.argv[1]), Path(sys.argv[2])
DECK, GROUND = 17, 2  # classes of the survey
STEP, ON = 10, 20  # feet: between two lines across the deck, and how far its top runs on over the ground at each end
BEYOND = 45  # feet past each end of a deck where the fine posts of the ground are set from the laser's points, so that street and deck meet
# outline: OpenStreetMap's. over: the two corners at its south end and the two at its north end, each west first, as they come in the outline.
BRIDGES = [dict(name="Park Avenue", outline=1334545320, near=(-857, 5905), south=((-884, 5833), (-804, 5815)), north=((-909, 6009), (-829, 5990))),
           dict(name="Pleasant Street", outline=1335185947, near=(3970, 4070), south=((3856, 4022), (3949, 3986)), north=((3995, 4155), (4084, 4120)))]


def survey(b):
    L.DEPTH, L.RAW = 12, RAW / "route2"  # every point there is, kept apart from the roofs' lidar.npz
    L.RAW.mkdir(exist_ok=True)
    x, y = (g.ravel() for g in np.meshgrid(*(np.arange(v - 320, v + 321, 20.0) for v in b["near"])))
    p, c = L.survey(np.c_[x, y], np.unique(L.Points.key(x, y)), b["name"].split()[0].lower() + ".npz", depths=range(13))
    return p, c[:, 0]


OSM = {e["id"]: e for e in json.loads((RAW / "osm.json").read_text())["elements"] if e["type"] == "way"}
TO = pyproj.Transformer.from_crs(4326, 2249, always_xy=True).transform


def outline(i):
    x, y = TO([q["lon"] for q in OSM[i]["geometry"]], [q["lat"] for q in OSM[i]["geometry"]])
    return np.c_[np.array(x) - L.OX, np.array(y) - L.OY]


def corner(ring, q):
    d = np.hypot(*(ring - q).T)
    assert d.min() < 6, f"the outline has no corner at {q}"
    return ring[np.argmin(d)]


def steady(v, n=2):
    """A row of heights along the deck without its jitter: a straight line through each height and the n on either side."""
    k, out = np.arange(len(v)), []
    for i in k:
        m = abs(k - i) <= n
        out.append(np.polyval(np.polyfit(k[m], v[m], 1), i))
    return np.array(out)


T = json.loads((DATA / "layers/terrain.json").read_text())
g, fine, part = T["grid"], {(r, c): z for r, c, z in T["fine"]["squares"]}, T["grid"]["step"] // T["fine"]["step"]


def meet(M, sw, long, west, east, p):
    """Sets the fine posts of the ground on the street at both ends of a deck to the middle height of the laser's ground points around each."""
    tree, M_, moved = cKDTree(p[:, :2]), np.linalg.inv(M), []
    for (r, c), z in fine.items():
        for k in range(len(z)):
            j, i = divmod(k, part + 1)
            x = np.array([g["west"] + c * g["step"] + i * T["fine"]["step"], g["north"] - r * g["step"] - j * T["fine"]["step"]], float)
            s, f = M @ (x - sw)
            if not (-BEYOND < s < 0 or long < s < long + BEYOND) or not west(s) - 5 < f < east(s) + 5:
                continue
            # A post just off the sidewalk is as high as its edge, so that the sidewalk is level out to the edge.
            near = tree.query_ball_point(x + M_[:, 1] * (np.clip(f, west(s) + 2, east(s) - 2) - f), 3.5)
            if len(near) < 4:
                continue
            h = round(float(np.median(p[near, 2])) * 10)
            moved.append(abs(h - z[k]) / 10)
            z[k] = h
            if i % part == 0 and j % part == 0:  # a corner is a post of the larger squares too
                T["values"][r + j // part][c + i // part] = h
    print(f"  {len(moved)} fine posts set, by {np.median(moved):.1f} ft at half and {max(moved):.1f} ft at most")


out = []
for b in BRIDGES:
    p, c = survey(b)
    ring = outline(b["outline"])
    (sw, se), (nw, ne) = ([corner(ring, q) for q in b[k]] for k in ("south", "north"))
    # u runs along the bridge to the north, and f is the place across it, in feet from the west edge. Each line across runs as the ends do.
    u = (nw + ne - sw - se) / np.hypot(*(nw + ne - sw - se))
    long, wide = (np.hypot(*(nw - sw)) + np.hypot(*(ne - se))) / 2, np.hypot(*(se - sw))
    skew = (se - sw) / wide
    M = np.linalg.inv(np.c_[u, skew])
    at = (p[:, :2] - sw) @ M.T
    top = np.isin(c, (DECK, GROUND))
    at, z = at[top], p[top, 2].astype(float)
    F, k0 = np.arange(-6, wide + 6, 0.5), int(np.ceil(long / STEP))
    S = np.linspace(0, long, k0 + 1)
    # The height across the deck every half foot, in strips 10 ft long.
    def across(s, half=5):
        near = abs(at[:, 0] - s) < half
        f, h = at[near, 1], z[near]
        i = np.round((f + 6) / 0.5).astype(int)
        return np.array([np.median(h[abs(i - k) < 2]) if (abs(i - k) < 2).sum() > 2 else np.nan for k in range(len(F))])

    P = np.array([across(s) for s in S])
    lines, tell = {}, lambda what, got, q: print(f"  {b['name']}, {what}: {np.polyval(q, 0):.1f} to {np.polyval(q, long):.1f} of {wide:.1f} ft, within {np.median(abs(got[:, 1] - np.polyval(q, got[:, 0]))):.1f} ft at half of {len(got)} strips")  # noqa: E731

    def straight(what, got):
        """The straight line that most strips agree on."""
        got = np.array(got)
        slopes = [(q[1] - p_[1]) / (q[0] - p_[0]) for i, p_ in enumerate(got) for q in got[i + 1:] if abs(q[0] - p_[0]) > 30]
        q = np.array([np.median(slopes), np.median(got[:, 1] - np.median(slopes) * got[:, 0])])
        tell(what, got, q)
        return q

    on = c[top] == DECK
    for what, k in (("west edge", 1), ("east edge", 99)):
        lines[what] = straight(what, [(s, np.percentile(at[on & (abs(at[:, 0] - s) < 5), 1], k)) for s in S[1:-1]])
    step = np.full_like(P, 0)
    step[:, 2:-2] = P[:, 4:] - P[:, :-4]  # the rise over 2 ft
    for what, sign, lo, hi in (("west kerb", -1, 4, 0.25 * wide), ("east kerb", 1, 0.75 * wide, wide - 1)):
        m = (F > lo) & (F < hi)
        lines[what] = straight(what, [(s, F[m][np.nanargmax(sign * r[m])]) for s, r in zip(S, step)])
    # The strip between the two roadways stands over the road on both sides of it.
    m = np.flatnonzero((F > 0.3 * wide) & (F < 0.7 * wide))
    bump = np.array([[r[k] - max(r[k - 6], r[k + 6]) for k in m] for r in P])
    # It bends a little, so its place is read at each line across.
    place = np.array([F[m][np.argmax(r)] for r in bump])
    place = np.array([np.median(place[max(0, k - 2):k + 3]) for k in range(len(place))])
    strip = lambda s: np.interp(s, S, steady(place, 3))  # noqa: E731
    half = np.median([(r > r.max() / 2).sum() for r in bump]) / 4
    print(f"  the strip is {2 * half:.1f} ft wide and {np.median(bump.max(1)):.2f} ft high, from {strip(0):.1f} to {strip(long):.1f} ft")
    line = lambda k: lambda s: np.polyval(lines[k], s)  # noqa: E731
    lines_at = [line("west edge"), line("west kerb"), lambda s: strip(s) - half, lambda s: strip(s) + half, line("east kerb"), line("east edge")]
    rows, s_all = [], np.r_[np.arange(-ON, 0, STEP), S, np.arange(long + STEP, long + ON + 1, STEP)]
    for s in s_all:
        near = (abs(at[:, 0] - s) < 6) & (on | (at[:, 0] < 0) | (at[:, 0] > long))
        f, h, e = at[near, 1], z[near], [q(s) for q in lines_at]
        pick = lambda a, b_: float(np.median(h[(f > a) & (f < b_)])) if ((f > a) & (f < b_)).sum() > 2 else np.nan  # noqa: E731
        rows.append([pick(e[0] + 0.5, e[0] + 2), pick(e[1] - 2.2, e[1] - 0.7), pick(e[1] + 0.8, e[1] + 2.3), pick(e[2] - 2.3, e[2] - 0.8), *([pick((e[2] + e[3]) / 2 - 0.8, (e[2] + e[3]) / 2 + 0.8)] * 2),
                     pick(e[3] + 0.8, e[3] + 2.3), pick(e[4] - 2.3, e[4] - 0.8), pick(e[4] + 0.7, e[4] + 2.2), pick(e[5] - 2, e[5] - 0.5)])
    Z = np.array(rows)
    print("  gaps filled:", int(np.isnan(Z).sum()), "of", Z.size)
    for k in range(Z.shape[1]):
        v, ok = Z[:, k], ~np.isnan(Z[:, k])
        Z[:, k] = steady(np.interp(s_all, s_all[ok], v[ok]))
    meet(M, sw, long, lines_at[0], lines_at[5], p[c == GROUND])
    xy = [[[round(float(v), 1) for v in sw + u * s + skew * q(s)] for q in lines_at] for s in s_all]
    out.append(dict(name=b["name"], outline=f"way/{b['outline']}", ends=[round(float(ON), 1), round(float(ON + long), 1)], at=[round(float(s + ON), 1) for s in s_all], xy=xy, z=np.round(Z, 2).tolist()))
    print(f"{b['name']}: {long:.0f} by {wide:.0f} ft, top {Z.min():.1f} to {Z.max():.1f} ft")

(DATA / "walk/road-bridges.json").write_text(json.dumps(dict(
    source="2021 USGS lidar, public domain. Outlines: OpenStreetMap", unit="feet from the origin, heights in feet NAVD88",
    fields=dict(ends="Where the deck begins and ends, in feet along it. Beyond that its top lies on the ground",
                at="The lines across the deck, in feet along it", xy="For each line across: west edge, kerb, two sides of the strip in the middle, kerb, east edge",
                z="For each line across: the sidewalk at its edge and at the kerb, the road from kerb to strip, the strip, the road again, the other sidewalk"),
    bridges=out), separators=(",", ":")))
(DATA / "layers/terrain.json").write_text(json.dumps(T, separators=(",", ":"), ensure_ascii=False))
