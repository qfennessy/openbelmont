"""Build a town from town.json: download, then run the build steps in order.

    python3 build/town.py                    this repository's town
    python3 build/town.py <folder>           a town in another folder (see new_town.py)
    python3 build/town.py <folder> --site    then build the site too, into <folder>/dist
    python3 build/town.py <folder> --from roof_levels    run that step and all after it again

A step that is done is skipped, so a run that failed goes on where it stopped, and no download is asked for twice
(<folder>/steps.json remembers; delete it to build everything again). A step that the town has nothing for is skipped
and named at the end. WORKERS sets how many processes a step may use (4 without it).
"""
import json, os, subprocess, sys, time
from pathlib import Path

args = [a for a in sys.argv[1:] if not a.startswith("--")]
again = None
if "--from" in sys.argv:
    again = sys.argv[sys.argv.index("--from") + 1]
    args.remove(again)
if args:
    os.environ["TOWN_DIR"] = str(Path(args[0]).resolve())
os.environ.setdefault("WORKERS", "4")
os.environ.setdefault("OMP_NUM_THREADS", "1")

from town_config import HOME, ROOT, TOWN, own  # noqa: E402

RAW, DATA = HOME / "raw", HOME / "data"
STAMP = HOME / "steps.json"
done = json.loads(STAMP.read_text()) if STAMP.exists() else {}

# (step, the part of its own that a town needs for it, its arguments), in the order they must run.
STEPS = [("fetch", None, [RAW]), ("facts_of_the_files", None, []), ("build_data", None, [RAW, DATA]), ("town_trees", "tree_keeper", [RAW, DATA]),
         ("road_widths", None, [RAW, DATA]), ("islands", "islands", [DATA]), ("town_streets", "town-streets", [RAW, DATA]),
         ("roof_levels", None, [RAW, DATA]), ("tree_shift", None, []), ("roof_shapes", None, [RAW, DATA]), ("bridges", "bridges", [RAW, DATA]), ("rail_bed", "rail_bed", [RAW, DATA]),
         ("stations", "stations", [RAW, DATA]), ("trains", "trains", [RAW, DATA]), ("empty_files", None, []), ("card_facts", None, [RAW, DATA]),
         ("old_map", "old_map", [RAW, DATA]), ("views", None, [])]
# What the walk asks for whether or not a town has it, and what it gets then.
EMPTY = {"walk/bridges.json": dict(bridges=[], cuts=[], level=[], section=[]), "walk/rail-bed.json": dict(cuts=[]),
         "walk/trains.json": None, "walk/stations.json": dict(stations=[]), "walk/islands.json": dict(features=[])}


def facts_of_the_files():
    """What only the downloads tell: the years of the outlines' pictures and of the assessor's file, put in town.json."""
    import shapefile
    found = {}
    if "assessor_year" not in TOWN:
        name = next((RAW / "parcels").glob("*Assess_*.dbf")).stem
        found["assessor_year"] = int("20" + name.split("_FY")[1][:2])
    if "outlines" not in TOWN:
        with shapefile.Reader(str(RAW / f"structures/structures_poly_{TOWN['state_id']}"), encoding="latin1") as r:
            days = sorted(str(a["SOURCEDATE"]) for a in r.records(fields=["SOURCEDATE"]) if str(a["SOURCEDATE"])[:1] in ("1", "2"))
        import datetime
        last = days[-1].replace("-", "")
        month = datetime.date(int(last[:4]), int(last[4:6]) or 1, 1).strftime("%B")
        found["outlines"] = dict(first=int(days[0][:4]), last=f"{month} {last[:4]}")
    if found:
        add_to_town(found)


def add_to_town(found):
    path = HOME / "town.json"
    text = path.read_text().rstrip()
    assert text.endswith("}")
    path.write_text(text[:-1].rstrip() + "".join(f',\n  "{k}": {json.dumps(v)}' for k, v in found.items()) + "\n}\n")
    TOWN.update(found)
    print("added to town.json:", found)


def tree_shift():
    """The satellite tree map lies off the ground, by a different amount in each place. Where town.json does not say how far,
    slide it over the tree points of the laser survey and keep the best fit. Then the data is built again with it."""
    if "tree_shift" in TOWN:
        return
    import numpy as np
    X0, Y1 = TOWN["ground_box"][0], TOWN["ground_box"][3]
    chm, d = np.load(RAW / "chm.npy", mmap_mode="r"), np.load(RAW / "lidar.npz")  # crowns on 3 ft cells; class 5 is high plants
    p = d["p"][d["c"][:, 0] == 5][::17]
    x, y = p[:, 0] + TOWN["origin"][0], p[:, 1] + TOWN["origin"][1]

    def share(e, s):
        """Of the tree points, the share under a crown when the map is moved e ft east and s ft south."""
        r, c = ((Y1 - (y + s)) / 3).astype(int), ((x - e - X0) / 3).astype(int)
        ok = (r >= 0) & (r < chm.shape[0]) & (c >= 0) & (c < chm.shape[1])
        return float((chm[r[ok], c[ok]] > 4).mean())

    best, east, south = max((share(e, s), e, s) for e in range(-60, 61, 3) for s in range(-42, 43, 3))
    print(f"trees moved {east} ft east and {south} ft south: {best:.0%} of the survey's tree points are under a crown, {share(0, 0):.0%} as it came")
    add_to_town(dict(tree_shift=[east, south]))
    return "again"


def empty_files():
    for rel, doc in EMPTY.items():
        if not (DATA / rel).exists():
            (DATA / rel).write_text(json.dumps(doc, separators=(",", ":")))
            print("empty", rel)


def run(step, argv):
    if step in ("facts_of_the_files", "tree_shift", "empty_files"):
        return globals()[step]()
    subprocess.run([sys.executable, str(ROOT / f"build/{step}.py"), *map(str, argv)], check=True)


names = [s[0] for s in STEPS]
if again:
    if again not in names:
        sys.exit(f"no step {again!r}; the steps are {', '.join(names)}")
    done = {k: v for k, v in done.items() if names.index(k) < names.index(again)}
DATA.mkdir(exist_ok=True)
skipped, queue = [], list(STEPS)
while queue:
    step, part, argv = queue.pop(0)
    if part and not (TOWN.get(part) if part == "tree_keeper" else own(part)):
        skipped.append(f"{step} (town.json has no {part!r})")
        continue
    if step in done:
        print(f"== {step}: done before")
        continue
    print(f"== {step}", flush=True)
    t0 = time.time()
    try:
        answer = run(step, argv)
    except (subprocess.CalledProcessError, KeyboardInterrupt):
        sys.exit(f"{step} failed. Run the same command again to go on from here; what was downloaded is kept.")
    done[step] = round(time.time() - t0, 1)
    print(f"   {done[step]} s", flush=True)
    if answer == "again":  # build the data again: this writes over what the later steps add to it
        done = {k: v for k, v in done.items() if names.index(k) < names.index("build_data")}
        skipped, queue = [], list(STEPS)
    STAMP.write_text(json.dumps(done, indent=1))

size = lambda d: sum(f.stat().st_size for f in d.rglob("*") if f.is_file()) / 1e6  # noqa: E731
print(f"built {TOWN['name']}: data {size(DATA):.0f} MB, downloads {size(RAW):.0f} MB, {sum(done.values()):.0f} s")
if skipped:
    print("skipped:", "; ".join(skipped))
if "--site" in sys.argv:
    subprocess.run(["node", str(ROOT / "belmont/walk/bundle.mjs")], check=True)
