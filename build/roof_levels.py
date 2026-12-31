"""Measure roofs in the laser survey, after build_data.py: python3 build/roof_levels.py <raw> <data>

An outline has one height, but many large buildings have several roof levels: a tower on a low base, or a wing.
This writes data/walk/levels.json, which cuts such an outline into parts, each with its own measured roof. It also
puts the measured height in data/walk/heights.json wherever the survey shows a roof, because the heights that
build_data.py finds are mostly estimates. A replaced row keeps the old figure as its fourth value, so running this
again gives the same answer.

The survey is USGS lidar of 2021, public domain, from the open copy on Amazon S3. It is read to DEPTH, about five points
to a square metre, and only near the outlines. The first run downloads about 400 MB and keeps what it needs in <raw>/lidar.npz.
A building newer than the survey, or with no clear roof in it, keeps its estimate, unless PLANS gives its roofs from the
drawings filed with the Town. Trees are told from roofs by their echoes: a roof sends one
echo back, and a tree several.
"""
import json, shutil, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
import pyproj, shapely
from scipy import ndimage
from shapely.geometry import MultiPolygon, Polygon, box
from town_config import OX, OY, TOWN

RAW, DATA = Path(sys.argv[1]), Path(sys.argv[2])
EPT, DEPTH, YEAR = f"https://usgs-lidar-public.s3.amazonaws.com/{TOWN['laser']['name']}/", 10, TOWN["laser"]["year"]
FT = 3937 / 1200
SOURCE = f"{YEAR} USGS lidar"
CELL = 4.0       # feet: the grid a roof is read on, turned to the building's own walls
LARGE = 2500     # square feet: smaller buildings keep one height
LEAST = 700      # square feet: the smallest roof level drawn
FLAT = 1.6       # feet of rise across 8 ft, at most, on a flat roof: a slope of 2 in 12 is more
STEP = 9.0       # feet between two roof levels, at least


# Buildings newer than the survey, by outline: the year and name of the filed drawings, the floor above sea level, and the
# roofs, each with its height over that floor. A roof is what lies between four lines, in feet along the building from
# one corner and in from the same corner: (from, to, near, far). The first roof is the rest of the outline.
# The library: corner at the west end of the Concord Avenue wall; sheets C1.0, A1.4 and A3.1, and the letter of 13 September 2023.
PLANS = {"OpenStreetMap way 29907797": dict(year=2023, source="Design and Site Plan Review drawings, Belmont Planning Board case 23-21, 2023", floor=21.4,
                                           corner=(1634.7, 82.7), along=(1818.1, 9.2), roofs=[(28.0, None), (15.0, (-9, 140, 100.3, 130)), (39.0, (12.4, 215, 21.4, 78.8))])}


def planned(poly, d):
    """The roofs of a building from its drawings, lowest first: [height above sea level, polygons]."""
    a = np.array(d["corner"])
    u = np.array(d["along"]) - a
    u /= np.hypot(*u)
    v, rest, out = np.array([u[1], -u[0]]), poly, []
    for h, at in sorted(d["roofs"], key=lambda r: r[1] is None):
        if at:
            u0, u1, v0, v1 = at
            part = rest.intersection(Polygon([a + u * x + v * y for x, y in ((u0, v0), (u1, v0), (u1, v1), (u0, v1))]))
            part = part.buffer(-2, join_style=2).buffer(2, join_style=2).intersection(part)  # no slivers
            rest = rest.difference(part)
        else:
            part = rest
        out.append((d["floor"] + h, [q for q in polygons(part) if q.area > 60]))
    return [[round(h, 1), [rings(q.simplify(0.2)) for q in ps]] for h, ps in sorted(out, key=lambda r: r[0])]


def get(path):
    for k in range(5):
        try:
            return urllib.request.urlopen(urllib.request.Request(EPT + path, headers={"User-Agent": "open-city-walk-build/1.0"}), timeout=60).read()
        except OSError as e:
            err = e
            time.sleep(1 + k)
    raise err


