"""The layers a visitor can lay over the town map: python3 build/map_layers.py <raw> data [name ...]

Run it last. It reads what fetch.py saved and what the other steps wrote, and writes data/maplayers/<name>.json, two pictures,
the air photo's squares, and index.json, which holds every word, color, source and licence the map shows. The viewer
(belmont/walk/src/maplayers.mjs), the credits, the landing page and the list of published data all read that index, so a new
layer needs only a function here and a row in SOURCES.md. Everything drawn is a record.

Taken from Open Charlottesville's file of the same name. A layer file holds {rows}, and each row starts with the number of its
line in the key:
  areas:     [key, [ring, ...], fact ...]   a ring is [x, y, dx, dy, ...] in whole feet from the walk's origin
  lines:     [key, [line, ...], fact ...]
  dots:      [key, x, y, fact ...]          "dot" is their size on the screen, or one size for each line of the key
  buildings: [key, row, fact ...]           the building of that row, whose outline the town map already has
A fact fills the {0}, {1} ... of the layer's "say" text. Never read an owner, a price or a contact here.
"""
import collections, json, sys
from pathlib import Path
import numpy as np, shapely
from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union

RAW, DATA = Path(sys.argv[1]), Path(sys.argv[2])
OUT, ORIGIN = DATA / "maplayers", (743000, 2969000)
TOWN, PUBLIC, NONE = "Town of Belmont", "Public domain", "No terms stated"
GIS = "https://services5.arcgis.com/HyKtfpTKzT5f04qT/arcgis/rest/services/"
LAYERS = []


def layer(**about):
    """A function that returns the rows of one layer, with what the map says about it."""
    def keep(f):
        LAYERS.append((about, f))
        return f
    return keep


load = lambda path: json.load(open(path))
raw = lambda name: load(RAW / f"{name}.json")
facts = lambda: load(DATA / "walk/card-facts.json")


def shape(f):
    out = Polygon()
    for r in (f.get("geometry") or {}).get("rings", []):
        if len(r) >= 4:
            out = out.symmetric_difference(shapely.make_valid(Polygon(r)))
    return out


def steps(points, origin=ORIGIN):
    """[x, y, dx, dy, ...] in whole feet on the walk's grid."""
    p = np.round(np.asarray(points, float)[:, :2] - origin).astype(int)
    p = p[np.r_[True, np.any(np.diff(p, axis=0), axis=1)]]
    return np.vstack([p[:1], np.diff(p, axis=0)]).ravel().tolist()


def rings(g, near=3, least=100):
    """The outlines of a shape, within `near` feet of the record, without specks under `least` square feet."""
    g = shapely.make_valid(g.simplify(near))
    return [steps(r.coords) for p in getattr(g, "geoms", [g]) if p.geom_type == "Polygon" and p.area >= least
            for r in (p.exterior, *p.interiors) if len(r.coords) > 3 and Polygon(r).area >= least]


def merged(features, key, gap=0):
    """The shapes with the same key as one, over the lines between them."""
    by = collections.defaultdict(list)
    for f in features:
        by[key(f["attributes"])].append(shape(f))
    return {k: unary_union([g.buffer(gap, join_style="mitre") for g in v]).buffer(-gap, join_style="mitre") for k, v in by.items()}


# ---------- from the air ----------

@layer(name="photo-2025", group="From the air", title="Air photo, 2025", kind="squares", folder="photo-2025/", date="2025", key=[],
       note="Taken for the State in spring 2025, before the leaves were out. Buildings, streets and trees may have changed since.",
       source="MassGIS, 2025 Aerial Imagery", url="https://www.arcgis.com/home/item.html?id=a3bbd504c80746ac9aedc7b5ca4e0d00", licence="No restrictions apply to these data")
def photo(about):
    """build/air_photo.py made the squares."""
    assert (OUT / about["folder"] / "index.json").exists()


