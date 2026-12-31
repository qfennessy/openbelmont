"""Build data/ for the Belmont Walk from the files that fetch.py downloads (see SOURCES.md).

    python3 build/build_data.py raw data

Everything is written on one grid: Massachusetts State Plane Mainland, NAD83, US survey feet (EPSG 2249) less
ORIGIN, integers in tenths of a foot. The assessor's owner, sale and value fields are never read.
"""
import collections, csv, io, json, math, re, sys, zipfile
from pathlib import Path
import numpy as np, pyproj, rasterio, shapefile, shapely
from shapely.geometry import Polygon, MultiPolygon, LineString, Point, box
from shapely.ops import unary_union, polygonize
from scipy import ndimage as ndi

sys.path.insert(0, str(Path(__file__).parent))
from fetch import ASKED  # noqa: E402
from places import PLACES  # noqa: E402
from town_config import KIND, NAME, ORIGIN, TOWN as CFG  # noqa: E402
from signs import kind as sign_kind, personal  # noqa: E402

SRC, OUT = Path(sys.argv[1]), Path(sys.argv[2])
TILE = 1000
DATE = CFG["snapshot"]
TOWN = CFG["state_id"]
NOTICE = f"MassGIS and {KIND} of {NAME} records"
CREDIT = f"MassGIS (Bureau of Geographic Information), Commonwealth of Massachusetts, and the {KIND} of {NAME} Assessors"
to_sp = pyproj.Transformer.from_crs(4326, 2249, always_xy=True).transform
from_m = pyproj.Transformer.from_crs(26986, 2249, always_xy=True).transform  # MassGIS files are in metres
ox, oy = ORIGIN


def dump(rel, obj):
    p = OUT / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(obj, separators=(",", ":"), ensure_ascii=False, allow_nan=False))
    return dict(path="data/" + rel, bytes=p.stat().st_size)


def read(name, fields):
    """(record, geometry) of a MassGIS shapefile. Only the fields asked for are read."""
    with shapefile.Reader(str(SRC / name), encoding="latin1") as r:
        for s in r.iterShapeRecords(fields=fields):
            yield s.record.as_dict(), shape(s.shape)


def table(name, fields):
    with open(SRC / f"{name}.dbf", "rb") as f, shapefile.Reader(dbf=f, encoding="latin1") as r:
        for x in r.iterRecords(fields=fields):
            yield x.as_dict()


def shape(s):
    """A shapefile polygon as a valid shapely geometry on the local grid (even-odd)."""
    if not s.points:
        return None
    x, y = from_m(*np.asarray(s.points, float)[:, :2].T)
    a, at, acc = np.column_stack([np.asarray(x) - ox, np.asarray(y) - oy]), list(s.parts) + [len(s.points)], None
    for r in sorted((a[i:j] for i, j in zip(at, at[1:]) if j - i >= 4), key=lambda r: -abs(_area(r))):
        p = Polygon(r)
        p = p if p.is_valid else p.buffer(0)
        if p.is_empty:
            continue
        acc = p if acc is None else acc.symmetric_difference(p) if acc.intersects(p) else acc.union(p)
    return acc


def _area(a):
    x, y = a[:, 0], a[:, 1]
    return float(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1))) / 2


def polys(g):
    if g is None or g.is_empty:
        return []
    if g.geom_type == "Polygon":
        return [g]
    return [p for h in getattr(g, "geoms", []) for p in polys(h)]


def flat(coords):
    a = np.rint(np.asarray(coords)[:, :2] * 10).astype(int)
    keep = np.ones(len(a), bool)
    keep[1:] = (np.diff(a, axis=0) != 0).any(1)
    return a[keep].ravel().tolist()


def rings(p, tol=0.15):
    """[outer, ...holes] of one polygon in tenths."""
    q = p.simplify(tol)
    q = q if q.geom_type == "Polygon" and q.is_valid and not q.is_empty else p
    return [r for r in ([flat(q.exterior.coords)] + [flat(i.coords) for i in q.interiors if Polygon(i).area > 4]) if len(r) >= 8]


def feature(p, props, k, tol=0.15):
    return dict(id=k, p=props, g=rings(p, tol))


# ---------- OpenStreetMap ----------
OSM = json.load(open(SRC / "osm.json"))
EL = list({(e["type"], e["id"]): e for e in OSM["elements"]}.values())
STAMP = OSM["osm3s"]["timestamp_osm_base"]


def sp(pts):
    x, y = to_sp([p["lon"] for p in pts], [p["lat"] for p in pts])
    return np.column_stack([np.asarray(x) - ox, np.asarray(y) - oy])


