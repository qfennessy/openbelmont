"""Facts for the building cards, after build_data.py: python3 build/card_facts.py <raw> <data>

Reads the layers that `fetch.py facts` saves and writes data/walk/card-facts.json:
- buildings, by row in the tiles: the Massachusetts Historical Commission's inventory.
- parcels, by LOC_ID: precinct, flood map, historic district and public open space. From the Town's zoning map, `zone` and
  `overlay`: codes of `zones` and `overlays`.
- zones, overlays: the name of each code, and in short what the Zoning By-Law allows there.
- parcel_of: the parcel of a building whose middle is not over its own parcel.
The inventory names many houses after people who lived in them, some of them recent. The walk never shows owners, so
the name of a home is left out. Its maker is kept: that is the architect or builder.
"""
import collections, json, re, sys
from pathlib import Path
import numpy as np, shapely
from shapely.geometry import Point, Polygon

RAW, DATA = Path(sys.argv[1]), Path(sys.argv[2])
OX, OY = 743000, 2969000
DOC = json.load(open(RAW / "facts.json"))
DESIGNATIONS = {"NHL": "National Historic Landmark", "NRIND": "Listed on its own in the National Register of Historic Places", "NRDIS": "In a National Register historic district",
                "LHD": "In a local historic district", "PR": "Protected by a preservation restriction",
                "NRMPS": "Part of a National Register group listing", "NRTRA": "Part of a National Register group listing"}
HOME = re.compile(r"dwelling|house|apartment|residen|estate|garage|carriage|out building|agricultur|servant|rectory|parsonage", re.I)


def words(v):
    """'Greek Revival; Queen Anne;' as a list."""
    return [w.strip() for w in str(v or "").split(";") if w.strip()]


def shape(f):
    g = f.get("geometry") or {}
    if "x" in g:
        return Point(g["x"] - OX, g["y"] - OY)
    out = Polygon()
    for r in g.get("rings", []):
        if len(r) >= 4:
            out = out.symmetric_difference(shapely.make_valid(Polygon(np.asarray(r)[:, :2] - (OX, OY))))
    return out


def union(polys):
    return shapely.unary_union([Polygon(np.reshape(r[0], (-1, 2)) / 10, [np.reshape(h, (-1, 2)) / 10 for h in r[1:]]).buffer(0) for r in polys])


rows, lots = {}, collections.defaultdict(list)
for f in sorted((DATA / "walk/tiles").glob("*.json")):
    for t in json.load(open(f)).values():
        rows.update((b[0], union(b[5])) for b in t["b"])
        for p in t["p"]:  # a parcel is cut at the tile edges
            lots[p[0]].append(union(p[3]))
lots = {k: shapely.unary_union(v) for k, v in lots.items()}
rk, lk = list(rows), list(lots)
rt, lt = shapely.STRtree([rows[k] for k in rk]), shapely.STRtree([lots[k] for k in lk])
front = {s[0]: s for s in json.load(open(DATA / "walk/fronts.json"))["structures"]}

# ---------- the historic inventory: a point for each record, on or near its building ----------
buildings, how = {}, collections.Counter()
points = collections.Counter(lk[i] for i in lt.query([shape(f) for f in DOC["historic"]], "within")[1])
for f in DOC["historic"]:
    a = f["attributes"]
    if a["TYPE"] != "Building" or (a["DEMOLISHED"] or "").strip():
        how["not a building, or torn down"] += 1
        continue
    p = shape(f)
    near = [(rows[rk[i]].distance(p), -rows[rk[i]].area, rk[i]) for i in rt.query(p, "dwithin", distance=40)]
    lot = [lk[i] for i in lt.query(p, "within")]
    if near and min(near)[0] == 0:
        row = min(near)[2]
        how["on the building"] += 1
    else:  # the point stands on the parcel: take its main building, if the parcel has one record
        main = [r for r in {rk[i] for k in lot if points[k] == 1 for i in rt.query(lots[k], "intersects")} if front[r][2] and any(rows[r].intersection(lots[k]).area > 0.5 * rows[r].area for k in lot)]
        if len(main) != 1:
            how["no single building"] += 1
            continue
        row = main[0]
        how["on the building's parcel"] += 1
    kinds = words(a["USE_TYPE"])
    home = not kinds or any(HOME.search(k) for k in kinds)
    year = str(a["CONSTRUCTI"] or "").strip()
    r = dict(id=a["MHCN"], built=year if re.search(r"\d{4}", year) else "", style=words(a["ARCHITECTU"]), listed=list(dict.fromkeys(DESIGNATIONS[d] for d in str(a["DESIGNATIO"] or "").split())),
             use=kinds[:3], name="" if home else (a["HISTORIC_N"] or "").strip(), maker=words(a["MAKER"]))
    buildings.setdefault(row, []).append({k: v for k, v in r.items() if v})
