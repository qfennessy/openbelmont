"""When the schedule has a bus at each stop in town: python3 build/stop_times.py <raw> <data>

Run it after build_data.py, and again with each new schedule, as trains.py. It writes data/walk/stop-times.json, which the card
of a bus stop reads (stops.mjs). The times are the MBTA's schedule (GTFS, MassDOT Developers License Agreement), never live. A trip that ends at a
stop, or only sets people down there, is left out, because nobody can board it.

  services  as in trains.json: days (Monday first), from, to, add, drop
  toward    where buses are bound, by number
  stops     stop -> [[route, toward, service, first minute, then the minutes to each next one], ...]. Minutes run from the start
            of the service day, so a bus after midnight has more than 1440
"""
import csv, io, json, sys, zipfile
from collections import defaultdict
from pathlib import Path

RAW, DATA = Path(sys.argv[1]), Path(sys.argv[2])
bus = json.loads((DATA / "layers/bus-routes.json").read_text())
IDS, ROUTES = {s["id"] for s in bus["stops"]}, {r["id"] for r in bus["routes"]}
Z = zipfile.ZipFile(RAW / "mbta.zip")
rows = lambda name: csv.DictReader(io.TextIOWrapper(Z.open(name), "utf-8-sig"))
info = next(rows("feed_info.txt"))
number = {r["route_id"]: r["route_short_name"] or r["route_id"] for r in rows("routes.txt")}
trips = {r["trip_id"]: r for r in rows("trips.txt") if number[r["route_id"]] in ROUTES}

days = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
services = {r["service_id"]: dict(days="".join(r[d] for d in days), **{"from": r["start_date"], "to": r["end_date"]}, add=[], drop=[]) for r in rows("calendar.txt")}
for r in rows("calendar_dates.txt"):
    services.setdefault(r["service_id"], dict(days="0000000", **{"from": r["date"], "to": r["date"]}, add=[], drop=[]))["add" if r["exception_type"] == "1" else "drop"].append(r["date"])
runs = {k for k, s in services.items() if s["add"] or "1" in s["days"]}

last, calls = {}, []
with Z.open("stop_times.txt") as f:
    text = io.TextIOWrapper(f, "utf-8-sig")
    head = next(csv.reader([next(text)]))
    T, S, D, N, P = (head.index(k) for k in ("trip_id", "stop_id", "departure_time", "stop_sequence", "pickup_type"))
    for r in csv.reader(text):
        if r[T] not in trips or trips[r[T]]["service_id"] not in runs:
            continue
        n = int(r[N])
        last[r[T]] = max(last.get(r[T], 0), n)
        if r[S] in IDS and r[P] != "1":
            h, m, _ = r[D].split(":")
            calls.append((r[S], r[T], n, int(h) * 60 + int(m)))

used, toward, table = [], [], defaultdict(set)
at = lambda a, v: a.index(v) if v in a else (a.append(v), len(a) - 1)[1]
for stop, tid, n, minute in calls:
    if n < last[tid]:
        t = trips[tid]
        table[stop, number[t["route_id"]], at(toward, t["trip_headsign"]), at(used, t["service_id"])].add(minute)
stops = defaultdict(list)
for (stop, route, to, service), minutes in sorted(table.items()):
    m = sorted(minutes)
    stops[stop].append([route, to, service, m[0], *(b - a for a, b in zip(m, m[1:]))])
one = lambda s: dict(s, add=sorted(s["add"]), drop=sorted(s["drop"]))
(DATA / "walk/stop-times.json").write_text(json.dumps(dict(
    source="MassDOT and MBTA GTFS (MassDOT Developers License Agreement): times from the schedule, never live",
    feed=info["feed_version"], start=info["feed_start_date"], end=info["feed_end_date"], services=[one(services[k]) for k in used], toward=toward, stops=stops), separators=(",", ":"), ensure_ascii=False))
print("stops", len(stops), "of", len(IDS), "times", sum(len(v) for v in table.values()), "services", len(used), info["feed_start_date"], info["feed_end_date"])