def osm_area(e):
    if e["type"] == "way":
        g = e.get("geometry") or []
        if len(g) < 4 or e["nodes"][0] != e["nodes"][-1]:
            return None
        return Polygon(sp(g)).buffer(0)
    if e["type"] == "relation":
        o, i = [], []
        for m in e["members"]:
            if m.get("geometry") and len([p for p in m["geometry"] if p]) > 1:
                (i if m.get("role") == "inner" else o).append(LineString(sp([p for p in m["geometry"] if p])))
        if not o:
            return None
        a = unary_union(list(polygonize(unary_union(o))))
        return a.difference(unary_union(list(polygonize(unary_union(i))))) if i else a
    return None


def tags(e):
    return e.get("tags", {})


# ---------- the walk area: the town ----------
CITY = next(g for a, g in read("towns/TOWNSSURVEY_POLYM", ["TOWN_ID"]) if a["TOWN_ID"] == TOWN)
AREA = CITY
NEAR = AREA.buffer(500)
shapely.prepare(AREA); shapely.prepare(NEAR)
print("town bounds", [round(v) for v in CITY.bounds], "sq mi", round(CITY.area / 27878400, 2))

# ---------- terrain ----------
with rasterio.open(SRC / "dem.tif") as ds:
    dem = ds.read(1).astype(float) * 3937 / 1200
    t0 = ds.transform
dem = ndi.uniform_filter(dem, 3)
STEP = 50


def sample(img, tr, x, y):
    c, r = (np.asarray(x) + ox - tr.c) / tr.a - 0.5, (np.asarray(y) + oy - tr.f) / tr.e - 0.5
    return ndi.map_coordinates(img, [r, c], order=1, mode="nearest")


west, south, east, north = (STEP * round((v + d) / STEP) for v, d in zip(CITY.bounds, (-900, -900, 900, 900)))
xs, ys = np.arange(west, east + 1, STEP), np.arange(north, south - 1, -STEP)
gx, gy = np.meshgrid(xs, ys)
Z = sample(dem, t0, gx, gy)
# River gorges and road cuts are left as measured; only the 30 ft mean of the posts is taken.
dump("layers/terrain.json", dict(crs="EPSG:2249", vertical_datum="NAVD88", grid=dict(west=west, north=north, step=STEP, cols=len(xs), rows=len(ys)),
     min_ft=round(float(Z.min()), 1), max_ft=round(float(Z.max()), 1), value_unit="tenths of a foot", values=np.rint(Z * 10).astype(int).tolist(),
     source="USGS 3D Elevation Program bare earth DEM, public domain"))
ground = lambda x, y: sample(dem, t0, x, y)  # noqa: E731

# ---------- structures: MassGIS outlines, with names and storeys from OpenStreetMap ----------
B = []   # dict(poly, id, name, height, address)
for a, g in read(f"structures/structures_poly_{TOWN}", ["STRUCT_ID", "SOURCEDATE"]):
    g = MultiPolygon([p for p in polys(g) if p.area > 30])
    if not g.is_empty and AREA.contains(g.representative_point()):
        B.append(dict(g=g, id=f"MassGIS STRUCT_ID {a['STRUCT_ID']}", kind="MassGIS building outline, " + (f"from a picture of {day[:4]}" if (day := str(a['SOURCEDATE']))[:1] in ("1", "2") else "with no date for its picture"), h=None, hs=None, name="", addr="", tags={}))
st = shapely.STRtree([b["g"] for b in B])
n_state = len(B)
# Buildings put up in place of an old one since the State's pictures. Their outline comes from OpenStreetMap, by way number:
# the year they opened, the year of the edit that drew them, and where the opening year is stated (town.json).
REBUILT = {int(k): v for k, v in CFG.get("rebuilt", {}).items()}
rebuilt = {}
for e in EL:
    t = tags(e)
    if "building" not in t or e["type"] == "node" or t["building"] == "no":
        continue
    g = osm_area(e)
    if g is None or g.is_empty or g.area < 100:
        continue
    hit = [(B[i]["g"].intersection(g).area, i) for i in st.query(g, "intersects")]
    if not hit:
        continue
    inter, best = max(hit)
    b = B[best]
    if inter < 0.4 * g.area or inter < b.get("best", 0):
        continue
    b["best"], b["tags"], b["name"] = inter, t, t.get("name") or b["name"]
    b["addr"] = " ".join(filter(None, [t.get("addr:housenumber"), t.get("addr:street")])) or b["addr"]
    if e["type"] == "way" and e["id"] in REBUILT:
        opened, drawn, source = REBUILT[e["id"]]
        b["g"], b["id"], b["kind"] = MultiPolygon(polys(g)), f"OpenStreetMap way {e['id']}", f"OpenStreetMap building outline, drawn in {drawn}"
        rebuilt[int(best) + 1] = [opened, source]
        continue
    if inter > 0.6 * b["g"].area:
        if lv := re.match(r"[\d.]+", t.get("building:levels", "")):
            b["levels"] = float(lv.group())
        if (ht := re.fullmatch(r"([\d.]+)( ?m)?", t.get("height", ""))) and float(ht.group(1)) > 2:
            b["h"], b["hs"] = float(ht.group(1)) * 3.28084, "OpenStreetMap height"
