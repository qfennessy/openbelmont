"""The height of the sidewalks, for level_streets.py: each one flat from side to side, close to the height of the street's edge.

The USGS ground survey (dem.tif) has a point every 10 ft, and blurs a bank beside a sidewalk over the sidewalk itself. So the height
of a sidewalk is read along its middle, and may leave the height of the pavement's edge by no more than LIFT feet, plus VERGE feet for
each foot of grass between the two. One that runs far from the street keeps the height it was surveyed at. The grass behind the sidewalk takes the rest of the climb.
"""
import json

import numpy as np
from rasterio.features import rasterize
from rasterio.transform import from_origin
from scipy.ndimage import distance_transform_edt, map_coordinates
from scipy.spatial import cKDTree
from shapely import make_valid
from shapely.geometry import Polygon

REACH = 45                # feet from the middle of a street to look for its sidewalk
LIFT, VERGE = 0.1, 0.06  # feet
WIDE, OWN = 8, 0.5         # feet: behind more grass than this a sidewalk has a height of its own, up or down the bank beside the street
RIM = 7.1                 # feet: posts this close to a sidewalk are set level with it
BANK = 1.2                # feet the ground may climb or fall for each foot behind that, so the bank is a slope and not a cliff
HOUSE, STEEP = 5, 3       # feet: this close to a house the bank may climb STEEP feet for each foot, so that the wall stands in the ground the survey found there
PATH = 12                 # feet: sidewalk farther than this from the middle of any is a path up to a door, and climbs with the ground
WIDEST = 16               # feet: a wider run of sidewalk is one seen along its length, at a corner
ALONG = 12                # feet: how far along a street one reading counts


def houses(folder):
    """The outline of every building, from the tiles that build_data.py wrote."""
    for f in sorted(folder.glob("*.json")):
        for tile in json.loads(f.read_text()).values():
            for b in tile["b"]:
                r = np.reshape(b[5][0][0], (-1, 2)) / 10
                if len(r) > 2:
                    yield make_valid(Polygon(r))


def polygons(path, part=None):
    for f in json.loads(path.read_text())["features"]:
        if part and f["p"]["part"] != part:
            continue
        r = [np.reshape(r, (-1, 2)) / 10 for r in (f["g"] if isinstance(f["g"][0], list) else [f["g"]])]
        if len(r[0]) > 2:
            yield make_valid(Polygon(r[0], [h for h in r[1:] if len(h) > 2]))