print("historic records:", dict(how), "on", len(buildings), "buildings")

# ---------- parcels ----------
facts = collections.defaultdict(dict)
inside = [lots[k].representative_point() for k in lk]


def areas(name, field, key):
    """Give each parcel the area that its inside point falls in."""
    fs = DOC[name]
    t = shapely.STRtree([shape(f) for f in fs])
    for i, j in zip(*t.query(inside, "within")):
        facts[lk[i]].setdefault(key, []).append((fs[j]["attributes"][field] or "").strip().replace(" And ", " and "))


areas("precincts", "PRECINCT", "precinct")
areas("openspace", "SITE_NAME", "open")
local = {"National Register": "NRDIS", "local": "LHD"}
for word, code in local.items():
    fs = [f for f in DOC["districts"] if code in f["attributes"]["DESIGNATIO"]]
    t = shapely.STRtree([shape(f) for f in fs])
    for i, j in zip(*t.query(inside, "within")):
        facts[lk[i]].setdefault("district", []).append(f"{fs[j]['attributes']['HISTORIC_N'].strip()} ({word})")
for k in facts.values():
    for key, v in k.items():
        k[key] = sorted(set(v)) if key != "precinct" else v[0]

# Zoning: the district that covers most of the parcel, and each overlay on at least a quarter of it. The words are ours, from
# the Town's Zoning By-Law: districts in 2.1, uses in 3.3, heights in 4.2, McLean in 6A and 6B, the Uplands in 6H, housing overlay in 9.
ONE, SHOPS = "One-family homes. A small extra home on the same lot is allowed too.", "Shops, restaurants and offices. Homes need a special permit."
ZONES = {
    "SR A": ("Single Residence A", ONE, "36 ft and 2½ storeys"), "SR B": ("Single Residence B", ONE, "30 ft and 2½ storeys"),
    "SR C": ("Single Residence C", ONE, "30 ft and 2½ storeys"), "SR D": ("Single Residence D", ONE, "36 ft and 2½ storeys"),
    "GR": ("General Residence", "One-family homes. A small extra home on the same lot is allowed too. A two-family home needs a special permit.", "33 ft and 2½ storeys"),
    "AH": ("Apartment House", "Two-family homes. Apartment buildings need a special permit.", "60 ft"),
    "LB I": ("Local Business I", SHOPS, "28 ft and 2 storeys"), "LB II": ("Local Business II", SHOPS, "32 ft and 2 storeys"),
    "LB III": ("Local Business III", SHOPS, "28 ft and 2 storeys"),
    "GB": ("General Business", "Shops, restaurants, offices and light industry. No new houses.", "36 ft"),
    "PL": ("Parking Lot", "A parking lot, with a special permit.", ""),
    "BUD": ("Belmont Uplands District", "Offices and laboratories, beside open land.", ""),
    "Res Sub": ("McLean District, Residential", "Rows of attached one-family homes, and homes in the old buildings.", ""),
    "Senior Sub": ("McLean District, Senior Living", "A retirement community.", ""),
    "RD Sub": ("McLean District, Research and Development", "Offices and laboratories.", ""),
    "McL Sub": ("McLean District, Institutional", "A psychiatric hospital, and some other medical uses.", ""),
    "OS Sub": ("McLean District, Open Space", "Open land, for walks and other quiet uses.", ""),
    "CEM": ("McLean District, Cemetery", "A cemetery.", ""),
}
HOUSING, CENTER = "Multifamily Overlay ", "Belmont Center Overlay, "
OVERLAYS = {
    "1A": (HOUSING + "1A", "up to three homes on a lot"), "1B": (HOUSING + "1B", "small buildings with several homes"),
    "2": (HOUSING + "2", "townhouses and small apartment buildings of 2½ storeys"), "3A": (HOUSING + "3A", "apartment buildings of 5 storeys, on Belmont Housing Authority land"),
    "3B": (HOUSING + "3B", "small and medium buildings, on Belmont Housing Authority land"), "4": ("Mixed Use Overlay 4", "homes above shops"),
    "5A": (HOUSING + "5A", "apartment buildings of 3½ storeys"), "5B": (HOUSING + "5B", "apartment buildings of 4 storeys, or 5½ with shops below"),
    "FB1: Edge": (CENTER + "Edge", ""), "FB2: General": (CENTER + "General", ""), "FB3: Center": (CENTER + "Center", ""), "FB4: Core": (CENTER + "Core", ""),
    "McLean Zone 3": ("McLean District Zone 3 Overlay", "townhouses for older people, and apartments"),
    "Cushing Square": ("Cushing Square Overlay", ""), "Oakley Neighborhood Smart Growth": ("Oakley Neighborhood Smart Growth Overlay", ""), "Center Gateway": ("Center Gateway Overlay", ""),
}
ZONING = json.load(open(RAW / "zoning.json"))