assert len(rebuilt) == len(REBUILT), "a rebuilt building was not found"
print("structures", n_state, "with an OpenStreetMap match", sum(1 for b in B if b["tags"]))

# Overture gives most heights. Many are read from aerial pictures by a computer, so treat them as estimates.
import pyarrow.parquet as pq  # noqa: E402
T = [r for r in pq.read_table(SRC / "ov.parquet", columns=["height", "num_floors", "geometry"]).to_pylist() if r["height"]]
gs = shapely.transform(shapely.from_wkb([r["geometry"] for r in T]), lambda a: np.column_stack(to_sp(a[:, 0], a[:, 1])) - ORIGIN)
ot = shapely.STRtree(gs)
for i, b in enumerate(B):
    if b["h"] or i + 1 in rebuilt:  # an estimate there is of the old building
        continue
    hit = [(gs[i].intersection(b["g"]).area, i) for i in ot.query(b["g"], "intersects")]
    if hit and max(hit)[0] > 0.4 * b["g"].area:
        b["h"], b["hs"] = T[max(hit)[1]]["height"] * 3.28084, "Overture Maps height"
print("heights:", collections.Counter(b["hs"] for b in B))

# ---------- parcels and the assessor ----------


def assessed(kind):
    """A file of the parcel download, whatever years are in its name."""
    found = sorted((SRC / "parcels").glob(f"M{TOWN:03d}{kind}_*.dbf"))
    assert len(found) == 1, (kind, found)
    return "parcels/" + found[0].stem


P = {}
for a, g in read(assessed("TaxPar"), ["LOC_ID", "POLY_TYPE"]):
    if a["POLY_TYPE"] == "FEE" and g is not None and not g.is_empty:
        P[a["LOC_ID"]] = P[a["LOC_ID"]].union(g) if a["LOC_ID"] in P else g
USE = {a["USE_CODE"]: a["USE_DESC"] for a in table(assessed("UC_LUT"), ["USE_CODE", "USE_DESC"])}
rows = collections.defaultdict(list)
# ASKED, from fetch.py, lists the only assessor fields that are read, and kept: never owners, sales or values.
for a in table(assessed("Assess"), ASKED):
    rows[a["LOC_ID"]].append(a)
FRONTS = ("house", "threedecker", "apartment", "shop", "office", "industrial", "civic", "outbuilding", "other")


def klass(use, style):
    """How the walk draws a parcel's main building, from the state use code. Illustration, not a record."""
    if use[:1] == "0":
        return "shop"  # mixed use: in Belmont mostly flats over a shop
    if use[:3] == "105" or style == "Three Family":
        return "threedecker"
    if use[:3] in ("111", "112", "121", "125"):
        return "apartment"
    if use[:1] == "1":
        return "house"
    if use[:3] in ("322", "323", "324", "325", "326", "341"):
        return "shop"
    if use[:2] == "34":
        return "office"
    if use[:1] == "4" or use[:2] in ("31", "33"):
        return "industrial"
    if use[:1] == "9" or use[:2] in ("30", "35", "36", "37", "38"):
        return "civic"
    return "other"


def num(v):
    m = re.match(r"\s*([\d.]+)", str(v or ""))
    return float(m.group(1)) if m else 0


def assessor(k):
    rs = rows.get(k)
    if not rs:
        return None
    a = max(rs, key=lambda r: (num(r["YEAR_BUILT"]) > 0, num(r["STORIES"])))
    uses = collections.Counter(r["USE_CODE"] or "" for r in rs)
    use, st, yr = uses.most_common(1)[0][0], num(a["STORIES"]), min((int(num(r["YEAR_BUILT"])) for r in rs if num(r["YEAR_BUILT"]) > 1600), default=0)
    return dict(code=use, use=USE.get(use, ""), style=(a["STYLE"] or "").strip(), wall="", roof="", st=st if st < 30 else 0, yr=yr if yr < 2027 else 0,
                addr=(rs[0]["SITE_ADDR"] or "").strip(), units=len(rs) if len(rs) > 1 else int(a["UNITS"] or 1))


A = {k: assessor(k) for k in P}
pk = list(P)
pt = shapely.STRtree([P[k] for k in pk])
owner, big = [], {}
for i, b in enumerate(B):
    best, ba = None, 0
    for j in pt.query(b["g"], "intersects"):
        a = P[pk[j]].intersection(b["g"]).area
        if a > ba:
            best, ba = pk[j], a
    owner.append((best, ba))
    if best and (best not in big or ba > big[best][0]):
        big[best] = (ba, i)
