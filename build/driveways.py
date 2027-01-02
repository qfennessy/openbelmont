"""Driveways, read from the State's aerial pictures: python3 build/driveways.py <raw> <data>

No record holds Belmont's driveways, so these are estimates. Run it after town_streets.py. The pictures are of spring 2025
(MassGIS, 15 cm), and an edge may be a foot or two off where a house leans over it in the picture.

  data/walk/driveways.json   for each driveway the building that it belongs to, its outline on the lot up to the sidewalk, and its
                             mouth: the piece between the sidewalk and the curb, which is lowered there
"""
import json, sys
from pathlib import Path
import numpy as np
import shapely
from shapely.geometry import LineString, Point, Polygon

SOURCE = "MassGIS, aerial pictures of Massachusetts, spring 2025"
REACH, FLARE = 24, 1.0  # feet from the lot to the curb at most, and how much wider the mouth is at the curb on each side
L = lambda g: np.asarray(g).reshape(-1, 2) / 10

# Read by eye from the pictures, where someone who knows the house confirmed it. In feet on the grid of the map. The first two points
# are the edge at the sidewalk. The pictures lean: a roof there lies up to 5 ft beside its walls.
BY_EYE = {
    "34 Palfrey Rd": [(526.3, -4592.8), (518.0, -4589.7), (515.2, -4602.0), (514.3, -4614.2), (504.3, -4640.5), (494.0, -4643.9),
                      (488.5, -4650.5), (481.4, -4655.3), (500.2, -4662.5), (502.0, -4662.3)],
}


class Street:
    """The edge of the pavement and the sidewalks."""

    def __init__(self, data):
        pave = json.load(open(data / "city/pavement.json"))["features"]
        self.edges = [LineString(L(f["g"][0])) for f in pave if f["p"]["part"] == "edge"]
        self.kerbs = [bool(f["p"]["kerb"]) for f in pave if f["p"]["part"] == "edge"]
        self.tree = shapely.STRtree(self.edges)
        self.walks = shapely.STRtree([Polygon(L(f["g"][0])).buffer(0) for f in json.load(open(data / "city/sidewalks.json"))["features"]])

    def mouth(self, a, b):
        """Between the far side of the sidewalk and the curb: four points, the two at the curb first. a-b is the edge of the driveway at
        the near side of the sidewalk. None where no curb is near."""
        a, b = np.array(a), np.array(b)
        along = (b - a) / np.linalg.norm(b - a)
        for out in (np.array([along[1], -along[0]]), np.array([-along[1], along[0]])):
            ends, past = [], []
            for p, side in ((a, -FLARE), (b, FLARE)):
                ray = LineString([p + along * side, p + along * side + out * REACH])
                hits = [(Point(p + along * side).distance(ray.intersection(self.edges[i])), i) for i in self.tree.query(ray, predicate="intersects")]
                if not hits:
                    break
                curb = min(hits)[0]
                ray = LineString([p, p + out * curb])
                walk = [shapely.get_coordinates(ray.intersection(self.walks.geometries[i])) for i in self.walks.query(ray, predicate="intersects")]
                ends.append(p + along * side + out * curb)
                past.append(p + out * max([0, *(float((w - p) @ out) for c in walk for w in c)]))
            if len(ends) == 2:
                return [*ends, past[1], past[0]]
        return None


def addresses(data):
    """The largest building at each address."""
    f, size, out = json.load(open(data / "walk/fronts.json")), {}, {}
    for t in (data / "walk/tiles").glob("*.json"):
        for tile in json.load(open(t)).values():
            for b in tile["b"]:
                size[b[0]] = sum(Polygon(L(p[0])).area for p in b[5] if len(p[0]) >= 6)
    for row, parcel, *_ in f["structures"]:
        at = f["parcels"][parcel][8]
        if at and size.get(row, 0) > size.get(out.get(at), 0):
            out[at] = row
    return out


def main(raw, data):
    street, rows, lost = Street(data), [], []
    homes = addresses(data)
    for address, ring in BY_EYE.items():
        mouth = street.mouth(ring[0], ring[1])
        if mouth is None or address not in homes:
            lost.append(address)
            continue
        rows.append([homes[address], *([round(float(v) * 10) for p in g for v in p] for g in (ring, mouth))])
    if lost:
        sys.exit(f"no curb or no house for {lost}")
    out = dict(source=SOURCE, read="Read by eye. An edge may be a foot or two off", fields=["building row", "outline on the lot", "mouth at the curb"], rows=rows)
    (data / "walk/driveways.json").write_text(json.dumps(out, separators=(",", ":")) + "\n")
    print(f"{len(rows)} driveways")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