def share(fs, field, names):
    """For each parcel, how much of it each code covers."""
    by = collections.defaultdict(list)
    for f in fs:
        code = (f["attributes"][field] or "").strip()
        if code not in names:
            sys.exit(f"zoning code without a name: {code!r}")
        by[code].append(shapely.make_valid(shape(f)))
    out = collections.defaultdict(dict)
    for code, gs in by.items():
        g = shapely.union_all(gs)
        shapely.prepare(g)
        for i in lt.query(g, "intersects"):
            out[lk[i]][code] = g.intersection(lots[lk[i]]).area / max(lots[lk[i]].area, 1)
    return out


for k, v in share(ZONING["lots"], "zoning", ZONES).items():
    code = max(v, key=v.get)
    if v[code] >= 0.5:
        facts[k]["zone"] = code
        if code == "Senior Sub":  # not in the Town's layers, but By-Law 6B.1.2 says it lies on this whole subdistrict
            facts[k]["overlay"] = ["McLean Zone 3"]
for name, field in (("housing", "zone_type"), ("center", "FBC_Zone"), ("others", "Overlay_Di")):
    for k, v in share(ZONING[name], field, OVERLAYS).items():
        if on := sorted(c for c in v if v[c] >= 0.25):
            facts[k].setdefault("overlay", []).extend(on)

# Flood map: the share of the parcel that the mapped area covers. Under 1% is a boundary mismatch.
flood = {"flood100": [shape(f) for f in DOC["flood"] if f["attributes"]["SFHA_TF"] == "T"], "flood500": [shape(f) for f in DOC["flood"]]}
for key, gs in flood.items():
    gs = [shapely.make_valid(g) for g in gs]
    t = shapely.STRtree(gs)
    for i, k in enumerate(lk):
        hit = t.query(lots[k], "intersects")
        if len(hit) and (pct := 100 * shapely.unary_union([gs[j] for j in hit]).intersection(lots[k]).area / lots[k].area) >= 1:
            facts[k][key] = round(pct)

# Without the assessor's file (Geometry mode) the card takes the parcel under the middle of a building. Say where that is wrong.
parcels = json.load(open(DATA / "walk/fronts.json"))["parcels"]
middle = shapely.points([((g.bounds[0] + g.bounds[2]) / 2, (g.bounds[1] + g.bounds[3]) / 2) for g in rows.values()])
under = collections.defaultdict(set)
for i, j in zip(*lt.query(middle, "within")):
    under[rk[i]].add(lk[j])
own = {r: parcels[front[r][1]][0] for r in rk if r in front}
other = {str(r): own[r] for r in sorted(own) if own[r] and under[r] != {own[r]}}

doc = dict(schema=1, source="Massachusetts Historical Commission inventory, 2022 precincts and open space from MassGIS (public domain); National Flood Hazard Layer, FEMA (public domain); zoning map, Town of Belmont GIS (no terms stated)",
           zones=ZONES, overlays=OVERLAYS,
           buildings={str(k): buildings[k] for k in sorted(buildings)}, parcels={k: facts[k] for k in sorted(facts)}, parcel_of=other)
path = DATA / "walk/card-facts.json"
path.write_text(json.dumps(doc, separators=(",", ":"), ensure_ascii=False))
print("parcels", len(facts), "of", len(lots), {k: sum(k in v for v in facts.values()) for k in ("precinct", "open", "district", "flood100", "flood500", "zone", "overlay")}, "bytes", path.stat().st_size)