styles, uses, prow, struct, pidx = [], [], [], [], {}


def idx(t, v):
    if v not in t:
        t.append(v)
    return t.index(v)


def titled(s):
    return " ".join(w if re.match(r"\d", w) or w in ("NE", "NW", "SE", "SW") else w.capitalize() for w in s.split())


for i, b in enumerate(B):
    k, ba = owner[i]
    a, t = A.get(k) if k else None, b["tags"]
    if a is None or a["code"][:1] == "9" and big[k][1] != i:
        # No assessor card, or one of several buildings of a school or church: a row of its own.
        o = t.get("building", "")
        cls = "outbuilding" if b["g"].area < 500 else "civic" if a or o in ("school", "church", "public", "civic", "hospital", "government", "university", "college") else "industrial" if o in ("industrial", "warehouse") else "other"
        prow.append([k or "", a["code"] if a else "", idx(styles, "Church" if o == "church" else ""), b.get("levels", 0), 0, 0, FRONTS.index(cls), idx(uses, a["use"] if a else ""), titled(b["addr"]), "", "", b["name"]])
        struct.append([i + 1, len(prow) - 1, 1, round(100 * ba / b["g"].area)])
        continue
    st = b["levels"] if not b["h"] and b.get("levels") else a["st"]
    k0 = (k, b["name"], st)
    if k0 not in pidx:
        pidx[k0] = len(prow)
        prow.append([k, a["code"], idx(styles, "Church" if t.get("building") == "church" else a["style"]), st, a["yr"], a["units"], FRONTS.index(klass(a["code"], a["style"])), idx(uses, a["use"]), titled(a["addr"] or b["addr"]), "", "", b["name"]])
    main = big[k][1] == i or (a["units"] > 3 and b["g"].area > 700)  # each building of a row of flats stands for itself
    struct.append([i + 1, pidx[k0], int(main), round(100 * ba / b["g"].area)])
dump("walk/fronts.json", dict(snapshot=DATE, fronts=FRONTS, styles=styles, uses=uses,
     parcel_fields=["parcel", "state_code", "style", "stories", "year_built", "units", "front", "use", "address", "walls", "roof", "name"], parcels=prow,
     structure_fields=["row", "parcel", "main", "share"], structures=struct, rebuilt=rebuilt))
print("classes", collections.Counter(FRONTS[prow[s[1]][6]] for s in struct))
HS = ["", "OpenStreetMap height", "Overture Maps height"]
dump("walk/heights.json", dict(basis="OpenStreetMap, else Overture Maps. Many are estimates.", sources=HS, rows=[[i + 1, round(b["h"], 1), HS.index(b["hs"])] for i, b in enumerate(B) if b["h"]]))
dump("walk/levels.json", dict(sources=[], rows=[]))  # roof_levels.py measures the roofs

# ---------- walk tiles, 4 by 4 to a file ----------
tiles = collections.defaultdict(lambda: dict(b=[], p=[]))
sky = []
for i, b in enumerate(B):
    c = b["g"].centroid
    ti, tj = math.floor(c.x / TILE), math.floor(c.y / TILE)
    rr = [rings(p) for p in b["g"].geoms]
    rr = [r for r in rr if r]
    if not rr:
        continue
    tiles[ti, tj]["b"].append([i + 1, b["id"], "", b["hs"] or "", b["kind"], rr])
    if b["g"].area >= 450:
        m = np.asarray(b["g"].minimum_rotated_rectangle.exterior.coords)
        e1, e2 = m[1] - m[0], m[2] - m[1]
        l1, l2 = np.hypot(*e1), np.hypot(*e2)
        e, l, w = (e1, l1, l2) if l1 >= l2 else (e2, l2, l1)
        q = m[:4].mean(0)
        sky.append([i + 1, ti, tj, round(q[0]), round(q[1]), round(l / 2, 1), round(w / 2, 1), round(math.degrees(math.atan2(e[1], e[0]))) % 180])
for k, g in P.items():
    if not A[k]:
        ad = ""
    else:
        ad = titled(A[k]["addr"])
    x0, y0, x1, y1 = g.bounds
    for a in range(math.floor(x0 / TILE), math.floor(x1 / TILE) + 1):
        for d in range(math.floor(y0 / TILE), math.floor(y1 / TILE) + 1):
            part = g.intersection(box(a * TILE, d * TILE, (a + 1) * TILE, (d + 1) * TILE))
            rr = [rings(p, 0.3) for p in polys(part) if p.area > 1]
            rr = [r for r in rr if r]
            if rr:
                tiles[a, d]["p"].append([k, ad, "FEE", rr])
