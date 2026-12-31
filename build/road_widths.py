"""Pavement widths from the State's road inventory: python3 build/road_widths.py <raw> <data>

Run it after build_data.py. In OpenStreetMap, the widths of most Belmont streets came from an old State import. They
are the width of the whole public strip, with sidewalks and grass, so streets drawn from them reach the shop windows.
This step takes those widths out and writes the State's width of the pavement with its shoulders as `pavement_ft`.
A street with no match has neither, and is drawn at the usual width for its class.
"""
import collections, json, sys
from pathlib import Path
import numpy as np
from shapely import STRtree
from shapely.geometry import LineString
from town_config import ORIGIN

RAW, OUT = Path(sys.argv[1]), Path(sys.argv[2])
NEAR, TURN = 30, np.cos(np.radians(25))  # feet between the two lines, and how far their directions may differ
SHORT = {"STREET": "ST", "ROAD": "RD", "AVENUE": "AVE", "LANE": "LN", "DRIVE": "DR", "TERRACE": "TER", "CIRCLE": "CIR", "PLACE": "PL", "COURT": "CT", "PARK": "PK", "PARKWAY": "PKWY", "SQUARE": "SQ"}
word = lambda s: " ".join(SHORT.get(w, w) for w in (s or "").upper().replace(".", "").replace("'", "").split())  # noqa: E731

segs, info = [], []
for f in json.load(open(RAW / "roads.json")):
    a = f["attributes"]
    wide = a["Surface_Wd"] + sum(a[k] or 0 for k in ("Shldr_Lt_W", "Shldr_Rt_W", "Shldr_UL_W"))
    if not 10 <= wide <= 120:
        continue
    for path in f.get("geometry", {}).get("paths", []):
        p = np.asarray(path)[:, :2] - ORIGIN
        for u, v in zip(p, p[1:]):
            if np.hypot(*(v - u)) > 1:
                segs.append(LineString([u, v]))
                info.append((wide, word(a["St_Name"]), (v - u) / np.hypot(*(v - u))))
tree = STRtree(segs)

path = OUT / "osm/streets.json"
doc = json.load(open(path))
ways = {f"{e['type']}/{e['id']}": e.get("tags", {}) for e in json.load(open(RAW / "osm.json"))["elements"] if e["type"] == "way"}
n = collections.Counter()
for f in doc["features"]:
    t, src = f["tags"], ways.get(f["id"], {})
    if "massgis" in (src.get("source", "") + src.get("attribution", "")).lower() or "massgis:way_id" in src:
        n["old widths taken out"] += t.pop("width", None) is not None
    t.pop("pavement_ft", None)
    if t.get("highway") in ("service", "track", "pedestrian", "busway") or "width" in t:
        continue
    found = collections.Counter()
    for g in f["g"]:
        line = LineString(np.asarray(g).reshape(-1, 2) / 10)
        for s in np.arange(min(10, line.length / 2), line.length, 20):
            p, q = line.interpolate(s), line.interpolate(min(line.length, s + 3))
            o = line.interpolate(max(0, s - 3))
            d = np.array([q.x - o.x, q.y - o.y])
            d /= np.hypot(*d) or 1
            near = [k for k in tree.query(p, predicate="dwithin", distance=NEAR) if abs(info[k][2] @ d) > TURN]
            same = [k for k in near if t.get("name") and info[k][1] == word(t["name"])]
            if same or (near and not t.get("name")):
                found[info[min(same or near, key=lambda k: segs[k].distance(p))][0]] += 1
    n["streets"] += 1
    if found:
        vals = sorted(found.elements())
        t["pavement_ft"] = round(vals[len(vals) // 2])
        n["matched"] += 1
# Where a street is split round an island, OpenStreetMap has one line for each direction and the State's width often
# covers both. Two lines closer together than that width share it.
pairs = collections.defaultdict(list)
for f in doc["features"]:
    if f["tags"].get("oneway") == "yes" and f["tags"].get("name") and f["tags"].get("pavement_ft"):
        pairs[f["tags"]["name"]].append((f, [LineString(np.asarray(g).reshape(-1, 2) / 10) for g in f["g"]]))
split = []
for group in pairs.values():
    for f, own in group:
        gaps = []
        for line in own:
            for s in np.arange(min(10, line.length / 2), line.length, 20):
                p, q = line.interpolate(s), line.interpolate(min(line.length, s + 3))
                o = line.interpolate(max(0, s - 3))
                for other, theirs in group:
                    for l in theirs if other is not f else ():
                        t = l.project(p)
                        a, b = l.interpolate(max(0, t - 3)), l.interpolate(min(l.length, t + 3))
                        if 0 < t < l.length and (q.x - o.x) * (b.x - a.x) + (q.y - o.y) * (b.y - a.y) < 0 and l.distance(p) < f["tags"]["pavement_ft"]:
                            gaps.append(l.distance(p))
        if gaps:
            split.append((f, max(12, round(f["tags"]["pavement_ft"] - float(np.median(gaps))))))
for f, w in split:
    f["tags"]["pavement_ft"] = w
n["split streets shared"] = len(split)
path.write_text(json.dumps(doc, separators=(",", ":"), ensure_ascii=False))
listed = OUT / "walk/manifest.json"
m = json.load(open(listed))
next(l for l in m["osm"]["layers"] if l["key"] == "streets")["bytes"] = path.stat().st_size
listed.write_text(json.dumps(m, indent=1, ensure_ascii=False))
print(dict(n))
