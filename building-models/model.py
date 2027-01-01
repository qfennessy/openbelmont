#!/usr/bin/env python3
"""Turn photos from the Belmont photo app into measured 3D models of buildings.

python building-models/model.py start belmont-photos.zip
      for each building in the export: outline, laser points, a drafted shape, and read.png to read the photo from
(look at raw/models/<row>/read.png and write reading.json beside it, as READING.md explains)
python building-models/model.py finish raw/models/8577 --by-hand        or --model NAME --thinking LEVEL
      merges the reading, finds where the photo was taken from, builds model.glb and the pictures to check
python building-models/model.py save raw/models/8577
      writes building-models/specs/8577.json, the small file to commit. It holds no photo
"""
import copy, importlib, json, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import apply, gather, identity, made

STEPS = ("solve", "build", "look", "panes", "drape", "paint", "check", "gate")


def run(name, d):
    print(f"\n[{name}]", flush=True)
    importlib.import_module(name).main(str(d))


def start(path):
    for d in gather.main(path):
        for name in ("survey", "draft", "sheet"):
            run(name, d)
        print(f"\nNext: look at {d}/read.png and write {d}/reading.json, as READING.md explains.")


def finish(d, who):
    import render

    if not who:
        sys.exit(made.WHO)
    facts = json.loads((d / "facts.json").read_text())
    identity.require_row(facts, identity.source_rows())
    identity.require_local_photos(d, facts)
    apply.apply_reading(d, copy.deepcopy(json.loads((d / "reading.json").read_text())), who)
    render.install()
    for name in STEPS:
        run(name, d)
    print(f"\nLook at compare.png, windows.png, drape.png and views.png in {d}")


def record(d):
    """What it takes to rebuild and check the model. No photo, and nothing about who took it."""
    facts, spec, check, solved, gate = (json.loads((d / f"{n}.json").read_text()) for n in ("facts", "spec", "check", "solved", "gate"))
    return dict(address=facts["address"], snapshot=facts["snapshot"], row=facts["row"], building_id=facts["building_id"], lot=facts["lot"], units="US survey feet",
                frame=facts["frame"], checked=facts["checked"],
                sources=dict(laser=facts["laser"], photos=[{k: p[k] for k in ("file", "view", "taken", "sha256")} for p in facts["photos"]]),
                made_with=made.made_with(d), check=check, gate={k: gate[k] for k in ("pass", "why") if k in gate}, cameras=solved["cameras"], spec=spec)


def save(d):
    if made.load(d / "made.json").get("spec") != made.spec_digest(d):
        sys.exit("spec.json changed after the model was built. Run finish again.")
    r = record(d)
    for p in made.problems(r):
        print("Before sharing:", p)
    f = HERE / "specs" / f"{r['row']}.json"
    f.parent.mkdir(exist_ok=True)
    f.write_text(json.dumps(r, indent=1) + "\n")
    print(f"{f}: {f.stat().st_size // 1024} KB")


if __name__ == "__main__":
    who, args = made.flags(sys.argv[1:])
    if len(args) != 2 or args[0] not in ("start", "finish", "save"):
        sys.exit(__doc__)
    try:
        if args[0] == "start":
            start(args[1])
        elif args[0] == "finish":
            finish(Path(args[1]).resolve(), who)
        else:
            save(Path(args[1]).resolve())
    except ValueError as e:
        sys.exit(str(e))
