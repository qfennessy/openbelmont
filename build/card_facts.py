"""Facts for the building cards, after build_data.py: python3 build/card_facts.py <raw> <data>

Reads the layers that `fetch.py facts` saves and writes data/walk/card-facts.json:
- buildings, by row in the tiles: the Massachusetts Historical Commission's inventory.
- parcels, by LOC_ID: precinct, flood map, historic district and public open space. From the Town's zoning map, `zone` and
  `overlay`: codes of `zones` and `overlays`.
- zones, overlays: the name of each code, and in short what the Zoning By-Law allows there.
- town, by row: from the Town's map (`fetch.py historic-town`), the local historic `district`, and `listed`, the address
  under which the Town's list of significant buildings has it (`part` when the list covers only a part of the building).
- parcel_of: the parcel of a building whose middle is not over its own parcel.
The inventory names many houses after people who lived in them, some of them recent. The walk never shows owners, so
the name of a home is left out. Its maker is kept: that is the architect or builder.
"""
import collections, json, re, sys
from pathlib import Path
import numpy as np, shapely
from shapely.geometry import Point, Polygon
from town_config import KIND, NAME, OX, OY, own as town_has

RAW, DATA = Path(sys.argv[1]), Path(sys.argv[2])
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
FRONTS = json.load(open(DATA / "walk/fronts.json"))
front, parcels = {s[0]: s for s in FRONTS["structures"]}, FRONTS["parcels"]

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
    r = dict(id=a["MHCN"], built=year if re.search(r"\d{4}", year) else "", style=words(a["ARCHITECTU"]), listed=list(dict.fromkeys(DESIGNATIONS[d] for d in str(a["DESIGNATIO"] or "").split() if d in DESIGNATIONS)),
             use=kinds[:3], name="" if home else (a["HISTORIC_N"] or "").strip(), maker=words(a["MAKER"]))
    buildings.setdefault(row, []).append({k: v for k, v in r.items() if v})
print("historic records:", dict(how), "on", len(buildings), "buildings")
# A code that is not in DESIGNATIONS is left off the cards, not guessed at: add its meaning once it has been looked up.
if unknown := {d for f in DOC["historic"] for d in str(f["attributes"]["DESIGNATIO"] or "").split()} - DESIGNATIONS.keys():
    print("designation codes left off the cards:", sorted(unknown))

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
# National Register only: local districts come from the Town's own map below, which has two more than the State's.
fs = [f for f in DOC["districts"] if "NRDIS" in f["attributes"]["DESIGNATIO"]]
t = shapely.STRtree([shape(f) for f in fs])
for i, j in zip(*t.query(inside, "within")):
    facts[lk[i]].setdefault("district", []).append(fs[j]["attributes"]["HISTORIC_N"].strip())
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
# The zones and words above are Belmont's. A town without a zoning layer of its own has none.
if not town_has("zoning"):
    ZONES, OVERLAYS = {}, {}
ZONING = json.load(open(RAW / "zoning.json")) if town_has("zoning") else {k: [] for k in ("lots", "housing", "center", "others")}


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

# ---------- the Town's historic districts and its list of significant buildings ----------
TOWN = json.load(open(RAW / "historic-town.json")) if town_has("historic-town") else dict(districts=[], listed=[])
town = collections.defaultdict(dict)
for f in TOWN["districts"]:  # a building is in a district when at least half of it is inside the line
    g = shapely.make_valid(shape(f))
    for i in rt.query(g, "intersects"):
        if g.intersection(rows[rk[i]]).area >= 0.5 * rows[rk[i]].area:
            town[rk[i]].setdefault("district", []).append(f["attributes"]["DistrictName"].strip())

SHORT = {"terr": "ter", "avenue": "ave", "street": "st", "road": "rd"}


def address(text):
    """'49-63 Leonard St' as the street and its house numbers, or None."""
    m = re.match(r"\s*(\d+)[A-Z]?(?:\s*-\s*(\d+)[A-Z]?)?\s+([^,]+)", text or "")
    if not m:
        return None
    a, b = int(m[1]), int(m[2] or m[1])
    words_ = [SHORT.get(w, w) for w in re.findall(r"[a-z]+", m[3].lower())]
    return " ".join(words_), set(range(a, b + 1, 2 if (b - a) % 2 == 0 else 1))