for a in range(math.floor(AREA.bounds[0] / TILE), math.floor(AREA.bounds[2] / TILE) + 1):
    for d in range(math.floor(AREA.bounds[1] / TILE), math.floor(AREA.bounds[3] / TILE) + 1):
        if AREA.intersects(box(a * TILE, d * TILE, (a + 1) * TILE, (d + 1) * TILE)):
            tiles[a, d]
packs, entries = collections.defaultdict(dict), []
for (a, d), t in sorted(tiles.items()):
    name = f"tiles/{a // 4}_{d // 4}.json"
    packs[name][f"{a}_{d}"] = dict(tile=[a, d], b=t["b"], p=t["p"])
    entries.append(dict(tile=[a, d], file=name))
for name, v in packs.items():
    dump("walk/" + name, v)
dump("walk/skyline.json", dict(rows=sky))
dump("walk/parcel-ground.json", dict(paved=[]))

# ---------- town surfaces: Belmont publishes none with stated terms, so these come from OpenStreetMap ----------
def layer(name, feats, label, kind="polygon"):
    refs.append(dict(dump(f"city/{name}.json", dict(layer=name, label=label, kind=kind, features=feats)), key=name, count=len(feats), label=label, kind=kind))


def osm_fill(test, ty):
    out = []
    for e in EL:
        if e["type"] != "node" and test(tags(e)):
            g = osm_area(e)
            for p in polys(g.intersection(NEAR) if g is not None else None):
                if p.area > 40:
                    out.append(feature(p, dict(Type=ty), len(out) + 1))
    return out


refs = []
layer("parking", osm_fill(lambda t: t.get("amenity") == "parking" and t.get("parking", "surface") == "surface", "PARKING"), "Parking lots")
layer("cemeteries", osm_fill(lambda t: t.get("landuse") == "cemetery" or t.get("amenity") == "grave_yard", "CEMETERY"), "Cemeteries")
for n in ("sidewalks", "walkways", "driveways", "parks-rec", "ponds", "bridges", "asphalt-paint", "open-space", "recreation", "mystic-river", "streams", "trails"):
    layer(n, [], n)

# ---------- OpenStreetMap layers ----------
STREETS = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"}
ROADISH = STREETS | {"service", "track", "construction", "road", "busway", "raceway", "proposed"}
KEEP = {"name", "ref", "highway", "oneway", "lanes", "surface", "width", "bridge", "tunnel", "layer", "service", "leisure", "sport", "landuse", "natural", "water", "waterway", "footway", "crossing", "area"}


def keep(t):
    return {k: v for k, v in t.items() if k in KEEP or k.startswith(("sidewalk", "cycleway", "crossing", "lanes:", "turn:lanes"))}


L = collections.defaultdict(list)
for e in EL:
    t = tags(e)
    hw = t.get("highway")
    fid = f"{e['type']}/{e['id']}"
    if e["type"] == "node":
        key = "crossings" if hw == "crossing" else "signals" if hw == "traffic_signals" else None
        if key:
            q = sp([e])[0]
            if NEAR.contains(Point(q)):
                L[key].append(dict(id=fid, tags=keep(t), kind="point", g=[round(q[0] * 10), round(q[1] * 10)]))
        continue
    if e["type"] == "way" and hw and e.get("geometry"):
        a = sp(e["geometry"])
        l = LineString(a)
        if not NEAR.intersects(l) or hw in ("corridor", "elevator", "bus_stop", "rest_area"):
            continue
        # Concord Avenue and its two sidewalks run under the railway in the open, so they are drawn (build/bridges.py).
        if (t.get("tunnel") in ("yes", "building_passage") and e["id"] not in (39806975, 817256033, 1371924583)) or t.get("indoor") == "yes":
            continue
        if not NEAR.contains(l):
            c = l.intersection(NEAR)
            ls = [np.asarray(x.coords) for x in getattr(c, "geoms", [c]) if x.geom_type == "LineString"]
        else:
            ls = [a]
        fw, kt = t.get("footway"), keep(t)
        if fw == "crossing":
            key = "crossings"
        elif fw == "sidewalk":
            key = "sidewalks"
        elif hw in ROADISH or (hw == "pedestrian" and t.get("name") and t.get("area") != "yes"):
            key = "streets"
            if "width" in kt and not re.fullmatch(r"[\d.]+", kt["width"]):
                kt.pop("width")
        elif t.get("area") == "yes":
            g = osm_area(e)
            if g is not None and g.area > 40:
                for p in polys(g):
                    L["plazas"].append(dict(id=fid, tags=dict(kt, surface=t.get("surface", "concrete"), leisure="plaza"), kind="area", g=rings(p)))
            continue
        else:
            key = "paths"
        g = [flat(x) for x in ls if len(x) > 1]
        g = [x for x in g if len(x) >= 4]
        if g:
            L[key].append(dict(id=fid, tags=kt, kind="line", g=g))
        continue
    lei, nat, ww = t.get("leisure"), t.get("natural"), t.get("waterway")
    key = "pools" if lei == "swimming_pool" and t.get("location") != "indoor" else "parks" if lei in ("park", "playground", "pitch", "garden", "nature_reserve") else "sand" if nat == "sand" else "water" if nat == "water" else None
    if key:
        g = osm_area(e)
        if g is not None and not g.is_empty:
            g = g.intersection(NEAR)
            for p in polys(g):
                if p.area > 50:
                    L[key].append(dict(id=fid, tags=keep(t), kind="area", g=rings(p, 0.4)))
    elif ww in ("river", "stream") and e.get("geometry") and not t.get("tunnel"):
        l = LineString(sp(e["geometry"]))
        if NEAR.intersects(l):
            L["water"].append(dict(id=fid, tags=keep(t), kind="line", g=[flat(l.coords)]))
