"""The Town's assessors' plans of April 1931, laid on the walk's grid: python3 build/old_map_1931.py raw data

Reads the 67 plans and the key map from the Boston Public Library's Leventhal Map & Education Center (atlas
commonwealth:ng454d07t, "No known copyright restrictions", "No known restrictions on use"), fetched into <raw>/atlas1931/
at 4800 pixels wide, and writes data/oldmap/1931/: index.json and square WebP pictures in five sizes. Each plan keeps
its own ground, and nothing is redrawn. The paper is evened out, and thin lines are darkened in the small sizes.

build/old_map/plans_1931.json says where each plan lies. slide.py found 61 of them by sliding their lot lines over
today's, and three more when told where the key map has them. Plans 39, 40 and 51 are on ground that has been laid out anew
since, so they were fitted to the plans next to them. Measured on 377 houses of 1929 and before, which were not used to fit, the middle error is 6 feet.
"""
import json, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from multiprocessing import Pool
from pathlib import Path
import numpy as np
import shapefile
import shapely
from PIL import Image
from rasterio.features import rasterize, shapes
from rasterio.warp import transform
from scipy import ndimage as nd
import slide

HERE, RAW, OUT = Path(__file__).parent, Path(sys.argv[1]), Path(sys.argv[2]) / "oldmap" / "1931"
LIBRARY = "https://ark.digitalcommonwealth.org/ark:/50959/ng454d07t/manifest"
PLANS = json.load(open(HERE / "old_map/plans_1931.json"))
CELL, SIDE, SIZES = 4, 512, (0.5, 1, 2, 4, 8)  # feet to a cell of the map of plans, pixels along a picture, feet to a pixel
N = slide.SPAN // CELL
PAPER, INK = np.array((244, 238, 224)), np.array((38, 34, 32))


def fetch():
    """The key map as 00.jpg and the plans as 01.jpg to 67.jpg."""
    to = RAW / "atlas1931"
    to.mkdir(parents=True, exist_ok=True)
    want = [n for n in range(68) if not (to / f"{n:02}.jpg").exists()]
    if not want:
        return
    get = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "map-reader"}), timeout=120).read()
    pages = [c["images"][0]["resource"]["service"]["@id"] for c in json.loads(get(LIBRARY))["sequences"][0]["canvases"]]
    one = lambda n: (to / f"{n:02}.jpg").write_bytes(get(pages[9 + 2 * (n - 1) if n else 4] + "/full/4800,/0/default.jpg"))
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(one, want))


def scan(n, wide=None):
    im = Image.open(RAW / "atlas1931" / f"{n:02}.jpg").convert("L")
    return im if wide is None else im.resize((wide, round(im.height * wide / im.width)), Image.LANCZOS)


def cells(q):
    """Row and column of points in feet, and whether they are on the map."""
    i, j = ((slide.NORTH - q[:, 1]) / CELL).astype(int), ((q[:, 0] - slide.WEST) / CELL).astype(int)
    return i, j, (i >= 0) & (i < N) & (j >= 0) & (j < N)


