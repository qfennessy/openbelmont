"""The atlas of 1898, laid on the walk's grid: python3 build/old_map_1898.py raw data

Reads seven plates of the Atlas of the Towns of Watertown, Belmont, Arlington and Lexington (Geo. W. Stadly & Co., 1898)
from the Boston Public Library's Leventhal Map & Education Center (commonwealth:st74gf056, "No known copyright
restrictions", "No known restrictions on use"), fetched into <raw>/atlas1898/ at 7200 pixels wide, and writes
data/oldmap/1898/: index.json and square WebP pictures in four sizes. Nothing is redrawn.

build/old_map/plates_1898.json gives street corners read by eye. They place a plate roughly. Then the plate is gently bent
so that its pink streets lie on today's: fit() measures how far each street of today is from the nearest pink one, and
finds the smoothest bend that closes the gaps. Houses are not used, so they can check it: check() compares the painted
houses with today's houses of 1899 and before.
"""
import json, math, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from multiprocessing import get_context
from pathlib import Path
import numpy as np
import shapefile
import shapely
from PIL import Image
from rasterio.features import rasterize, shapes
from rasterio.warp import transform
from scipy import ndimage as nd, sparse
from scipy.sparse.linalg import spsolve
from scipy.spatial import cKDTree

HERE, RAW, DATA = Path(__file__).parent, Path(sys.argv[1]), Path(sys.argv[2])
OUT = DATA / "oldmap" / "1898"
LIBRARY = "https://ark.digitalcommonwealth.org/ark:/50959/st74gf056/manifest"
PLATES = json.load(open(HERE / "old_map/plates_1898.json"))["plates"]
ORIGIN, TOWN = (743000, 2969000), 26
CELL, KNOT = 4, 300  # feet to a cell for measuring, and between the points that bend a plate
WIDE, SIDE, SIZES = 7200, 512, (1, 2, 4, 8)  # pixels across a scan and along a picture, feet to a pixel
PAPER = np.array((244, 238, 224), np.float32)


def fetch():
    to = RAW / "atlas1898"
    to.mkdir(parents=True, exist_ok=True)
    want = [p["scan"] for p in PLATES.values() if not (to / f"{p['scan']:02}.jpg").exists()]
    if not want:
        return
    get = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "map-reader"}), timeout=200).read()
    pages = [c["images"][0]["resource"]["service"]["@id"] for c in json.loads(get(LIBRARY))["sequences"][0]["canvases"]]
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(lambda n: (to / f"{n:02}.jpg").write_bytes(get(f"{pages[n]}/full/{WIDE},/0/default.jpg")), want))


def scan(plate):
    return Image.open(RAW / "atlas1898" / f"{PLATES[plate]['scan']:02}.jpg").convert("RGB")


def feet(points, crs):
    x, y = transform(crs, "EPSG:2249", [p[0] for p in points], [p[1] for p in points])
    return np.c_[x, y] - ORIGIN


def streets():
    """Points along today's streets, 40 feet apart, and which way each street runs there."""
    at, way = [], []
    for e in json.load(open(RAW / "osm.json"))["elements"]:
        t = e.get("tags", {})
        if e["type"] != "way" or "name" not in t or t.get("highway", "service") in ("footway", "service") or len(e.get("geometry", ())) < 2:
            continue
        line = shapely.LineString(feet([(p["lon"], p["lat"]) for p in e["geometry"]], "EPSG:4326"))
        for d in np.arange(10, line.length, 40):
            a, b = (np.array(line.interpolate(v).coords[0]) for v in (d - 8, min(d + 8, line.length)))
            if np.hypot(*(b - a)) > 1:
                at.append((a + b) / 2)
                way.append((b - a) / np.hypot(*(b - a)))
    return np.array(at), np.array(way)


def houses():
    """The middles of today's houses of 1899 and before, by the assessors' year."""
    f = json.load(open(DATA / "walk/fronts.json"))
    at = f["parcel_fields"].index("year_built")
    old = {row for row, lot, main, _ in f["structures"] if main and lot >= 0 and 0 < (f["parcels"][lot][at] or 0) <= 1899}
    return np.array([shapely.union_all([shapely.Polygon(np.array(p[0]).reshape(-1, 2) / 10).buffer(0) for p in b[5]]).centroid.coords[0]
                     for name in (DATA / "walk/tiles").glob("*.json") for tile in json.load(open(name)).values() for b in tile["b"] if b[0] in old])


