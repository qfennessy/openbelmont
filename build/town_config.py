"""The town being built, from town.json. TOWN_DIR names another town's folder, with its own town.json, raw/, data/
and dist/; without it the town is this repository's."""
import json, os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HOME = Path(os.environ.get("TOWN_DIR") or ROOT).resolve()
TOWN = json.loads((HOME / "town.json").read_text())
NAME, KIND = TOWN["name"], TOWN["kind"]
OX, OY = ORIGIN = tuple(TOWN["origin"])
assert TOWN["crs"] == 2249, "only the Massachusetts Mainland grid is handled (belmont/walk/src/vehicles.mjs)"


def own(part):
    """Whether the town has this part of its own: a source or a step that not every town has."""
    return part in TOWN.get("own", [])