def ground():
    """Which plan shows each cell. The key map's heavy lines part the plans. A lot goes to the plan with the most ink
    inside it, because a plan leaves its neighbours' lots empty, and a street is parted down its middle."""
    with shapefile.Reader(str(RAW / "parcels/M026TaxPar_CY24_FY24"), encoding="latin1") as r:
        lots = [shapely.geometry.shape(s.shape.__geo_interface__) for s in r.iterShapeRecords(fields=["POLY_TYPE"]) if s.record["POLY_TYPE"] in ("FEE", "TAX")]
    grid = lambda p: (np.c_[transform("EPSG:26986", "EPSG:2249", p[:, 0], p[:, 1])] - slide.ORIGIN - [slide.WEST, slide.NORTH]) / [CELL, -CELL]
    lots = [shapely.transform(g, grid) for g in lots]
    lot = rasterize(((g, i) for i, g in enumerate(lots, 1)), (N, N), dtype="int32")
    inner = rasterize(((g, i) for i, g in enumerate((g.buffer(-2) for g in lots), 1) if not g.is_empty), (N, N), dtype="int32")
    many = len(lots) + 1
    size = np.bincount(inner.ravel(), minlength=many).astype(float)
    town = nd.binary_fill_holes(nd.binary_closing(lot > 0, np.ones((3, 3)), iterations=12))

    key = np.asarray(scan(0, 2400), dtype=np.float32)
    h, w = key.shape
    heavy = nd.binary_opening(key < 125, np.ones((4, 4)))
    place = PLANS["key_map"]["place"]
    i, j, on = cells(slide.put(np.c_[np.tile(np.arange(w), h), np.repeat(np.arange(h), w)].astype(np.float32), *place[:2]) + place[2:])
    inside = np.zeros((h, w), bool)
    inside.ravel()[on] = nd.binary_dilation(town, iterations=8)[i[on], j[on]]
    plan, wall, cross = np.zeros((h, w), np.int16), nd.distance_transform_edt(~heavy), nd.generate_binary_structure(2, 1)
    for n, x, y in PLANS["key_map"]["numbers"]:
        plan[y - 16:y + 17, x - 16:x + 17] = n
    plan[~inside] = 0
    for gap in (16, 12, 9, 7, 5, 4, 3, 2, 1, 0):  # spread from each number, through narrow gaps last
        open_ = ((wall >= gap) | (plan > 0)) & inside
        while True:
            more = np.where((plan == 0) & open_, nd.grey_dilation(plan, footprint=cross), plan)
            if (more == plan).all():
                break
            plan = more
    y, x = np.mgrid[:N, :N]
    m = np.array(slide.matrix(*place)).reshape(2, 3)
    back = (np.c_[(slide.WEST + (x.ravel() + .5) * CELL), (slide.NORTH - (y.ravel() + .5) * CELL)] - m[:, 2]) @ np.linalg.inv(m[:, :2]).T
    a, b = back[:, 1].astype(int), back[:, 0].astype(int)
    ok = (a >= 0) & (a < h) & (b >= 0) & (b < w)
    key = np.where(ok, plan[a.clip(0, h - 1), b.clip(0, w - 1)], 0).reshape(N, N)

    share = np.stack([np.bincount(lot.ravel(), (key == n).ravel(), many) for n in range(68)])
    share /= np.maximum(share.sum(0), 1)
    score = share * .05
    for n in range(1, 68):
        v = PLANS["plans"][str(n)]["place"]
        dark, _ = slide.dark(scan(n, 2400))
        h, w = dark.shape
        y, x = np.nonzero(dark[int(.07 * h):int(.935 * h), int(.135 * w):int(.945 * w)])
        i, j, on = cells(slide.put(np.c_[x + int(.135 * w), y + int(.07 * h)].astype(np.float32), *v[:2]) + v[2:])
        full = np.bincount(inner[i[on], j[on]], minlength=many) * (v[0] / CELL) ** 2 / np.maximum(size, 4)
        score[n] += full * np.where(share[n] > .02, 1, .25)
    best = score.argmax(0)
    best[0] = 0
    whose = np.where((size * CELL ** 2 > 120000)[lot] & (lot > 0), key, best[lot])  # a large lot can be on several plans
    far, (i, j) = nd.distance_transform_edt(whose == 0, return_indices=True)
    whose = np.where(far * CELL <= 90, whose[i, j], 0)
    whose = np.where((whose == 0) & town, key, whose)
    for n in range(1, 68):  # no scraps of one plan inside another
        part, count = nd.label(whose == n)
        area = np.bincount(part.ravel())
        scraps = [k for k in range(1, count + 1) if area[k] * CELL ** 2 < 70000 and area[k] < area[1:].max()]
        if scraps:
            gone = np.isin(part, scraps)
            _, (i, j) = nd.distance_transform_edt(gone | (whose == 0), return_indices=True)
            whose = np.where(gone, whose[i, j], whose)
    return streets(whose, lot).astype(np.uint8)


