"""Opening views: python3 build/views.py. Each stands on the nearest street or path to its place and faces it."""
import json, math
from pathlib import Path
import pyproj
from places import PLACES
from town_config import HOME, ROOT

to = pyproj.Transformer.from_crs(4326, 2249, always_xy=True).transform
O = json.load(open(HOME / "data/walk/manifest.json"))["origin"]


def local(lon, lat):
    x, y = to(lon, lat)
    return x - O[0], y - O[1]


ways = [f for k in ("streets", "paths") for f in json.load(open(HOME / f"data/osm/{k}.json"))["features"] if f["kind"] == "line"]
out = []
for key, _, lon, lat, street, look in PLACES:
    x, y = local(lon, lat)
    best = None
    for f in ways:
        t = f["tags"]
        if t.get("highway") in ("construction", "proposed", "raceway") or street and t.get("name") != street:
            continue
        for g in f["g"]:
            p = [(g[i] / 10, g[i + 1] / 10) for i in range(0, len(g), 2)]
            for (ax, ay), (bx, by) in zip(p, p[1:]):
                n = (bx - ax) ** 2 + (by - ay) ** 2
                u = max(0, min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / n)) if n else 0
                q = (ax + u * (bx - ax), ay + u * (by - ay))
                if not best or math.dist(q, (x, y)) < best[0]:
                    best = (math.dist(q, (x, y)), q, t.get("name") or t["highway"])
    d, q, name = best
    lx, ly = local(*look)
    h = round(math.degrees(math.atan2(lx - q[0], ly - q[1]))) % 360
    print(key, round(d), "ft from", name, "facing", h)
    out.append(f'  "{key}": {{x: {q[0]:.0f}, y: {q[1]:.0f}, heading: {h}, street: {json.dumps(name)}}},')
# Another town keeps its own beside its town.json, and bundle.mjs takes it from there.
(HOME / "views.mjs" if HOME != ROOT else ROOT / "belmont/walk/src/views.mjs").write_text("""// Opening views for the named places, written by build/views.py: a point on a mapped street and a heading.
// These are camera choices, not records.
//
// Interface: viewFor(key) -> {x, y, heading, street} in local feet, headings clockwise from north, or null.

export const VIEWS = {
""" + "\n".join(out) + """
};

export function viewFor(key) {
  return (key && VIEWS[key]) || null;
}
""")
