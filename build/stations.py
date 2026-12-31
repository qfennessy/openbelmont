#!/usr/bin/env python3
"""The platforms, stairs, ramps and benches of the two commuter rail stations, as OpenStreetMap maps them.

    stations.py <raw> <data>           run after bridges.py

Writes <data>/walk/stations.json, and sets back the side of the Waverley cutting in <data>/walk/bridges.json behind each
stair. A platform is cut into cross sections every 10 ft along the drawn line, so the viewer can
lay it at the height of the rails. Any part within CLEAR of the middle of a track, drawn or mapped, is cut off, so that a
train can pass. The top of each stair, and each point of a ramp, takes the height of the ground there in the USGS lidar of 2021 (public domain).
"""
import json
import sys
from pathlib import Path

import numpy as np
import pyproj
from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union

import roof_levels as L

RAW, DATA = Path(sys.argv[1]), Path(sys.argv[2])
CLEAR, STEP = 6.0, 10  # ft
# Ways and nodes of OpenStreetMap, by number. A stair is its flights' ends from the street down to the platform.
STATIONS = [
    dict(name="Belmont", platforms=[81176715, 81176716], stairs=[], ramps=[], benches=[14123975244, 14123975246, 14123975247]),
    dict(name="Waverley", platforms=[81176744, 81176743], benches=[], ramps=[1028542586, 1028542590, 1028542589],
         stairs=[[(724835705, 0), (724835705, -1), (724835706, 0), (724835706, -1)], [(724835708, -1), (724835708, 0), (1368025527, -1), (1368025527, 0)]]),
]

EL = {e["id"]: e for e in json.loads((RAW / "osm.json").read_text())["elements"]}
TO = pyproj.Transformer.from_crs(4326, 2249, always_xy=True).transform


def osm(i):
    g = EL[i].get("geometry") or [EL[i]]
    x, y = TO([q["lon"] for q in g], [q["lat"] for q in g])
    return np.c_[np.array(x) - L.OX, np.array(y) - L.OY]


def rounded(q):
    return [round(float(v), 1) for v in q]


line = np.array(json.loads((DATA / "layers/service-shapes.json").read_text())["shapes"][0]["line"])
drawn = LineString(line)
rails = [LineString(osm(i)) for i, e in EL.items() if e.get("tags", {}).get("railway") == "rail"]
keep_off = unary_union([drawn, *rails]).buffer(CLEAR)


def ground(name, q):
    """The survey's ground at a point, read once around it and kept in raw/station-lidar."""
    L.DEPTH, L.RAW = 12, RAW / "station-lidar"
    L.RAW.mkdir(exist_ok=True)
    x, y = np.meshgrid(np.arange(q[0] - 20, q[0] + 21, 20.0), np.arange(q[1] - 20, q[1] + 21, 20.0))
    p, c = L.survey(np.c_[x.ravel(), y.ravel()], np.unique(L.Points.key(x.ravel(), y.ravel())), name=name + ".npz")
    near = (c[:, 0] == 2) & (np.hypot(p[:, 0] - q[0], p[:, 1] - q[1]) < 5)
    return round(float(np.median(p[near, 2])), 1)


out = []
for s in STATIONS:
    platforms = []
    for way in s["platforms"]:
        shape = Polygon(osm(way)).difference(keep_off)
        shape = max(getattr(shape, "geoms", [shape]), key=lambda g: g.area)
        d = np.array([drawn.project(LineString([q, q]).centroid) for q in shape.exterior.coords])
        rows = []
        for at in [d.min() + 0.2, *np.arange(np.ceil(d.min() / STEP) * STEP, d.max(), STEP), d.max() - 0.2]:
            q = np.array(drawn.interpolate(at).coords[0])
            u = np.array(drawn.interpolate(at + 5).coords[0]) - np.array(drawn.interpolate(at - 5).coords[0])
            n = np.array([-u[1], u[0]]) / np.hypot(*u)
            hit = shape.intersection(LineString([q - n * 45, q + n * 45]))
            if hit.is_empty:
                continue
            ends = np.array([c for g in getattr(hit, "geoms", [hit]) for c in g.coords])
            t = (ends - q) @ n
            near, far = sorted((t.min(), t.max()), key=abs)
            rows.append(rounded(q + n * near) + rounded(q + n * far))
        platforms.append(dict(way=way, tactile=EL[way]["tags"].get("tactile_paving") == "yes", rows=rows))
    stairs = []
    for k, flights in enumerate(s["stairs"]):
        at = [rounded(osm(way)[i]) for way, i in flights]
        stairs.append(dict(ways=sorted({w for w, _ in flights}), at=at, top=ground(f"stair-{s['name'].lower()}-{k}", at[0])))
    ramps = [[rounded(q) + [ground(f"ramp-{way}-{k}", q)] for k, q in enumerate(osm(way))] for way in s["ramps"]]
    out.append(dict(name=s["name"], platforms=platforms, stairs=stairs, ramps=ramps, benches=[rounded(osm(i)[0]) for i in s["benches"]]))
    print(s["name"], "platform rows", [len(p["rows"]) for p in platforms], "stair tops", [t["top"] for t in stairs], "ramps", [[q[2] for q in r] for r in ramps], "benches", len(s["benches"]))


def set_back(cut, section, stair):
    """The survey reads a stair as part of the side of its cutting, so the drawn side would stand in front of it. Where a
    stair is mapped, the floor of the cutting is carried out to behind it, and the side rises there instead."""
    rows = np.array([r[:4] for r in cut["rows"]])
    at = [(int(np.argmin(np.hypot(*(rows[:, :2] - q).T))), np.array(q)) for q in stair]
    off = [float((q - rows[i, :2]) @ rows[i, 2:]) for i, q in at]
    side, reach = np.sign(np.mean(off)), min(45, 5 * np.ceil((max(map(abs, off)) + 3) / 5))
    for r in cut["rows"][max(0, min(i for i, _ in at) - 1):max(i for i, _ in at) + 2]:
        for k, o in enumerate(section):
            if 15 <= side * o < reach:
                r[7][k] = round(min(r[7][k], r[4] + 0.5), 1)
        edge = 5 if side > 0 else 6
        r[edge] = max(r[edge], float(reach))


path = DATA / "walk/bridges.json"
bridges = json.loads(path.read_text())
waverley = next(c for c in bridges["cuts"] if c["name"] == "Waverley")
for stair in next(s for s in out if s["name"] == "Waverley")["stairs"]:
    set_back(waverley, bridges["section"], stair["at"])
path.write_text(json.dumps(bridges, separators=(",", ":")))
(DATA / "walk/stations.json").write_text(json.dumps(dict(
    source="Platforms, stairs, ramps and benches: OpenStreetMap (ODbL 1.0). Heights of stairs and ramps: 2021 USGS lidar, public domain",
    unit="feet from the origin, heights in feet NAVD88",
    fields=dict(rows="Across a platform every 10 ft: east and north of the edge by the track, then of the far edge",
                stairs="at: street end, landing, landing, platform end. top: height of the ground at the street end",
                ramps="Paths that climb from a stair: east, north, height of the ground"),
    stations=out), separators=(",", ":")))
