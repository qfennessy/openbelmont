"""The fire insurance maps of 1905, 1910 and 1915, laid on the walk's grid: python3 build/old_map_early.py raw data [year ...]

Reads 30 sheets of the Library of Congress's Sanborn Maps Collection (public domain: sanborn03690_001, _002 and _003),
fetched into <raw>/sanborn<year>/ at half size, and writes data/oldmap/<year>/: index.json and square WebP pictures in five
sizes. Nothing is redrawn, except that one word about where a laundry's owner came from is covered in six places.

They cover a part of town each, and a sheet can hold up to four maps. build/old_map/sheets_early.json gives each map's ground
on its sheet, its scale and about where it lies. Most of those places were found by `find`: python3 build/old_map_early.py
raw data find <year> slides the painted buildings of every map over all of Belmont, at every turn, and prints the best places.
Trust one that beats the next by 1.25 times. Small maps with a few buildings were searched near the place their street names
give. fit() then lays the painted buildings on those of the map of 1922 and on today's old ones, and bends the sheet gently.
Needs <raw>/sanborn1922/ from old_map_setup.py. Not used: a country club and a hospital farm with nothing to be placed by,
and a corner map of the hospital's gate.
"""
import json, math, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from multiprocessing import get_context
from pathlib import Path
import numpy as np
import shapely
from affine import Affine
from PIL import Image, ImageDraw
from rasterio.features import rasterize, shapes
from rasterio.warp import transform
from scipy import fft, ndimage as nd, sparse
from scipy.sparse.linalg import spsolve
from scipy.spatial import cKDTree

HERE, RAW, DATA = Path(__file__).parent, Path(sys.argv[1]), Path(sys.argv[2])
MAPS = {k: v for k, v in json.load(open(HERE / "old_map/sheets_early.json")).items() if k != "about"}
ORIGIN = (743000, 2969000)
WEST, NORTH, SPAN = -9500, 11500, 20480  # the square searched, in feet
STEP, KNOT, CELL = 4, 200, 4  # half-size pixels to a pixel measured on, feet between the points that bend a sheet, feet to a cell of ground
SIDE, SIZES = 512, (0.5, 1, 2, 4, 8)
PAPER = np.array((248, 245, 236), np.float32)
SHEETS = {"1905": 7, "1910": 10, "1915": 13}
# One word round which the color of its building is laid, on the half-size sheets.
COVER = {("1905", 2): [[(2775, 2571), (2812, 2562), (2827, 2573), (2827, 2580), (2808, 2584), (2777, 2592)]], ("1905", 4): [[(1970, 271), (1979, 267), (1987, 286), (1976, 289)]],
         ("1910", 3): [[(2016, 246), (2027, 246), (2042, 299), (2030, 303)]], ("1910", 9): [[(383, 2260), (394, 2260), (391, 2332), (378, 2332)]],
         ("1915", 2): [[(1856, 2345), (1869, 2345), (1881, 2387), (1868, 2389)]], ("1915", 9): [[(2538, 1158), (2550, 1158), (2551, 1227), (2538, 1227)]]}


def fetch(year):
    to = RAW / f"sanborn{year}"
    to.mkdir(parents=True, exist_ok=True)
    def one(n):
        f = to / f"s{n:02}.jpg"
        if not f.exists():
            u = f"https://tile.loc.gov/image-services/iiif/service:gmd:gmd376m:g3764m:g3764bm:g03690{year}:03690_{year}-00{n:02}/full/pct:50/0/default.jpg"
            f.write_bytes(urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "map-reader"}), timeout=120).read())
    with ThreadPoolExecutor(2) as pool:
        list(pool.map(one, range(1, SHEETS[year] + 1)))


def scan(year, sheet):
    im = Image.open(RAW / f"sanborn{year}/s{sheet:02}.jpg").convert("RGB")
    for outline in COVER.get((year, sheet), []):
        a, spot = np.array(im), Image.new("1", im.size)
        ImageDraw.Draw(spot).polygon(outline, fill=1)
        spot = np.asarray(spot)
        under = a[spot].astype(int)
        light = under.sum(1)
        a[spot] = np.median(under[light > np.percentile(light, 60)], axis=0)
        im = Image.fromarray(a)
    return im


