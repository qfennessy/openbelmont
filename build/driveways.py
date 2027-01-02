"""Driveways, read from the State's aerial pictures: python3 build/driveways.py <raw> <data>

No record holds Belmont's driveways, so these are estimates. Run it after town_streets.py and town_trees.py, and before
front_paths.mjs. It starts from the garages: about 2,300 small buildings share a lot with a house, and a driveway has to reach them.
Between each garage and its street the pictures of spring 2025 (MassGIS, 15 cm) are turned into an upright strip. The easiest way
through the strip over ground that looks like paving is the driveway. It is kept only where the whole way looks paved, has two clear
edges, stays on its own lot and is as wide as a car. Everything else is left out, because a false driveway is worse than none.

build/saved/driveway-checks.json holds 96 that were looked at by eye, on squares of town that held() keeps apart: 92 right, 2 wrong and
2 not clear.

  data/walk/driveways.json   for each driveway the building that it belongs to, its outline on the lot up to the sidewalk, and its
                             mouth: the piece between the sidewalk and the curb, which is lowered there
"""
import json, sys, warnings
from multiprocessing import Pool
from pathlib import Path
import numpy as np
import shapely
from scipy.ndimage import gaussian_filter, gaussian_filter1d, median_filter, uniform_filter1d
from shapely.geometry import LineString, Point, Polygon
from aerial import Pictures

warnings.filterwarnings("ignore", "Dataset has no geotransform")
SOURCE = "MassGIS, aerial pictures of Massachusetts, spring 2025"
REACH, FLARE = 26, 1.0  # feet from the lot to the curb at most, and how much wider the mouth is at the curb on each side
STEP, SIDE = 0.5, 34  # feet between two looks, and how far to each side of the garage
L = lambda g: np.asarray(g, float).reshape(-1, 2) / 10

# Read by eye from the pictures. In feet on the grid of the map. The first two points are the edge at the sidewalk. The pictures lean: a roof there lies up to 5 ft beside its walls.
BY_EYE = {
    "34 Palfrey Rd": [(526.3, -4592.8), (518.0, -4589.7), (515.2, -4602.0), (514.3, -4614.2), (504.3, -4640.5), (494.0, -4643.9),
                      (488.5, -4650.5), (481.4, -4655.3), (500.2, -4662.5), (502.0, -4662.3)],
}


class Town:
    """Lots, buildings, sidewalks, listed trees and the edge of the pavement."""

    def __init__(self, data):
        self.lots, self.built = [], []
        for f in sorted((data / "walk/tiles").glob("*.json")):
            for t in json.load(open(f)).values():
                for b in t["b"]:
                    parts = [Polygon(L(p[0])).buffer(0) for p in b[5] if len(p[0]) >= 8]
                    if parts:
                        self.built.append((b[0], max(parts, key=lambda a: a.area)))
                self.lots += [(p[0], Polygon(L(g[0])).buffer(0)) for p in t["p"] for g in p[3] if len(g[0]) >= 8]
        pave = [f for f in json.load(open(data / "city/pavement.json"))["features"] if f["p"]["part"] == "edge"]
        self.edges, self.curb = [LineString(L(f["g"][0])) for f in pave], [bool(f["p"]["kerb"]) for f in pave]
        trees = json.load(open(data / "city/trees.json"))
        x, y, kind = (trees["fields"].index(f) for f in ("east", "north", "Common_Name"))
        gone = lambda r: r[kind] is not None and trees["strings"][r[kind]].lower().startswith(("vacant site", "stump"))
        self.trunks = shapely.STRtree([Point(r[x] / 10, r[y] / 10) for r in trees["trees"] if not gone(r)])
        self.by_lot, self.by_built, self.by_edge = (shapely.STRtree(s) for s in ([q for _, q in self.lots], [q for _, q in self.built], self.edges))
        self.walks = shapely.STRtree([Polygon(L(f["g"][0])).buffer(0) for f in json.load(open(data / "city/sidewalks.json"))["features"]])

    def mouth(self, a, b):
        """Between the far side of the sidewalk and the curb: four points, the two at the curb first. a-b is the edge of the driveway at
        the near side of the sidewalk. None where no pavement is near, and [] where the street has no curb."""
        a, b = np.array(a), np.array(b)
        along = (b - a) / np.linalg.norm(b - a)
        for out in (np.array([along[1], -along[0]]), np.array([-along[1], along[0]])):
            ends, past, curb = [], [], True
            for p, side in ((a, -FLARE), (b, FLARE)):
                ray = LineString([p + along * side, p + along * side + out * REACH])
                hits = [(Point(p + along * side).distance(ray.intersection(self.edges[i])), i) for i in self.by_edge.query(ray, predicate="intersects")]
                if not hits:
                    break
                far, i = min(hits)
                curb = curb and self.curb[i]
                ray = LineString([p, p + out * far])
                walk = [shapely.get_coordinates(ray.intersection(self.walks.geometries[i])) for i in self.walks.query(ray, predicate="intersects")]
                ends.append(p + along * side + out * far)
                past.append(p + out * max([0, *(float((w - p) @ out) for c in walk for w in c)]))
            if len(ends) == 2:
                return [*ends, past[1], past[0]] if curb else []
        return None

    def garages(self):
        """Each small building that shares a lot with a house: what has to be known to look for its driveway."""
        seen = set()
        for name, lot in self.lots:
            if name in seen or lot.geom_type != "Polygon" or lot.area > 60000:
                continue
            on = sorted((self.built[i] for i in self.by_built.query(lot, predicate="intersects") if self.built[i][1].intersection(lot).area > 0.5 * self.built[i][1].area), key=lambda b: -b[1].area)
            near = [self.edges[i] for i in self.by_edge.query(lot.buffer(32))]
            if len(on) < 2 or on[0][1].area < 500 or not near:
                continue
            seen.add(name)
            around = [self.built[i] for i in self.by_built.query(lot.buffer(60))]
            for row, shape in on[1:]:
                if 160 < shape.area < min(1100, 0.8 * on[0][1].area):
                    yield dict(house=on[0][0], garage=row, shape=shape, lot=lot, edges=near, built=[q for r, q in around if r != row])


