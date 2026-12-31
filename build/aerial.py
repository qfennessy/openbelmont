"""The State's aerial pictures of spring 2025 (MassGIS), tile by tile. Kept in <raw>/aerial2025, so each is asked for once."""
import os, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
import numpy as np
from pyproj import Transformer
from rasterio.io import MemoryFile

URL = "https://tiles.arcgis.com/tiles/hGdibHYSPO59RG1h/arcgis/rest/services/Massachusetts_Aerial_Imagery_2025/MapServer/tile/20/{y}/{x}"
ORIGIN = np.array([743000, 2969000])
TO_MERCATOR = Transformer.from_crs(2249, 3857, always_xy=True)
HALF, STEP = 20037508.342787, 0.14929107082380833  # level 20: meters in a pixel


def pixels(xy):
    """Feet on the grid of the map to pixels of level 20."""
    x, y = TO_MERCATOR.transform(xy[..., 0] + ORIGIN[0], xy[..., 1] + ORIGIN[1])
    return np.stack([(np.asarray(x) + HALF) / STEP, (HALF - np.asarray(y)) / STEP], -1)


class Pictures:
    def __init__(self, raw):
        self.dir = raw / "aerial2025"
        self.dir.mkdir(exist_ok=True)

    def path(self, t):
        return self.dir / f"{t[0]}_{t[1]}.jpg"

    def get(self, t):
        if self.path(t).exists():
            return
        for wait in (2, 10, 30, None):
            try:
                req = urllib.request.Request(URL.format(x=t[0], y=t[1]), headers={"User-Agent": "town-map-build"})
                data = urllib.request.urlopen(req, timeout=60).read()
                break
            except OSError:
                if wait is None:
                    raise
                time.sleep(wait)
        part = self.path(t).with_suffix(f".{os.getpid()}.part")
        part.write_bytes(data)
        part.rename(self.path(t))

    def fetch(self, tiles):
        todo = [t for t in tiles if not self.path(t).exists()]
        with ThreadPoolExecutor(3) as pool:  # few at once: it is the State's server
            list(pool.map(self.get, todo))

    @lru_cache(maxsize=600)
    def tile(self, t):
        with MemoryFile(self.path(t).read_bytes()) as m, m.open() as f:
            return f.read([1, 2, 3]).transpose(1, 2, 0)

    def sample(self, xy):
        """The color at each point (feet), blended between the four nearest pixels."""
        p = pixels(np.asarray(xy)) - 0.5
        i = np.floor(p).astype(np.int64)
        f = (p - i)[..., None]
        corners = [i + [a, b] for b in (0, 1) for a in (0, 1)]
        need = {tuple(t) for c in corners for t in np.unique((c // 256).reshape(-1, 2), axis=0).tolist()}
        self.fetch(need)
        got = []
        for c in corners:
            out = np.zeros((*c.shape[:-1], 3), np.float32)
            key, inside = c // 256, c % 256
            for t in np.unique(key.reshape(-1, 2), axis=0):
                here = (key == t).all(-1)
                out[here] = self.tile(tuple(t.tolist()))[inside[here][:, 1], inside[here][:, 0]]
            got.append(out)
        fx, fy = f[..., 0:1, 0], f[..., 1:2, 0]
        return (got[0] * (1 - fx) + got[1] * fx) * (1 - fy) + (got[2] * (1 - fx) + got[3] * fx) * fy
