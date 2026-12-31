"""Tie a model to its building in Belmont's own data. Takes the place of Open Cambridge's identity.py. Standard library only."""
import hashlib, json, re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def source_rows(root=ROOT):
    """(date of the data, {row: (record ID, parcel)}) from the walk's own files."""
    fronts = json.loads((root / "data/walk/fronts.json").read_text())
    parcel = {row: fronts["parcels"][k][0] for row, k, *_ in fronts["structures"]}
    rows = {}
    for f in sorted((root / "data/walk/tiles").glob("*.json")):
        for tile in json.loads(f.read_text()).values():
            for b in tile["b"]:
                rows[b[0]] = (b[1], parcel.get(b[0], ""))
    return fronts["snapshot"], rows


def require_row(record, source):
    """Rows are renumbered when the data is rebuilt, so the record ID and parcel must still agree."""
    snapshot, rows = source
    row = record["row"]
    if rows.get(row) != (record["building_id"], record["lot"]) or record.get("snapshot") != snapshot:
        raise ValueError(f"Row {row!r} is not the same building in data/walk now. Start again from the photos.")


def require_local_photos(directory, facts):
    """A reading is in pixels, so the photo must be the one that was read."""
    for photo in facts["photos"]:
        name = photo["file"]
        if not re.fullmatch(r"photo-[0-9]+[.]png", name):
            raise ValueError(f"Unexpected photo name {name!r}.")
        image = directory / name
        if not image.is_file() or hashlib.sha256(image.read_bytes()).hexdigest() != photo["prepared_sha256"]:
            raise ValueError(f"Missing or edited photo {name}. Start again from the photos.")
