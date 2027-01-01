#!/usr/bin/env python3
"""Step 1. Collect what is on record for each building in an export of the photo app. No AI, no hand work.

  python building-models/gather.py belmont-photos.zip        the zip, or the folder it was unpacked to

Writes raw/models/<row>/ for each building: facts.json, photo-N.png (1600 px, no metadata) and points.npy (laser, local
feet). raw/ is never committed, so the photos stay on this computer. The phone's place is not kept.
Local frame: x runs away from the street, y is left as seen from the street, z is up; feet.

Takes the place of Open Cambridge's gather.py, which reads that city's assessor pages. frame() and lidar() follow it.
"""
import hashlib, http.client, io, json, sys, time, urllib.request, zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import laspy, numpy as np, shapely
from PIL import Image, ImageOps
from pyproj import Transformer
from shapely.geometry import LineString, Point, Polygon
import identity

ROOT = identity.ROOT
WORK = ROOT / "raw/models"
ORIGIN = np.array([743000, 2969000])  # feet, EPSG:2249: the corner that data/walk counts from
EPT = "https://usgs-lidar-public.s3.amazonaws.com/MA_CentralEastern_1_2021/"
ORDER = ["front", "corner", "wide", "detail"]  # photo-0 is the one read first
NEAR = 45  # feet of laser points kept around the outline


def fetch(path, tries=4):
    for n in range(tries):
        try:
            return urllib.request.urlopen(EPT + path, timeout=60).read()
        except (OSError, http.client.HTTPException):  # the second is a download cut short
            if n == tries - 1:
                raise
            time.sleep(1 + n)


def lidar(box):
    """Laser points in an EPSG:2249 box: easting, northing, NAVD88 ft, class, return number."""
    to, back = Transformer.from_crs(2249, 3857, always_xy=True), Transformer.from_crs(3857, 2249, always_xy=True)
    q = to.transform_bounds(*box)
    X0, Y0, _, X1, _, _ = json.loads(fetch("ept.json"))["bounds"]
    H = json.loads(fetch("ept-hierarchy/0-0-0-0.json"))
    todo, want = [(0, 0, 0, 0)], []
    while todo:
        d, x, y, z = todo.pop()
        k, w = f"{d}-{x}-{y}-{z}", (X1 - X0) / 2**d
        if k not in H or X0 + x * w > q[2] or X0 + (x + 1) * w < q[0] or Y0 + y * w > q[3] or Y0 + (y + 1) * w < q[1]:
            continue
        if H[k] == -1:
            H.update(json.loads(fetch(f"ept-hierarchy/{k}.json")))
        if H[k] > 0:
            want.append(k)
        todo += [(d + 1, 2 * x + a, 2 * y + b, 2 * z + c) for a in (0, 1) for b in (0, 1) for c in (0, 1)]

    def one(k):
        L = laspy.read(io.BytesIO(fetch(f"ept-data/{k}.laz")))
        x, y = np.array(L.x), np.array(L.y)
        i = (x >= q[0]) & (x <= q[2]) & (y >= q[1]) & (y <= q[3])
        e, n = back.transform(x[i], y[i])
        return np.c_[e, n, np.array(L.z)[i] * 3937 / 1200, np.array(L.classification)[i], np.array(L.return_number)[i]]

    with ThreadPoolExecutor(8) as pool:
        return np.vstack(list(pool.map(one, want)))


def points(ring):
    return np.array(ring, float).reshape(-1, 2) / 10


def outlines():
    """{row: outline in feet from ORIGIN}, holes left out as in the drafts."""
    out = {}
    for f in sorted((ROOT / "data/walk/tiles").glob("*.json")):
        for tile in json.loads(f.read_text()).values():
            for b in tile["b"]:
                out[b[0]] = shapely.union_all([Polygon(points(p[0])).buffer(0) for p in b[5]])
    return out


def street_line(address, shape):
    """The nearest piece of the street in the address, or of any named street. Returns (its name, the line)."""
    # "34 Palfrey Rd" is Palfrey Road in OpenStreetMap: compare without the number and the last word.
    said = " ".join(address.lower().split()[1:-1])
    best = None
    for f in json.loads((ROOT / "data/osm/streets.json").read_text())["features"]:
        name = f["tags"].get("name")
        if not name:
            continue
        for g in f["g"]:
            line = LineString(points(g))
            key = (" ".join(name.lower().split()[:-1]) != said, line.distance(shape))
            if best is None or key < best[0]:
                best = key, name, line
    return best[1], best[2]