class Walks:
    """middle, side: points along the streets and the way across; half: feet of street to each side; own(k, out): the street's height."""

    def __init__(self, folder, box, middle, side, half, own, survey):
        west, north, wide, high = box
        self.west, self.north = west, north
        at = dict(out_shape=(int(high), int(wide)), transform=from_origin(west, north, 1, 1), dtype="uint8")
        road = rasterize(polygons(folder / "pavement.json", "road"), **at)
        walk = rasterize(polygons(folder / "sidewalks.json"), **at)
        self.road, self.walk = road.astype(bool), walk.astype(bool) & ~road.astype(bool)
        self.house = np.minimum(distance_transform_edt(~rasterize(houses(folder.parent / "walk" / "tiles"), **at).astype(bool)).astype("float32"), 60)
        offs = np.arange(0, REACH + 1)
        found = []
        for sign in (1, -1):
            p = middle[:, None] + (side * sign)[:, None] * offs[None, :, None]
            r, w = self.look(self.road, p), self.look(self.walk, p)
            # The pavement ends where the next 2 ft are not pavement. Then the first sidewalk, before any other pavement.
            r, w = r.astype(bool), w.astype(bool)
            r |= ~r[:, :1] & (offs <= half[:, None])  # outside Belmont the Town maps no pavement
            out = ~r[:, 1:-1] & ~r[:, 2:]
            e = np.where(out.any(1), out.argmax(1), 0)
            past = offs >= e[:, None]
            a = np.where((w & past).any(1), (w & past).argmax(1), 0)
            beyond = ~w & (offs >= a[:, None])
            b = np.where(beyond.any(1), beyond.argmax(1) - 1, REACH)
            other = (r & (offs > e[:, None]) & (offs < a[:, None])).any(1)
            k = np.flatnonzero((e >= 4) & (a > 0) & (b - a <= WIDEST) & (b < REACH) & ~other)
            found.append(np.c_[k, np.full(len(k), sign), e[k], a[k], b[k]])
        k, sign, e, a, b = np.vstack(found).T
        mid = (a + b) / 2
        self.center = middle[k] + side[k] * (sign * mid)[:, None]
        self.along = np.c_[side[k][:, 1], -side[k][:, 0]]
        r, c = np.floor(north - self.center[:, 1]).astype(int), np.floor(self.center[:, 0] - west).astype(int)
        by_street = np.ones(self.walk.shape, bool)
        by_street[r, c] = False
        by_street = distance_transform_edt(by_street) <= PATH
        self.far = np.minimum(distance_transform_edt(~(self.walk & by_street)).astype("float32"), 60)
        edge = own(k, sign * np.minimum(e, half[k] + 2))
        room = LIFT + VERGE * (a - e) + OWN * np.maximum(a - e - WIDE, 0)
        rise = np.clip(survey(self.center) - edge, -room, room)
        # One reading stands for 12 ft to each side of it, so that the sidewalk does not ripple.
        tree = cKDTree(self.center)
        near = tree.query_ball_point(self.center, ALONG)
        self.level = edge + np.array([rise[n].mean() for n in near])
        ends = survey(middle[k] + self.along * 10) - survey(middle[k] - self.along * 10)
        self.grade = np.clip(ends / 20, -0.15, 0.15)
        self.tree = tree
        # Points all over the sidewalks, and the way across the nearest street at each.
        r, c = np.nonzero(self.walk[::3, ::3])
        p = np.c_[west + c * 3 + 0.5, north - r * 3 - 0.5]
        far, k = cKDTree(middle).query(p, distance_upper_bound=60)
        ok = np.isfinite(far)
        self.points, self.across = p[ok], side[k[ok]]

    def look(self, grid, p):
        r, c = np.floor(self.north - p[..., 1]).astype(int), np.floor(p[..., 0] - self.west).astype(int)
        ok = (r >= 0) & (c >= 0) & (r < grid.shape[0]) & (c < grid.shape[1])
        return np.where(ok, grid[np.clip(r, 0, grid.shape[0] - 1), np.clip(c, 0, grid.shape[1] - 1)], 0)

    def height(self, p):
        """The height of the sidewalk at or beside each point, and whether there is one within RIM feet. Not on pavement."""
        z = self.nearest(p, np.flatnonzero((self.look(self.far, p) <= RIM) & ~self.look(self.road, p).astype(bool)))
        return z, ~np.isnan(z)

    def bank(self, p, z):
        """Heights z at points behind a sidewalk, no higher or lower than a slope of BANK, or STEEP beside a house, that starts RIM feet from it."""
        far = map_coordinates(self.far, [self.north - p[:, 1] - 0.5, p[:, 0] - self.west - 0.5], order=1, mode="nearest")
        level = self.nearest(p, np.flatnonzero(far < 25))
        room = np.where(self.look(self.house, p) <= HOUSE, STEEP, BANK) * np.maximum(far - RIM, 0)
        return np.where(np.isnan(level), z, np.clip(z, level - room, level + room))

    def nearest(self, p, q):
        """The height of the sidewalk nearest to the points p[q], carried on along the street. NaN for the rest."""
        z = np.full(len(p), np.nan)
        far, k = self.tree.query(p[q], 8, distance_upper_bound=40)
        seen = np.isfinite(far)
        k = np.where(seen, k, 0)
        d = p[q][:, None] - self.center[k]
        ahead = np.clip((d * self.along[k]).sum(-1), -ALONG, ALONG)
        w = np.where(seen, 1 / (far ** 2 + 4), 0)
        some = w.sum(1) > 0
        z[q[some]] = ((self.level[k] + self.grade[k] * ahead) * w).sum(1)[some] / w.sum(1)[some]
        return z