def strip(g, pictures):
    """The ground between the street and the garage, upright: a row every half foot from the curb (v = 0) to the garage door, and
    SIDE feet to both sides (s). The door is the side that reaches a street by the shortest way. None where no side does."""
    box = shapely.get_coordinates(g["shape"].minimum_rotated_rectangle)[:4]
    best = None
    for k in range(4):
        a, b = box[k], box[(k + 1) % 4]
        wide, mid = np.linalg.norm(b - a), (a + b) / 2
        u = (b - a) / wide
        n = np.array([u[1], -u[0]])
        n = n if (mid - box.mean(0)) @ n > 0 else -n
        ray = LineString([mid, mid + n * 200])
        hits = [np.linalg.norm(q - mid) for e in g["edges"] for q in shapely.get_coordinates(ray.intersection(e))]
        if wide >= 8 and hits and min(hits) > 12 and (best is None or min(hits) < best[0]):
            best = min(hits), wide, u, n, mid
    if best is None:
        return None
    far, wide, u, n, mid = best
    v, s = np.arange(-6, far + 2, STEP), np.arange(-SIDE, SIDE, STEP)
    points = mid + n * (far - v)[:, None, None] + u * s[None, :, None]
    flat = shapely.points(points.reshape(-1, 2))
    walls = np.zeros(len(flat), bool)
    for q in g["built"]:
        walls |= shapely.contains(q.buffer(0.3), flat)
    return dict(far=far, wide=wide, v=v, s=s, points=points, color=pictures.sample(points).astype(np.float32), walls=walls.reshape(points.shape[:2]),
                off=shapely.distance(g["lot"], flat).reshape(points.shape[:2]), own=LineString([mid + n, mid + n * far]).intersection(g["lot"].buffer(3)).length / far)


def unlike_paving(t):
    """0 where the ground has the gray of the street in the same light, up to about 1 where it is brown or green."""
    color = gaussian_filter(t["color"], (1, 1, 0))
    light = color.mean(-1) + 15
    warm, green = (color[..., 0] - color[..., 2]) / light, (color[..., 1] - (color[..., 0] + color[..., 2]) / 2) / light
    street = t["v"] < -1
    return np.clip((warm - np.median(warm[street]) - 0.05) / 0.12, 0, 1) * 0.7 + np.clip((green - np.median(green[street]) - 0.02) / 0.05, 0, 1) * 0.5


def way(t, bad):
    """The easiest way, as wide as a car, from the street to the garage door: its column in each row, and the cost there."""
    v, s = t["v"], t["s"]
    cost = uniform_filter1d(bad + t["walls"] * 3 + np.clip(t["off"] - 1, 0, 4) * (v > 10)[:, None] * 0.5, 16, axis=1, mode="nearest")
    rows = np.flatnonzero((v >= 0) & (v <= t["far"] - 1))
    total, back = cost[rows[0]], []
    for r in rows[1:]:
        before = np.stack([np.r_[np.inf, total[:-1]] + 0.12, total, np.r_[total[1:], np.inf] + 0.12])
        back.append(before.argmin(0) - 1)
        total = before.min(0) + cost[r]
    k = int((total + 99 * (np.abs(s) > max(t["wide"] / 2 - 3.5, 1))).argmin())
    path = [k]
    for b in back[::-1]:
        k += b[k]
        path.append(k)
    path = np.array(path[::-1])
    return rows, path, cost[rows, path]