def picture(about, name, index, west, north, cell):
    """Save a grid of key lines (0 is nothing) as a small picture."""
    from PIL import Image
    used = np.argwhere(index)
    (a, b), (c, d) = used.min(0), used.max(0) + 1
    im = Image.fromarray(index[a:c, b:d].astype("u1"), "P")
    im.putpalette([0, 0, 0, *(v for color, _ in about["key"] for v in bytes.fromhex(color[1:]))])
    im.save(OUT / f"{name}.png", optimize=True, transparency=0)
    about["picture"] = dict(file=f"{name}.png", west=int(west + b * cell), north=int(north - a * cell), cell=cell, width=int(d - b), height=int(c - a))


@layer(name="tree-height", group="Trees and ground", title="Height of the trees, 2021", kind="picture", date="2021", say="Trees {0}",
       key=[["#b7dba1", "10 to 25 ft tall"], ["#74b566", "25 to 50 ft tall"], ["#2f8045", "50 to 75 ft tall"], ["#0d4a2b", "over 75 ft tall"]],
       note="Measured by laser from the air in spring 2021, in squares of 9 ft. Trees planted or cut down since are wrong.",
       source="US Geological Survey, 3D Elevation Program", url="https://www.usgs.gov/3d-elevation-program", licence=PUBLIC)
