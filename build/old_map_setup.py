"""Get the fire insurance map of 1922 ready to be placed by sanborn-maps (https://github.com/crschmidt/sanborn-maps, MIT):
python3 build/old_map_setup.py data <sanborn-maps folder>, in that folder's own Python, after build_data.py.

Writes <folder>/atlases/belmont/map/: atlas.json, and the map of today in the form that program reads: streets, parcels
and the buildings that can have stood in 1922 (the assessor's year is 1922 or before), which it slides under the painted
ones. McLean Hospital has one year for all its buildings, so all of them are given there. key_map.json and by_hand.json
were read by eye from the sheets and are kept in build/old_map/. Then, in that folder:
    python -m georeference download atlases/belmont/map     # 213 MB from the Library of Congress
    python -m georeference find atlases/belmont/map         # then fit, check and join, about 2 minutes each
and copy work/map.tif and generated/sheets.geojson to raw/sanborn1922/ for old_map.py.

It was run with version 4e23557. It places 17 of the 24 map sheets by itself. The other seven (10, 12, 15, 19, 21, 22 and
23) have few houses left from 1922, so they start from street corners, in by_hand.json. Two small maps in the corners of
sheets 24 and 25 are left out: the country club and the hospital's farm have nothing near them to be placed by.
"""
import glob, gzip, hashlib, io, json, shutil, sys, zipfile
from pathlib import Path
import numpy as np
import shapefile
from rasterio.crs import CRS
from rasterio.warp import transform

DATA, TOOL, HERE = Path(sys.argv[1]), Path(sys.argv[2]), Path(__file__).parent
ORIGIN, BUILT = np.array((743000, 2969000)), 1922
MCLEAN, REACH = (225480, 905000), 520  # meters, EPSG:26986
OUT = TOOL / "atlases/belmont/map"
LOCAL = OUT / "work/reference"
LOCAL.mkdir(parents=True, exist_ok=True)


def listed(path):
    return {"url": "local/" + path.name, "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}


def rings(parts):
    return [np.reshape(r, (-1, 2)) / 10 + ORIGIN for part in parts for r in (part if isinstance(part[0], list) else [part])]


def shapes(name, all_rings):
    files = {k: io.BytesIO() for k in ("shp", "shx", "dbf")}
    writer = shapefile.Writer(shapeType=5, **files)
    writer.field("id", "N")
    for n, several in enumerate(all_rings):
        out = []
        for k, r in enumerate(several):
            turn = np.dot(r[:, 0], np.roll(r[:, 1], 1)) - np.dot(r[:, 1], np.roll(r[:, 0], 1))
            r = r[::-1] if (turn < 0) != (k > 0) else r  # outlines one way round, holes the other
            out.append([*map(list, r), list(r[0])])
        writer.poly(out)
        writer.record(n)
    writer.close()
    path = LOCAL / (name + ".zip")
    with zipfile.ZipFile(path, "w") as z:
        for k, v in files.items():
            z.writestr(zipfile.ZipInfo(f"{name}.{k}"), v.getvalue())
        z.writestr(zipfile.ZipInfo(name + ".prj"), CRS.from_epsg(2249).to_wkt("WKT1_ESRI"))
    return listed(path)


buildings, parcels = {}, {}
for f in sorted(glob.glob(str(DATA / "walk/tiles/*.json"))):
    for tile in json.load(open(f)).values():
        buildings.update({b[0]: rings(b[5]) for b in tile["b"]})
        parcels.update({p[0]: rings(p[3]) for p in tile["p"]})
fronts = json.load(open(DATA / "walk/fronts.json"))
year = fronts["parcel_fields"].index("year_built")
built = {s[0]: fronts["parcels"][s[1]][year] for s in fronts["structures"]}


def by_mclean(outline):
    (x,), (y,) = transform("EPSG:2249", "EPSG:26986", *([v] for v in np.concatenate(outline).mean(0)))
    return np.hypot(x - MCLEAN[0], y - MCLEAN[1]) < REACH


old = [b for row, b in buildings.items() if 0 < built.get(row, 0) <= BUILT or by_mclean(b)]
streets = LOCAL / "streets.json.gz"
layer = json.load(open(DATA / "osm/streets.json")) | {"crs": "EPSG:2249", "origin": ORIGIN.tolist()}
streets.write_bytes(gzip.compress(json.dumps(layer).encode(), mtime=0))
(OUT / "atlas.json").write_text(json.dumps({
    "title": "Sanborn Fire Insurance Map from Belmont, Middlesex County, Massachusetts, March 1922",
    "library_item": "https://www.loc.gov/item/sanborn03690_004/", "crs": "EPSG:26986",
    "meters_per_scan_pixel": 0.1017,  # 100 feet to the inch; by_hand.json has the sheets at 50
    "buildings": [shapes("buildings", old)], "streets": [listed(streets)], "parcels": shapes("parcels", parcels.values())}, indent=1) + "\n")
for name in ("key_map.json", "by_hand.json"):
    shutil.copy(HERE / "old_map" / name, OUT / name)
print(len(old), "buildings that may have stood in", BUILT, "and", len(parcels), "parcels")
