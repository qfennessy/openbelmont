"""Write a first town.json for a Massachusetts town: python3 build/new_town.py "Arlington" <folder> [--from <raw>]

It finds the town in the State's list (MassGIS), and from its outline the number, the download boxes, the grid's
origin, the tree tile and the laser survey. It asks OpenStreetMap once for the town, which build/town.py keeps, and
takes a few starting places from it. --from copies the statewide files from a raw/ folder that already has them,
so they are not downloaded again. Then: python3 build/town.py <folder> --site

Look over what it wrote, above all the places.
"""
import collections, datetime, json, math, os, re, shutil, sys, urllib.parse, urllib.request
from pathlib import Path

name, folder = sys.argv[1], Path(sys.argv[2]).resolve()
raw = folder / "raw"
raw.mkdir(parents=True, exist_ok=True)
if (folder / "town.json").exists() and json.loads((folder / "town.json").read_text()).get("places"):
    sys.exit(f"{folder}/town.json is there already")
if "--from" in sys.argv:
    other = Path(sys.argv[sys.argv.index("--from") + 1])
    for part in ("towns", "towns.zip", "mbta.zip"):
        if (other / part).exists() and not (raw / part).exists():
            (shutil.copytree if (other / part).is_dir() else shutil.copy)(other / part, raw / part)

# Enough of a town.json for fetch.py to load; the rest follows from the outline.
start = dict(name=name, state="Massachusetts", state_code="MA", kind="Town", crs=2249, origin=[0, 0], box=[0, 0, 0, 0], ground_box=[0, 0, 0, 0], state_id=0)
(folder / "town.json").write_text(json.dumps({k: v for k, v in start.items() if k != "box"} | {"box": start["box"]}))
os.environ["TOWN_DIR"] = str(folder)

import numpy as np, pyproj, shapefile, shapely  # noqa: E401,E402
from shapely.geometry import Point, Polygon, box  # noqa: E402
import fetch  # noqa: E402

if not (raw / "towns").exists():
    fetch.save(fetch.MASSGIS + "state/townssurvey_shp.zip", raw / "towns.zip")
    fetch.unzip(raw / "towns.zip", raw / "towns")
with shapefile.Reader(str(raw / "towns/TOWNSSURVEY_POLYM"), encoding="latin1") as r:
    towns = {s.record["TOWN"].upper(): (s.record.as_dict(), s.shape) for s in r.iterShapeRecords()}
if name.upper() not in towns:
    sys.exit(f"no town {name!r} in the State's list")
record, outline = towns[name.upper()]
from_m = pyproj.Transformer.from_crs(26986, 2249, always_xy=True).transform
at = list(outline.parts) + [len(outline.points)]
parts = [Polygon(np.column_stack(from_m(*np.asarray(outline.points[i:j]).T[:2]))).buffer(0) for i, j in zip(at, at[1:])]
area = max(parts, key=lambda p: p.area)
x0, y0, x1, y1 = area.bounds
to_ll = pyproj.Transformer.from_crs(2249, 4326, always_xy=True).transform
lons, lats = to_ll([x0, x1, x0, x1], [y0, y0, y1, y1])
pad = 0.002  # degrees: what stands on the town line comes too
tbox = [round(min(lats) - pad, 3), round(min(lons) - pad, 3), round(max(lats) + pad, 3), round(max(lons) + pad, 3)]
ground = [1000 * math.floor(x0 / 1000 - 2), 1000 * math.floor(y0 / 1000 - 2), 1000 * math.ceil(x1 / 1000 + 2), 1000 * math.ceil(y1 / 1000 + 2)]
origin = [1000 * round((x0 + x1) / 2000), 1000 * round((y0 + y1) / 2000)]


def tile(lon, lat, zoom=10):
    """The name of the map tile over a point (a quadkey), which is how the tree map's files are named."""
    n, s = 2**zoom, math.sin(math.radians(lat))
    x, y = int((lon + 180) / 360 * n), int((0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * n)
    return "".join(str((x >> i & 1) + 2 * (y >> i & 1)) for i in range(zoom - 1, -1, -1))


tiles = sorted({tile(lon, lat) for lon in (tbox[1], tbox[3]) for lat in (tbox[0], tbox[2])})


def laser():
    """The newest survey in the open copy whose bounds hold the whole town. Look it over: bounds are a rectangle."""
    bucket = "https://usgs-lidar-public.s3.amazonaws.com/"
    ask = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers=fetch.AGENT), timeout=60).read().decode()  # noqa: E731
    names = re.findall(r"<Prefix>(MA_[^<]+)/</Prefix>", ask(bucket + "?list-type=2&delimiter=/&prefix=MA_"))
    to_web = pyproj.Transformer.from_crs(2249, 3857, always_xy=True).transform
    town = box(*shapely.transform(area, lambda a: np.column_stack(to_web(a[:, 0], a[:, 1]))).bounds)
    holds = []
    for n in names:
        b = json.loads(ask(f"{bucket}{n}/ept.json"))["boundsConforming"]
        year = max((int(y) for y in re.findall(r"20\d\d", n)), default=0)
        if box(b[0], b[1], b[3], b[4]).contains(town):
            holds.append((year, -(b[3] - b[0]) * (b[4] - b[1]), n))
    if not holds:
        sys.exit(f"no single laser survey holds {name}; of {names}")
    year, _, n = max(holds)
    print("laser surveys over the town:", [h[2] for h in holds], "taking", n)
    return dict(name=n, year=year)