class Plate:
    def __init__(self, name):
        self.name = name
        corners = np.array(PLATES[name]["corners"], float)
        on, keep = np.c_[corners[:, :2], np.ones(len(corners))], np.ones(len(corners), bool)
        for _ in range(6):  # a corner that was moved since is left out
            self.lay = np.linalg.lstsq(on[keep], corners[keep, 2:], rcond=None)[0]
            off = np.hypot(*(on @ self.lay - corners[:, 2:]).T)
            keep = off < max(45, 2.5 * np.median(off[keep]))
        self.corners = on[keep] @ self.lay, corners[keep, 2:]
        ring = np.array(PLATES[name]["ground"], float)
        q = np.c_[ring, np.ones(len(ring))] @ self.lay
        self.west, self.north = q[:, 0].min() - 120, q[:, 1].max() + 120
        self.w, self.h = (int(v / CELL) + 1 for v in (q[:, 0].max() + 120 - self.west, self.north - q[:, 1].min() + 120))
        self.gx, self.gy = int(self.w * CELL / KNOT) + 2, int(self.h * CELL / KNOT) + 2
        self.bend = np.zeros((self.gx * self.gy, 2))

    def weights(self, p):
        u, v = ((p[:, 0] - self.west) / KNOT).clip(0, self.gx - 1.001), ((self.north - p[:, 1]) / KNOT).clip(0, self.gy - 1.001)
        i, j = v.astype(int), u.astype(int)
        a, b, k = v - i, u - j, i * self.gx + j
        return sparse.csr_matrix((np.concatenate([(1 - a) * (1 - b), (1 - a) * b, a * (1 - b), a * b]),
                                  (np.tile(np.arange(len(p)), 4), np.concatenate([k, k + 1, k + self.gx, k + self.gx + 1]))), (len(p), self.gx * self.gy))

    def put(self, p):
        """From the rough place to the bent one, and back."""
        return p + self.weights(p) @ self.bend

    def back(self, q):
        p = q
        for _ in range(5):
            p = q - self.weights(p) @ self.bend
        return p

    def pixels(self, p):
        """Where on a scan 1800 pixels wide."""
        return (p - self.lay[2]) @ np.linalg.inv(self.lay[:2])

    def paint(self):
        """Pink streets on the rough grid, and the middles of the yellow and pink buildings."""
        y, x = np.mgrid[:self.h, :self.w]
        p = self.pixels(np.c_[self.west + (x.ravel() + .5) * CELL, self.north - (y.ravel() + .5) * CELL]) * 2
        small = np.asarray(scan(self.name).resize((3600, 2250), Image.LANCZOS), np.float32)
        p[:, 1] *= 2250 / 3600 / (scan(self.name).height / WIDE)
        r, g, b = (nd.gaussian_filter(nd.map_coordinates(small[..., c], [p[:, 1], p[:, 0]], order=1).reshape(self.h, self.w), 1) for c in range(3))
        pink = nd.median_filter(((r - g > 22) & (r - g < 75) & (r > 185) & (g - b < 45)).astype(np.float32), 5)
        part, n = nd.label(nd.binary_closing(nd.binary_opening((r - b > 95) & (g - b > 60) & (r > 170), np.ones((2, 2))), np.ones((3, 3))))
        size = np.bincount(part.ravel())
        mid = np.array(nd.center_of_mass(part > 0, part, [k for k in range(1, n + 1) if 25 <= size[k] <= 400])).reshape(-1, 2)
        return pink, np.c_[self.west + (mid[:, 1] + .5) * CELL, self.north - (mid[:, 0] + .5) * CELL]

    def fit(self, at, way, stiff=2, reach=110, rounds=8):
        pink, self.houses = self.paint()
        on = (at[:, 0] > self.west) & (at[:, 0] < self.west + self.w * CELL) & (at[:, 1] < self.north) & (at[:, 1] > self.north - self.h * CELL)
        at, way = at[on], way[on]
        side = np.c_[-way[:, 1], way[:, 0]]
        n, k = self.gx * self.gy, np.arange(self.gx * self.gy).reshape(self.gy, self.gx)
        line = lambda m: sparse.csr_matrix((np.tile([1, -2, 1], len(m)), (np.repeat(np.arange(len(m)), 3), m.ravel())), (len(m), n))
        twist = np.stack([k[:-1, :-1], k[:-1, 1:], k[1:, :-1], k[1:, 1:]], -1).reshape(-1, 4)
        smooth = sparse.vstack([line(np.stack([k[:, :-2], k[:, 1:-1], k[:, 2:]], -1).reshape(-1, 3)), line(np.stack([k[:-2], k[1:-1], k[2:]], -1).reshape(-1, 3)),
                                sparse.csr_matrix((np.tile([1, -1, -1, 1], len(twist)), (np.repeat(np.arange(len(twist)), 4), twist.ravel())), (len(twist), n))])
        both = lambda m: sparse.block_diag((m, m))
        rough, true = self.corners
        fixed = sparse.vstack([.5 * both(self.weights(rough)), stiff * both(smooth), .02 * sparse.eye(2 * n)])
        aim = np.r_[.5 * (true - rough).T.ravel(), np.zeros(2 * smooth.shape[0] + 2 * n)]
        steps = np.arange(-reach, reach + 1, CELL)
        for turn in range(rounds):
            far = reach * (1 - .75 * turn / (rounds - 1))
            p, across = self.back(at), 0
            for along in (-36, -18, 0, 18, 36):
                q = p[:, None] + side[:, None] * steps[None, :, None] + way[:, None] * along
                across = across + nd.map_coordinates(pink, [(self.north - q[..., 1]) / CELL - .5, (q[..., 0] - self.west) / CELL - .5], order=1) / 5
            found, who = [], []
            for i, row in enumerate(across > .55):  # the middle of the nearest pink street, 20 to 88 feet wide
                edge = np.flatnonzero(np.diff(row.astype(int)))
                mids = [(steps[a + 1] + steps[b]) / 2 for a, b in zip(edge, edge[1:]) if row[a + 1] and 20 <= (b - a) * CELL <= 88]
                best = min(mids, key=abs, default=far)
                if abs(best) < far:
                    found.append(p[i] + side[i] * best)
                    who.append(i)
            found = np.array(found)
            m, to = self.weights(found), ((at[who] - found) * side[who]).sum(1)
            gaps, trust = sparse.hstack([m.multiply(side[who, :1]), m.multiply(side[who, 1:])]).tocsr(), np.ones(len(who))
            for _ in range(6):  # a street that was not there in 1898 pulls less each time
                a = sparse.vstack([sparse.diags(trust) @ gaps, fixed]).tocsr()
                d = spsolve((a.T @ a).tocsc(), a.T @ np.r_[trust * to, aim])
                trust = 1 / (1 + ((gaps @ d - to) / 12) ** 2)
            self.bend = d.reshape(2, n).T
        return self

    def check(self, old, cut=70):
        """How far each old house is from the painted one that is nearest to it, where both choose each other."""
        mine = self.put(self.houses)
        ring = shapely.Polygon(PLATES[self.name]["ground"])
        inside = shapely.contains_xy(ring, self.pixels(self.back(old)))
        if not inside.any() or not len(mine):
            return []
        old = old[inside]
        far, i = cKDTree(mine).query(old)
        _, j = cKDTree(old).query(mine)
        return [float(d) for k, d in enumerate(far) if j[i[k]] == k and d < cut]


