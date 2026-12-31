"""Download the sources: python3 build/fetch.py <raw> [name ...]

Names: massgis, osm, dem, canopy, overture, mbta, facts, roads, trees, town-streets, zoning, historic-town. With none given, all that town.json has run
(about 120 MB for Belmont).
osm uses the extract in build/saved unless you name it, which asks a public server for a new one.
A file that is already there is kept, so delete it to refresh it.
"""
import gzip, json, re, shutil, sys, time, urllib.parse, urllib.request, uuid, zipfile
from pathlib import Path
import numpy as np
from town_config import HOME, NAME, TOWN as T, own

RAW = Path(sys.argv[1]) if __name__ == "__main__" else HOME / "raw"
SOUTH, WEST, NORTH, EAST = T["box"]
X0, Y0, X1, Y1 = T["ground_box"]  # a wider area in EPSG:2249, US survey feet
AGENT = {"User-Agent": "open-city-walk-build/1.0"}
MASSGIS = "https://s3.us-east-1.amazonaws.com/download.massgis.digital.mass.gov/shapefiles/"
TOWN = T["state_id"]  # the town's number in every MassGIS layer
# The only columns kept of the assessor's table. The State's file also has owners, sales and values: massgis() drops them.
ASKED = ["LOC_ID", "USE_CODE", "SITE_ADDR", "ADDR_NUM", "FULL_STR", "YEAR_BUILT", "UNITS", "STYLE", "STORIES"]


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
    for name, url in (("parcels", f"l3parcels/L3_SHP_M{TOWN:03d}_{NAME.upper().replace(' ', '')}.zip"), ("structures", f"structures/structures_poly_{TOWN}.zip"), ("towns", "state/townssurvey_shp.zip")):
        to = RAW / name
        if not to.exists():
            save(MASSGIS + url, RAW / f"{name}.zip")
            unzip(RAW / f"{name}.zip", to, no_owners if name == "parcels" else None)
    # The parcel zip has the whole table, and an older download may too.
    (RAW / "parcels.zip").unlink(missing_ok=True)
    no_owners(RAW / "parcels")


def no_owners(folder):
    """Write the assessor's table again with the ASKED columns only."""
    import shapefile
    for path in folder.glob("*Assess_*.dbf"):
        new = path.with_suffix(".new")
        with open(path, "rb") as f, shapefile.Reader(dbf=f, encoding="latin1") as r:
            fields = [x for x in r.fields if x[0] in ASKED]
            assert len(fields) == len(ASKED), f"{path.name} has no {set(ASKED) - {x[0] for x in fields}}"
            if len(r.fields) - (r.fields[0][0] == "DeletionFlag") == len(ASKED):
                continue
            names = [x[0] for x in fields]
            with open(new, "wb") as g, shapefile.Writer(dbf=g, encoding="latin1") as w:
                for x in fields:
                    w.field(*x)
                for x in r.iterRecords(fields=names):
                    w.record(**x.as_dict())
        new.replace(path)


def unzip(archive, to, then=None):
    part = to.with_name(to.name + ".part")  # so that a folder that is there is a whole one
    part.mkdir(exist_ok=True)
    with zipfile.ZipFile(archive) as z:
        for m in z.infolist():
            if not m.is_dir():
                (part / Path(m.filename).name).write_bytes(z.read(m))
    if then:
        then(part)
    part.rename(to)


def osm():
    here = HOME / "build/saved/osm.json.gz"
    if here.exists() and "osm" not in sys.argv[2:]:
        with gzip.open(here) as a, open(RAW / "osm.json", "wb") as b:
            return shutil.copyfileobj(a, b)
    keys = "building|highway|natural|waterway|landuse|leisure|amenity|shop|railway|barrier|man_made|tourism|office|craft|historic|public_transport"
    q = f'[out:json][timeout:120];(nwr[~"^({keys})$"~"."]({SOUTH},{WEST},{NORTH},{EAST}););out body geom;'
    save("https://overpass-api.de/api/interpreter", RAW / "osm.json", urllib.parse.urlencode({"data": q}).encode(), tries=1)
    doc = json.load(open(RAW / "osm.json"))
    if len(doc["elements"]) < T.get("osm_least", 2000):
        (RAW / "osm.json").unlink()
        raise RuntimeError(f"OpenStreetMap returned only {len(doc['elements'])} elements")
    # Phone numbers, email and web addresses are not kept.
    for e in doc["elements"]:
        if "tags" in e:
            e["tags"] = {k: v for k, v in e["tags"].items() if not re.match(r"(contact|phone|email|website|fax)\b", k)}
    text = json.dumps(doc, separators=(",", ":"), ensure_ascii=False)
    (RAW / "osm.json").write_text(text)
    here.parent.mkdir(parents=True, exist_ok=True)
    with gzip.GzipFile(here, "wb", 9, mtime=0) as f:
        f.write(text.encode())