town = dict(name=name, state="Massachusetts", state_code="MA", kind="City" if record.get("TYPE") == "C" else "Town",
            site="http://localhost:8000", repo=None, state_id=int(record["TOWN_ID"]), box=tbox, ground_box=ground, crs=2249, origin=origin,
            tree_tiles=tiles, laser=laser(), mhc=None, snapshot=datetime.date.today().isoformat(), own=[], places=[])


def write():
    lines = [f'  "{k}": {json.dumps(v, ensure_ascii=False)}' for k, v in town.items() if k != "places"]
    places = ",\n".join("    " + json.dumps(p, ensure_ascii=False) for p in town["places"])
    (folder / "town.json").write_text("{\n" + ",\n".join(lines) + ',\n  "places": [\n' + places + "\n  ]\n}\n")


write()
fetch.TOWN, (fetch.SOUTH, fetch.WEST, fetch.NORTH, fetch.EAST), fetch.T = town["state_id"], tbox, town
if not (raw / "osm.json").exists():
    fetch.osm()

# ---------- the Historical Commission's letters for the town: one small question ----------
hosted = "https://services1.arcgis.com/hGdibHYSPO59RG1h/arcgis/rest/services/MHC_Inventory_GDB/FeatureServer/0/query?"
middle = area.representative_point()
q = dict(geometry=f"{middle.x - 1500},{middle.y - 1500},{middle.x + 1500},{middle.y + 1500}", geometryType="esriGeometryEnvelope", inSR=2249,
         spatialRel="esriSpatialRelIntersects", outFields="MHCN", returnGeometry="false", resultRecordCount=100, f="json")
with urllib.request.urlopen(urllib.request.Request(hosted + urllib.parse.urlencode(q), headers=fetch.AGENT), timeout=90) as r:
    letters = [f["attributes"]["MHCN"].split(".")[0] for f in json.load(r)["features"]]
town["mhc"] = max(set(letters), key=letters.count) if letters else "???"

# ---------- starting places from OpenStreetMap ----------
to_sp = pyproj.Transformer.from_crs(4326, 2249, always_xy=True).transform
els = json.load(open(raw / "osm.json"))["elements"]


def middle_of(e):
    if e["type"] == "node":
        return e["lon"], e["lat"]
    b = e.get("bounds")
    return ((b["minlon"] + b["maxlon"]) / 2, (b["minlat"] + b["maxlat"]) / 2) if b else None


# A place on the town line would face the blank side of the map.
inside = area.buffer(-600)
# What to look for, in the order of the menu, and how many of each. A square is often named only by its bus stops.
squares = collections.defaultdict(list)
for e in els:
    if e["type"] == "node" and e.get("tags", {}).get("highway") == "bus_stop" and (m := re.search(r"(?: - |@ )((?:[A-Z][a-z']+ )?[A-Z][a-z']+ Square)$", e.get("tags", {}).get("name", ""))) and inside.contains(Point(to_sp(e["lon"], e["lat"]))):
        squares[m[1].strip()].append((e["lon"], e["lat"]))
stops = [dict(type="node", lon=float(np.mean(v, 0)[0]), lat=float(np.mean(v, 0)[1]), tags=dict(name=k, square=len(v))) for k, v in squares.items()]
WANTED = [(lambda t: t.get("square") or t.get("place") in ("square", "suburb", "neighbourhood", "village") and "District" not in t["name"], 3), (lambda t: t.get("amenity") == "townhall", 1),
          (lambda t: t.get("amenity") == "library", 1), (lambda t: t.get("railway") == "station", 1),
          (lambda t: t.get("natural") == "water" and t.get("water") != "river", 1), (lambda t: t.get("leisure") in ("park", "nature_reserve"), 2)]
seen = []
for test, most in WANTED:
    found = []
    for e in stops + els:
        t = e.get("tags", {})
        if not t.get("name") or not test(t):
            continue
        ll = middle_of(e)
        if not ll or not inside.contains(Point(to_sp(*ll))):
            continue
        b = e.get("bounds")
        size = (b["maxlon"] - b["minlon"]) * (b["maxlat"] - b["minlat"]) if b else 0
        # The town's own library before a school's, a real center before a school or a memorial, a square with more stops, then the larger of two.
        main = bool(re.search(r"Public|Free|Square|Center|" + name, t["name"])) - bool(re.search(r"School|Memorial", t["name"]))
        found.append((-main, -t.get("square", 0), -size, t["name"], ll))
    for *_, label, (lon, lat) in sorted(found)[:1 if most == 1 else None]:  # one library, not a second best
        if most and label not in [s[1] for s in seen] and all(math.dist((lon, lat), (s[2], s[3])) > 0.002 for s in seen):
            key = "-".join("".join(c if c.isalnum() else " " for c in label.lower()).split())
            seen.append([key, label, round(lon, 5), round(lat, 5), None, [round(lon, 5), round(lat, 5)]])
            most -= 1
if not seen:
    lon, lat = to_ll(middle.x, middle.y)
    seen = [["middle", f"Middle of {name}", round(lon, 5), round(lat, 5), None, [round(lon, 5), round(lat, 5)]]]
town["places"] = seen
town["start"] = dict(place=seen[0][0], heading=0)
write()
print(f"wrote {folder}/town.json: town {town['state_id']}, {len(seen)} places, tree tiles {tiles}, {town['laser']['name']}")
