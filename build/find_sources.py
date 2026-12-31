"""What is there to build a town from? Look before you start.

    python3 build/find_sources.py <raw> Arlington Lexington           some towns
    python3 build/find_sources.py <raw> --county Middlesex            a whole county
    ... --out <folder>                                                 also write sources.json and sources.md there

<raw> is a folder with the State's list of towns (fetch.py puts it there; this gets it if it is missing) and, for the trains,
the MBTA's schedule. It asks each service a few small questions and downloads no records of any person or house.

Every town in Massachusetts has the State's outlines, parcels, roads and historic inventory. What differs is said here: which
laser survey covers all of it, how big it is, whether it has a TreeKeeper map of its public trees, its trains, and which of the
town's own layers are open on arcgis.com, with the terms written on each. No terms written means: ask the town.
"""
import collections, concurrent.futures, csv, datetime, html, io, json, re, sys, urllib.error, urllib.parse, urllib.request, zipfile
from pathlib import Path
import numpy as np, pyproj, shapefile, shapely
from shapely.geometry import Point, Polygon, box
import fetch

args, opts = [], {}
it = iter(sys.argv[1:])
for a in it:
    if a.startswith("--"):
        opts[a[2:]] = next(it)
    else:
        args.append(a)
RAW, names = Path(args[0]), [n.upper() for n in args[1:]]
HOSTED = "https://services1.arcgis.com/hGdibHYSPO59RG1h/arcgis/rest/services/MHC_Inventory_GDB/FeatureServer/0/query?"
LASER = "https://usgs-lidar-public.s3.amazonaws.com/"
# The layers that made the most difference in Belmont, and words that find them.
LAYERS = {"pavement": r"pavement|edge of road|road edge|curb", "sidewalks": r"sidewalk", "crosswalks": r"crosswalk", "driveways": r"driveway",
          "trees": r"\btrees?\b", "zoning": r"zoning", "historic": r"historic", "buildings": r"building|structure|roof"}


def ask(url, method="GET", timeout=60, tries=3):
    for k in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=fetch.AGENT, method=method), timeout=timeout) as r:
                return r.status, r.headers, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.headers, b""
        except OSError:
            if k == tries - 1:
                return 0, {}, b""


def doc(url):
    status, _, body = ask(url)
    try:
        return json.loads(body)
    except ValueError:
        return {}


if not (RAW / "towns").exists():
    fetch.save(fetch.MASSGIS + "state/townssurvey_shp.zip", RAW / "towns.zip")
    fetch.unzip(RAW / "towns.zip", RAW / "towns")
from_m = pyproj.Transformer.from_crs(26986, 2249, always_xy=True).transform
to_ll = pyproj.Transformer.from_crs(2249, 4326, always_xy=True).transform
to_web = pyproj.Transformer.from_crs(2249, 3857, always_xy=True).transform
T = {}
with shapefile.Reader(str(RAW / "towns/TOWNSSURVEY_POLYM"), encoding="latin1") as r:
    for s in r.iterShapeRecords():
        a = s.record.as_dict()
        if a["TOWN"] in names or a["COUNTY"] == opts.get("county", "").upper():
            at = list(s.shape.parts) + [len(s.shape.points)]
            parts = [Polygon(np.column_stack(from_m(*np.asarray(s.shape.points[i:j]).T[:2]))).buffer(0) for i, j in zip(at, at[1:])]
            T[a["TOWN"]] = dict(id=int(a["TOWN_ID"]), kind="City" if a["TYPE"] == "C" else "Town", people=int(a["POP2020"]), miles=round(a["AREA_SQMI"], 1), area=shapely.union_all(parts))
if set(names) - set(T):
    sys.exit(f"not in the State's list: {sorted(set(names) - set(T))}")

# ---------- one answer for all towns ----------
_, _, body = ask(LASER + "?list-type=2&delimiter=/&prefix=MA_")
surveys = {}
for n in re.findall(r"<Prefix>(MA_[^<]+)/</Prefix>", body.decode()):
    b = doc(f"{LASER}{n}/ept.json").get("boundsConforming")
    if b:
        surveys[n] = (max((int(y) for y in re.findall(r"20\d\d", n)), default=0), box(b[0], b[1], b[3], b[4]))
stops = []
if (RAW / "mbta.zip").exists():
    with zipfile.ZipFile(RAW / "mbta.zip") as z, z.open("stops.txt") as f:
        to_ft = pyproj.Transformer.from_crs(4326, 2249, always_xy=True).transform
        rows = list(csv.DictReader(io.TextIOWrapper(f, "utf-8-sig")))
        rail = {s["parent_station"] for s in rows if s["vehicle_type"] in ("0", "1", "2")}  # tram, subway and train, not bus
        stops = [(s["stop_name"], Point(to_ft(float(s["stop_lon"]), float(s["stop_lat"])))) for s in rows if s["stop_id"] in rail and s["stop_lon"]]
nowhere = {ask(f"https://{x}.treekeepersoftware.com/", timeout=20)[0] for x in ("notatownma", "nosuchplacema")}  # what it says for a town it does not have