def streets(whose, lot):
    """A street between two plans is drawn on both, its name along the middle. Parting it there would cut the name, so
    the whole street goes to the plan with more ink in it, and the other keeps the edge in front of its own lots."""
    plans = [n for n in np.unique(whose) if n]
    near = np.full((3, N, N), 1e9, np.float32)  # the two nearest plans' distances, and room for one more
    who = np.zeros((3, N, N), np.uint8)
    for n in plans:
        y, x = np.nonzero(whose == n)
        box = tuple(slice(max(0, v.min() - 30), v.max() + 31) for v in (y, x))
        mine = (whose[box] == n) & (lot[box] > 0)
        if not mine.any():
            continue
        near[2][box], who[2][box] = nd.distance_transform_edt(~mine) * CELL, n
        order = np.argsort(near[(slice(None), *box)], 0, kind="stable")
        for a in (near, who):
            a[(slice(None), *box)] = np.take_along_axis(a[(slice(None), *box)], order, 0)
        near[2] = 1e9
    low, high = np.minimum(who[0], who[1]).astype(int), np.maximum(who[0], who[1]).astype(int)
    strip = (lot == 0) & (whose > 0) & (near[0] > 5) & (near[0] + near[1] < 85)
    pair = np.where(strip, low * 100 + high, 0)
    out = whose.copy()
    ink = {n: written(n) for n in plans}
    for p in np.unique(pair[pair > 0]):
        a, b = divmod(int(p), 100)
        here = pair == p
        if here.sum() > 40:
            out[here] = a if ink[a][here].sum() >= ink[b][here].sum() else b
    return out


def written(n):
    """Cells with ink of one plan."""
    v = PLANS["plans"][str(n)]["place"]
    y, x = np.nonzero(slide.dark(scan(n, 2400))[0])
    i, j, on = cells(slide.put(np.c_[x, y].astype(np.float32), *v[:2]) + v[2:])
    got = np.zeros((N, N), bool)
    got[i[on], j[on]] = True
    return got


def without_bars(dark):
    """Where a plan's scale bar is: the only solid black on it that is long and thin."""
    solid = nd.binary_opening(dark, np.ones((6, 6)))
    label, _ = nd.label(nd.binary_dilation(solid, iterations=6))
    gone = np.zeros_like(dark)
    for s in nd.find_objects(label):
        if max(s[0].stop - s[0].start, s[1].stop - s[1].start) > 60:
            gone[tuple(slice(max(0, v.start - 4), v.stop + 4) for v in s)] = True
    return gone


