#!/usr/bin/env python3
"""Measures the places where the railway meets a street, so that each keeps its own level.

    bridges.py <raw> <data>            run after build_data.py

The ground grid has a post every 50 ft, too coarse for a bridge: the track dipped to the street. This reads the bridge in the
USGS lidar of 2021 (public domain) and writes <data>/walk/bridges.json: the opening, the sides of the deck and the height of the
line every 5 ft. It also sets the ground posts between the two sides of the deck to the height of the road at each end.
BRIDGES lists them by hand. CUTS does the same for the roads that cross above the railway: the cutting is measured across every
10 ft, and the posts over it take the height of its rim, so the street stays level. LEVEL lists the level crossings. The clearance is the posted limit in OpenStreetMap. The laser cannot see under a bridge.
"""
import json
import sys
import warnings
from pathlib import Path

import numpy as np
import pyproj
from shapely.geometry import LineString, box

import roof_levels as L

warnings.filterwarnings("ignore", "All-NaN")  # a station under a bridge has no ground
RAW, DATA = Path(sys.argv[1]), Path(sys.argv[2])
# at: the middle of the bridge. The line over it runs within two degrees of east to west, so the frame is the grid's own.
BRIDGES = [dict(name="Concord Avenue Bridge", year=1907, inventory="BLM.915", osm="way/39806975", at=(823, 512), clearance_ft=10.25)]
REACH, STEP = 110, 5  # feet of line kept on each side of the bridge, and between heights
DECK, GROUND = 17, 2  # classes of the survey


def points(b):
    path = RAW / "bridges.npz"
    key = b["osm"].replace("/", "_")
    old = dict(np.load(path)) if path.exists() else {}
    if key + "_p" not in old:
        L.DEPTH, L.RAW = 12, RAW / "bridge"  # every point there is, kept apart from the roofs' lidar.npz
        L.RAW.mkdir(exist_ok=True)
        x, y = np.meshgrid(np.arange(b["at"][0] - 240, b["at"][0] + 241, 20.0), np.arange(b["at"][1] - 140, b["at"][1] + 141, 20.0))
        p, c = L.survey(np.c_[x.ravel(), y.ravel()], np.unique(L.Points.key(x.ravel(), y.ravel())))
        old |= {key + "_p": p, key + "_c": c}
        np.savez_compressed(path, **old)
    return old[key + "_p"], old[key + "_c"][:, 0]


def middle(p, keep):
    return float(np.median(p[keep, 2])) if keep.sum() > 5 else None


# ---------- the cuttings: places where roads and paths cross above the railway ----------
# from, to: feet along the line, counted from its west end. over: the bridges, by the outline or the two ends in OpenStreetMap.
CUTS = [
    dict(name="Waverley", ends=((-3950, -2905), (-2690, -2170)), over=[
        dict(name="Trapelo Road bridge", outline=1368027413, along=(0.93, -0.37)),
        dict(name="Lexington Street bridge", outline=1368035446, along=(-0.16, 0.99))]),
    dict(name="Clark Street", ends=((-620, -455), (-205, 105)), over=[
        dict(name="Clark Street Pedestrian & Bicycle Bridge", way=81176732, foot=True)]),
]
# Level crossings: the middle of the street on the line, and how far the street and its sidewalks reach to each side.
LEVEL = [dict(name="Brighton Street", osm="way/1086316996", at=(5332, 477), half=30, road=34, stop=16)]
SECTION = np.arange(-45, 46, 5)  # feet to the left (minus: right) of the line where the cutting is measured
EASE = 120  # feet over which a cutting eases into the ground at its two ends


def railway():
    line = np.array(json.loads((DATA / "layers/service-shapes.json").read_text())["shapes"][0]["line"])
    return line if line[0, 0] < line[-1, 0] else line[::-1]


RAIL = railway()
CUM = np.r_[0, np.cumsum(np.hypot(*np.diff(RAIL, axis=0).T))]


def along(s):
    return np.array([np.interp(s, CUM, RAIL[:, 0]), np.interp(s, CUM, RAIL[:, 1])])


def frame(s):
    u = along(s + 5) - along(s - 5)
    u /= np.hypot(*u)
    return along(s), u, np.array([-u[1], u[0]])


def station(q):
    t = np.arange(0, CUM[-1], 2.0)
    d = [np.hypot(*(along(v) - q)) for v in t]
    return float(t[int(np.argmin(d))])