L["parks"] += L.pop("plazas", [])
L["boundary"] = [dict(id="city", tags=dict(name=NAME), kind="area", g=[r for p in polys(CITY) for r in rings(p, 1)])]
orefs = []
for key, label in dict(streets="Streets", sidewalks="Mapped sidewalks", paths="Paths", crossings="Crossings", signals="Traffic signals", parks="Parks and plazas", water="Water", pools="Pools", sand="Sand", boundary="Town boundary").items():
    orefs.append(dict(dump(f"osm/{key}.json", dict(features=L[key])), key=key, count=len(L[key]), label=label))
print("osm", {k: len(v) for k, v in L.items()})

# ---------- business names for sign boards (business names only, never a person's) ----------
signs = []
for e in EL:
    t = tags(e)
    n, kd = " ".join(t.get("name", "").split()), sign_kind(t)
    if not n or not kd or personal(n, kd):
        continue
    q = sp([e])[0] if e["type"] == "node" else None
    if q is None:
        g = osm_area(e)
        if g is None or g.is_empty:
            continue
        r = g.representative_point()
        q = (r.x, r.y)
    if AREA.contains(Point(q)):
        signs.append([round(q[0] * 10), round(q[1] * 10), n, kd, f"{e['type']}/{e['id']}"])
dump("walk/signs.json", dict(signs=signs))

# ---------- addresses ----------
seen, ad = set(), []
for k, g in P.items():
    c = g.representative_point()
    for a in rows.get(k, []):
        n, s = str(a["ADDR_NUM"] or "").strip(), (a["FULL_STR"] or "").strip()
        if re.match(r"[1-9]", n) and s and (n, s) not in seen:
            seen.add((n, s))
            ad.append([f"{n} {titled(s)}", round(c.x * 10), round(c.y * 10), k])
ad.sort(key=lambda a: (a[0].split(" ", 1)[1], num(a[0])))
dump("walk/addresses.json", dict(addresses=ad))

# ---------- MBTA buses and the commuter rail ----------
Z = zipfile.ZipFile(SRC / "mbta.zip")


def feed(name):
    return csv.DictReader(io.TextIOWrapper(Z.open(name), "utf-8-sig"))


SPAN = NEAR.buffer(1500)
stops, near_stops = {}, set()
for s in feed("stops.txt"):
    if s["stop_lat"]:
        x, y = to_sp(float(s["stop_lon"]), float(s["stop_lat"]))
        stops[s["stop_id"]] = (s["stop_name"], x - ox, y - oy, s["parent_station"])
        if AREA.buffer(60).contains(Point(x - ox, y - oy)):
            near_stops.add(s["stop_id"])
# Buses, and each commuter rail line that stops in town.
routes = {r["route_id"]: r for r in feed("routes.txt") if r["route_type"] in ("2", "3") and not r["route_id"].startswith("Shuttle")}
pats = {p["representative_trip_id"]: p for p in feed("route_patterns.txt") if p["route_id"] in routes and p["route_pattern_typicality"] == "1"}
trips = {t["trip_id"]: t for t in feed("trips.txt") if t["trip_id"] in pats}
calls = collections.defaultdict(list)
for s in feed("stop_times.txt"):
    if s["trip_id"] in trips and s["stop_id"] in near_stops:
        calls[s["trip_id"]].append(s["stop_id"])
want = {trips[t]["shape_id"] for t in calls}
pts = collections.defaultdict(list)
for s in feed("shapes.txt"):
    if s["shape_id"] in want:
        pts[s["shape_id"]].append((int(s["shape_pt_sequence"]), float(s["shape_pt_lon"]), float(s["shape_pt_lat"])))