def town():
    with shapefile.Reader(str(RAW / "towns/TOWNSSURVEY_POLYM"), encoding="latin1") as r:
        g = next(shapely.geometry.shape(s.shape.__geo_interface__) for s in r.iterShapeRecords() if s.record["TOWN_ID"] == TOWN)
    return shapely.transform(g, lambda p: feet(p, "EPSG:26986")).buffer(60)


def lit(name):
    """A scan with its paper evened out to one tone, in full color, and where the page is."""
    im = scan(name)
    small = np.asarray(im.resize((450, round(im.height / 16)), Image.BOX), np.float32)
    # Inked and painted places are not paper: take the bright tone round about.
    tone = nd.gaussian_filter(nd.percentile_filter(small, 80, size=(25, 25, 1)), (8, 8, 0))
    tone = np.stack([np.asarray(Image.fromarray(tone[..., c]).resize(im.size, Image.BILINEAR)) for c in range(3)], -1)
    return (np.asarray(im, np.float32) / np.maximum(tone, 90) * PAPER).clip(0, 255).astype(np.uint8), im.width / 1800


def cut(job):
    """One plate's share of the finest pictures: {(col, row): picture with its own ground}."""
    plate, whose, n, west, north = job
    im, wide = lit(plate.name)
    step, out = SIDE * SIZES[0], {}
    i, j = np.nonzero(whose == n)
    along = np.arange(SIDE) * SIZES[0] + SIZES[0] / 2
    for row in range(i.min() * CELL // step, i.max() * CELL // step + 1):
        for col in range(j.min() * CELL // step, j.max() * CELL // step + 1):
            a, b = ((row * step + along) / CELL).astype(int), ((col * step + along) / CELL).astype(int)
            mine = whose[np.ix_(a.clip(0, whose.shape[0] - 1), b.clip(0, whose.shape[1] - 1))] == n
            mine &= (a < whose.shape[0])[:, None] & (b < whose.shape[1])
            if not mine.any():
                continue
            x, y = np.meshgrid(west + col * step + along, north - row * step - along)
            p = plate.pixels(plate.back(np.c_[x.ravel(), y.ravel()])) * wide
            pic = np.stack([nd.map_coordinates(im[..., c], [p[:, 1], p[:, 0]], order=1).reshape(SIDE, SIDE) for c in range(3)], -1)
            out[col, row] = np.dstack([np.where(mine[..., None], pic, 0), mine * np.uint8(255)]).astype(np.uint8)
    return out


def save(job):
    name, t = job
    f = OUT / (name + ".webp")
    Image.fromarray(t, "RGBA").save(f, quality=42, alpha_quality=30, method=6)
    return f.stat().st_size


def main():
    fetch()
    at, way = streets()
    old, edge = houses(), town()
    fork = get_context("fork")
    global one
    one = lambda name: Plate(name).fit(at, way)
    with fork.Pool(7) as pool:
        plates = pool.map(bend, PLATES, 1)
    west, south, east, north = edge.bounds
    west, north = math.floor(west / 64) * 64, math.ceil(north / 64) * 64
    w, h = math.ceil((east - west) / CELL), math.ceil((north - south) / CELL)
    grid = (CELL, 0, west, 0, -CELL, north)
    from affine import Affine
    whose, rings = np.zeros((h, w), np.uint8), {}
    for n, p in enumerate(plates, 1):  # each plate covers the ones before it
        ring = shapely.Polygon(PLATES[p.name]["ground"]).segmentize(20)
        ring = shapely.transform(ring, lambda q: p.put(np.c_[q, np.ones(len(q))] @ p.lay)).buffer(0)
        whose[rasterize([(ring.intersection(edge), 1)], (h, w), transform=Affine(*grid)) > 0] = n

    OUT.mkdir(parents=True, exist_ok=True)
    for f in OUT.glob("*.webp"):
        f.unlink()
    tiles, levels, total = {}, [], 0
    with fork.Pool(7) as pool:
        for got in pool.imap_unordered(cut, [(p, whose, n, west, north) for n, p in enumerate(plates, 1)]):
            for k, t in got.items():
                tiles[k] = tiles[k] + t if k in tiles else t  # no cell belongs to two plates
        for n, size in enumerate(SIZES):
            if n:  # four pictures make one of the next size
                larger = {}
                for (col, row), t in tiles.items():
                    larger.setdefault((col // 2, row // 2), np.zeros((2 * SIDE, 2 * SIDE, 4), np.uint8))[
                        (row % 2) * SIDE:(row % 2 + 1) * SIDE, (col % 2) * SIDE:(col % 2 + 1) * SIDE] = t
                tiles = {}
                for k, big in larger.items():
                    v = np.where(big[..., 3:] > 0, big[..., :3], PAPER).reshape(SIDE, 2, SIDE, 2, 3).mean((1, 3))
                    v = PAPER - (PAPER - v) * (1.15 if size < 8 else 1)  # keep thin lines
                    tiles[k] = np.dstack([v.clip(0, 255), big[..., 3].reshape(SIDE, 2, SIDE, 2).max((1, 3))]).astype(np.uint8)
            total += sum(pool.imap_unordered(save, ((f"{n}-{c}-{r}", t) for (c, r), t in tiles.items()), 8))
            levels.append(dict(feet=size, tiles=[f"{c}-{r}" for c, r in sorted(tiles, key=lambda a: a[::-1])]))

    sheets, every = [], []
    for n, p in enumerate(plates, 1):
        off = p.check(old)
        every += off
        g = max((shapely.geometry.shape(s) for s, _ in shapes((whose == n).astype(np.uint8), mask=whose == n)), key=lambda s: s.area).simplify(4)
        sheets.append(dict(sheet=int(p.name), middle=round(float(np.median(off))) if len(off) > 7 else None,
                           ring=[v for x, y in g.exterior.coords[:-1] for v in (round(west + x * CELL), round(north - y * CELL))]))
        print("plate", p.name, len(off), "old houses", np.percentile(off, [50, 90]).round(1) if off else "")
    print("all", len(every), np.percentile(every, [50, 90]).round(1))
    (OUT / "index.json").write_text(json.dumps(dict(
        schema=1, source="Atlas of the Towns of Watertown, Belmont, Arlington and Lexington, Middlesex County, Mass. Geo. W. Stadly & Co., 1898. Norman B. Leventhal Map & Education Center at the Boston Public Library (no known copyright restrictions)",
        grid="feet from the origin. The picture n-col-row.webp of levels[n] starts at west + col * side * feet, north - row * side * feet",
        west=west, north=north, side=SIDE, levels=levels, sheets=sorted(sheets, key=lambda s: s["sheet"])), separators=(",", ":")))
    print(len(plates), "plates,", sum(len(v["tiles"]) for v in levels), "pictures,", round(total / 1e6, 2), "MB")


def bend(name):
    return one(name)


if __name__ == "__main__":
    main()
