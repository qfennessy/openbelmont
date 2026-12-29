"""Download the sources: python3 build/fetch.py <raw> [name ...]

Names: massgis, osm, dem, canopy, overture, mbta. With none given, all of them run (about 110 MB).
osm uses the extract in build/saved unless you name it, which asks a public server for a new one.
A file that is already there is kept, so delete it to refresh it.
"""
import gzip, json, re, shutil, sys, time, urllib.parse, urllib.request, zipfile
from pathlib import Path
import numpy as np

RAW = Path(sys.argv[1])
SOUTH, WEST, NORTH, EAST = 42.363, -71.232, 42.422, -71.140
X0, Y0, X1, Y1 = 728000, 2957000, 756000, 2981000  # a wider area in EPSG:2249, US survey feet
AGENT = {"User-Agent": "open-city-walk-build/1.0"}
MASSGIS = "https://s3.us-east-1.amazonaws.com/download.massgis.digital.mass.gov/shapefiles/"
TOWN = 26  # Belmont's number in every MassGIS layer


def save(url, path, data=None, tries=4, timeout=600):
    part = path.with_suffix(path.suffix + ".part")
    for k in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, data, AGENT), timeout=timeout) as r, open(part, "wb") as f:
                shutil.copyfileobj(r, f)
            part.rename(path)
            return
        except OSError as e:
            err = e
            time.sleep(10 * (k + 1))
    raise err


def massgis():
    for name, url in (("parcels", f"l3parcels/L3_SHP_M{TOWN:03d}_BELMONT.zip"), ("structures", f"structures/structures_poly_{TOWN}.zip"), ("towns", "state/townssurvey_shp.zip")):
        to = RAW / name
        if to.exists():
            continue
        save(MASSGIS + url, RAW / f"{name}.zip")
        with zipfile.ZipFile(RAW / f"{name}.zip") as z:
            to.mkdir()
            for m in z.infolist():
                if not m.is_dir():
                    (to / Path(m.filename).name).write_bytes(z.read(m))


def osm():
    here = Path(__file__).parent / "saved/osm.json.gz"
    if "osm" not in sys.argv[2:]:
        with gzip.open(here) as a, open(RAW / "osm.json", "wb") as b:
            return shutil.copyfileobj(a, b)
    keys = "building|highway|natural|waterway|landuse|leisure|amenity|shop|railway|barrier|man_made|tourism|office|craft|historic|public_transport"
    q = f'[out:json][timeout:120];(nwr[~"^({keys})$"~"."]({SOUTH},{WEST},{NORTH},{EAST}););out body geom;'
    save("https://overpass-api.de/api/interpreter", RAW / "osm.json", urllib.parse.urlencode({"data": q}).encode(), tries=1)
    doc = json.load(open(RAW / "osm.json"))
    if len(doc["elements"]) < 40000:
        (RAW / "osm.json").unlink()
        raise RuntimeError(f"OpenStreetMap returned only {len(doc['elements'])} elements")
    # Phone numbers, email and web addresses are not kept.
    for e in doc["elements"]:
        if "tags" in e:
            e["tags"] = {k: v for k, v in e["tags"].items() if not re.match(r"(contact|phone|email|website|fax)\b", k)}
    text = json.dumps(doc, separators=(",", ":"), ensure_ascii=False)
    (RAW / "osm.json").write_text(text)
    with gzip.GzipFile(here, "wb", 9, mtime=0) as f:
        f.write(text.encode())


def dem():
    q = dict(bbox=f"{X0},{Y0},{X1},{Y1}", bboxSR=2249, imageSR=2249, size=f"{(X1 - X0) // 10},{(Y1 - Y0) // 10}", format="tiff", pixelType="F32", interpolation="RSP_BilinearInterpolation", f="image")
    save("https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage?" + urllib.parse.urlencode(q), RAW / "dem.tif")


def canopy():
    import pyproj, rasterio
    from rasterio.transform import from_origin
    from rasterio.warp import Resampling, reproject
    from rasterio.windows import from_bounds
    cell = 3.0
    out = np.zeros((int((Y1 - Y0) / cell), int((X1 - X0) / cell)), "f4")
    xs, ys = pyproj.Transformer.from_crs(2249, 3857, always_xy=True).transform([X0, X1, X0, X1], [Y0, Y0, Y1, Y1])
    # The files are named by map tile. 0302332121 holds all of Belmont.
    with rasterio.open("/vsicurl/https://dataforgood-fb-data.s3.amazonaws.com/forests/v2/global/dinov3_global_chm_v2_ml3/chm/0302332121.tif") as s:
        b = s.bounds
        win = from_bounds(max(min(xs) - 20, b.left), max(min(ys) - 20, b.bottom), min(max(xs) + 20, b.right), min(max(ys) + 20, b.top), s.transform).round_offsets().round_lengths()
        reproject(s.read(1, window=win).astype("f4"), out, src_transform=s.window_transform(win), src_crs=s.crs, dst_transform=from_origin(X0, Y1, cell, cell), dst_crs="EPSG:2249", resampling=Resampling.max)
    np.save(RAW / "chm.npy", np.nan_to_num(out))


def overture():
    import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as fs, pyarrow.parquet as pq
    s3 = fs.S3FileSystem(anonymous=True, region="us-west-2")
    release = sorted(f.path for f in s3.get_file_info(fs.FileSelector("overturemaps-us-west-2/release")))[-1]
    box = (pc.field("bbox", "xmin") > WEST) & (pc.field("bbox", "xmax") < EAST) & (pc.field("bbox", "ymin") > SOUTH) & (pc.field("bbox", "ymax") < NORTH)
    t = ds.dataset(release + "/theme=buildings/type=building", filesystem=s3, format="parquet").to_table(columns=["id", "height", "num_floors", "sources", "geometry"], filter=box)
    print(release)
    pq.write_table(t, RAW / "ov.parquet")


def mbta():
    save("https://cdn.mbta.com/MBTA_GTFS.zip", RAW / "mbta.zip")


JOBS = {"massgis": (massgis, "towns"), "osm": (osm, "osm.json"), "dem": (dem, "dem.tif"), "canopy": (canopy, "chm.npy"), "overture": (overture, "ov.parquet"), "mbta": (mbta, "mbta.zip")}
if __name__ == "__main__":
    RAW.mkdir(parents=True, exist_ok=True)
    for name in sys.argv[2:] or JOBS:
        job, path = JOBS[name]
        if (RAW / path).exists():
            print(name, "kept")
            continue
        job()
        print(name, "saved", flush=True)