def part(job):
    """One plan's own ground, cut from its scan at the finest size: {(col, row): picture}."""
    n, at_y, at_x, mine_all, west, north = job
    im = scan(n)
    grey = np.asarray(im, dtype=np.float32)
    small = scan(n, 2400)
    dark, paper = slide.dark(small)
    bars = Image.fromarray(without_bars(dark)).resize(im.size)
    page = Image.fromarray((nd.binary_erosion(paper > 90, iterations=12) * 255).astype(np.uint8)).resize(im.size)  # not the cloth round it
    paper = np.asarray(Image.fromarray(paper).resize(im.size))
    clean = np.clip((grey / np.maximum(paper, 60) - .3) / .62, 0, 1) * 255
    clean[np.asarray(bars)] = 255
    clean = Image.fromarray(clean.astype(np.uint8))
    m = np.array(slide.matrix(*PLANS["plans"][str(n)]["place"])).reshape(2, 3)
    back, wide, step, out = np.linalg.inv(m[:, :2]), im.width / 2400, SIDE * SIZES[0], {}
    h, w = mine_all.shape
    left, top = slide.WEST + at_x * CELL, slide.NORTH - at_y * CELL
    for row in range(int((north - top) // step), int((north - top + h * CELL) // step) + 1):
        for col in range(int((left - west) // step), int((left + w * CELL - west) // step) + 1):
            e, s = west + col * step, north - row * step
            along = np.arange(SIDE) * SIZES[0] + SIZES[0] / 2
            i, j = np.floor((top - s + along) / CELL).astype(int), np.floor((e + along - left) / CELL).astype(int)
            mine = mine_all[np.ix_(i.clip(0, h - 1), j.clip(0, w - 1))] & ((i >= 0) & (i < h))[:, None] & ((j >= 0) & (j < w))
            if not mine.any():
                continue
            c, k = back @ (np.array((e, s)) - m[:, 2]) * wide, back * SIZES[0] * wide
            lay = (k[0, 0], -k[0, 1], c[0], k[1, 0], -k[1, 1], c[1])
            cut = clean.transform((SIDE, SIDE), Image.AFFINE, lay, Image.BICUBIC, fillcolor=255)
            mine &= np.asarray(page.transform((SIDE, SIDE), Image.AFFINE, lay, fillcolor=0)) > 127
            out[col, row] = np.dstack([np.where(mine, np.asarray(cut), 0), mine * np.uint8(255)]).astype(np.uint8)
    return out


def save(job):
    name, t = job
    v = t[..., :1] / 255
    f = OUT / (name + ".webp")
    Image.fromarray(np.dstack([INK + (PAPER - INK) * v, t[..., 1]]).astype(np.uint8), "RGBA").save(f, quality=35, alpha_quality=30, method=6)
    return f.stat().st_size


def main():
    fetch()
    whose = ground()
    y, x = np.nonzero(whose)
    west = (slide.WEST + int(x.min()) * CELL) // 64 * 64
    north = -((int(y.min()) * CELL - slide.NORTH) // 64) * 64
    jobs = []
    for n in range(1, 68):
        y, x = np.nonzero(whose == n)
        jobs.append((n, int(y.min()), int(x.min()), whose[y.min():y.max() + 1, x.min():x.max() + 1] == n, west, north))
    OUT.mkdir(parents=True, exist_ok=True)
    for f in OUT.glob("*.webp"):
        f.unlink()
    tiles, levels, total = {}, [], 0
    with Pool(8) as pool:
        for got in pool.imap_unordered(part, jobs):
            for at, t in got.items():
                tiles[at] = tiles[at] + t if at in tiles else t  # no cell belongs to two plans
        for n, feet in enumerate(SIZES):
            if n:  # four pictures make one of the next size
                larger = {}
                for (col, row), t in tiles.items():
                    big = larger.setdefault((col // 2, row // 2), np.zeros((2 * SIDE, 2 * SIDE, 2), np.uint8))
                    big[(row % 2) * SIDE:(row % 2 + 1) * SIDE, (col % 2) * SIDE:(col % 2 + 1) * SIDE] = t
                tiles = {}
                for at, big in larger.items():
                    light = np.where(big[..., 1] > 0, big[..., 0], 255).reshape(SIDE, 2, SIDE, 2).mean((1, 3))
                    tiles[at] = np.dstack([np.clip(255 - (255 - light) * 1.3, 0, 255), big[..., 1].reshape(SIDE, 2, SIDE, 2).max((1, 3))]).astype(np.uint8)
            total += sum(pool.imap_unordered(save, ((f"{n}-{c}-{r}", t) for (c, r), t in tiles.items()), 8))
            levels.append(dict(feet=feet, tiles=[f"{c}-{r}" for c, r in sorted(tiles, key=lambda a: a[::-1])]))

    town = nd.binary_closing(np.pad(whose > 0, 8), iterations=3)[8:-8, 8:-8]
    edge = max((shapely.geometry.shape(g) for g, v in shapes(town.astype(np.uint8), mask=town)), key=lambda g: g.area).simplify(4)
    ring = [v for x, y in edge.exterior.coords[:-1] for v in (round(slide.WEST + x * CELL), round(slide.NORTH - y * CELL))]
    (OUT / "index.json").write_text(json.dumps(dict(
        schema=1, source="Town of Belmont Assessors Plans, corrected to April 1, 1931. Belmont Engineering Department and Spaulding-Moss Company. Norman B. Leventhal Map & Education Center at the Boston Public Library (no known copyright restrictions)",
        grid="feet from the origin. The picture n-col-row.webp of levels[n] starts at west + col * side * feet, north - row * side * feet",
        west=int(west), north=int(north), side=SIDE, levels=levels, sheets=[dict(sheet="1 to 67", middle=6, ring=ring)]), separators=(",", ":")))
    print(len(PLANS["plans"]), "plans,", sum(len(v["tiles"]) for v in levels), "pictures,", round(total / 1e6, 2), "MB")


if __name__ == "__main__":
    main()
