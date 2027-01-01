"""The fire insurance map of March 1922, laid on the walk's grid: python3 build/old_map.py raw data

Reads <raw>/sanborn1922/map.tif and sheets.geojson, which sanborn-maps made from the Library of Congress's scans (see
old_map_setup.py), and writes data/oldmap/1922/: index.json and square WebP pictures in five sizes. The Library says the
maps are in the public domain and free to use. The sheets are turned, sized and gently bent to fit the ground, their
paper is evened out, and each place shows one sheet. Nothing is redrawn or relabelled.

How well they fit, measured on groups of old houses that were kept out of the fitting: FAR gives the middle distance for
each sheet in feet, from `python -m georeference check`. Where few old houses are left it is measured on lot lines.

WAITING sheets are left out until the owner decides: two have a label about a laundry owner's origin, and four a private
person's name on a home or private land. Sheet 1 is the index.
"""
import json, math, sys
from pathlib import Path
import numpy as np
import rasterio
from PIL import Image
from rasterio.enums import Resampling
from rasterio.features import rasterize
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT
from rasterio.warp import transform_geom
from shapely.geometry import mapping, shape
from shapely.ops import unary_union

RAW, OUT = Path(sys.argv[1]) / "sanborn1922", Path(sys.argv[2]) / "oldmap" / "1922"
ORIGIN, SIDE, SIZES = (743000, 2969000), 512, (0.5, 1, 2, 4, 8)  # pixels along a picture, and feet to a pixel in each size
WAITING = {2, 12, 14, 16, 17, 19}
FAR = {3: 5, 4: 5, 5: 4, 6: 6, 7: 12, 8: 8, 9: 4, 10: 16, 11: 6, 13: 7, 15: 10, 18: 4, 20: 37, 21: 16, 22: 25, 23: 7, 24: 17, 25: 42}

sheets = {}
for f in json.load(open(RAW / "sheets.geojson"))["features"]:
    number = int(f["properties"]["sheet"].rstrip("b"))  # 14b is a small map in the corner of sheet 14
    if number not in WAITING:
        sheets.setdefault(number, []).append(shape(transform_geom("EPSG:4326", "EPSG:2249", f["geometry"])))
sheets = {n: unary_union(v) for n, v in sorted(sheets.items())}
x0, y0, x1, y1 = unary_union(list(sheets.values())).bounds
west, south = (math.floor((v - o) / 8) * 8 for v, o in zip((x0, y0), ORIGIN))
east, north = (math.ceil((v - o) / 8) * 8 for v, o in zip((x1, y1), ORIGIN))

size = (int((east - west) / SIZES[0]), int((north - south) / SIZES[0]))
place = from_origin(west + ORIGIN[0], north + ORIGIN[1], SIZES[0], SIZES[0])
with rasterio.open(RAW / "map.tif") as source, WarpedVRT(source, crs="EPSG:2249", transform=place, width=size[0], height=size[1],
                                                         resampling=Resampling.average) as laid:
    pixels = np.moveaxis(laid.read([1, 2, 3]), 0, -1)
keep = rasterize([mapping(s) for s in sheets.values()], size[::-1], transform=place, default_value=255, dtype="uint8")
whole = Image.fromarray(np.dstack([pixels, keep]).astype(np.uint8), "RGBA")

OUT.mkdir(parents=True, exist_ok=True)
for f in OUT.glob("*.webp"):
    f.unlink()
levels, total = [], 0
for n, feet in enumerate(SIZES):
    level = whole if n == 0 else whole.resize((int(size[0] * SIZES[0] / feet), int(size[1] * SIZES[0] / feet)), Image.LANCZOS, reducing_gap=3)
    names = []
    for row in range(-(-level.height // SIDE)):
        for col in range(-(-level.width // SIDE)):
            tile = level.crop((col * SIDE, row * SIDE, (col + 1) * SIDE, (row + 1) * SIDE))
            if tile.getchannel("A").getextrema()[1] == 0:
                continue
            f = OUT / f"{n}-{col}-{row}.webp"
            tile.save(f, quality=58, alpha_quality=60, method=6)
            total += f.stat().st_size
            names.append(f"{col}-{row}")
    levels.append(dict(feet=feet, tiles=names))


def ring(ground):
    """A sheet's largest piece, in whole feet from the origin."""
    piece = max(getattr(ground, "geoms", [ground]), key=lambda g: g.area).simplify(15)
    return [round(v - o) for p in piece.exterior.coords[:-1] for v, o in zip(p, ORIGIN)]


(OUT / "index.json").write_text(json.dumps(dict(
    schema=1, source="Sanborn Map Company, Insurance Maps of Belmont, March 1922. Library of Congress, Geography and Map Division, Sanborn Maps Collection (public domain)",
    grid="feet from the origin. The picture n-col-row.webp of levels[n] starts at west + col * side * feet, north - row * side * feet",
    west=west, north=north, side=SIDE, levels=levels,
    sheets=[dict(sheet=n, middle=FAR.get(n), ring=ring(s)) for n, s in sheets.items()]), separators=(",", ":")))
print(len(sheets), "sheets,", sum(len(v["tiles"]) for v in levels), "pictures,", round(total / 1e6, 2), "MB")
