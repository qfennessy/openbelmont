"""The color of each roof, read from the State's aerial pictures: python3 build/roof_colors.py <raw> <data>

Run it after roof_shapes.py. The pictures are of spring 2025 (MassGIS, 15 cm). Each roof is looked at on a grid of a foot,
3 ft in from its outline. The dark part (shade, and the slope away from the sun) and the brightest tenth (glare, and
white vents) are left out, and the middle color of the rest is kept. A roof is left out if too little of it is
seen, or if what is seen there is green, or more than one color.

  data/walk/roof-colors.json  rows: [building, "rrggbb" of its pitched roof or "", "rrggbb" of its flat roof or ""]
                              usual: the middle color of all pitched roofs and of all flat ones. The walk draws a roof
                              lighter or darker than its own usual paint by how it differs from this
"""
import json, sys
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import numpy as np
import shapely
from shapely.geometry import MultiPolygon, Polygon
from aerial import Pictures, pixels

RAW, DATA = Path(sys.argv[1]), Path(sys.argv[2])
SOURCE = "MassGIS, aerial pictures of Massachusetts, spring 2025"
FLAT = 0.1    # a rise of 1.2 in 12, or less, is flat (as in roof_shapes.py)
LEAST = 60    # points: fewer than this say nothing
SPREAD = 26   # of 255: more than this between the quarters of what is kept is no one color


def polygon(b):
    ps = []
    for poly in b[5]:
        rings = [np.asarray(r).reshape(-1, 2) / 10 for r in poly if len(r) >= 6]
        if rings:
            ps.append(Polygon(rings[0], rings[1:]).buffer(0))
    return shapely.union_all(ps)


def faces(shape):
    """A measured roof as (pitched part, flat part)."""
    _, _, x0, y0, d, rows = shape
    v = np.c_[np.asarray(d[::2]) + x0, np.asarray(d[1::2]) + y0] / 10
    parts = ([], [])
    for a, b, _, *ring in rows:
        parts[int(np.hypot(a, b) / 1000 < FLAT)].append(Polygon(v[ring]).buffer(0.01))
    return [shapely.union_all(p) if p else None for p in parts]


def look(pictures, g):
    """The color of one part of a roof, or why there is none."""
    if g is None or g.is_empty:
        return None, ""
    for inset in (3, 1.5):
        inner = g.buffer(-inset)
        if inner.area >= LEAST:
            break
    else:
        return None, "small"
    x0, y0, x1, y1 = inner.bounds
    step = max(1.0, np.sqrt(inner.area / 4000))
    x, y = np.meshgrid(np.arange(x0 + step / 2, x1, step), np.arange(y0 + step / 2, y1, step))
    m = shapely.contains_xy(inner, x, y)
    if m.sum() < LEAST:
        return None, "small"
    c = pictures.sample(np.c_[x[m], y[m]])
    light = c @ [0.3, 0.59, 0.11]
    lo, hi = np.percentile(light, [45, 90])
    c, light = c[(light >= lo) & (light <= hi)], light[(light >= lo) & (light <= hi)]
    rgb = np.median(c, 0)
    if rgb[1] - (rgb[0] + rgb[2]) / 2 > 9:
        return None, "green"
    a, b = np.percentile(light, [25, 75])
    if b - a > SPREAD:
        return None, "mixed"
    return "%02x%02x%02x" % tuple(int(round(v)) for v in rgb), ""


def group(items):
    pictures = Pictures(RAW)
    return [(row, look(pictures, pitched), look(pictures, flat)) for row, pitched, flat in items]


def main():
    shapes, flats = {}, set()
    for f in sorted((DATA / "walk/roofs").glob("*.json")):
        d = json.load(open(f))
        shapes |= {s[0]: s for s in d["shapes"]}
        flats |= set(d["flat"])
    squares = defaultdict(list)
    for f in sorted((DATA / "walk/tiles").glob("*.json")):
        for tile in json.load(open(f)).values():
            for b in tile.get("b", []):
                g = polygon(b)
                if g.is_empty:
                    continue
                # A roof of unknown shape: one color, for whichever way it is drawn.
                pitched, flat = faces(shapes[b[0]]) if b[0] in shapes else (None, g) if b[0] in flats else (g, g)
                p = g.representative_point()
                squares[int(p.x // 400), int(p.y // 400)].append((b[0], pitched, flat))
    # The pictures not yet kept, once and few at a time.
    pictures, need = Pictures(RAW), set()
    for items in squares.values():
        for _, *parts in items:
            for g in parts:
                if g is not None and not g.is_empty:
                    x0, y0, x1, y1 = g.bounds
                    t = pixels(np.array([[x0, y0], [x1, y0], [x0, y1], [x1, y1]])) // 256
                    (a, c), (b, d) = t.min(0).astype(int), t.max(0).astype(int)
                    need |= {(i, j) for i in range(a, b + 1) for j in range(c, d + 1)}
    print("pictures", len(need), "to fetch", sum(not pictures.path(t).exists() for t in need), flush=True)
    pictures.fetch(sorted(need))
    with ProcessPoolExecutor(8) as pool:
        got = [r for part in pool.map(group, [squares[k] for k in sorted(squares)], chunksize=8) for r in part]
    rows, why = [], defaultdict(int)
    for row, (p, no), (f, nof) in sorted(got, key=lambda r: str(r[0])):
        if p or f:
            rows.append([row, p or "", f or ""])
        else:
            why[no or nof] += 1
    middle = lambda k: "%02x%02x%02x" % tuple(np.median([[int(r[k][i:i + 2], 16) for i in (0, 2, 4)] for r in rows if r[k]], 0).astype(int))
    out = dict(source=SOURCE, read="2025", usual=[middle(1), middle(2)], rows=rows)
    (DATA / "walk/roof-colors.json").write_text(json.dumps(out, separators=(",", ":")))
    print("roofs with a color", len(rows), "of", len(got), "left out", dict(why), "usual", out["usual"])


if __name__ == "__main__":
    main()