def cut_points(name, ss):
    path = RAW / ("cut-" + name.lower().replace(" ", "-"))
    path.mkdir(exist_ok=True)
    L.DEPTH, L.RAW = 11, path
    P = np.array([along(s) + frame(s)[2] * o for s in ss for o in range(-100, 101, 20)])
    p, c = L.survey(P, np.unique(L.Points.key(P[:, 0], P[:, 1])))
    return p, c[:, 0]


class Ground:
    """The drawn ground: posts every 50 ft, each cell split from its south-west to its north-east corner (geo.mjs)."""

    def __init__(self, T):
        self.T, self.g = T, T["grid"]

    def __call__(self, x, y):
        g, v = self.g, self.T["values"]
        fc, fs = (x - g["west"]) / g["step"], (y - g["north"]) / g["step"]
        c, s = int(np.floor(fc)), int(np.floor(fs))
        u, w, r = fc - c, fs - s, -s
        a, b, d, e = v[r][c], v[r][c + 1], v[r - 1][c], v[r - 1][c + 1]
        return (a + u * (b - a) + w * (e - b) if u >= w else a + w * (d - a) + u * (e - d)) / 10


def fill(row):
    """Gaps in a row of heights along the line, filled from both sides: the laser cannot see under a bridge."""
    row, ok = np.asarray(row, float), ~np.isnan(row)
    return np.interp(np.arange(len(row)), np.flatnonzero(ok), row[ok]) if ok.any() else row


