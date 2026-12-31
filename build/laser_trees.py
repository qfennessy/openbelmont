"""Tree crowns from the laser survey: python3 build/laser_trees.py <raw> <data>

Run it after town_streets.py and before town_trees.py. The survey is the USGS lidar of spring 2021 that roof_levels.py
reads. It marks each echo from a tall plant (class 5). The first run downloads the squares of the town, about 26 million
such points, and keeps them in <raw>/tree-points.npz.

The highest echo in each 3 ft square, less the ground under it, gives the height of the tree tops. A crown is a top that
is higher than all round it. Its height is measured. Its width is how far the crown falls away on eight sides, so it is
rougher, and in a wood where crowns touch, some small trees are missed.

  data/walk/canopy.json    rows: [east, north, height, width, 0, distance to a building], in tenths of a foot
  data/walk/manifest.json  how many
"""
import json, math, sys
from pathlib import Path
import numpy as np
import rasterio
import shapely
from rasterio.features import rasterize
from rasterio.transform import from_origin
from scipy import ndimage as ndi
from shapely.geometry import LineString, Polygon
import roof_levels as L

RAW, DATA = Path(sys.argv[1]), Path(sys.argv[2])
OX, OY, C = 743000, 2969000, 3.0
TALL = 5       # the survey's class for a tall plant
LEAST = 10     # feet: lower than this is a hedge or a bush
MOST = 140     # feet: higher than any tree here, so a bird or a wire


def ground(x, y):
    """Feet above sea level at each point, from the ground model that the map stands on."""
    with rasterio.open(RAW / "dem.tif") as s:
        g, at = s.read(1).astype("f4") * L.FT, ~s.transform  # meters, on the grid of the map
    c, r = at * (x + OX, y + OY)
    return ndi.map_coordinates(g, [np.asarray(r) - 0.5, np.asarray(c) - 0.5], order=1, mode="nearest")


def outline():
    """The town, in feet on the walk's grid."""
    rings = [f["g"][0] for f in json.load(open(DATA / "osm/boundary.json"))["features"]]
    return shapely.union_all([Polygon(np.asarray(r).reshape(-1, 2) / 10) for r in rings])