def tree_height(about):
    from scipy import ndimage as ndi
    import laser_trees
    tall, west, north = laser_trees.tops(laser_trees.outline())
    # Bare branches let most of the light through, so close the gaps between the echoes and take the middle of nine squares.
    tall = ndi.median_filter(ndi.grey_closing(tall, 3), 3)
    h, w = (n // 3 for n in tall.shape)
    tall = tall[:h * 3, :w * 3].reshape(h, 3, w, 3).max((1, 3))
    picture(about, "tree-height", np.digitize(tall, (10, 25, 50, 75)) * inside(west, north, 9, tall.shape), west, north, 9)


@layer(name="ground-height", group="Trees and ground", title="Height of the ground", kind="picture", date="2021", say="{0} above the sea",
       key=[["#4b8f8c", "Under 25 ft"], ["#8fbf9f", "25 to 50 ft"], ["#c9dca6", "50 to 100 ft"], ["#f1dc9a", "100 to 150 ft"], ["#e3ae6b", "150 to 200 ft"], ["#c57f4d", "200 to 250 ft"], ["#96563f", "250 to 300 ft"], ["#6b3a35", "Over 300 ft"]],
       note="The bare ground, without buildings and trees, in squares of 20 ft.",
       source="US Geological Survey, 3D Elevation Program", url="https://www.usgs.gov/3d-elevation-program", licence=PUBLIC)
def ground_height(about):
    import laser_trees
    x0, y0, x1, y1 = laser_trees.outline().bounds
    west, north, cell = x0 // 20 * 20, (y1 // 20 + 1) * 20, 20
    x, y = np.meshgrid(np.arange(west + 10, x1 + 20, cell), np.arange(north - 10, y0 - 20, -cell))
    g = laser_trees.ground(x.ravel(), y.ravel()).reshape(x.shape)
    print("  ground", round(float(g.min())), "to", round(float(g.max())), "ft")
    picture(about, "ground-height", (np.digitize(g, (25, 50, 100, 150, 200, 250, 300)) + 1) * inside(west, north, cell, g.shape), west, north, cell)


KINDS = ["Maple", "Oak", "Linden", "Cherry, plum or pear", "Honeylocust", "Ash", "Elm or zelkova", "Another kind"]
GENUS = {"Acer": 0, "Quercus": 1, "Tilia": 2, "Prunus": 3, "Pyrus": 3, "Malus": 3, "Gleditsia": 4, "Fraxinus": 5, "Ulmus": 6, "Zelkova": 6}


@layer(name="public-trees", group="Trees and ground", title="Public trees, by kind", kind="dots", unit="trees", dot=2.6, date="2026",
       key=list(map(list, zip(["#d1495b", "#8a5a2b", "#edae49", "#d58bc0", "#6aa84f", "#5b7db1", "#2a9d8f", "#a3a39a"], KINDS))),
       say="{0}. Trunk {1} in across, {2} ft tall", note="The Town's own list of the trees along streets and in parks. It gives a range for the height, not a measurement.",
       source=f"{TOWN}, public tree map", url="https://belmontma.treekeepersoftware.com/", licence=NONE)
def public_trees(about):
    d, out = load(DATA / "city/trees.json"), []
    for id_, x, y, name, trunk, latin, low, high, *_ in d["trees"][:d["town"]]:
        genus = (d["strings"][latin] if latin is not None else "").split(" ")[0]
        out.append([GENUS.get(genus, 7), round(x / 10), round(y / 10), d["strings"][name] if name is not None else "Kind not recorded", trunk or "?", f"{low} to {high}" if high else "?"])
    return out


# ---------- rules and records ----------

ZONES = [("One-family homes", "#f6dd8a", ("SR A", "SR B", "SR C", "SR D")), ("One and two-family homes", "#eeb35c", ("GR",)), ("Apartments", "#cf7a3a", ("AH",)),
         ("Shops and offices", "#d9546b", ("LB I", "LB II", "LB III", "GB", "PL")), ("McLean district", "#8f7ac0", ("Res Sub", "Senior Sub", "RD Sub", "McL Sub", "OS Sub", "CEM")), ("Belmont Uplands", "#5b9bb5", ("BUD",))]


@layer(name="zoning", group="Rules and records", title="Zoning", kind="areas", unit="areas", date="2026", key=[[c, n] for n, c, _ in ZONES],
       say="{0}. {1}{2}", none="No zone is recorded at that spot. The Town gives a zone to each lot, not to streets.", note="In short, not the full rule. Ask the Town before you plan anything.",
       source=f"{TOWN}, zoning map", url=GIS + "OpenGov_Flags/FeatureServer", licence=NONE)
def zoning(about):
    words, line = facts()["zones"], {z: k for k, (_, _, zs) in enumerate(ZONES) for z in zs}
    out = []
    for z, g in sorted(merged(raw("zoning")["lots"], lambda a: a["zoning"], 1).items()):
        name, uses, tall = words[z]
        out += [[line[z], r, name, uses, f" Up to {tall}." if tall else ""] for p in getattr(g, "geoms", [g]) if (r := rings(p, 2))]
    return out


EXTRA = [("Several homes on a lot", "#f2b544", ("1A", "1B", "2")), ("Apartment buildings", "#c8652b", ("3A", "3B", "5A", "5B")), ("Homes above shops", "#c2417c", ("4",)), ("Belmont Center", "#4d78b8", ("FB",)), ("Another extra rule", "#5f9e77", ())]


@layer(name="zoning-extra", group="Rules and records", title="Extra zoning for homes and shops", kind="areas", unit="areas", date="2026", key=[[c, n] for n, c, _ in EXTRA], marks=3,
       say="{0}{1}", note="Areas where the By-Law lets an owner choose a second set of rules. In short, not the full rule. Ask the Town before you plan anything.",
       source=f"{TOWN}, zoning map", url=GIS + "OpenGov_Flags/FeatureServer", licence=NONE)
def zoning_extra(about):
    words, z, out = facts()["overlays"], raw("zoning"), []
    for part, field in (("housing", "zone_type"), ("center", "FBC_Zone"), ("others", "Overlay_Di")):
        for code, g in sorted(merged(z[part], lambda a: a[field], 1).items()):  # noqa: B023
            name, what = words[code]
            line = next((k for k, (_, _, cs) in enumerate(EXTRA) if any(code == c or c == "FB" and code.startswith(c) for c in cs)), 4)
            out += [[line, r, name, ": " + what if what else ""] for p in getattr(g, "geoms", [g]) if (r := rings(p, 2))]
    return out


@layer(name="historic-districts", group="Rules and records", title="Historic districts", kind="areas", unit="districts", date="2026",
       key=[["#8c3b2e", "The Town's own, with rules for the outside of buildings"], ["#d99a3d", "On the National Register, a list of honor"]],
       say="{0}", note="Where the two overlap, a tap names the Town's.",
       source=f"{TOWN}, and the Massachusetts Historical Commission through MassGIS", url=GIS + "Historic_District_Zones/FeatureServer", licence="Town: no terms stated. MassGIS: public domain")
def historic_districts(about):
    own = [[0, rings(shape(f)), f["attributes"]["DistrictName"]] for f in raw("historic-town")["districts"]]
    return own + [[1, rings(shape(f)), f["attributes"]["HISTORIC_N"].replace(" National Register District", "") + ", National Register"] for f in raw("facts")["districts"] if "NRDIS" in f["attributes"]["DESIGNATIO"]]


@layer(name="historic-buildings", group="Rules and records", title="Historic buildings", kind="buildings", unit="buildings", date="2026",
       key=[["#c8502e", "On the Town's list of significant buildings"], ["#e0a030", "In the State's historic inventory"]],
       say="{0}", note="The Town can ask an owner to wait before a building on its list is torn down. The inventory is a survey, and brings no rule. Names of homes are left out.",
       source=f"{TOWN}, and the Massachusetts Historical Commission through MassGIS", url="https://www.mass.gov/info-details/massgis-data-mhc-historic-inventory", licence="Town: no terms stated. MassGIS: public domain")
def historic_buildings(about):
    f, out = facts(), []
    for row in sorted({*f["buildings"], *(k for k, v in f["town"].items() if "listed" in v)}, key=int):
        r = f["buildings"].get(row, [{}])[0]
        listed = "listed" in f["town"].get(row, {})
        said = [r.get("name"), f"built {r['built']}" if r.get("built") else "", " and ".join(w for w in r.get("style", []) if w not in ("No style", "Not researched", "Other")), "on the Town's list of significant buildings" if listed else ""]
        text = ", ".join(s for s in said if s) or "In the State's inventory, with no date"
        out.append([0 if listed else 1, int(row), text[0].upper() + text[1:]])
    return out


@layer(name="flood", group="Rules and records", title="Flood areas", kind="areas", unit="areas", date="2026",
       key=[["#1c5fa8", "1 in 100 chance each year"], ["#7fb2e5", "1 in 500 chance each year"]],
       say="{0}", note="From the federal flood maps. Not an official flood determination.",
       source="FEMA, National Flood Hazard Layer", url="https://www.fema.gov/flood-maps/national-flood-hazard-layer", licence=PUBLIC)
def flood(about):
    fs, near = raw("facts")["flood"], laser_outline().buffer(1500)
    often = unary_union([shape(f) for f in fs if f["attributes"]["FLD_ZONE"] != "X"])
    seldom = unary_union([shape(f) for f in fs if f["attributes"]["FLD_ZONE"] == "X"]).difference(often)
    near = shapely.transform(near, lambda p: p + ORIGIN)
    return [[k, r, ("In the 1 percent", "In the 0.2 percent")[k] + " annual chance flood area"] for k, g in enumerate((often, seldom))
            for p in shapely.get_parts(g.intersection(near)) if p.geom_type == "Polygon" and (r := rings(p))]


@layer(name="precincts", group="Rules and records", title="Voting precincts, 2022", kind="areas", unit="precincts", date="2022",
       key=[[c, f"Precinct {k + 1}"] for k, c in enumerate(["#e07a5f", "#3d8b8b", "#e9b44c", "#7b6fb0", "#81b29a", "#c75d8a", "#5a8fc7", "#a3794f"])],
       say="Precinct {0}", note="Belmont elects its Town Meeting members by precinct. Ask the Town Clerk where you vote.",
       source="MassGIS, 2022 Wards and Precincts", url="https://www.mass.gov/info-details/massgis-data-2022-wards-subprecincts", licence=PUBLIC)
def precincts(about):
    return sorted([int(f["attributes"]["PRECINCT"]) - 1, rings(shape(f)), f["attributes"]["PRECINCT"].strip()] for f in raw("facts")["precincts"])


@layer(name="open-space", group="Rules and records", title="Public open space", kind="areas", unit="places", date="2026",
       key=[["#4f9d55", "Open to all"], ["#b5a642", "Open in part, or at some hours"]],
       say="{0}", note="Private land is left out. Look for the rules at the gate.",
       source="MassGIS, Protected and Recreational OpenSpace", url="https://www.mass.gov/info-details/massgis-data-protected-and-recreational-openspace", licence=PUBLIC)
def open_space(about):
    names = lambda a: (a["PUB_ACCESS"], a["SITE_NAME"].strip().replace(" And ", " and ").replace("Atheltic", "Athletic"))  # noqa: E731
    return [[0 if access == "Y" else 1, rings(g), name] for (access, name), g in sorted(merged(raw("facts")["openspace"], names).items())]


# ---------- buildings ----------

@layer(name="built", group="Buildings", title="When buildings went up", kind="buildings", unit="buildings", date="2026",
       key=[["#5e2a5b", "Before 1900"], ["#a23b5b", "1900 to 1919"], ["#e0704f", "1920 to 1939"], ["#f2b35e", "1940 to 1959"], ["#a9cf9b", "1960 to 1999"], ["#3f8fb0", "2000 and later"]],
       say="Built {0}, by the assessors", note="The assessors' year, often a round guess for an old house. Sheds and garages take the year of the main building.",
       source=f"MassGIS, Property Tax Parcels, with the records of the {TOWN}'s assessors", url="https://www.mass.gov/info-details/massgis-data-property-tax-parcels", licence=PUBLIC)
def built(about):
    f, out = load(DATA / "walk/fronts.json"), []
    for row, parcel, *_ in f["structures"]:
        year = f["rebuilt"][str(row)][0] if str(row) in f["rebuilt"] else f["parcels"][parcel][4]
        if year and 1600 < year < 2100:
            out.append([int(np.digitize(year, (1900, 1920, 1940, 1960, 2000))), row, year])
    return out


USES = {"house": 0, "threedecker": 1, "apartment": 2, "shop": 3, "office": 4, "industrial": 5, "civic": 6}


@layer(name="kinds", group="Buildings", title="What buildings are used for", kind="buildings", unit="buildings", date="2026",
       key=[["#f3d58a", "House, for one or two families"], ["#eba456", "Three-family house"], ["#cc6b3d", "Apartments"], ["#d1495b", "Shop"], ["#5b7db1", "Office"], ["#7a7a72", "Industry or storage"], ["#6a9f6e", "School, church, Town or the like"]],
       say="{0}", note="From the assessors' class for each parcel. Sheds, garages and buildings with no class are left out.",
       source=f"MassGIS, Property Tax Parcels, with the records of the {TOWN}'s assessors", url="https://www.mass.gov/info-details/massgis-data-property-tax-parcels", licence=PUBLIC)
def kinds(about):
    f, out = load(DATA / "walk/fronts.json"), []
    for row, parcel, main, *_ in f["structures"]:
        p = f["parcels"][parcel]
        front = f["fronts"][p[6]]
        if front in USES and main:
            use = (f["uses"][p[7]] or about["key"][USES[front]][1]).replace(", etc...", "")
            out.append([USES[front], row, use])
    return out


@layer(name="heights", group="Buildings", title="Height of buildings, 2021", kind="buildings", unit="buildings", date="2021",
       key=[["#f6e3a8", "Under 15 ft"], ["#efb95f", "15 to 25 ft"], ["#dc7f45", "25 to 35 ft"], ["#b1434a", "35 to 50 ft"], ["#5b2352", "50 ft or more"]],
       say="{0} ft to the top of the roof, by laser", note="Only heights measured by laser from the air are shown. Buildings with an estimated height, or none, are left out.",
       source="US Geological Survey, 3D Elevation Program", url="https://www.usgs.gov/3d-elevation-program", licence=PUBLIC)
def heights(about):
    d = load(DATA / "walk/heights.json")
    lidar = d["sources"].index("2021 USGS lidar")
    return [[int(np.digitize(h, (15, 25, 35, 50))), row, round(h)] for row, h, source, *_ in d["rows"] if source == lidar and h]


# ---------- getting around ----------

@layer(name="bus-service", group="Getting around", title="How often a bus comes", kind="dots", unit="stops", dot=[5, 7, 9, 12], date="2027",
       key=[["#9ecae1", "Under 20 buses on a weekday"], ["#5b9bd0", "20 to 49"], ["#2468a8", "50 to 79"], ["#0b2f63", "80 or more"]],
       say="{0}, route {1}: {2} buses on a weekday", note="By the MBTA's winter schedule for a Wednesday, January 6, 2027. Not live.",
       source="MassDOT and MBTA, GTFS", url="https://www.mbta.com/developers/gtfs", licence="MassDOT Developers License Agreement")
def bus_service(about):
    d, stops, date = load(DATA / "walk/stop-times.json"), load(DATA / "layers/bus-routes.json")["stops"], "20270106"  # a Wednesday
    on = [date in s["add"] or (date not in s["drop"] and s["from"] <= date <= s["to"] and s["days"][2] == "1") for s in d["services"]]
    out = []
    for s in stops:
        n = sum(len(r) - 3 for r in d["stops"].get(s["id"], []) if on[r[2]])
        if n:
            out.append([int(np.digitize(n, (20, 50, 80))), round(s["point"][0]), round(s["point"][1]), s["name"].replace(" @ ", " at "), ", ".join(sorted(s["routes"], key=int)), n])
    return out


@layer(name="sidewalks", group="Getting around", title="Which streets have sidewalks", kind="lines", unit="pieces of street", wide=[3, 3, 3], date="2026",
       key=[["#2f8f5b", "On both sides"], ["#e2a72e", "On one side"], ["#c8402f", "On neither side"]],
       say="{0}: a sidewalk on {1}", note="The State's road inventory. It can be out of date, and it does not say what state a sidewalk is in.",
       source="MassDOT, Road Inventory", url="https://www.mass.gov/info-details/massgis-data-massachusetts-department-of-transportation-massdot-roads", licence=PUBLIC)
def sidewalks(about):
    town, out = shapely.transform(laser_outline().buffer(30), lambda p: p + ORIGIN), []
    for f in raw("roads"):
        a = f["attributes"]
        n = 2 - ((a["Lt_Sidewlk"] or 0) > 0) - ((a["Rt_Sidewlk"] or 0) > 0)
        lines = [LineString(p) for p in f["geometry"]["paths"] if len(p) > 1]
        g = shapely.MultiLineString(lines).intersection(town)
        parts = [p for p in shapely.get_parts(g) if p.geom_type == "LineString" and p.length > 10]
        if parts and (a["St_Name"] or "").strip():
            out.append([n, [steps(p.simplify(2).coords) for p in parts], a["St_Name"].strip().title(), ("both sides", "one side", "neither side")[n]])
    return out


@layer(name="crosswalks", group="Getting around", title="Crosswalks", kind="dots", unit="crosswalks", dot=4, date="2026", key=[["#d1495b", "A painted crosswalk"]],
       say="A crosswalk", note="From the Town's map of its streets. Paint fades, and streets are paved again, so look before you count on one.",
       source=f"{TOWN}, street map", url=GIS, licence=NONE)
def crosswalks(about):
    town, out = shapely.transform(laser_outline(), lambda p: p + ORIGIN), []
    for r in raw("town-streets")["CROSSWALKS"]:
        c = Polygon(r[0]).centroid
        if town.contains(c):
            out.append([0, round(c.x - ORIGIN[0]), round(c.y - ORIGIN[1])])
    return out


def laser_outline():
    import laser_trees
    return laser_trees.outline()


def inside(west, north, cell, size):
    from rasterio.features import rasterize
    from rasterio.transform import from_origin
    return rasterize([(laser_outline(), 1)], size, transform=from_origin(west, north, cell, cell)).astype(int)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    names, path, index = sys.argv[3:], OUT / "index.json", []
    before = {r["name"]: r for r in load(path)["layers"]} if path.exists() else {}
    for about, build in LAYERS:
        name = about["name"]
        if names and name not in names and name in before:
            index.append(before[name])
            continue
        rows = build(about)
        if rows is not None:
            about.update(file=name + ".json", count=len(rows))
            (OUT / about["file"]).write_text(json.dumps(dict(rows=rows), separators=(",", ":"), ensure_ascii=False))
        index.append(about)
        file = OUT / (about.get("file") or about.get("folder") or about["picture"]["file"])
        lines = collections.Counter(r[0] for r in rows or [])
        print(name, about.get("count", ""), file.stat().st_size, "bytes", [lines[k] for k in range(len(about["key"]))] if rows else "")
    path.write_text(json.dumps(dict(schema=1, layers=index), indent=1, ensure_ascii=False) + "\n")