def path(t):
    q = sorted(pts[trips[t]["shape_id"]])
    x, y = to_sp([p[1] for p in q], [p[2] for p in q])
    c = LineString(np.column_stack([np.asarray(x) - ox, np.asarray(y) - oy])).intersection(SPAN)
    c = max(getattr(c, "geoms", [c]), key=lambda g: g.length)
    return np.round(np.asarray(c.simplify(0.7).coords), 1).tolist()


bus, bstops, rail, stations = {}, {}, [], {}
for t, called in calls.items():
    p, r = pats[t], routes[pats[t]["route_id"]]
    if r["route_type"] != "3":
        rail.append(dict(id=p["route_pattern_id"], route=r["route_id"], direction=int(p["direction_id"]), line=path(t)))
        for s in called:
            stations.setdefault(stops[s][0], dict(id=stops[s][3] or s, name=stops[s][0], point=[round(stops[s][1], 1), round(stops[s][2], 1)], routes=[r["route_id"]]))
        continue
    n = r["route_short_name"] or r["route_id"]
    bus.setdefault(n, dict(id=n, name=n, long_name=r["route_long_name"], color="#" + r["route_color"], patterns=[]))["patterns"].append(
        dict(id=p["route_pattern_id"], direction=int(p["direction_id"]), toward=trips[t]["trip_headsign"], typicality="typical", line=path(t), stops=[]))
    for s in called:
        q = bstops.setdefault(s, dict(id=s, name=stops[s][0], point=[round(stops[s][1], 1), round(stops[s][2], 1)], routes=[]))
        if n not in q["routes"]:
            q["routes"].append(n)
info = next(feed("feed_info.txt"))
lines = [dict(id=k, name=routes[k]["route_long_name"], color="#" + routes[k]["route_color"], type=2) for k in sorted({r["route"] for r in rail})]
dump("layers/service-shapes.json", dict(feed=info["feed_version"], routes=lines, stations=list(stations.values()), shapes=rail))
dump("layers/bus-routes.json", dict(feed=info["feed_version"], routes=[bus[k] for k in sorted(bus, key=lambda k: (len(k), k))], stops=list(bstops.values())))
print("rail", len(rail), sorted(stations), "bus", sorted(bus), "stops", len(bstops))

# ---------- tree crowns ----------
chm = np.load(SRC / "chm.npy").astype("f4") * 3.28084      # 3 ft cells, metres above ground
X0, Y1, C = CFG["ground_box"][0] - ox, CFG["ground_box"][3] - oy, 3.0
# The satellite tree map lies off the ground, by a different amount in each place (town.json, tree_shift: feet to move it east
# and south). In Belmont it was 30 ft too far west and 6 ft too far north. Moved back, 91% of the laser survey's tree points of
# 2021 fall under its trees. As it came, 60% did.
east_ft, south_ft = CFG.get("tree_shift", (0, 0))
chm = np.roll(chm, (round(south_ft / C), round(east_ft / C)), axis=(0, 1))
H, W = chm.shape
from rasterio.features import rasterize  # noqa: E402
from rasterio.transform import from_origin  # noqa: E402
tr = from_origin(X0, Y1, C, C)
ras_of = lambda gs: rasterize(((g, 1) for g in gs), (H, W), transform=tr, dtype="uint8").astype(bool)  # noqa: E731
bld = ras_of([b["g"] for b in B])
hard = ras_of([LineString(np.asarray(g).reshape(-1, 2) / 10).buffer(9 if f["tags"].get("highway") == "service" else 14) for f in L["streets"] for g in f["g"]]
              + [Polygon(np.asarray(f["g"][0]).reshape(-1, 2) / 10) for f in json.load(open(OUT / "city/parking.json"))["features"]])
clear = ndi.distance_transform_edt(~bld).astype("f4") * C
inarea = ras_of([AREA.buffer(150)])
chm[clear < 4] = 0
s = ndi.gaussian_filter(chm, 1.1)
top = np.zeros_like(bld)
for r, lo, hi in ((2, 13, 26), (3, 26, 46), (4, 46, 66), (5, 66, 999)):
    band = (s >= lo) & (s < hi)
    top |= band & (s >= ndi.maximum_filter(s, 2 * r + 1))