def references():
    """Outlines of the painted buildings of 1922, and of today's of 1915 and before: in feet, and which are today's."""
    out = []
    for size in (50, 100):
        for f in json.load(open(RAW / f"sanborn1922/buildings-{size}.geojson"))["features"]:
            g = f["geometry"]
            for p in [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]:
                x, y = transform("EPSG:4326", "EPSG:2249", *zip(*[c[:2] for c in p[0]]))
                out.append((np.c_[x, y] - ORIGIN, 0))
    f = json.load(open(DATA / "walk/fronts.json"))
    at = f["parcel_fields"].index("year_built")
    built = {row: f["parcels"][lot][at] or 0 for row, lot, main, _ in f["structures"] if main and lot >= 0}
    for name in (DATA / "walk/tiles").glob("*.json"):
        for tile in json.load(open(name)).values():
            for b in tile["b"]:
                if 0 < built.get(b[0], 0) <= 1915:
                    whole = shapely.union_all([shapely.Polygon(np.array(p[0]).reshape(-1, 2) / 10).buffer(0) for p in b[5]])
                    out += [(np.array(g.exterior.coords), built[b[0]]) for g in getattr(whole, "geoms", [whole])]
    return out


def raster(outlines, feet):
    n = SPAN // feet
    im = Image.new("L", (2 * n, 2 * n))
    d = ImageDraw.Draw(im)
    for q in outlines:
        d.polygon([((x - WEST) / feet * 2, (NORTH - y) / feet * 2) for x, y in q], fill=255)
    return np.asarray(im.resize((n, n), Image.BOX), np.float32) / 255


