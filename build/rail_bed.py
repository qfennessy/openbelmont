#!/usr/bin/env python3
"""Measures the railway's own bed and banks between its bridges and cuttings.

    rail_bed.py <raw> <data>           run after bridges.py

The ground grid has a post every 25 ft (once 50), so a bank 10 ft wide is lost and the track would rise and fall with the lawns. This reads the
USGS ground survey (dem.tif, 10 ft) across the line every STEP ft and writes <data>/walk/rail-bed.json, in the same form as the
cuttings of bridges.json: the viewer takes out a strip of drawn ground and puts the measured one in its place. The strip ends
where it meets the drawn ground, and always short of a street, a path, a building or water.
"""
import json
import sys
from pathlib import Path

import numpy as np
import rasterio
from scipy.ndimage import map_coordinates
from shapely import STRtree, unary_union
from shapely.geometry import LineString, Point, Polygon

RAW, DATA = Path(sys.argv[1]), Path(sys.argv[2])
STEP, PIECE = 20, 400  # feet between cross sections, and along one piece of the strip
OX, OY, M = 743000, 2969000, 3937 / 1200  # the grid's origin, and US survey feet in a meter
CROSSING = 60  # ft over which the bed comes to the street at a level crossing (RAMP in bridge.mjs)


def read(p):
    return json.loads((DATA / p).read_text())


shapes = read("layers/service-shapes.json")["shapes"][0]["line"]
rail = np.array(shapes if shapes[0][0] < shapes[-1][0] else shapes[::-1], float)
cum = np.r_[0, np.cumsum(np.hypot(*np.diff(rail, axis=0).T))]
bridges, T = read("walk/bridges.json"), read("layers/terrain.json")
section, grid, V = np.array(bridges["section"]), T["grid"], T["values"]
with rasterio.open(RAW / "dem.tif") as ds:
    Z, left, top, cell = ds.read(1).astype(float), ds.bounds.left, ds.bounds.top, ds.res[0]


def along(s):
    return np.array([np.interp(s, cum, rail[:, 0]), np.interp(s, cum, rail[:, 1])])


def station(q):
    t = np.arange(0, cum[-1], 1.0)
    return float(t[np.argmin(np.hypot(np.interp(t, cum, rail[:, 0]) - q[0], np.interp(t, cum, rail[:, 1]) - q[1]))])


def survey(x, y):
    return M * map_coordinates(Z, [(top - (np.asarray(y) + OY)) / cell - 0.5, ((np.asarray(x) + OX) - left) / cell - 0.5], order=1)


def ground(x, y):
    """The drawn ground: each cell is split from its south-west to its north-east corner (geo.mjs)."""
    fc, fs = (x - grid["west"]) / grid["step"], (y - grid["north"]) / grid["step"]
    c, s = int(np.floor(fc)), int(np.floor(fs))
    u, w, r = fc - c, fs - s, -s
    a, b, d, e = V[r][c], V[r][c + 1], V[r - 1][c], V[r - 1][c + 1]
    return (a + u * (b - a) + w * (e - b) if u >= w else a + w * (d - a) + u * (e - d)) / 10


def rings(f):
    return [np.array(r, float).reshape(-1, 2) / 10 for r in (f["g"] if isinstance(f["g"][0], list) else [f["g"]])]


# What the strip must leave alone.
line, keep = LineString(rail), []
near = line.buffer(80)


def add(shape):
    if shape.is_valid and shape.intersects(near):
        keep.append(shape)


for f in read("city/pavement.json")["features"]:
    if f["p"]["part"] == "road":
        for r in rings(f)[:1]:
            add(Polygon(r).buffer(0))
for name, wide in (("osm/streets.json", 10), ("osm/paths.json", 5), ("osm/sidewalks.json", 4), ("osm/water.json", 2)):
    for f in read(name)["features"]:
        for r in rings(f):
            if len(r) > 1:
                add((Polygon(r) if f["kind"] == "polygon" and len(r) > 2 else LineString(r)).buffer(wide))
for p in sorted((DATA / "walk/tiles").glob("*.json")):
    for t in json.loads(p.read_text()).values():
        for b in t["b"]:
            for poly in b[5]:
                r = np.array(poly[0] if isinstance(poly[0], list) else poly, float).reshape(-1, 2) / 10
                if len(r) > 2:
                    add(Polygon(r).buffer(3))
tree = STRtree(keep)

# The stretches still to measure: all of the line in Belmont, without the bridges and cuttings already done.
town = unary_union([Polygon(rings(f)[0]) for f in read("osm/boundary.json")["features"] if len(rings(f)[0]) > 2])
if town.is_empty:
    sys.exit("no town boundary")
