"""The fire insurance maps of March 1922, laid on the walk's grid: python3 build/old_map.py raw data

Downloads the sheets of the Sanborn map from the Library of Congress into <raw>/sanborn1922/ (once), cuts off
each to the ground it draws (so blank paper never looks like empty land), and writes data/oldmap/1922/: index.json and square WebP pictures in five sizes. The Library
says the maps are in the public domain and free to use. The map itself is not changed, retouched or relabelled.

A sheet goes in only if it can be shown to be in the right place: on points left out of the fit, a middle error
of 10 feet or less and none over 25, on 5 points or more spread over the sheet. Seven of the 24 map sheets are
in. Five pass as old_map_place.py measures them, on houses that still stand, and are placed by it
(old_map_places.json). Sheets 3 and 8 were placed earlier, on street crossings, by a script that was not kept;
their numbers are in BEFORE. Sheet 3 is shown only from Irving Street south, where its crossings were: at its
north end houses lie up to 60 feet from where that placement puts them. The rest are left out, among them sheets
16 and 21 (Belmont Center), so no one is shown a map that may be in the wrong place. Sheet 1 is the index.

WAITING sheets are left out whatever their numbers, until the owner decides: two have a label about a laundry
owner's origin, and four a private person's name on a home or private land.
"""
import json, math, sys, time, urllib.request
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw
from shapely.geometry import MultiPoint, Polygon

RAW, OUT = Path(sys.argv[1]) / "sanborn1922", Path(sys.argv[2]) / "oldmap" / "1922"
SHEET = "https://tile.loc.gov/image-services/iiif/service:gmd:gmd376m:g3764m:g3764bm:g036901922:03690_1922-00{:02}/full/pct:50/0/default.jpg"
SIDE, SIZES = 512, (0.5, 1, 2, 4, 8)  # pixels along a picture, and feet to a pixel in each size
WAITING = {2, 12, 14, 16, 17, 19}
# Placed on street crossings: place, points, middle and largest error in feet. The place (a, b, c, d) puts pixel
# (u, v) of the picture at x = a u + b v + c, y = b u - a v + d.
BEFORE = {3: ((0.29118, -0.59991, -1211.2, -556.5), 9, 8.7, 16.8), 8: ((0.53731, -0.41082, 218.4, -894.0), 13, 6.9, 22.9)}
# The part of each sheet that draws its own ground, on the sheet drawn 1200 wide.
RINGS = {
    3: "45,560 975,560 1005,1019 923,1161 900,1369 655,1332 476,1220 372,1265 372,1414 45,1414",
    5: "0,150 890,15 1075,140 1190,300 1190,1405 940,1405 920,1340 15,1400 15,620 90,280",
    8: "5,240 235,20 330,170 440,140 570,20 660,40 770,250 890,650 890,1340 500,1400 5,1400",
    9: "380,60 1010,110 1180,660 1180,690 1010,720 1010,940 1035,1170 210,1420 180,1100 240,700 370,300",
    11: "130,300 940,30 1010,120 1060,500 1060,900 1150,1140 1170,1380 1100,1400 880,1290 190,1180 150,1100 270,800 150,400",
    13: "60,95 1160,15 1190,1405 560,1405 20,1320",
    18: "60,340 1190,830 1190,880 730,880 730,1340 540,1415 100,1345 140,1000 20,760",
}
# How far past its points a sheet placed by old_map_place.py is shown: the reach its gate asks of it, in feet.
SPREAD = 200
found = json.load(open(Path(__file__).parent / "old_map_places.json"))
placed = dict(BEFORE)
for n, r in found.items():
    if r["passes"] and int(n) not in WAITING:
        placed[int(n)] = (tuple(r["place"]), r["points"], r["middle"], r["worst"])

RAW.mkdir(parents=True, exist_ok=True)
sheets = []
for number, (place, n, middle, worst) in sorted(placed.items()):
    assert n >= 5 and middle <= 10 and worst <= 25, f"sheet {number} does not pass the gate"
    f = RAW / f"s{number:02}.jpg"
    if not f.exists():
        request = urllib.request.Request(SHEET.format(number), headers={"User-Agent": "open-city-walk-build/1.0"})
        data = urllib.request.urlopen(request, timeout=90).read()
        if data[:2] != b"\xff\xd8":
            sys.exit(f"sheet {number}: the Library sent something that is not a picture. Try again later.")
        f.write_bytes(data)
        time.sleep(1)
    picture = Image.open(f).convert("RGB")
    k = picture.width / 1200
    a, b, c, d = place
    part = [tuple(float(v) * k for v in p.split(",")) for p in RINGS[number].split()]
    ground = Polygon([(a * u + b * v + c, b * u - a * v + d) for u, v in part])
    if number not in BEFORE:
        ground = ground.intersection(MultiPoint(found[str(number)]["at"]).convex_hull.buffer(SPREAD, quad_segs=4)).simplify(2)
    feet = list(getattr(ground, "geoms", [ground]))
    feet = max(feet, key=lambda g: g.area).exterior.coords[:-1]
    q = a * a + b * b
    keep = Image.new("L", picture.size)
    ImageDraw.Draw(keep).polygon([((a * (x - c) + b * (y - d)) / q, (b * (x - c) - a * (y - d)) / q) for x, y in feet], fill=255)
    picture.putalpha(keep)
    sheets.append((place, picture, dict(sheet=number, points=n, middle=middle, worst=worst,
                                        ring=[round(v) for p in feet for v in p])))

xs = [v for _, _, s in sheets for v in s["ring"][0::2]]
ys = [v for _, _, s in sheets for v in s["ring"][1::2]]
west, south, east, north = (math.floor(min(xs) / 8) * 8, math.floor(min(ys) / 8) * 8,
                            math.ceil(max(xs) / 8) * 8, math.ceil(max(ys) / 8) * 8)
fine = SIZES[0]
whole = Image.new("RGBA", (int((east - west) / fine), int((north - south) / fine)))
for (a, b, c, d), picture, _ in sheets:
    q, x, y = a * a + b * b, west - c, north - d
    laid = picture.transform(whole.size, Image.AFFINE, (
        a * fine / q, -b * fine / q, (a * x + b * y) / q, b * fine / q, a * fine / q, (b * x - a * y) / q), Image.BICUBIC)
    # Where two sheets overlap, the darker of the two shows, so the blank paper of one never hides the other's ink.
    both = ImageChops.multiply(whole.getchannel("A").point(lambda v: 255 if v > 250 else 0),
                               laid.getchannel("A").point(lambda v: 255 if v > 250 else 0))
    dark = ImageChops.darker(whole, laid)
    whole.alpha_composite(laid)
    whole.paste(dark, mask=both)

OUT.mkdir(parents=True, exist_ok=True)
for f in OUT.glob("*.webp"):
    f.unlink()
levels, total = [], 0
for n, feet in enumerate(SIZES):
    level = whole if n == 0 else whole.resize((int(whole.width * fine / feet), int(whole.height * fine / feet)), Image.LANCZOS, reducing_gap=3)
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
(OUT / "index.json").write_text(json.dumps(dict(
    schema=1, source="Sanborn Map Company, Insurance Maps of Belmont, March 1922. Library of Congress, Geography and Map Division, Sanborn Maps Collection (public domain)",
    grid="feet from the origin. The picture n-col-row.webp of levels[n] starts at west + col * side * feet, north - row * side * feet",
    west=west, north=north, side=SIDE, levels=levels, sheets=[s for _, _, s in sheets]), separators=(",", ":")))
print(sum(len(v["tiles"]) for v in levels), "pictures,", round(total / 1e6, 2), "MB")