def terms(text):
    """The words of an item's terms, short."""
    t = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", text or ""))).strip()
    return "" if t.lower() in ("none", "n/a") else t[:160] + ("…" if len(t) > 160 else "")


def look(name):
    t = T[name]
    area, out = t["area"], {k: t[k] for k in ("id", "kind", "people", "miles")}
    file = f"l3parcels/L3_SHP_M{t['id']:03d}_{name.replace(' ', '_')}.zip"
    status, head, _ = ask(fetch.MASSGIS + file, "HEAD")
    out["parcels"] = head.get("Last-Modified", "")[5:16] if status == 200 else None
    status, head, _ = ask(fetch.MASSGIS + f"structures/structures_poly_{t['id']}.zip", "HEAD")
    out["outlines_mb"] = round(int(head.get("Content-Length", 0)) / 1e6, 1) if status == 200 else None
    web = box(*shapely.transform(area, lambda a: np.column_stack(to_web(a[:, 0], a[:, 1]))).bounds)
    holds = sorted(((y, n) for n, (y, b) in surveys.items() if b.contains(web)), reverse=True)
    out["laser"] = [n for _, n in holds]
    q = dict(where=f"TOWN_NAME='{name.title()}'", returnCountOnly="true", f="json")
    out["historic"] = doc(HOSTED + urllib.parse.urlencode(q)).get("count")
    out["trains"] = sorted({n for n, p in stops if area.contains(p)})
    # TreeKeeper names its sites after the town and the state.
    out["tree_keeper"] = next((k for k in (name.lower().replace(" ", "") + "ma", name.lower().replace(" ", "")) if ask(f"https://{k}.treekeepersoftware.com/", timeout=20)[0] == 200 not in nowhere), None)
    # Open layers on arcgis.com whose own box lies on this town and is not much larger than it.
    lon, lat = to_ll(*np.array(area.bounds).reshape(2, 2).T)
    here, found, start = box(lon[0], lat[0], lon[1], lat[1]), [], 1
    words = "pavement OR curb OR sidewalk OR sidewalks OR crosswalk OR crosswalks OR driveway OR driveways OR trees OR zoning OR historic OR buildings OR roads"
    while 0 < start <= 400:
        d = doc("https://www.arcgis.com/sharing/rest/search?" + urllib.parse.urlencode(dict(f="json", num=100, start=start, bbox=",".join(map(str, here.bounds)),
                q=f'"{name.title()}" AND ({words}) AND (type:"Feature Service" OR type:"Map Service") AND access:public')))
        for i in d.get("results", []):
            if not i.get("extent"):
                continue
            (w, s), (e, n) = i["extent"]
            b = box(w, s, e, n)
            if b.area and b.intersection(here).area > 0.5 * b.area and b.area < 4 * here.area:
                kinds = [k for k, p in LAYERS.items() if re.search(p, f"{i['title']} {i.get('snippet') or ''} {' '.join(i.get('tags') or [])}", re.I)]
                if kinds:
                    found.append(dict(title=i["title"], kinds=kinds, changed=datetime.datetime.fromtimestamp(i["modified"] / 1000, datetime.timezone.utc).date().isoformat(),
                                      terms=terms(i.get("licenseInfo")), page="https://www.arcgis.com/home/item.html?id=" + i["id"]))
        start = d.get("nextStart", -1)
    out["layers"] = found
    return name, out


with concurrent.futures.ThreadPoolExecutor(4) as pool:  # four at a time: these are public servers
    found = dict(pool.map(look, sorted(T)))
for name, o in found.items():
    kinds = collections.Counter(k for l in o["layers"] for k in l["kinds"])
    print(f"{name.title()} ({o['kind']}, {o['people']:,} people, {o['miles']} sq mi): laser {o['laser'][:1] or 'NONE'}, historic {o['historic']}, trains {o['trains']}, "
          f"TreeKeeper {o['tree_keeper']}, own layers {dict(kinds)}, with terms {sum(bool(l['terms']) for l in o['layers'])} of {len(o['layers'])}")
if "out" in opts:
    folder = Path(opts["out"])
    folder.mkdir(parents=True, exist_ok=True)
    today = datetime.date.today().isoformat()
    (folder / "sources.json").write_text(json.dumps(dict(looked=today, towns=found), indent=1, ensure_ascii=False))
    lines = ["# What there is to build each town from", "", f"Created: {today}. Edited: {today}.", "", "Made by `build/find_sources.py`. An open layer is not a free one: read its terms, and ask where there are none.", "",
             "| Town | People | Square miles | Newest laser survey | Historic records | Rail stations | Public tree map | Own layers found |", "|---|---|---|---|---|---|---|---|"]
    for name, o in found.items():
        kinds = sorted({k for l in o["layers"] for k in l["kinds"]})
        lines.append(f"| {name.title()} | {o['people']:,} | {o['miles']} | {o['laser'][0] if o['laser'] else 'none covers all of it'} | {o['historic']} | {', '.join(o['trains']) or 'none'} | {'yes' if o['tree_keeper'] else 'none found'} | {', '.join(kinds) or 'none found'} |")
    (folder / "sources.md").write_text("\n".join(lines) + "\n")