inside = [s for s in np.arange(0, cum[-1], STEP) if town.buffer(300).contains(Point(along(s)))]
joins, taken = {}, []  # joins: where a strip carries on from a cutting, the cutting's own edges
for c in bridges["cuts"]:
    a, b = (round(station(c["rows"][k][:2]) / 10) * 10 for k in (0, -1))
    taken.append((a, b))
    joins[a], joins[b] = c["rows"][0], c["rows"][-1]
for b in bridges["bridges"]:
    y = sum(b["sides"]) / 2
    taken.append(tuple(station((b["line"][k][0], y)) for k in (0, -1)))
eased = []
for c in bridges["level"]:
    s = station(c["at"])
    taken.append((s - c["half"] - 25, s + c["half"] + 25))
    eased += [s - c["half"] - 25, s + c["half"] + 25]
taken.sort()
spans, at = [], float(inside[0])
for a, b in taken + [(float(inside[-1]), None)]:
    if a - at > 3 * STEP:
        spans.append((at, a))
    at = max(at, b or 0)

out, lift = [], []
for s0, s1 in spans:
    ss = np.linspace(s0, s1, round((s1 - s0) / STEP) + 1)
    rows, room = [], []
    for s in ss:
        q, u = along(s), along(s + 5) - along(s - 5)
        u /= np.hypot(*u)
        n = np.array([-u[1], u[0]])
        z = survey(q[0] + n[0] * section, q[1] + n[1] * section)
        free = []
        for sign in (1, -1):
            o = 10
            while o < 45:
                a, b = q + n * sign * 6, q + n * sign * (o + 5)
                if len(tree.query(Polygon([a - u * STEP, b - u * STEP, b + u * STEP, a + u * STEP]), predicate="intersects")):
                    break
                o += 5
            free.append(o)
        rows.append([q, n, z])
        room.append(free)
    room, mid = np.array(room), len(section) // 2
    bed = np.array([np.median(z[mid - 1:mid + 2]) for _, _, z in rows])
    bed = np.convolve(np.pad(bed, 2, mode="edge"), np.ones(5) / 5, mode="valid")  # rails hold an even grade
    edge = np.zeros_like(room, float)
    for i, (q, n, z) in enumerate(rows):
        for side, sign in ((0, 1), (1, -1)):
            gap = {o: abs(z[mid + sign * o // 5] - ground(*(q + n * sign * o))) for o in range(15, room[i, side] + 1, 5)}
            edge[i, side] = next((o for o, g in gap.items() if g < 1), min(gap, key=gap.get) if gap else 10)
    pad = np.pad(edge, ((1, 1), (0, 0)), mode="edge")
    edge = np.minimum(room, [np.median(pad[i:i + 3], axis=0) for i in range(len(rows))])
    done = []
    for i, (q, n, z) in enumerate(rows):
        l, r = edge[i]
        j = joins.get(round(ss[i] / 10) * 10) if i in (0, len(rows) - 1) else None
        if j:
            q, n, l, r, b, z = np.array(j[:2]), np.array(j[2:4]), j[5], j[6], j[4], np.array(j[7])
        else:
            far = min([abs(ss[i] - e) for e in eased] or [1e9])
            w = min(1, far / CROSSING)
            b = bed[i] * w + (1 - w) * max(ground(*(q + d)) for d in np.array([(0, 0), (8, 0), (-8, 0), (0, 8), (0, -8)]))
            z = np.where(abs(section) <= 5, b, np.where(abs(section) == 10, np.minimum(z, b + 1), z))
        lift.append(b - ground(*q))
        done.append([round(float(q[0]), 1), round(float(q[1]), 1), round(float(n[0]), 4), round(float(n[1]), 4), round(float(b), 1),
                     float(l), float(r), [round(float(v), 1) for v in z]])
    m = PIECE // STEP
    for k in range(0, len(done) - 1, m):
        part = done[k:k + m + 1]
        # An end is closed up to the ground only where nothing carries on from it.
        ends = [int(k == 0 and round(s0 / 10) * 10 not in joins), int(k + m >= len(done) - 1 and round(s1 / 10) * 10 not in joins)]
        out.append(dict(name="the line", rows=part, over=[], ends=ends))
    print(f"{s0:.0f} to {s1:.0f} ft: track {bed.min():.1f} to {bed.max():.1f} ft, edges {edge.min():.0f} to {edge.max():.0f} ft,"
          f" {int((room < 15).sum())} sides hemmed in, steepest {100 * np.abs(np.diff(bed)).max() / STEP:.1f}%")
lift = np.array(lift)
print(len(out), "pieces.", "Measured track against the drawn ground: middle", round(float(np.median(lift)), 1), "ft, from", round(float(lift.min()), 1), "to", round(float(lift.max()), 1))
(DATA / "walk/rail-bed.json").write_text(json.dumps(dict(
    source="USGS 3DEP ground survey, public domain", unit="feet from the origin, heights in feet NAVD88",
    fields="cuts: as in bridges.json, every 20 ft. ends: whether the start and the end of a piece are closed up to the ground", cuts=out), separators=(",", ":")))