def survey(corners, squares, name="lidar.npz", depths=range(DEPTH + 1), only=None):
    """Points of the survey near the structures: x, y, z in feet, and class, return number, number of returns.
    `depths` are the layers of the survey to read, each finer than the last, and `only` is one class to keep."""
    path, last = RAW / name, max(depths)
    if path.exists():
        d = np.load(path)
        return d["p"], d["c"]
    import laspy
    b = json.loads(get("ept.json"))["bounds"]
    X, Y = pyproj.Transformer.from_crs(2249, 3857, always_xy=True).transform(corners[:, 0] + OX, corners[:, 1] + OY)
    back = pyproj.Transformer.from_crs(3857, 2249, always_xy=True).transform
    near = {}
    for d in range(last + 1):
        s = (b[3] - b[0]) / 2**d
        near[d] = set(zip(((X - b[0]) // s).astype(int).tolist(), ((Y - b[1]) // s).astype(int).tolist()))
    nodes, todo = [], ["0-0-0-0"]
    kept = path.with_suffix(".parts")  # what has come, so that a run that fails does not ask for it again
    kept.mkdir(exist_ok=True)
    with ThreadPoolExecutor(16) as pool:
        while todo:
            pages, todo = list(pool.map(lambda k: json.loads(get(f"ept-hierarchy/{k}.json")), todo)), []
            for page in pages:
                for k, n in page.items():
                    d, x, y, _ = map(int, k.split("-"))
                    if d <= last and (x, y) in near[d]:
                        todo.append(k) if n == -1 else nodes.append(k) if n > 0 and d in depths else None

        def read(k):
            f = kept / (k + ".laz")
            if not f.exists():
                f.with_suffix(".part").write_bytes(get(f"ept-data/{k}.laz"))
                f.with_suffix(".part").rename(f)
            a = laspy.read(f)
            x, y = np.asarray(a.x), np.asarray(a.y)
            m = (x > X.min() - 30) & (x < X.max() + 30) & (y > Y.min() - 30) & (y < Y.max() + 30)
            if only is not None:
                m &= np.asarray(a.classification) == only
            e, n = back(x[m], y[m])
            e, n = e - OX, n - OY
            k = Points.key(e, n)
            w = squares[np.minimum(np.searchsorted(squares, k), len(squares) - 1)] == k
            return (np.c_[e, n, np.asarray(a.z)[m] * FT].astype("f4")[w],
                    np.c_[np.asarray(a.classification)[m], np.asarray(a.return_number)[m], np.asarray(a.number_of_returns)[m]].astype("u1")[w])
        got = list(pool.map(read, nodes))
    p, c = np.concatenate([g[0] for g in got]), np.concatenate([g[1] for g in got])
    np.savez(path, p=p, c=c)
    shutil.rmtree(kept)
    return p, c


class Points:
    """Points in 20 ft squares, for a quick look-up."""
    def __init__(self, p, c):
        k = self.key(p[:, 0], p[:, 1])
        o = np.argsort(k, kind="stable")
        self.k, self.p, self.c = k[o], p[o], c[o]

    @staticmethod
    def key(x, y):
        return np.floor((x + 20000) / 20).astype(np.int64) * 4000 + np.floor((y + 20000) / 20).astype(np.int64)

    def near(self, bounds):
        x0, y0, x1, y1 = [int((v + 20000) // 20) for v in bounds]
        at = [np.arange(np.searchsorted(self.k, i * 4000 + y0), np.searchsorted(self.k, i * 4000 + y1, side="right")) for i in range(x0, x1 + 1)]
        at = np.concatenate(at)
        return self.p[at], self.c[at]


def roof(poly, points):
    """What stands on an outline: its ground, roof points, and whether they read as a roof. None if nothing does."""
    p, c = points.near(poly.buffer(12).bounds)
    if len(p) < 12:
        return None
    ground = p[(c[:, 0] == 2) & shapely.contains_xy(poly.buffer(12), p[:, 0], p[:, 1]), 2]
    if len(ground) < 3:
        return None
    g = float(np.median(ground))
    m = (c[:, 1] == c[:, 2]) & ~np.isin(c[:, 0], (7, 18)) & (p[:, 2] < g + 300) & shapely.contains_xy(poly, p[:, 0], p[:, 1])
    up = m & (c[:, 0] != 2) & (p[:, 2] > g + 6)
    if up.sum() < 8 or up.sum() < 0.6 * m.sum() or (c[up, 2] == 1).mean() < 0.75:
        return None
    return g, p[up]


def cells(poly, p):
    """The roof on a grid turned to the building's longest side, with the gaps filled from the nearest cell."""
    r = np.array(poly.minimum_rotated_rectangle.exterior.coords)
    e = r[1:] - r[:-1]
    ux, uy = e[np.argmax(np.hypot(*e.T))] / np.hypot(*e.T).max()
    turn = np.array([[ux, uy], [-uy, ux]])
    q, corners = p[:, :2] @ turn.T, r @ turn.T
    lo = corners.min(0) - CELL
    w, h = (np.ceil((corners.max(0) + CELL - lo) / CELL)).astype(int)
    k = np.floor((q[:, 1] - lo[1]) / CELL).astype(int) * w + np.floor((q[:, 0] - lo[0]) / CELL).astype(int)
    o = np.lexsort((p[:, 2], k))
    u, start, count = np.unique(k[o], return_index=True, return_counts=True)
    G = np.full(w * h, np.nan)
    G[u] = p[o, 2][start + count // 2]
    G = fill(G.reshape(h, w))
    x, y = np.meshgrid(lo[0] + (np.arange(w) + 0.5) * CELL, lo[1] + (np.arange(h) + 0.5) * CELL)
    c = np.stack([x, y], -1) @ turn
    return ndimage.median_filter(G, 3), shapely.contains_xy(poly, c[..., 0], c[..., 1]), lo, turn


def fill(G):
    bad = ~np.isfinite(G) if G.dtype.kind == "f" else G < 0
    return G[tuple(ndimage.distance_transform_edt(bad, return_distances=False, return_indices=True))] if bad.any() else G


def region(mask, lo, turn):
    """The outline of some cells, with one-cell steps in its sides taken out."""
    rows = []
    for j, row in enumerate(mask):
        edge = np.flatnonzero(np.diff(np.r_[0, row.astype(int), 0]))
        rows += [box(lo[0] + a * CELL, lo[1] + j * CELL, lo[0] + b * CELL, lo[1] + (j + 1) * CELL) for a, b in zip(edge[::2], edge[1::2])]
    g = shapely.unary_union(rows)
    g = g.buffer(CELL * 1.1, join_style=2).buffer(-CELL * 2.2, join_style=2).buffer(CELL * 1.1, join_style=2).simplify(CELL * 0.9)
    return shapely.transform(g, lambda a: a @ turn)


def split(poly, p, g, rise=FLAT):
    """The roof levels of a large building, lowest first: [(polygon, height above sea level)], or None for one level."""
    G, inside, lo, turn = cells(poly, p)
    n = inside.sum()
    flat = inside & (ndimage.maximum_filter(G, 3) - ndimage.minimum_filter(G, 3) < rise)
    if flat.sum() < 0.35 * n or flat.sum() * CELL**2 < LEAST:
        return None  # a pitched or curved roof has no levels
    z, need = G[flat], max(LEAST * 0.5 / CELL**2, 0.03 * n)
    hist = np.histogram(z, np.arange(g, g + 300, 1.0))[0]
    heap, peaks = np.convolve(hist, np.ones(5), "same"), []
    while heap.max() >= need:
        j = int(heap.argmax())
        peaks.append(float(np.median(z[np.abs(z - (g + j + 0.5)) <= 3])))
        heap[max(0, j - int(STEP) + 1):j + int(STEP)] = 0
    keep = []
    for t in peaks:  # the largest first
        if t > g + 8 and all(abs(t - k) >= STEP - 1 for k in keep):
            keep.append(t)
    peaks = sorted(keep)
    if len(peaks) < 2:
        return None
    label = np.abs(G[..., None] - np.array(peaks)).argmin(-1)
    for _ in range(3):  # a level too small to draw goes to its neighbours
        for k in range(len(peaks)):
            part, count = ndimage.label(label == k)
            size = ndimage.sum(inside, part, np.arange(1, count + 1)) * CELL**2 if count else []
            label[np.isin(part, 1 + np.flatnonzero(np.asarray(size) < LEAST))] = -1
        if (label < 0).all():
            return None
        label = fill(label)
    used = [k for k in range(len(peaks)) if (inside & (label == k)).any()]
    if len(used) < 2:
        return None
    # Each level is drawn as what is at least that high, less what is higher, so the parts neither overlap nor leave gaps.
    above = [poly] + [region(np.isin(label, used[i:]), lo, turn).intersection(poly) for i in range(1, len(used))] + [Polygon()]
    for i in range(len(used) - 1, 0, -1):
        above[i] = shapely.unary_union([above[i], above[i + 1]])
    out = []
    for i, k in enumerate(used):
        part = above[i].difference(above[i + 1])
        keep = shapely.unary_union([q for q in polygons(part.buffer(-3, join_style=2).buffer(3.01, join_style=2).intersection(part)) if q.area > 150])
        if i + 1 < len(used):
            above[i + 1] = above[i + 1].union(part.difference(keep).buffer(0.02))  # slivers go up a level
            keep = above[i].difference(above[i + 1])
        ps = [q for q in polygons(keep) if q.area > 60]
        if not ps:
            continue
        mine = inside & flat & (label == k)
        out.append((MultiPolygon(ps), float(np.median(G[mine] if mine.any() else G[inside & (label == k)]))))
    return out if len(out) > 1 and out[-1][1] - out[0][1] >= STEP else None


def polygons(g):
    return [] if g.is_empty else [g] if g.geom_type == "Polygon" else [p for q in g.geoms for p in polygons(q)] if hasattr(g, "geoms") else []


def rings(poly):
    out = []
    for r in [poly.exterior, *poly.interiors]:
        a = np.rint(np.array(r.coords) * 10).astype(int)
        a = a[np.r_[True, np.any(a[1:] != a[:-1], axis=1)]]
        if len(a) >= 4:
            out.append(a.ravel().tolist())
    return out


def pictured(b):
    """The year of the picture that an outline was traced from: 0 where the State gives none."""
    return int(b[4][-4:]) if b[4][-4:].isdigit() else 0


def main():
    tiles = [b for f in sorted((DATA / "walk/tiles").glob("*.json")) for t in json.load(open(f)).values() for b in t["b"]]
    outline = {}
    for b in tiles:
        g = shapely.unary_union([Polygon(np.reshape(r[0], (-1, 2)), [np.reshape(h, (-1, 2)) for h in r[1:]]).buffer(0) for r in b[5]])
        outline[b[0]] = shapely.transform(g, lambda a: a / 10)
    drawn = {b[0]: pictured(b) for b in tiles}
    middle = {b[0]: np.mean([c for r in b[5] for c in np.reshape(r[0], (-1, 2))], 0) / 10 for b in tiles}  # as boxOf in meshes.mjs
    T = json.load(open(DATA / "layers/terrain.json"))
    grid, V = T["grid"], np.array(T["values"], float).reshape(T["grid"]["rows"], T["grid"]["cols"]) / 10

    def ground(x, y):
        return float(ndimage.map_coordinates(V, [[(grid["north"] - y) / grid["step"]], [(x - grid["west"]) / grid["step"]]], order=1, mode="nearest")[0])
    F = json.load(open(DATA / "walk/fronts.json"))
    year = {s[0]: F["parcels"][s[1]][4] or 0 for s in F["structures"] if s[2]}
    homes = {F["fronts"].index("house"), F["fronts"].index("threedecker")}
    # No home is over 16 ft a storey plus 12: such a figure is a tree. None where the assessor gives no storeys.
    most = {s[0]: 16 * p[3] + 12 for s in F["structures"] for p in [F["parcels"][s[1]]] if s[2] and p[3] and p[6] in homes}
    H = json.load(open(DATA / "walk/heights.json"))
    H["sources"] = [x for x in H["sources"] if x != SOURCE] + [SOURCE]
    src = H["sources"].index(SOURCE)
    # Back to what build_data.py wrote, for a second run.
    first = {r[0]: r for r in H.pop("dropped", [])} | {r[0]: r if len(r) == 3 else [r[0], r[3], r[4]] if r[3] else None for r in H["rows"]}
    heights = {k: list(r) for k, r in first.items() if r}

    squares = set()
    for g in outline.values():
        x0, y0, x1, y1 = g.buffer(14).bounds
        x, y = np.meshgrid(np.arange(x0, x1 + 20, 20), np.arange(y0, y1 + 20, 20))
        squares.update(Points.key(x.ravel(), y.ravel()).tolist())
    P = Points(*survey(np.concatenate([shapely.get_coordinates(g) for g in outline.values()]), np.array(sorted(squares))))
    print(len(P.p), "points near", len(outline), "structures")

    named = {b[1]: b[0] for b in tiles}
    levels, n, off = {}, {"replaced": 0, "added": 0, "no clear roof": 0, "newer than the survey": 0}, []
    for row, poly in outline.items():
        if year.get(row, 0) >= YEAR or drawn[row] > YEAR:
            n["newer than the survey"] += 1
            continue
        r = roof(poly, P)
        if r is None:
            n["no clear roof"] += 1
            continue
        g, p = r
        mid, old = float(np.median(p[:, 2])), heights.get(row)
        h = mid - ground(*middle[row])
        parts = split(poly, p, g) if poly.area >= LARGE else None
        if not parts and poly.area >= 6000:  # a cluttered roof, where one part clearly stands over the rest
            parts = split(poly, p, g, 2 * FLAT)
            parts = parts if parts and parts[-1][1] - parts[0][1] >= 25 else None
        if parts:
            levels[row] = [YEAR, [[round(top, 1), [rings(q) for q in polys.geoms]] for polys, top in parts]]
        if not 6 < h < most.get(row, 300):
            n["no clear roof"] += 1
            continue
        if old:
            off.append(h - old[1])
        heights[row] = [row, round(h, 1), src, *(old[1:] if old else (0, 0))]
        n["replaced" if old else "added"] += 1
    levels |= {named[k]: [d["year"], planned(outline[named[k]], d)] for k, d in PLANS.items() if k in named}
    trees = [k for k, r in heights.items() if r[2] != src and r[1] > most.get(k, 300)]
    for k in trees:  # an estimate that is far too high for the storeys on record is dropped, and the walk draws the storeys
        del heights[k]
    H["dropped"] = [first[k] for k in sorted(trees)]
    H["basis"] = f"{SOURCE} where it shows a roof, else OpenStreetMap or an Overture Maps estimate. A measured row ends with the height it replaced and its source"
    H["rows"] = [heights[k] for k in sorted(heights)]
    write = lambda name, doc: json.dump(doc, open(DATA / "walk" / name, "w"), separators=(",", ":"))  # noqa: E731
    write("heights.json", H)
    write("levels.json", dict(source="USGS lidar, public domain: roof heights in feet above sea level (NAVD88)", sources={str(YEAR): SOURCE} | {str(d["year"]): d["source"] for k, d in PLANS.items() if k in named},
                              fields=["row", "survey", "parts: [roof, polygons]"], rows=[[k, *levels[k]] for k in sorted(levels)]))
    print(len(levels), "buildings with several roof levels,", sum(len(v[1]) for v in levels.values()), "parts;", n, "of", len(outline), "heights;", len(trees), "estimates dropped as trees")
    q = np.percentile(np.abs(off), [50, 90])
    print("measured less estimate: median", round(float(np.median(off)), 1), "ft; half within", round(q[0], 1), "ft, nine in ten within", round(q[1], 1))


if __name__ == "__main__":
    main()