def tops(town):
    """The highest tree echo above the ground in each 3 ft square: (feet, west edge, north edge)."""
    x0, y0, x1, y1 = town.bounds
    x, y = np.meshgrid(np.arange(x0 // 20 * 20 + 10, x1 + 20, 20), np.arange(y0 // 20 * 20 + 10, y1 + 20, 20))
    m = shapely.contains_xy(town, x, y)
    at = np.c_[x[m], y[m]]
    p, _ = L.survey(at, np.unique(L.Points.key(at[:, 0], at[:, 1])), name="tree-points.npz", only=TALL)

    west, north = x0 // C * C, (y1 // C + 1) * C
    W, H = int((x1 - west) / C) + 2, int((north - y0) / C) + 2
    j, i = ((p[:, 0] - west) / C).astype(int), ((north - p[:, 1]) / C).astype(int)
    ok = (i >= 0) & (i < H) & (j >= 0) & (j < W)
    p, k = p[ok], (i * W + j)[ok]
    up = p[:, 2] - ground(p[:, 0].astype("f8"), p[:, 1].astype("f8"))
    good = (up > LEAST) & (up < MOST)
    tall = np.zeros(H * W, "f4")
    np.maximum.at(tall, k[good], up[good].astype("f4"))
    tall = tall.reshape(H, W)
    print("points", len(p), "squares with a tree", int((tall > 0).sum()))
    return tall, west, north


def main():
    town = outline().buffer(150)
    tall, west, north = tops(town)
    H, W = tall.shape

    ras = lambda gs: rasterize(((g, 1) for g in gs), (H, W), transform=from_origin(west, north, C, C), dtype="uint8").astype(bool)  # noqa: E731
    feet = lambda g: np.asarray(g).reshape(-1, 2) / 10  # noqa: E731
    built = ras([Polygon(feet(q[0])) for f in (DATA / "walk/tiles").glob("*.json") for t in json.load(open(f)).values() for b in t["b"] for q in b[5] if len(q[0]) >= 8])
    paving = [f for f in json.load(open(DATA / "city/pavement.json"))["features"] if f["p"]["part"] == "road"] + json.load(open(DATA / "city/parking.json"))["features"]
    lanes = [LineString(feet(g)).buffer(9) for f in json.load(open(DATA / "osm/streets.json"))["features"] if f["tags"].get("highway") == "service" for g in f["g"]]
    hard = ras([Polygon(feet(f["g"][0])) for f in paving] + lanes)
    clear = ndi.distance_transform_edt(~built).astype("f4") * C

    # A leafless crown lets most of the light through: close the gaps between its echoes, then smooth.
    s = ndi.gaussian_filter(ndi.grey_closing(tall, 3), 1.0)
    top = np.zeros_like(built)
    for r, lo, hi in ((2, 9, 26), (3, 26, 46), (4, 46, 66), (5, 66, 999)):
        band = (s >= lo) & (s < hi)
        top |= band & (s >= ndi.maximum_filter(s, 2 * r + 1))
    top &= ras([town])
    peak = ndi.maximum_filter(tall, 3)
    ti, tj = np.nonzero(top)
    taken, out, moved, dropped, thin = np.zeros_like(built), [], 0, 0, 0
    for n in np.argsort(-s[ti, tj], kind="stable"):
        i, j = int(ti[n]), int(tj[n])
        if taken[max(0, i - 2):i + 3, max(0, j - 2):j + 3].any():
            continue
        taken[i, j] = True
        if (tall[max(0, i - 2):i + 3, max(0, j - 2):j + 3] > 0).sum() < 5:  # a pole, a wire or a stray echo
            thin += 1
            continue
        h, reach = float(peak[i, j]), 0.0
        for di, dj in ((0, 1), (1, 1), (1, 0), (1, -1), (0, -1), (-1, -1), (-1, 0), (-1, 1)):
            last, d = s[i, j], 0
            for q in range(1, 11):
                a, b = i + di * q, j + dj * q
                if not (0 <= a < H and 0 <= b < W) or s[a, b] < 0.5 * s[i, j] or s[a, b] > last + 1.2:
                    break
                last, d = min(last, s[a, b]), q
            reach += d * C * math.hypot(di, dj) + C / 2
        w = 2 * reach / 8
        if h > 30 and w < 0.2 * h:  # a mast, or echoes up the side of a tall building
            thin += 1
            continue
        if hard[i, j] or built[i, j]:
            # The top hangs over a street or a roof: the trunk stands beside it.
            a0, b0 = max(0, i - 5), max(0, j - 5)
            fi, fj = np.nonzero(~hard[a0:i + 6, b0:j + 6] & (clear[a0:i + 6, b0:j + 6] >= 4))
            if not len(fi):
                dropped += 1
                continue
            q = np.argmin((fi + a0 - i) ** 2 + (fj + b0 - j) ** 2)
            i, j = int(fi[q]) + a0, int(fj[q]) + b0
            moved += 1
        out.append([round((west + (j + 0.5) * C) * 10), round((north - (i + 0.5) * C) * 10), round(h * 10), round(max(8, min(w, 60)) * 10), 0, round(min(60, float(clear[i, j])) * 10)])
    out.sort()
    source = "USGS 3D Elevation Program lidar, MA_CentralEastern_1_2021, spring 2021. A tree planted since is missing, and one cut down since is still here."
    (DATA / "walk/canopy.json").write_text(json.dumps(dict(rows=out, city_clear=[], source=source), separators=(",", ":")))
    path = DATA / "walk/manifest.json"
    d = json.load(open(path))
    d["counts"]["trees"] = len(out)
    path.write_text(json.dumps(d, indent=1, ensure_ascii=False))
    h = np.array([r[2] for r in out]) / 10
    print("crowns", len(out), "moved off a street or roof", moved, "dropped there", dropped, "too thin", thin, "height quarters", np.percentile(h, [5, 25, 50, 75, 95]).round(), "width", np.median([r[3] for r in out]) / 10)


if __name__ == "__main__":
    main()
