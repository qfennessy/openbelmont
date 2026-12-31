#!/usr/bin/env python3
"""The commuter trains through Belmont: where the two tracks run and when the schedule puts a train there.

    trains.py <raw> <data>            run after build_data.py

Writes <data>/walk/trains.json. The tracks are OpenStreetMap's two main lines, and a train stands at the middle of
OpenStreetMap's platforms. The times are the MBTA's schedule (GTFS, MassDOT Developers License Agreement), never
live. A train that does not stop has no time in town, so its time here is estimated from the stations on each side.
"""
import csv
import io
import json
import sys
import zipfile
from pathlib import Path

import numpy as np
import pyproj
from shapely.geometry import LineString, Point
from town_config import OX, OY

RAW, DATA = Path(sys.argv[1]), Path(sys.argv[2])
ROUTE = "CR-Fitchburg"
TOWN = {"Belmont": "place-FR-0064", "Waverley": "place-FR-0074"}
TO_FT = pyproj.Transformer.from_crs(4326, 2249, always_xy=True).transform


def local(lon, lat):
    x, y = TO_FT(lon, lat)
    return np.c_[np.atleast_1d(x) - OX, np.atleast_1d(y) - OY]


# ---------- the tracks ----------

EL = json.loads((RAW / "osm.json").read_text())["elements"]
way = lambda e: local([q["lon"] for q in e["geometry"]], [q["lat"] for q in e["geometry"]])
main = [way(e) for e in EL if e["type"] == "way" and e.get("tags", {}).get("railway") == "rail" and e["tags"].get("usage") == "main"]
A = np.concatenate([w[:-1] for w in main])
D = np.concatenate([w[1:] for w in main]) - A

line = np.array(json.loads((DATA / "layers/service-shapes.json").read_text())["shapes"][0]["line"])
if line[0, 0] > line[-1, 0]:
    line = line[::-1]  # west to east
cum = np.r_[0, np.cumsum(np.hypot(*np.diff(line, axis=0).T))]
at = lambda s: np.array([np.interp(s, cum, line[:, 0]), np.interp(s, cum, line[:, 1])])

# Every 10 ft along the schedule's line, cross it square and note where the two tracks are: to the north and south.
stations, offsets = np.arange(0, cum[-1] + 0.1, 10.0), []
for s in stations:
    q = at(s)
    u = at(min(cum[-1], s + 5)) - at(max(0, s - 5))
    u /= np.hypot(*u)
    den = D @ u
    ok = np.abs(den) > 1e-6
    t = ((q - A[ok]) @ u) / den[ok]
    hit = (t >= 0) & (t < 1)
    off = (A[ok][hit] + D[ok][hit] * t[hit, None] - q) @ np.array([-u[1], u[0]])
    off = np.sort(off[np.abs(off) < 40])
    pair = [off[-1], off[0]] if len(off) and off[-1] - off[0] > 6 else [np.nan, np.nan]
    offsets.append([q, np.array([-u[1], u[0]]), *pair])
have = np.array([not np.isnan(o[2]) for o in offsets])
assert have.mean() > 0.95, f"two tracks found on only {have.mean():.0%} of the line"
north, south = (np.interp(stations, stations[have], [o[k] for o, h in zip(offsets, have) if h]) for k in (2, 3))
print("tracks: both on", f"{have.mean():.1%}", "of the line, apart", round(float(np.median(north - south)), 1), "ft")
# North first: trains run on the right, so it carries the ones bound west (outbound).
tracks = []
for off in (north, south):
    pts = LineString([o[0] + o[1] * d for o, d in zip(offsets, off)]).simplify(0.2)
    tracks.append([[round(float(x), 1), round(float(y), 1)] for x, y in pts.coords])

# The middle of each station's platforms, or the schedule's own point where OpenStreetMap has none.
rail = json.loads((DATA / "layers/service-shapes.json").read_text())
platforms = [way(e) for e in EL if e["type"] == "way" and e.get("tags", {}).get("public_transport") == "platform" and e["tags"].get("train") == "yes"]
stops = {}
for name, sid in TOWN.items():
    p = next(np.array(s["point"]) for s in rail["stations"] if s["id"] == sid)
    near = [w for w in platforms if np.hypot(*(w.mean(0) - p)) < 600]
    mid = np.mean([(w[:, :].min(0) + w.max(0)) / 2 for w in near], axis=0) if near else p
    stops[name] = [round(float(v), 1) for v in mid]
    print(name, "platforms", len(near), "stop at", stops[name])

# ---------- the schedule ----------