def read(t):
    """The left and right edge (feet to the side) in each row, and how sure it is."""
    bad, v, s = unlike_paving(t), t["v"], t["s"]
    rows, path, cost = way(t, bad)
    n, feet, mid = len(s), v[rows], s[path]
    wall = t["walls"] | ((t["off"] > 1) & (v > 12)[:, None])
    at = lambda x: np.clip(((x - s[0]) / STEP).round().astype(int), 0, n - 1)

    def room(row, x):
        """From wall to wall around x, in feet. None where the whole row is wall."""
        i, free = int(at(np.float64(x))), np.flatnonzero(~wall[row])
        if not len(free):
            return None
        i = free[np.abs(free - i).argmin()]
        shut = np.flatnonzero(wall[row])
        return s[max(shut[shut < i], default=-1) + 1], s[min(shut[shut > i], default=n) - 1] + STEP

    # From the curb to where a house begins beside it: two straight edges where the color changes most.
    color = gaussian_filter(t["color"], (1.5, 0.7, 0))
    change = np.minimum(np.pad(np.linalg.norm(color[:, 3:] - color[:, :-3], axis=-1), ((0, 0), (1, 2))), 40)
    beside = np.array([t["walls"][r, max(p - 14, 0):p + 15].any() for r, p in zip(rows, path)]) & (feet > 14)
    f = min(max(int(beside.argmax()) if beside.any() else len(rows), 24), 90, len(rows))
    front, down = rows[:f:2], np.linspace(0, 1, len(rows[:f:2]))
    near, far = np.median(mid[:12]), np.median(mid[max(f - 12, 0):f])
    sums, best = np.cumsum(np.pad(bad, ((0, 0), (1, 0))), 1), (-9,)
    for w in np.arange(8, 21, 1.0):
        for a in np.arange(-6, 7, 1.0):
            for b in np.arange(-6, 7, 1.0):
                if abs(b - a) > 7:
                    continue
                x = near + a - w / 2 + (far + b - near - a) * down
                i, j = at(x), at(x + w)
                left, right = change[front, i], change[front, j]
                edge = (np.minimum(left, right).mean() / 2 + (left.mean() + right.mean()) / 4) / 40
                score = edge - 0.8 * ((sums[front, j] - sums[front, i]) / np.maximum(j - i, 1)).mean() - 0.004 * abs(w - 10) - 0.005 * (abs(a) + abs(b))
                if score > best[0]:
                    best = score, w, near + a - w / 2, far + b - w / 2, edge
    _, w, x0, x1, edge = best
    lo = np.interp(np.arange(len(rows)), [0, f - 1], [x0, x1])
    hi = lo + w
    # Beside the house and behind it: the easiest way, one car wide, between the walls. In front of the garage it opens to the door.
    center, one = gaussian_filter1d(median_filter(mid, 15, mode="nearest"), 6, mode="nearest"), min(w, 11)
    door, open_ = min(t["wide"] / 2, 10) - 0.5, np.clip((feet - t["far"] + 16) / 8, 0, 1)
    for k in range(f, len(rows)):
        span = room(rows[k], center[k])
        if span is None:
            return None
        half = min(one, span[1] - span[0]) / 2
        c = np.clip(center[k], span[0] + half, span[1] - half)
        a, b = min(c - half, (c - half) * (1 - open_[k]) - door * open_[k]), max(c + half, (c + half) * (1 - open_[k]) + door * open_[k])
        lo[k], hi[k] = np.clip(a, lo[k - 1] - 0.35, lo[k - 1] + 0.35), np.clip(b, hi[k - 1] - 0.35, hi[k - 1] + 0.35)  # no sharp corner
    lo[f // 2:], hi[f // 2:] = gaussian_filter1d(lo, 4, mode="nearest")[f // 2:], gaussian_filter1d(hi, 4, mode="nearest")[f // 2:]
    for k, r in enumerate(rows):
        span = room(r, (lo[k] + hi[k]) / 2)
        if span is None:
            return None
        lo[k], hi[k] = max(lo[k], span[0]), min(hi[k], span[1])
    i, j = at(lo), at(hi)
    return dict(rows=rows, lo=lo, hi=hi, cost=cost.mean(), worst=uniform_filter1d(cost, 12, mode="nearest").max(), edge=edge, narrow=(hi - lo).min(),
                fill=np.mean([bad[r, a:b].mean() if b > a else 1 for r, a, b in zip(rows, i, j)]), walled=wall[rows, at((lo + hi) / 2)].mean())


def sure(t, d):
    """The bar. Set on the squares of town that held() leaves out, and then measured on the others."""
    return d["cost"] < 0.06 and d["worst"] < 0.25 and d["fill"] < 0.1 and d["walled"] < 0.02 and d["edge"] > 0.3 and d["narrow"] >= 7 and t["own"] > 0.85 and t["far"] > 28


def held(x, y):
    """Squares of 1,500 ft, a third of the town, on which nothing above was set."""
    return (int(x // 1500) * 7 + int(y // 1500) * 13) % 3 == 0


def look(job):
    g, pictures = job
    t = strip(g, pictures)
    d = t and read(t)
    if not d or not sure(t, d):
        return None
    k = np.arange(len(d["rows"]))
    place = lambda x: np.array([t["points"][r, 0] + (t["points"][r, -1] - t["points"][r, 0]) * (a - t["s"][0]) / (t["s"][-1] - t["s"][0]) for r, a in zip(d["rows"], x)])
    return dict(house=g["house"], garage=g["garage"], left=place(d["lo"]), right=place(d["hi"]), feet=t["v"][d["rows"]])


def outline(town, d, why):
    """The outline on the lot and the mouth, or None with the reason counted."""
    left, right, feet = np.round(d["left"] * 2) / 2, np.round(d["right"] * 2) / 2, d["feet"]  # half a foot: no finer than the pictures allow, and quicker to load
    no = lambda reason: why.__setitem__(reason, why.get(reason, 0) + 1)
    middle = shapely.points((left + right) / 2)
    walk = np.zeros(len(feet), bool)
    for i in town.walks.query(LineString((left + right) / 2), predicate="intersects"):
        walk |= shapely.intersects(town.walks.geometries[i], middle) & (feet < 24)
    start = int(np.flatnonzero(walk)[-1]) + 1 if walk.any() else int(np.searchsorted(feet, 3))
    mouth = town.mouth(left[start], right[start])
    if mouth is None:
        return no("no pavement near")
    if not mouth:  # no curb: straight on to the pavement
        start, mouth = 0, None
    ring = shapely.make_valid(Polygon([*left[start:], *right[start:][::-1]]))
    lot = max((town.lots[i][1] for i in town.by_lot.query(shapely.points(d["right"][-4] / 2 + d["left"][-4] / 2), predicate="intersects")), key=lambda q: q.area, default=None)
    off = [town.built[i][1].buffer(0.5) for i in town.by_built.query(ring, predicate="intersects")]
    off += [q for q in (town.lots[i][1] for i in town.by_lot.query(ring, predicate="intersects")) if lot is None or q.intersection(lot).area < 0.5 * min(q.area, lot.area)]
    ring = ring.difference(shapely.union_all(off)) if off else ring
    ring = max(getattr(ring, "geoms", [ring]), key=lambda q: q.area)
    ring = Polygon(np.round(shapely.get_coordinates(ring.exterior) * 2) / 2).simplify(0.6)
    if ring.geom_type != "Polygon" or not ring.is_valid or ring.area < 0.8 * np.linalg.norm(right - left, axis=1)[start:].mean() * (feet[-1] - feet[start]):
        return no("a building or another lot in the way")
    if len(town.trunks.query(ring.buffer(1), predicate="intersects")) or mouth and len(town.trunks.query(Polygon(mouth).buffer(1), predicate="intersects")):
        return no("a tree on the Town's list")
    return list(ring.exterior.coords)[:-1], mouth or []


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
    town, rows, lost, why = Town(data), {}, [], {}
    homes, flat = addresses(data), lambda g: [round(float(v) * 10) for p in g for v in p[:2]]
    for address, ring in BY_EYE.items():
        mouth = town.mouth(ring[0], ring[1])
        if not mouth or address not in homes:
            lost.append(address)
            continue
        rows[homes[address]] = [homes[address], flat(ring), flat(mouth)]
    if lost:
        sys.exit(f"no curb or no house for {lost}")
    jobs = [(g, Pictures(raw)) for g in town.garages()]
    with Pool(8) as pool:
        found = [d for d in pool.imap(look, jobs, chunksize=20) if d]
    # Seen to be wrong when they were looked at on the pictures.
    checks = json.load(open(Path(__file__).parent / "saved/driveway-checks.json"))
    wrong = {*checks["wrong"], *checks["second"]["wrong"]}
    for d in found:
        if d["house"] in wrong:
            why["looked wrong by eye"] = why.get("looked wrong by eye", 0) + 1
            continue
        made = d["house"] not in rows and outline(town, d, why)
        if made:
            rows[d["house"]] = [d["house"], *map(flat, made)]
    out = dict(source=SOURCE, read="Read by computer from garage to street (build/driveways.py). Not a record. An edge may be a foot or two off",
               fields=["building row", "outline on the lot", "mouth at the curb"], rows=sorted(rows.values()))
    (data / "walk/driveways.json").write_text(json.dumps(out, separators=(",", ":")) + "\n")
    print(f"{len(jobs)} garages on a lot with a house, {len(found)} with a clear driveway, {len(rows)} driveways written. Left out: {why}")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