class Map:
    def __init__(self, year, name):
        self.year, self.name, self.sheet, self.about = year, name, int(name[:-1]), MAPS[year][name]
        s, t = self.about["feet"] * 0.0271, np.radians(self.about["turn"])  # a sheet has 148 half-size pixels to an inch
        self.turn(s, t, self.about["at"], np.array((403, 478)))
        self.grid = None

    def turn(self, s, t, at, mid):
        m = np.array(((np.cos(t), np.sin(t)), (np.sin(t), -np.cos(t)))) * s
        self.scale, self.lay = s, np.vstack([m, np.array(at) - mid @ m])

    def paint(self):
        """Where buildings are painted on the map, one cell to STEP pixels."""
        im = scan(self.year, self.sheet)
        a = np.asarray(im.resize((im.width // STEP, im.height // STEP), Image.BOX), np.float32)
        a = a / np.percentile(a.reshape(-1, 3), 75, axis=0) * 240
        r, g, top = a[..., 0], a[..., 1], a.max(-1)
        m = nd.median_filter(((top - a.min(-1) > 30) | (r - g > 14) & (r > 170)) & (top > 120), 5)
        m = nd.binary_opening(nd.binary_closing(m, np.ones((3, 3))), np.ones((5, 5)))
        own = Image.new("1", (a.shape[1], a.shape[0]))
        ImageDraw.Draw(own).polygon([(x / 1000 * a.shape[1], y / 1000 * a.shape[0]) for x, y in self.about["ground"]], fill=1)
        self.painted = m & nd.binary_erosion(np.asarray(own), iterations=6)
        return self.painted

    def put(self, px):
        p = np.c_[px, np.ones(len(px))] @ self.lay
        return p if self.grid is None else p + self.weights(p) @ self.bend

    def back(self, q):
        p = q
        if self.grid is not None:
            for _ in range(5):
                p = q - self.weights(p) @ self.bend
        return (p - self.lay[2]) @ np.linalg.inv(self.lay[:2])

    def weights(self, p):
        west, north, gx, gy = self.grid
        u, v = ((p[:, 0] - west) / KNOT).clip(0, gx - 1.001), ((north - p[:, 1]) / KNOT).clip(0, gy - 1.001)
        i, j = v.astype(int), u.astype(int)
        a, b, k = v - i, u - j, i * gx + j
        return sparse.csr_matrix((np.concatenate([(1 - a) * (1 - b), (1 - a) * b, a * (1 - b), a * b]),
                                  (np.tile(np.arange(len(p)), 4), np.concatenate([k, k + 1, k + gx, k + gx + 1]))), (len(p), gx * gy))

    def fit(self, ref, leave=None):
        """Slides and turns the map until its paint covers buildings, then bends it so that each lies on its own.
        leave: a share of today's houses that is kept out, to measure by."""
        y, x = np.nonzero(self.paint())
        pins = np.array(self.about.get("corners", np.zeros((0, 4))), float)
        part, n = nd.label(self.painted)
        mid, px = np.array((x.mean(), y.mean())), np.c_[x, y].astype(float)
        px = px[np.random.default_rng(0).permutation(len(px))[:6000]]
        base, free = self.scale, 0.025 if n > 12 else 0.004  # a few buildings cannot tell the scale
        v = [base, np.arctan2(self.lay[0, 1], self.lay[0, 0]), *(np.r_[mid, 1] @ self.lay)]
        def score(v, blur, every=1):
            self.turn(float(np.clip(v[0], base * (1 - free), base * (1 + free))), v[1], v[2:], mid)
            q = self.put(px[::every])
            g = ref["blurred"][blur]
            return g[((NORTH - q[:, 1]) / 3).astype(int).clip(0, len(g) - 1), ((q[:, 0] - WEST) / 3).astype(int).clip(0, len(g) - 1)].mean()
        for blur, (a, b, c) in () if len(pins) else ((6, (.01, .026, 15)), (3, (.004, .009, 6)), (1.5, (.0015, .0035, 2))):
            now, moved = score(v, blur), True
            while moved:
                moved = False
                for i, h in enumerate((a * base, b, c, c)):
                    for sign in (-1, 1):
                        u = list(v)
                        u[i] += sign * h
                        if (s := score(u, blur)) > now + 1e-6:
                            now, v, moved = s, u, True
        score(v, 1.5)
        if len(pins):  # drawn too narrow: street corners read by eye
            held = pins[:, :2] / 1000 * self.painted.shape[::-1]
            self.lay = np.linalg.lstsq(np.c_[held, np.ones(len(held))], pins[:, 2:], rcond=None)[0]
            self.scale = float(np.sqrt(abs(np.linalg.det(self.lay[:2]))))
        size = np.bincount(part.ravel())
        keep = [k for k in range(1, n + 1) if size[k] > 20]
        self.middles = np.array(nd.center_of_mass(self.painted, part, keep)).reshape(-1, 2)[:, ::-1]
        area = np.array([size[k] for k in keep]) * self.scale ** 2
        if len(keep) < 8:
            return self
        use = np.ones(len(ref["at"]), bool) if leave is None else ref["lot"] != leave
        tree, at, sizes = cKDTree(ref["at"][use]), ref["at"][use], ref["size"][use]
        rough = self.put(self.middles)
        q = rough.min(0) - 400, rough.max(0) + 400
        self.grid = (q[0][0], q[1][1], int((q[1][0] - q[0][0]) / KNOT) + 2, int((q[1][1] - q[0][1]) / KNOT) + 2)
        gx, gy = self.grid[2:]
        k = np.arange(gx * gy).reshape(gy, gx)
        line = lambda m: sparse.csr_matrix((np.tile([1, -2, 1], len(m)), (np.repeat(np.arange(len(m)), 3), m.ravel())), (len(m), gx * gy))
        twist = np.stack([k[:-1, :-1], k[:-1, 1:], k[1:, :-1], k[1:, 1:]], -1).reshape(-1, 4)
        smooth = sparse.vstack([line(np.stack([k[:, :-2], k[:, 1:-1], k[:, 2:]], -1).reshape(-1, 3)), line(np.stack([k[:-2], k[1:-1], k[2:]], -1).reshape(-1, 3)),
                                sparse.csr_matrix((np.tile([1, -1, -1, 1], len(twist)), (np.repeat(np.arange(len(twist)), 4), twist.ravel())), (len(twist), gx * gy))])
        self.bend = np.zeros((gx * gy, 2))
        w = self.weights(rough)
        if len(pins):
            fixed = self.put(held)
            pin, to_pin = self.weights(fixed), pins[:, 2:] - fixed
            pin_left, pin_right = pin.T @ pin, pin.T @ to_pin
        else:
            pin_left, pin_right = 0 * (w.T @ w), 0
        for reach, stiff in ((60, 12), (50, 8), (40, 5), (32, 3), (25, 2), (20, 2), (20, 2)):
            far, i = tree.query(self.put(self.middles), k=5)
            same = np.exp(-(far / reach) ** 2) * np.exp(-(np.log(sizes[i.clip(0, len(at) - 1)] / area[:, None]) / .3) ** 2) * (far < reach * 1.5)
            pick = same.argmax(1)
            trust = same[np.arange(len(pick)), pick]
            to = at[i[np.arange(len(pick)), pick].clip(0, len(at) - 1)] - rough
            to[trust == 0] = 0
            for _ in range(4):
                m = sparse.diags(trust) @ w
                left = (m.T @ m + pin_left + stiff * (smooth.T @ smooth) + 1e-4 * sparse.eye(gx * gy)).tocsc()
                self.bend = spsolve(left, m.T @ (trust[:, None] * to) + pin_right)
                off = np.hypot(*(w @ self.bend - to).T)
                trust = same[np.arange(len(pick)), pick] / (1 + (off / 10) ** 2)
        return self

    def off(self, points):
        """How far each of the points is from the painted building nearest to it, where both choose each other."""
        if len(self.middles) < 8:
            return []
        mine = self.put(self.middles)
        ring = shapely.Polygon(self.about["ground"])
        size = np.array((806, 956)) / 1000
        points = points[shapely.contains_xy(ring, self.back(points) / size)]
        if not len(points):
            return []
        far, i = cKDTree(mine).query(points)
        _, j = cKDTree(points).query(mine)
        return [float(d) for k, d in enumerate(far) if j[i[k]] == k and d < 70]


def build_references():
    found = references()
    g = raster([q for q, _ in found], 3)
    solid = [(shapely.Polygon(q).buffer(0), y) for q, y in found if len(q) > 3]
    solid = [(s, y) for s, y in solid if s.area > 100]
    at = np.array([s.centroid.coords[0] for s, _ in solid])
    year = np.array([y for _, y in solid])
    lot = np.where(year > 0, np.arange(len(at)) % 4, -1)
    near = cKDTree(at[year > 0]).query(at)  # the same house on the map of 1922 is kept out with it
    lot = np.where((year == 0) & (near[0] < 25), lot[np.flatnonzero(year > 0)[near[1]]], lot)
    return dict(blurred={s: nd.gaussian_filter(g, s) for s in (6, 3, 1.5)}, at=at, size=np.array([s.area for s, _ in solid]), year=year, lot=lot)


def find(job):
    """The best place for a map in all of Belmont: score, lead, feet to an inch, turn, and its painted middle."""
    m, wave = job
    y, x = np.nonzero(m.paint())
    if len(y) < 150:
        return m.name, None
    q, f, n, best = np.c_[x - x.mean(), y.mean() - y].astype(np.float32), 10, SPAN // 10, []
    q = q[np.random.default_rng(0).permutation(len(q))[:30000]]
    for feet in (50, 100):
        for t in np.arange(0, 360, 1.5):
            c, s = np.cos(np.radians(t)) * feet * .0271, np.sin(np.radians(t)) * feet * .0271
            g = np.zeros((n, n), np.float32)
            np.add.at(g, (np.round(-(s * q[:, 0] + c * q[:, 1]) / f).astype(int) % n, np.round((c * q[:, 0] - s * q[:, 1]) / f).astype(int) % n), 1)
            r = fft.irfft2(wave * np.conj(fft.rfft2(g)), s=(n, n))
            i, j = np.unravel_index(r.argmax(), r.shape)
            best.append((float(r[i, j] / len(q)), feet, float(t), int(WEST + j * f), int(NORTH - i * f)))
    best.sort(reverse=True)
    other = next(b for b in best if abs((b[2] - best[0][2] + 180) % 360 - 180) > 6 or math.dist(b[3:], best[0][3:]) > 150)
    return m.name, (best[0], round(best[0][0] / other[0], 2))


def town_streets(grid, shape):
    lines = []
    for e in json.load(open(RAW / "osm.json"))["elements"]:
        t = e.get("tags", {})
        if e["type"] == "way" and "name" in t and t.get("highway", "service") not in ("footway", "service") and len(e.get("geometry", ())) > 1:
            x, y = transform("EPSG:4326", "EPSG:2249", [p["lon"] for p in e["geometry"]], [p["lat"] for p in e["geometry"]])
            lines.append(shapely.LineString(np.c_[x, y] - ORIGIN).buffer(32))
    return rasterize(((g, 1) for g in lines), shape, transform=grid, dtype="uint8") > 0


def ground(maps, grid, shape):
    """Which map shows each cell: the one with a building nearest to it. A street between two goes to the one with more ink."""
    near, who = np.full(shape, 1e9, np.float32), np.zeros(shape, np.uint8)
    second = np.full(shape, 1e9, np.float32)
    third = np.zeros(shape, np.uint8)
    y, x = np.mgrid[:shape[0], :shape[1]]
    at = np.c_[grid.c + (x.ravel() + .5) * CELL, grid.f - (y.ravel() + .5) * CELL]
    ink = {}
    for n, m in enumerate(maps, 1):
        p = m.back(at)
        h, w = m.painted.shape
        ring = shapely.Polygon(m.about["ground"]).intersection(shapely.box(0, 0, 1000, 1000)).buffer(-10)
        inside = shapely.contains_xy(ring, p / (w / 1000, h / 1000)).reshape(shape)
        a, b = p[:, 1].astype(int).clip(0, h - 1), p[:, 0].astype(int).clip(0, w - 1)
        built = m.painted[a, b].reshape(shape) & inside
        far = np.where(inside, nd.distance_transform_edt(~built) * CELL, 1e9)
        im = scan(m.year, m.sheet).convert("L").resize((w, h), Image.BOX)
        ink[n] = (np.asarray(im)[a, b] < 190).reshape(shape)
        first = far < near
        second, third = np.where(first, near, np.where(far < second, far, second)), np.where(first, who, np.where(far < second, n, third))
        near, who = np.where(first, far, near), np.where(first, n, who)
    far = near > 300  # no buildings: left out, but for a gap inside a map
    who[far & ~(nd.binary_fill_holes(~far) & (near < 1e8))] = 0
    third[second > 300] = 0
    pair = np.where(town_streets(grid, shape) & (who > 0) & (third > 0) & (second - near < 130), np.minimum(who, third).astype(int) * 100 + np.maximum(who, third), 0)
    for p in np.unique(pair[pair > 0]):
        part, count = nd.label(pair == p)
        a, b = divmod(int(p), 100)
        for k, s in enumerate(nd.find_objects(part), 1):
            here = part[s] == k
            who[s][here] = a if ink[a][s][here].sum() >= ink[b][s][here].sum() else b
    for n in range(1, len(maps) + 1):  # no scraps
        part, count = nd.label(who == n)
        size = np.bincount(part.ravel())
        for k in range(1, count + 1):
            if size[k] * CELL ** 2 < 12000:
                who[part == k] = 0
    _, (i, j) = nd.distance_transform_edt(who == 0, return_indices=True)
    return np.where((who == 0) & nd.binary_closing(who > 0, iterations=12), who[i, j], who)


def lit(m):
    im = scan(m.year, m.sheet)
    small = np.asarray(im.resize((im.width // 8, im.height // 8), Image.BOX), np.float32)
    tone = nd.gaussian_filter(nd.percentile_filter(small, 80, size=(25, 25, 1)), (8, 8, 0))
    tone = np.stack([np.asarray(Image.fromarray(tone[..., c]).resize(im.size, Image.BILINEAR)) for c in range(3)], -1)
    return (np.asarray(im, np.float32) / np.maximum(tone, 90) * PAPER).clip(0, 255).astype(np.uint8)


def cut(job):
    """One map's share of the finest pictures: {(col, row): picture with its own ground}."""
    m, who, n, west, north = job
    im, step, out = lit(m), SIDE * SIZES[0], {}
    i, j = np.nonzero(who == n)
    if not len(i):
        return out
    along = np.arange(SIDE) * SIZES[0] + SIZES[0] / 2
    for row in range(int(i.min() * CELL // step), int(i.max() * CELL // step) + 1):
        for col in range(int(j.min() * CELL // step), int(j.max() * CELL // step) + 1):
            a, b = ((row * step + along) / CELL).astype(int), ((col * step + along) / CELL).astype(int)
            mine = who[np.ix_(a.clip(0, who.shape[0] - 1), b.clip(0, who.shape[1] - 1))] == n
            mine &= (a < who.shape[0])[:, None] & (b < who.shape[1])
            if mine.any():
                x, y = np.meshgrid(west + col * step + along, north - row * step - along)
                p = m.back(np.c_[x.ravel(), y.ravel()]) * STEP
                pic = np.stack([nd.map_coordinates(im[..., c], [p[:, 1], p[:, 0]], order=1, cval=255).reshape(SIDE, SIDE) for c in range(3)], -1)
                out[col, row] = np.dstack([np.where(mine[..., None], pic, 0), mine * np.uint8(255)]).astype(np.uint8)
    return out


def save(job):
    f, t = job
    Image.fromarray(t, "RGBA").save(f, quality=45, alpha_quality=30, method=6)
    return f.stat().st_size


def fitted(job):
    year, name, leave = job
    return Map(year, name).fit(REF, leave)


def make(year):
    fork = get_context("fork")
    names, houses = list(MAPS[year]), REF["at"][(REF["year"] > 0) & (REF["year"] <= int(year) - 1)]
    lots = REF["lot"][(REF["year"] > 0) & (REF["year"] <= int(year) - 1)]
    with fork.Pool(10) as pool:
        maps = pool.map(fitted, [(year, n, None) for n in names], 1)
        tried = pool.map(fitted, [(year, n, k) for k in range(4) for n in names], 1)
    every, off = [], {}
    for n, m in enumerate(tried):  # each old house in turn is kept out of the fitting
        d = m.off(houses[lots == n // len(names)])
        every += d
        off.setdefault(m.sheet, []).extend(d)
    for s, d in off.items():
        print(year, "sheet", s, len(d), "old houses", np.percentile(d, [50, 90]).round(1) if d else "")
    print(year, "all", len(every), np.percentile(every, [50, 90]).round(1))

    corners = np.vstack([m.put(np.array(m.about["ground"]) / 1000 * (806, 956)) for m in maps])
    west, north = math.floor(corners[:, 0].min() / 64) * 64, math.ceil(corners[:, 1].max() / 64) * 64
    shape = (math.ceil((north - corners[:, 1].min()) / CELL), math.ceil((corners[:, 0].max() - west) / CELL))
    who = ground(maps, Affine(CELL, 0, west, 0, -CELL, north), shape)
    to = DATA / "oldmap" / year
    to.mkdir(parents=True, exist_ok=True)
    for f in to.glob("*.webp"):
        f.unlink()
    tiles, levels, total = {}, [], 0
    with fork.Pool(8) as pool:
        for got in pool.imap_unordered(cut, [(m, who, n, west, north) for n, m in enumerate(maps, 1)]):
            for k, t in got.items():
                tiles[k] = tiles[k] + t if k in tiles else t
        for n, feet in enumerate(SIZES):
            if n:
                larger = {}
                for (col, row), t in tiles.items():
                    larger.setdefault((col // 2, row // 2), np.zeros((2 * SIDE, 2 * SIDE, 4), np.uint8))[
                        (row % 2) * SIDE:(row % 2 + 1) * SIDE, (col % 2) * SIDE:(col % 2 + 1) * SIDE] = t
                tiles = {}
                for k, big in larger.items():
                    v = np.where(big[..., 3:] > 0, big[..., :3], PAPER).reshape(SIDE, 2, SIDE, 2, 3).mean((1, 3))
                    v = PAPER - (PAPER - v) * 1.15  # keep thin lines
                    tiles[k] = np.dstack([v.clip(0, 255), big[..., 3].reshape(SIDE, 2, SIDE, 2).max((1, 3))]).astype(np.uint8)
            total += sum(pool.imap_unordered(save, ((to / f"{n}-{c}-{r}.webp", t) for (c, r), t in tiles.items()), 8))
            levels.append(dict(feet=feet, tiles=[f"{c}-{r}" for c, r in sorted(tiles, key=lambda a: a[::-1])]))
    sheets = []
    for s in sorted({m.sheet for m in maps}):
        mine = np.isin(who, [n for n, m in enumerate(maps, 1) if m.sheet == s])
        if mine.any():
            g = max((shapely.geometry.shape(v) for v, _ in shapes(mine.astype(np.uint8), mask=mine)), key=lambda v: v.area).simplify(4)
            sheets.append(dict(sheet=s, middle=round(float(np.median(off[s]))) if len(off[s]) > 7 else None,
                               ring=[v for x, y in g.exterior.coords[:-1] for v in (round(west + x * CELL), round(north - y * CELL))]))
    (to / "index.json").write_text(json.dumps(dict(
        schema=1, source=f"Sanborn Map Company, Insurance Maps of Belmont, July {year}. Library of Congress, Geography and Map Division, Sanborn Maps Collection (public domain)",
        grid="feet from the origin. The picture n-col-row.webp of levels[n] starts at west + col * side * feet, north - row * side * feet",
        west=west, north=north, side=SIDE, levels=levels, sheets=sheets), separators=(",", ":")))
    print(year, len(maps), "maps on", len(sheets), "sheets,", sum(len(v["tiles"]) for v in levels), "pictures,", round(total / 1e6, 2), "MB")


if __name__ == "__main__":
    asked = [a for a in sys.argv[3:] if a in MAPS] or list(MAPS)
    for year in asked:
        fetch(year)
    if "find" in sys.argv:
        g = raster([q for q, _ in references()], 10)
        wave = fft.rfft2(g - nd.gaussian_filter(g, 15))
        with get_context("fork").Pool(12) as pool:
            for name, got in pool.imap(find, [(Map(y, n), wave) for y in asked for n in MAPS[y]]):
                print(name, got)
    else:
        REF = build_references()
        for year in asked:
            make(year)