Z = zipfile.ZipFile(RAW / "mbta.zip")
rows = lambda name: csv.DictReader(io.TextIOWrapper(Z.open(name), "utf-8-sig"))
clock = lambda t: sum(int(v) * k for v, k in zip(t.split(":"), (3600, 60, 1)))
info = next(rows("feed_info.txt"))
trips = {r["trip_id"]: r for r in rows("trips.txt") if r["route_id"] == ROUTE}
parent = {r["stop_id"]: (r["parent_station"] or r["stop_id"], r["stop_name"], float(r["stop_lon"] or 0), float(r["stop_lat"] or 0))
          for r in rows("stops.txt")}
times = {}
for r in rows("stop_times.txt"):
    if r["trip_id"] in trips:
        times.setdefault(r["trip_id"], []).append((int(r["stop_sequence"]), r["stop_id"], clock(r["arrival_time"]), clock(r["departure_time"])))

days = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
services = {r["service_id"]: dict(days="".join(r[d] for d in days), from_=r["start_date"], to=r["end_date"], add=[], drop=[])
            for r in rows("calendar.txt")}
for r in rows("calendar_dates.txt"):
    services.setdefault(r["service_id"], dict(days="0000000", from_=r["date"], to=r["date"], add=[], drop=[]))[
        "add" if r["exception_type"] == "1" else "drop"].append(r["date"])

shapes = {}
for r in rows("shapes.txt"):
    if any(t["shape_id"] == r["shape_id"] for t in trips.values()):
        shapes.setdefault(r["shape_id"], []).append((int(r["shape_pt_sequence"]), float(r["shape_pt_lon"]), float(r["shape_pt_lat"])))
shapes = {k: LineString(local(*zip(*[(x, y) for _, x, y in sorted(v)]))) for k, v in shapes.items()}
town_at = {sid: parent[sid][2:] for sid in TOWN.values()}

used, trains, estimated = [], [], 0
for tid, seq in times.items():
    trip, seq = trips[tid], sorted(seq)
    s = services[trip["service_id"]]
    if not (s["add"] or "1" in s["days"]):
        continue  # "canonical" patterns that run on no day
    halts = {parent[stop][0]: dep for _, stop, _, dep in seq}
    shape = shapes[trip["shape_id"]]
    where = lambda lon, lat: shape.project(Point(local(lon, lat)[0]))
    marks = [(where(*parent[stop][2:]), arr, dep) for _, stop, arr, dep in seq]
    when, speed = [], 0
    for sid in TOWN.values():
        if sid in halts:
            when.append(halts[sid])
            continue
        d = where(*town_at[sid])
        before = max((m for m in marks if m[0] <= d), default=None, key=lambda m: m[0])
        after = min((m for m in marks if m[0] > d), default=None, key=lambda m: m[0])
        if not before or not after:
            when = None  # the trip ends before town
            break
        speed = (after[0] - before[0]) / max(60, after[1] - before[2])
        when.append(round(before[2] + (d - before[0]) / speed))
    if when is None:
        continue
    stopping = sum(1 << k for k, sid in enumerate(TOWN.values()) if sid in halts)
    estimated += not stopping
    if trip["service_id"] not in used:
        used.append(trip["service_id"])
    # [service, direction (0 outbound), number, bound for, time at Belmont, at Waverley, stops (1 Belmont, 2 Waverley), ft/s past]
    trains.append([used.index(trip["service_id"]), int(trip["direction_id"]), trip["trip_short_name"], trip["trip_headsign"], *when, stopping,
                   round(min(90, max(40, speed))) if not stopping else 0])
trains.sort(key=lambda t: (t[4], t[2]))
kept = [dict(days=services[k]["days"], **{"from": services[k]["from_"], "to": services[k]["to"]}, add=sorted(services[k]["add"]),
             drop=sorted(services[k]["drop"])) for k in used]
(DATA / "walk/trains.json").write_text(json.dumps(dict(
    source="MassDOT and MBTA GTFS (MassDOT Developers License Agreement): times, never live. Tracks and platforms: OpenStreetMap contributors, ODbL",
    feed=info["feed_version"], start=info["feed_start_date"], end=info["feed_end_date"], unit="feet from the origin; seconds from the start of the service day",
    fields="trains: service, direction (0 outbound), train number, bound for, time at Belmont, time at Waverley, stops (1 Belmont, 2 Waverley), feet a second past. A train that does not stop has estimated times",
    tracks=tracks, stops=stops, services=kept, trains=trains), separators=(",", ":"), ensure_ascii=False))
print("trains", len(trains), "not stopping", estimated, "services", len(kept), info["feed_start_date"], info["feed_end_date"])