def frame(shape, line):
    """Middle of the outline, and the direction of its walls that points away from the street."""
    c = np.array(shape.centroid.coords[0])
    p = line.interpolate(line.project(Point(c)))
    away = np.arctan2(c[1] - p.y, c[0] - p.x)
    e = np.concatenate([np.diff(np.array(q.exterior.coords), axis=0) for q in getattr(shape, "geoms", [shape])])
    th = np.angle((np.hypot(*e.T) ** 2 * np.exp(4j * np.arctan2(e[:, 1], e[:, 0]))).sum()) / 4
    return c, th + np.round((away - th) / (np.pi / 2)) * np.pi / 2


def export(path):
    """The list in an export of the photo app, and a function that reads one of its photos."""
    path = Path(path)
    if path.is_dir():
        read = lambda name: (path / Path(name).name).read_bytes()
    else:
        z = zipfile.ZipFile(path)
        inside = {Path(n).name: n for n in z.namelist()}
        read = lambda name: z.read(inside[Path(name).name])
    return json.loads(read("photos.json")), read


def gather(row, photos, read, source, shapes):
    d = WORK / str(row)
    if (d / "spec.json").exists():
        sys.exit(f"{d} has a model in progress. Move that folder first.")
    snapshot, rows = source
    building = photos[0]["building"]
    if row not in rows or rows[row][0].split()[-1] != building["record"]:
        sys.exit(f"Row {row} is not {building['address'] or building['record']} in data/walk now. Export the photos from the current app.")
    d.mkdir(parents=True, exist_ok=True)
    address = building["address"] or ""
    facts = dict(snapshot=snapshot, row=row, building_id=rows[row][0], lot=rows[row][1], address=address, photos=[], sketches=[], assessor=[])
    for i, p in enumerate(sorted(photos, key=lambda p: ORDER.index(p["view"]) if p["view"] in ORDER else len(ORDER))):
        raw = read(p["file"])
        im = ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert("RGB")
        im.thumbnail((1600, 1600))
        name = f"photo-{i}.png"
        im.save(d / name)
        facts["photos"].append(dict(file=name, view=p["view"], size=im.size, taken=p["taken"][:10], focal_px=None, sha256=hashlib.sha256(raw).hexdigest(),
                                    prepared_sha256=hashlib.sha256((d / name).read_bytes()).hexdigest()))
    g = shapes[row]
    street, line = street_line(address, g)
    c, th = frame(g, line)
    R = np.array([[np.cos(th), np.sin(th)], [-np.sin(th), np.cos(th)]])
    local = lambda q: (np.asarray(q, float)[:, :2] - c) @ R.T
    ring = lambda h: [local(q.exterior.coords).round(1).tolist() for q in getattr(h, "geoms", [h])]
    x0, y0, x1, y1 = g.buffer(NEAR).bounds
    pts = lidar((x0 + ORIGIN[0], y0 + ORIGIN[1], x1 + ORIGIN[0], y1 + ORIGIN[1]))
    pts[:, :2] -= ORIGIN
    ground = pts[(pts[:, 3] == 2) & ~shapely.contains_xy(g.buffer(3), pts[:, 0], pts[:, 1])]
    if not len(ground):
        sys.exit("The laser survey has no ground around this building.")
    z0 = float(np.median(ground[:, 2]))
    np.save(d / "points.npy", np.c_[local(pts), pts[:, 2] - z0, pts[:, 3:]])
    neighbors = [r for k, h in shapes.items() if k != row and h.distance(g) < NEAR for r in ring(h)]
    facts.update(footprint=ring(g), footprint_sqft=round(g.area), city_peak_ft=None, street=street,
                 around=dict(porches=[], stairs=[], decks=[], neighbors=neighbors),  # Belmont has no map of porches, stairs or decks
                 frame=dict(epsg=2249, origin=(c + ORIGIN).tolist(), x_axis_deg=float(np.degrees(th)), z0_navd88_ft=z0),
                 checked=time.strftime("%Y-%m-%d"), laser="USGS lidar MA_CentralEastern_1_2021, spring 2021")
    (d / "facts.json").write_text(json.dumps(facts, indent=1))
    print(f"{address or building['record']} (row {row}), on {street}: {len(photos)} photo{'s' * (len(photos) != 1)}, {len(pts)} laser points -> {d}")
    return d


def main(path):
    doc, read = export(path)
    by_row = {}
    for p in doc["photos"]:
        if p.get("building"):
            by_row.setdefault(p["building"]["row"], []).append(p)
    if not by_row:
        sys.exit("No photo in this export is matched to a building.")
    source, shapes = identity.source_rows(), outlines()
    return [gather(row, photos, read, source, shapes) for row, photos in by_row.items()]


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