def dem():
    """The ground on a 10 ft grid. The server gives up on a large town in one go, so ask for squares and join them."""
    import rasterio
    from rasterio.transform import from_origin
    step, out, parts = 15000, np.zeros(((Y1 - Y0) // 10, (X1 - X0) // 10), "f4"), []
    for y in range(Y0, Y1, step):
        for x in range(X0, X1, step):
            x2, y2, to = min(x + step, X1), min(y + step, Y1), RAW / f"dem-{x}-{y}.tif"
            if not to.exists():
                q = dict(bbox=f"{x},{y},{x2},{y2}", bboxSR=2249, imageSR=2249, size=f"{(x2 - x) // 10},{(y2 - y) // 10}", format="tiff", pixelType="F32", interpolation="RSP_BilinearInterpolation", f="image")
                save("https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage?" + urllib.parse.urlencode(q), to)
            with rasterio.open(to) as s:
                assert s.bounds[:2] == (x, y) and s.res == (10, 10), (to, s.bounds, s.res)
                out[(Y1 - y2) // 10:(Y1 - y) // 10, (x - X0) // 10:(x2 - X0) // 10] = s.read(1)
            parts.append(to)
    with rasterio.open(RAW / "dem.part", "w", driver="GTiff", width=out.shape[1], height=out.shape[0], count=1, dtype="float32", crs="EPSG:2249", transform=from_origin(X0, Y1, 10, 10)) as s:
        s.write(out, 1)
    (RAW / "dem.part").rename(RAW / "dem.tif")
    for to in parts:
        to.unlink()


def canopy():
    import pyproj, rasterio
    from rasterio.transform import from_origin
    from rasterio.warp import Resampling, reproject
    from rasterio.windows import from_bounds
    cell = 3.0
    out = np.zeros((int((Y1 - Y0) / cell), int((X1 - X0) / cell)), "f4")
    xs, ys = pyproj.Transformer.from_crs(2249, 3857, always_xy=True).transform([X0, X1, X0, X1], [Y0, Y0, Y1, Y1])
    # The files are named by map tile. A town on an edge needs more than one.
    for tile in T["tree_tiles"]:
        with rasterio.open(f"/vsicurl/https://dataforgood-fb-data.s3.amazonaws.com/forests/v2/global/dinov3_global_chm_v2_ml3/chm/{tile}.tif") as s:
            b, part = s.bounds, np.zeros_like(out)
            win = from_bounds(max(min(xs) - 20, b.left), max(min(ys) - 20, b.bottom), min(max(xs) + 20, b.right), min(max(ys) + 20, b.top), s.transform).round_offsets().round_lengths()
            reproject(s.read(1, window=win).astype("f4"), part, src_transform=s.window_transform(win), src_crs=s.crs, dst_transform=from_origin(X0, Y1, cell, cell), dst_crs="EPSG:2249", resampling=Resampling.max)
            out = np.fmax(out, part)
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


def layer(url, where, fields, order="OBJECTID", **more):
    """Every feature of a map service layer, in EPSG:2249, with only the fields asked for."""
    out = []
    while True:
        q = dict(where=where, outFields=fields, outSR=2249, f="json", geometryPrecision=1, resultOffset=len(out), orderByFields=order, **more)
        for k in range(8):  # FEMA's server drops many calls
            try:
                with urllib.request.urlopen(urllib.request.Request(url + "/query?" + urllib.parse.urlencode(q), None, AGENT), timeout=90) as r:
                    doc = json.load(r)
                break
            except (OSError, ValueError) as e:
                err = e
                time.sleep(3)
        else:
            raise err
        if "features" not in doc:
            raise RuntimeError(f"{url}: {doc}")
        out += doc["features"]
        if not doc.get("exceededTransferLimit"):
            return out


def facts():
    """For the building cards. Owners and managers of open space are never asked for."""
    hosted, state = "https://services1.arcgis.com/hGdibHYSPO59RG1h/arcgis/rest/services/", "https://arcgisserver.digital.mass.gov/arcgisserver/rest/services/AGOL/"
    here = dict(geometry=f"{WEST},{SOUTH},{EAST},{NORTH}", geometryType="esriGeometryEnvelope", inSR=4326, spatialRel="esriSpatialRelIntersects")
    doc = dict(
        historic=layer(hosted + "MHC_Inventory_GDB/FeatureServer/0", f"MHCN LIKE '{T['mhc']}.%'", "MHCN,DEMOLISHED,TYPE,DESIGNATIO,HISTORIC_N,CONSTRUCTI,ARCHITECTU,MAKER,USE_TYPE"),
        districts=layer(hosted + "MHC_Inventory_GDB/FeatureServer/1", f"MHCN LIKE '{T['mhc']}.%' AND (DESIGNATIO LIKE '%NRDIS%' OR DESIGNATIO LIKE '%LHD%')", "MHCN,DESIGNATIO,HISTORIC_N"),
        precincts=layer(state + "WardsPrecincts2022/FeatureServer/0", f"TOWN_ID={TOWN}", "PRECINCT"),
        openspace=layer(state + "openspace/FeatureServer/0", f"TOWN_ID={TOWN} AND OWNER_TYPE<>'P' AND PUB_ACCESS IN ('Y','L')", "SITE_NAME,PUB_ACCESS"),
        flood=layer("https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28", "SFHA_TF='T' OR ZONE_SUBTY LIKE '0.2 PCT%'", "FLD_ZONE,ZONE_SUBTY,SFHA_TF", maxAllowableOffset=3, **here))
    (RAW / "facts.json").write_text(json.dumps(doc, separators=(",", ":")))
    print({k: len(v) for k, v in doc.items()})


def roads():
    """The State's road inventory, for the width of the pavement."""
    here = dict(geometry=f"{WEST},{SOUTH},{EAST},{NORTH}", geometryType="esriGeometryEnvelope", inSR=4326, spatialRel="esriSpatialRelIntersects")
    out = layer("https://gis.massdot.state.ma.us/arcgis/rest/services/Roads/RoadInventory/MapServer/0", "Surface_Wd > 0", "St_Name,Facility,Num_Lanes,Opp_Lanes,Surface_Wd,Shldr_Lt_W,Shldr_Rt_W,Shldr_UL_W,Med_Width,Lt_Sidewlk,Rt_Sidewlk,ROW_Width,Oneway,Operation", **here)
    (RAW / "roads.json").write_text(json.dumps(out, separators=(",", ":")))
    print("roads", len(out))


def trees():
    """The Town's list of public trees, from its TreeKeeper map. The map has no download, so this makes the two calls the
    page makes: choose every site inside a box, then read the table. Only place, species, trunk and height are kept.
    The way in was learned from github.com/greenmtnboy/tree_reporting."""
    url, chosen = f"https://{T['tree_keeper']}.treekeepersoftware.com/cffiles/", uuid.uuid4().hex[:9]

    def ask(call, doc):
        with urllib.request.urlopen(urllib.request.Request(url + call, json.dumps(doc).encode(), {**AGENT, "Content-Type": "application/json"}), timeout=120) as r:
            return json.load(r)
    a, b, c, d = WEST - 0.02, SOUTH - 0.01, EAST + 0.02, NORTH + 0.01
    box = json.dumps(dict(type="Polygon", coordinates=[[[a, b], [c, b], [c, d], [a, d], [a, b]]]))
    n = int(ask(f"search.cfc?method=selectByGeometry&uid={chosen}&geometryType=polygon", dict(geom=box, layersArray=["main_layer"]))["count"])
    rows = []
    while len(rows) < n:
        page = ask(f"grids.cfc?method=getTreeKeeperGridOptionsData&session_id={chosen}&layer_id=1&gridType=sites&limit=5000&offset={len(rows)}", dict(filters="[]", sorts="[]"))["data"]
        if not page:
            raise RuntimeError(f"trees: {len(rows)} of {n} came")
        rows += page
    keep = dict(id="SITE_ID", lon="LONGITUDE", lat="LATITUDE", species="SITE_ATTR1", trunk_in="SITE_ATTR7", height="SITE_ATTR8")
    (RAW / "trees.json").write_text(json.dumps([{k: r[v] for k, v in keep.items()} for r in rows], separators=(",", ":")))
    print("tree sites", n)


def town_streets():
    """The Town's outlines of its pavement, sidewalks and crosswalks, from its online map. Shapes only."""
    base, got = "https://services5.arcgis.com/HyKtfpTKzT5f04qT/arcgis/rest/services/", {}
    for name in ("SIDEWALKS", "Pavement__Curb_to_Curb", "CROSSWALKS"):
        rows = got[name] = []
        while True:
            ask = dict(where="1=1", outFields="OBJECTID", orderByFields="OBJECTID", outSR=2249, geometryPrecision=2, resultOffset=len(rows), resultRecordCount=200, f="json")
            with urllib.request.urlopen(urllib.request.Request(f"{base}{name}/FeatureServer/1/query?" + urllib.parse.urlencode(ask), headers=AGENT), timeout=180) as r:
                page = json.load(r)
            if "features" not in page:
                raise RuntimeError(f"{name}: {page}")
            rows += [f["geometry"]["rings"] for f in page["features"]]
            if not page.get("exceededTransferLimit"):
                break
        print(name, len(rows))
    (RAW / "town-streets.json").write_text(json.dumps(got, separators=(",", ":")))


def zoning():
    """The Town's zoning map. Its lots layer also holds owners and prices, so ask for the district and nothing else."""
    town = "https://services5.arcgis.com/HyKtfpTKzT5f04qT/arcgis/rest/services/OpenGov_Flags/FeatureServer/"
    doc = dict(lots=layer(town + "10", "zoning IS NOT NULL", "zoning"), housing=layer(town + "1", "1=1", "zone_type", order="FID"),
               center=layer(town + "5", "1=1", "FBC_Zone"), others=layer(town + "6", "1=1", "Overlay_Di"))
    (RAW / "zoning.json").write_text(json.dumps(doc, separators=(",", ":")))
    print({k: len(v) for k, v in doc.items()})


def historic_town():
    """The Town's local historic districts and its list of buildings under demolition delay. Another of its historic
    layers holds owners, and the list names homes after families, so ask only for place, address and whether removed."""
    town = "https://services5.arcgis.com/HyKtfpTKzT5f04qT/arcgis/rest/services/"
    doc = dict(districts=layer(town + "Historic_District_Zones/FeatureServer/11", "1=1", "DistrictName"),
               listed=layer(town + "Historic_Significant_Buildings_List/FeatureServer/0", "1=1", "StreetNum,StreetName,Demolished,Removed,LOC_ID"))
    (RAW / "historic-town.json").write_text(json.dumps(doc, separators=(",", ":")))
    print({k: len(v) for k, v in doc.items()})


# massgis has no one file: it keeps each of its three downloads by itself.
JOBS = {"massgis": (massgis, None), "osm": (osm, "osm.json"), "dem": (dem, "dem.tif"), "canopy": (canopy, "chm.npy"), "overture": (overture, "ov.parquet"), "mbta": (mbta, "mbta.zip"), "facts": (facts, "facts.json"), "roads": (roads, "roads.json"), "trees": (trees, "trees.json"), "town-streets": (town_streets, "town-streets.json"), "zoning": (zoning, "zoning.json"), "historic-town": (historic_town, "historic-town.json")}
# Not every town has these: a tree map of its own, or layers in its own online map.
for part in ("trees", "town-streets", "zoning", "historic-town"):
    if not (T.get("tree_keeper") if part == "trees" else own(part)):
        del JOBS[part]

if __name__ == "__main__":
    RAW.mkdir(parents=True, exist_ok=True)
    for name in sys.argv[2:] or JOBS:
        job, path = JOBS[name]
        if path and (RAW / path).exists():
            print(name, "kept")
            continue
        job()
        print(name, "saved", flush=True)