def cutting(spec, T, ground):
    s0, s1 = (10 * round(station(np.array(q)) / 10) for q in spec["ends"])
    ss = np.arange(s0, s1 + 1, 10.0)
    p, c = cut_points(spec["name"], ss)
    earth = p[c == GROUND]
    Z = np.full((len(ss), len(SECTION)), np.nan)
    for i, s in enumerate(ss):
        q, u, n = frame(s)
        d = earth[:, :2] - q
        near, o = abs(d @ u) < 5, d @ n
        for k, off in enumerate(SECTION):
            z = earth[near & (abs(o - off) < 2.5), 2]
            Z[i, k] = np.median(z) if len(z) > 3 else np.nan
    mid = len(SECTION) // 2
    bed = fill(np.nanmedian(Z[:, mid - 1:mid + 2], axis=1))
    # Under a bridge the deck's ends are seen as ground at street level. The sides there are read from the open cutting beside it.
    Z[:, mid - 2:mid + 3] = np.where(Z[:, mid - 2:mid + 3] > bed[:, None] + 4, np.nan, Z[:, mid - 2:mid + 3])
    Z = np.array([fill(Z[:, k]) for k in range(len(SECTION))]).T
    # The rim on each side: the first level place well above the track, 45 ft out at most.
    rim = np.zeros((len(ss), 2, 2))
    for i in range(len(ss)):
        for side, ks in ((0, range(mid + 3, len(SECTION))), (1, range(mid - 3, -1, -1))):
            ks = list(ks)
            hit = next((k for a, k in enumerate(ks[:-1]) if Z[i, k] > bed[i] + 6 and Z[i, ks[a + 1]] < Z[i, k] + 1), ks[-1])
            rim[i, side] = abs(SECTION[hit]), max(Z[i, hit], bed[i] + 0.5)
    # Posts over the cutting take the height of its rim, and posts just outside take the survey's own ground. Eased in at both ends.
    g, was = T["grid"], []
    for r in range(g["rows"]):
        y = g["north"] - r * g["step"]
        for k in range(g["cols"]):
            q = np.array([g["west"] + k * g["step"], y])
            if min(np.hypot(*(along(v) - q)) for v in (s0, (s0 + s1) / 2, s1)) > (s1 - s0) / 2 + 100:
                continue
            i = int(np.argmin([np.hypot(*(along(s) - q)) for s in ss]))
            a, _, n = frame(ss[i])
            off = float((q - a) @ n)
            side = 0 if off >= 0 else 1
            if np.hypot(*(q - a)) > rim[i, side, 0] + 30:
                continue
            w = min(1, (ss[i] - s0) / EASE, (s1 - ss[i]) / EASE)
            z = rim[i, side, 1]
            if abs(off) > rim[i, side, 0]:
                m = np.hypot(earth[:, 0] - q[0], earth[:, 1] - q[1]) < 8
                z = float(np.median(earth[m, 2])) if m.sum() > 5 else z
            if w > 0:
                was.append([r, k, T["values"][r][k]])
                T["values"][r][k] = round(T["values"][r][k] * (1 - w) + 10 * z * w)
    # A footbridge is too narrow for the grid: every cell that it and its approaches cross takes the measured height of the path.
    for b in (b for b in spec["over"] if b.get("foot")):
        o = osm(b["way"])
        u = (o[-1] - o[0]) / np.hypot(*(o[-1] - o[0]))
        ts = np.arange(-60, np.hypot(*(o[-1] - o[0])) + 61, 5)
        top = fill([np.median(z) if len(z) > 3 else np.nan for z in
                    (p[(np.hypot(p[:, 0] - q[0], p[:, 1] - q[1]) < 5) & (c == (DECK if 15 < t < ts[-1] - 75 else GROUND)), 2] for t, q in ((t, o[0] + u * t) for t in ts))])
        walk = LineString([o[0] + u * ts[0], o[0] + u * ts[-1]]).buffer(5)
        posts = set()
        for r in range(1, g["rows"]):
            for k in range(g["cols"] - 1):
                x, y = g["west"] + k * g["step"], g["north"] - r * g["step"]
                if abs(x - o[0][0]) < 300 and abs(y - o[0][1]) < 300 and walk.intersects(box(x, y, x + g["step"], y + g["step"])):
                    posts |= {(r, k), (r, k + 1), (r - 1, k), (r - 1, k + 1)}
        for r, k in sorted(posts):
            q = np.array([g["west"] + k * g["step"], g["north"] - r * g["step"]])
            was.append([r, k, T["values"][r][k]])
            T["values"][r][k] = round(10 * float(np.interp((q - o[0]) @ u, ts, top)))
    # The edge on each side: where the measured side of the cutting comes up to the drawn ground.
    edge = np.zeros((len(ss), 2))
    for i, s in enumerate(ss):
        q, _, n = frame(s)
        for side, sign in ((0, 1), (1, -1)):
            edge[i, side] = next((o for o in range(20, 45, 5) if Z[i, mid + sign * o // 5] > ground(*(q + n * sign * o)) - 1.5), 45)
    pad = np.pad(edge, ((2, 2), (0, 0)), mode="edge")
    edge = np.array([np.median(pad[i:i + 5], axis=0) for i in range(len(ss))])
    rows = []
    for i, s in enumerate(ss):
        q, _, n = frame(s)
        w = min(1, (s - s0) / EASE, (s1 - s) / EASE)
        # At the two ends the track comes up to the drawn ground.
        z = [min(ground(*(q + n * o)), v) * (1 - w) + v * w if w < 1 else v for o, v in zip(SECTION, Z[i])]
        b = bed[i] * w + ground(*q) * (1 - w)
        rows.append([round(float(q[0]), 1), round(float(q[1]), 1), round(float(n[0]), 4), round(float(n[1]), 4), round(float(b), 1),
                     float(edge[i, 0]), float(edge[i, 1]), [round(float(v), 1) for v in z]])
    over = []
    for b in spec["over"]:
        deck = p[c == DECK]
        if "outline" in b:
            o = osm(b["outline"])
            u = np.array(b["along"])
            sides = sorted(((o[k], o[k + 1]) for k in range(len(o) - 1) if np.hypot(*(o[k + 1] - o[k])) > 30),
                           key=lambda e: -abs(((e[1] - e[0]) / np.hypot(*(e[1] - e[0]))) @ u))[:2]
        else:
            o = osm(b["way"])
            u = (o[-1] - o[0]) / np.hypot(*(o[-1] - o[0]))
            n = np.array([-u[1], u[0]])
            d = deck[:, :2] - o[0]
            t, v = d @ u, d @ n
            t0, t1 = np.percentile(t, [1, 99])
            v0, v1 = np.percentile(v, [2, 98])
            sides = [(o[0] + u * t0 + n * v0, o[0] + u * t1 + n * v0), (o[0] + u * t0 + n * v1, o[0] + u * t1 + n * v1)]
        fixed = [[a, e] if (e - a) @ u > 0 else [e, a] for a, e in sides]
        over.append(dict(name=b["name"], foot=bool(b.get("foot")), sides=[[[round(float(v), 1) for v in q] for q in e] for e in fixed]))
        mids = (fixed[0][0] + fixed[0][1] + fixed[1][0] + fixed[1][1]) / 4
        m = np.hypot(deck[:, 0] - mids[0], deck[:, 1] - mids[1]) < 12
        print("  ", b["name"], "deck", round(float(np.median(deck[m, 2])), 1), "drawn street", round(ground(*mids), 1),
              "width", round(float(np.hypot(*(fixed[0][0] - fixed[1][0]))), 1), "length", round(float(np.hypot(*(fixed[0][1] - fixed[0][0]))), 1))
    print(spec["name"], "stations", len(ss), "track", round(bed.min(), 1), round(bed.max(), 1), "posts set", len(was), "edges", edge.min(0), edge.max(0))
    return dict(name=spec["name"], rows=rows, over=over), was


EL = {e["id"]: e for e in json.loads((RAW / "osm.json").read_text())["elements"] if e["type"] == "way"}


def osm(i):
    x, y = L_TO([q["lon"] for q in EL[i]["geometry"]], [q["lat"] for q in EL[i]["geometry"]])
    return np.c_[np.array(x) - L.OX, np.array(y) - L.OY]


L_TO = pyproj.Transformer.from_crs(4326, 2249, always_xy=True).transform


tpath = DATA / "layers/terrain.json"
T = json.loads(tpath.read_text())
for r, k, v in reversed(T.pop("was", [])):  # a second run starts from the survey's own grid again
    T["values"][r][k] = v
G, out, was = T["grid"], [], []
for b in BRIDGES:
    p, c = points(b)
    d = p[c == DECK]
    (w, e), (s, n) = np.percentile(d[:, 0], [0.5, 99.5]), np.percentile(d[:, 1], [0.5, 99.5])
    mid, line = (s + n) / 2, []
    # The two tracks and the ground between them: the middle 40 ft of the deck.
    for x in np.arange(STEP * round((w - REACH) / STEP), e + REACH + 1, STEP):
        z = middle(p, (abs(p[:, 0] - x) < 4) & (abs(p[:, 1] - mid) < 20) & np.isin(c, (GROUND, DECK)))
        if z is not None:
            line.append([round(float(x)), round(z, 1)])
    # The road at the two ends of the opening, then the posts between them on a straight slope.
    road = [middle(p, (abs(p[:, 0] - b["at"][0]) < 12) & (abs(p[:, 1] - y) < 6) & (c == GROUND)) for y in (s - 15, n + 15)]
    fixed = 0
    for r in range(G["rows"]):
        y = G["north"] - r * G["step"]
        for k in range(G["cols"]):
            x = G["west"] + k * G["step"]
            if w - 5 < x < e + 5 and s - 15 < y < n + 15:
                was.append([r, k, T["values"][r][k]])
                T["values"][r][k] = round(10 * float(np.interp(y, [s - 15, n + 15], road)))
                fixed += 1
    out.append(dict(name=b["name"], year=b["year"], inventory=b["inventory"], osm=b["osm"], opening=[round(float(w), 1), round(float(e), 1)],
                    sides=[round(float(s), 1), round(float(n), 1)], clearance_ft=b["clearance_ft"], road=[round(v, 1) for v in road], line=line))
    print(b["name"], out[-1]["opening"], out[-1]["sides"], "road", out[-1]["road"], "line", min(z for _, z in line), max(z for _, z in line), "posts set", fixed)
cuts = []
for spec in CUTS:
    d, w = cutting(spec, T, Ground(T))
    cuts.append(d)
    was += w
T["was"] = was
T["bridges"] = "Posts at a bridge in walk/bridges.json hold the height of the street there, from USGS lidar of 2021. was: row, column and value before"
tpath.write_text(json.dumps(T, separators=(",", ":"), ensure_ascii=False))
(DATA / "walk/bridges.json").write_text(json.dumps(dict(
    source="2021 USGS lidar, public domain. Clearance, bridge outlines and level crossings: OpenStreetMap", unit="feet from the origin, heights in feet NAVD88",
    fields=dict(bridges="A road under the railway. opening: west and east walls. sides: south and north edges of the deck. line: east, height of the railway. road: height of the road south and north of the bridge",
                cuts="Roads over the railway. rows, every 10 ft along the line: east, north, unit vector to the left, height of the track, edge of the cutting to the left and right, heights across it at `section`. over: the two long sides of each deck",
                level="Level crossings: the middle of the street, how far it reaches to each side with its sidewalks, the width of the road, and how far from the track the arms stand"),
    section=SECTION.tolist(), bridges=out, cuts=cuts, level=LEVEL), separators=(",", ":")))
