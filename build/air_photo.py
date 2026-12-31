"""The State's aerial picture of spring 2025 for the town map: python3 build/air_photo.py <raw> data

Run it before map_layers.py. It asks MassGIS for the tiles over the town at level 18 (about 1.5 ft a pixel), lays them on the
walk's grid at 2 ft a pixel, leaves out what is outside the town, and writes square pictures in five sizes to
data/maplayers/photo-2025/ (squares.py). The tiles are kept in <raw>/aerial2025-18.
"""
import sys
from pathlib import Path
import numpy as np
import shapely
from PIL import Image
from rasterio.features import rasterize
from rasterio.transform import from_origin
import aerial, laser_trees, squares

RAW, DATA = Path(sys.argv[1]), Path(sys.argv[2])
FT, SIZES = 2, [2, 4, 8, 16, 32]
LEVEL = 4  # each pixel of level 18 is four of level 20 across


class Pictures(aerial.Pictures):
    def __init__(self, raw):
        self.dir = raw / "aerial2025-18"
        self.dir.mkdir(exist_ok=True)


aerial.URL = aerial.URL.replace("/tile/20/", "/tile/18/")
town = laser_trees.outline().buffer(60)
x0, y0, x1, y1 = (int(v // 64 * 64) for v in town.bounds)
W, H, north = (x1 + 64 - x0) // FT, (y1 + 64 - y0) // FT, y1 + 64
mask = rasterize([(town, 1)], (H, W), transform=from_origin(x0, north, FT, FT)).astype(bool)
tiles = Pictures(RAW)
out = np.zeros((H, W, 4), "u1")
STEP = 256
spots = [(i, j) for i in range(0, H, STEP) for j in range(0, W, STEP) if mask[i:i + STEP, j:j + STEP].any()]


def grid(i, j):
    x, y = np.meshgrid(x0 + (np.arange(j, min(j + STEP, W)) + 0.5) * FT, north - (np.arange(i, min(i + STEP, H)) + 0.5) * FT)
    return np.floor(aerial.pixels(np.stack([x, y], -1)) / LEVEL).astype(np.int64)


need = set()
for s in spots:
    need |= set(map(tuple, np.unique((grid(*s) // 256).reshape(-1, 2), axis=0).tolist()))
print("tiles", len(need), "to ask for", sum(not tiles.path(t).exists() for t in need), flush=True)
tiles.fetch(need)
for i, j in spots:
    p = grid(i, j)
    key, at = p // 256, p % 256
    part = out[i:i + STEP, j:j + STEP]
    for t in np.unique(key.reshape(-1, 2), axis=0):
        here = (key == t).all(-1)
        part[here, :3] = tiles.tile(tuple(t.tolist()))[at[here][:, 1], at[here][:, 0]]
out[..., 3] = mask * 255
out[~mask] = 0
squares.write(DATA / "maplayers/photo-2025", Image.fromarray(out), x0, north, SIZES, "MassGIS, 2025 Aerial Imagery")