top &= inarea
ti, tj = np.nonzero(top)
order = np.argsort(-s[ti, tj], kind="stable")
taken, out = np.zeros_like(bld), []
moved = dropped = 0
for i, j in zip(ti[order].tolist(), tj[order].tolist()):
    if taken[max(0, i - 2):i + 3, max(0, j - 2):j + 3].any():
        continue
    taken[i, j] = True
    h, rad = float(s[i, j]) * 1.06, 0.0
    for di, dj in ((0, 1), (1, 1), (1, 0), (1, -1), (0, -1), (-1, -1), (-1, 0), (-1, 1)):
        last, d = s[i, j], 0
        for q in range(1, 11):
            a, b = i + di * q, j + dj * q
            if not (0 <= a < H and 0 <= b < W) or s[a, b] < 0.5 * h or s[a, b] > last + 1.2:
                break
            last, d = min(last, s[a, b]), q
        rad += d * C * math.hypot(di, dj) + C / 2
    w = 2 * rad / 8
    if hard[i, j]:
        # The satellite canopy hangs over the street: the trunk stands beside it.
        w0 = hard[max(0, i - 5):i + 6, max(0, j - 5):j + 6]
        fi, fj = np.nonzero(~w0 & ~bld[max(0, i - 5):i + 6, max(0, j - 5):j + 6])
        if not len(fi):
            dropped += 1
            continue
        fi, fj = fi + max(0, i - 5), fj + max(0, j - 5)
        q = np.argmin((fi - i) ** 2 + (fj - j) ** 2)
        i, j = int(fi[q]), int(fj[q])
        moved += 1
    x, y = X0 + (j + 0.5) * C, Y1 - (i + 0.5) * C
    out.append([round(x * 10), round(y * 10), round(h * 10), round(max(8, min(w, 60)) * 10), 0, round(min(60, float(clear[i, j])) * 10)])
out.sort()

# Trees mapped one by one in OpenStreetMap. Each takes the height and width of the nearest free crown within 20 ft.
mapped, names = [], []
for e in EL:
    t = tags(e)
    if e["type"] != "node" or t.get("natural") != "tree":
        continue
    x, y = to_sp(e["lon"], e["lat"])
    x, y = x - ox, y - oy
    if not AREA.contains(Point(x, y)):
        continue
    name = t.get("name") or t.get("species") or t.get("genus") or {"broadleaved": "Broadleaved tree", "needleleaved": "Needleleaved tree"}.get(t.get("leaf_type"), "")
    if name and name not in names:
        names.append(name)
    mapped.append([e["id"], round(x * 10), round(y * 10), names.index(name) if name else None, 0])
crowns = shapely.STRtree([Point(r[0] / 10, r[1] / 10) for r in out])
pairs = []
for m, t in enumerate(mapped):
    p = Point(t[1] / 10, t[2] / 10)
    pairs += [(p.distance(crowns.geometries[i]), m, int(i)) for i in crowns.query(p, "dwithin", distance=20)]
used_t, used_c = set(), set()
for _, m, i in sorted(pairs):
    if m not in used_t and i not in used_c:
        used_t.add(m)
        used_c.add(i)
        out[i][4] = mapped[m][0]
print("mapped trees", len(mapped), "with a crown", len(used_t))
dump("walk/canopy.json", dict(rows=out, city_clear=[], source="Meta and World Resources Institute, Canopy Height Maps v2 (CC BY 4.0). The pictures are some years old, so some trees are gone and some are missing."))
dump("city/trees.json", dict(source="OpenStreetMap natural=tree (ODbL)", fields=["OBJECTID", "east", "north", "Common_Name", "Diameter_at_Breast_Height"], strings=names, trees=mapped))
print("tree crowns", len(out), "moved off paving", moved, "dropped", dropped)

# ---------- places and the manifest ----------
pl = []
for key, name, lon, lat, *_ in PLACES:
    x, y = to_sp(lon, lat)
    pl.append(dict(key=key, name=name, point=[round((x - ox) * 10), round((y - oy) * 10)]))
(OUT / "walk").mkdir(exist_ok=True)
(OUT / "walk/manifest.json").write_text(json.dumps(dict(
    schema=1, title=f"{NAME} Walk", snapshot=DATE, crs="EPSG:2249", origin=ORIGIN, unit="0.1 US survey foot", tile_ft=TILE,
    counts=dict(buildings=len(B), parcels=len(P), tiles=len(entries), trees=len(out)), start=dict(place=CFG["start"]["place"], heading_deg=CFG["start"]["heading"], eye_ft=5.5), places=pl,
    osm=dict(attribution="© OpenStreetMap contributors", license="ODbL 1.0", extract_timestamp=STAMP, copyright_url="https://www.openstreetmap.org/copyright", layers=orefs),
    city=dict(notice=NOTICE, credit=CREDIT, heights=dict(path="data/walk/heights.json", levels="data/walk/levels.json", basis="USGS lidar, else OpenStreetMap or Overture Maps"), trees=dict(path="data/city/trees.json"), layers=refs),
    layers=[dict(key="terrain", path="data/layers/terrain.json"), dict(key="service-shapes", path="data/layers/service-shapes.json"), dict(key="bus-routes", path="data/layers/bus-routes.json")],
    tiles=entries), indent=1, ensure_ascii=False))