at = collections.defaultdict(set)
for name, _, _, loc in json.load(open(DATA / "walk/addresses.json"))["addresses"]:
    at[loc].add(name)


def addresses(row):
    """The site addresses of a building: of its own parcel and of any other it stands on."""
    found = {parcels[front[row][1]][8]}
    for i in lt.query(rows[row], "intersects"):
        if rows[row].intersection(lots[lk[i]]).area > 0.05 * rows[row].area:
            found |= at[lk[i]]
    return [x for x in map(address, found) if x]


# The Town draws each listed place as the outline of its buildings, so match by that outline and then check the address.
# The main building of a parcel gets the entry, not its garage, unless the outline is mostly another building. A match that
# fails either test is left out.
why, matched = collections.defaultdict(list), 0
for f in TOWN["listed"]:
    a = f["attributes"]
    name = f"{a['StreetNum']} {a['StreetName']}".strip()
    if (a["Removed"] or "").strip() or (a["Demolished"] or "").strip():
        why["marked removed, wholly or in part"].append(name)
        continue
    g, mine = shapely.make_valid(shape(f)), address(name)
    hits = []
    for i in rt.query(g, "intersects"):
        r = rk[i]
        cut = g.intersection(rows[r]).area
        of_outline, of_building = cut / g.area, cut / rows[r].area
        second = of_outline >= 0.6 and of_building >= 0.8  # the outline is mostly another building on the lot
        if second or front[r][2] and ((of_building >= 0.5 and of_outline >= 0.3) or of_outline >= 0.9):
            hits.append((r, of_building < 0.5))
    if not hits:
        why["no main building fits the outline"].append(name)
        continue
    good = [(r, part) for r, part in hits if any(mine[0] == s and mine[1] & n for s, n in addresses(r))]
    if not good:
        why["address differs"].append(name)
        continue
    matched += 1
    for r, part in good:
        town[r].setdefault("listed", []).append(name)
        if part:
            town[r]["part"] = 1
print("Town list:", matched, "of", len(TOWN["listed"]), "matched;", {k: len(v) for k, v in why.items()})
for k, v in why.items():
    print(f"  {k}: {'; '.join(v)}")
print("Town districts:", dict(collections.Counter(d for v in town.values() for d in v.get("district", []))), "buildings;", sum("listed" in v for v in town.values()), "buildings on the list")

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
middle = shapely.points([((g.bounds[0] + g.bounds[2]) / 2, (g.bounds[1] + g.bounds[3]) / 2) for g in rows.values()])
under = collections.defaultdict(set)
for i, j in zip(*lt.query(middle, "within")):
    under[rk[i]].add(lk[j])
own = {r: parcels[front[r][1]][0] for r in rk if r in front}
other = {str(r): own[r] for r in sorted(own) if own[r] and under[r] != {own[r]}}

maps = f"; zoning map, historic districts and list of significant buildings, {KIND} of {NAME} GIS (no terms stated)" if town_has("zoning") else ""
doc = dict(schema=1, source="Massachusetts Historical Commission inventory, 2022 precincts and open space from MassGIS (public domain); National Flood Hazard Layer, FEMA (public domain)" + maps,
           zones=ZONES, overlays=OVERLAYS,
           town={str(k): town[k] for k in sorted(town)},
           buildings={str(k): buildings[k] for k in sorted(buildings)}, parcels={k: facts[k] for k in sorted(facts)}, parcel_of=other)
path = DATA / "walk/card-facts.json"
path.write_text(json.dumps(doc, separators=(",", ":"), ensure_ascii=False))
print("parcels", len(facts), "of", len(lots), {k: sum(k in v for v in facts.values()) for k in ("precinct", "open", "district", "flood100", "flood500", "zone", "overlay")}, "bytes", path.stat().st_size)
