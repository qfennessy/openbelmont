"""Where each sheet of the 1922 fire insurance map lies, and whether that can be shown: after build_data.py,
python3 build/old_map_place.py raw data [sheet numbers] writes build/old_map_places.json, which old_map.py reads.
`--refuse` runs the tests that must fail instead, and writes nothing. It needs the sheets old_map.py downloads.

METHOD (written before any sheet not yet placed was run). It uses houses that stand in 1922 and still stand:
buildings whose parcel the assessor dates to 1922 or before, of 300 square feet or more. The sheet paints every
building, so the outline of an old house should fall on color, with bare paper round it.
1. Rough start. Street crossings read by eye on each sheet (old_map_starts.json) are paired with today's
   crossings (OpenStreetMap), at a scale within 10 percent of the printed one. Up to five different pairings are
   tried, and the one under which the old houses fit best is kept.
2. Whole sheet. From that start the sheet is slid up to 150 feet, turned up to 3 degrees and sized up to 3
   percent, to where all the old houses together fit best. Houses with no paint within NEAR feet are then left
   out: a sheet draws only its own blocks.
3. Points. The houses are halved again and again into groups of neighbours, GROUP to 2 GROUP - 1 each. Each
   group alone is slid up to REACH feet. It is a point if its match is clear: its score (color under its outlines
   less color round them) is at least SCORE, no place more than RIVAL_AT feet away scores more than RIVAL times
   as much, the best place is not at the edge of the search, and leaving out any one of its houses moves it no
   more than STEADY feet. Every clear point counts, however far it lies.
4. The sheet is moved, turned and sized to fit all points but one, and the one left out is measured.

GATE, all of:
- 5 points or more, the middle of the left-out errors 10 feet or less and none over 25;
- the points spread over the sheet: in at least 3 of the 4 quarters of the picture, with SHARE of the old houses
  inside the ground they enclose or within SPREAD feet of it, so nothing is stretched far past its proof;
- the scale of the fit within 3 percent of the printed 50 or 100 feet to the inch.

HOW THE NUMBERS WERE SET. On sheets 3, 5, 8 and 13 only, which street crossings had placed before. Sheets 5 and
13 pass. Sheet 8 has 5 points, all within 17 feet, but in only 2 quarters. Sheet 3 fails: its crossings were all
in the south, and at its north end houses lie up to 60 feet from where that placement puts them. With GROUP at 5
or 6, sheet 5 got a false match 46 feet out. Street crossings were also tried as points, placed as before: they
gave false matches of 48 and 37 feet on sheets 5 and 8, so they are not used. With the sheet 500 feet off,
turned 20 degrees, or matched with buildings from after 1930, no sheet passes (--refuse).
"""
import argparse, itertools, json, math, re
from multiprocessing import Pool
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage, signal
from shapely.geometry import LineString, MultiPoint, Point
from shapely.ops import unary_union

GROUP, SCORE, RIVAL, RIVAL_AT, STEADY, REACH, NEAR = 8, 0.30, 0.85, 12, 5, 60, 40
SPREAD, SHARE = 200, 0.9  # this share of the old houses a sheet draws must lie this near the ground the points enclose
BUILT, AREA = 1922, 300
FIFTY = {2, 5, 13, 14}  # drawn at 50 feet to the inch, read from each sheet. The rest are at 100.
PRINTED = {50: 50 / 150, 100: 100 / 150}  # feet to a pixel: the pictures are 150 pixels to the printed inch
# Sheets 14, 24 and 25 draw a piece of somewhere else in a corner or along a side: it is left out (full pixels).
INSET = {14: lambda u, v: u > 2200 and v < 1650, 24: lambda u, v: v > 2350, 25: lambda u, v: u < 1550 and v > 2650}
HERE = Path(__file__).parent


def app(s, uv):
    a, b, c, d = s
    u, v = np.asarray(uv, float).T
    return np.stack([a * u + b * v + c, b * u - a * v + d], -1)


def inv(s, xy):
    a, b, c, d = s
    x, y = (np.asarray(xy, float) - (c, d)).T
    return np.stack([a * x + b * y, b * x - a * y], -1) / (a * a + b * b)


def solve(px, ground):
    A, B = [], []
    for (u, v), (x, y) in zip(px, ground):
        A += [[u, v, 1, 0], [-v, u, 0, 1]]
        B += [x, y]
    return np.linalg.lstsq(np.array(A, float), np.array(B, float), rcond=None)[0]


def starts(number, data):
    """Up to five different places the sheet may lie, from its crossings read by eye."""
    text = json.load(open(HERE / "old_map_starts.json")).get(str(number))
    if not text:
        return []
    streets = {}
    for f in json.load(open(data / "osm/streets.json"))["features"]:
        if f["tags"].get("name"):
            streets.setdefault(f["tags"]["name"], []).extend(LineString(np.reshape(g, (-1, 2)) / 10) for g in f["g"])
    streets = {k: unary_union(v) for k, v in streets.items()}
    kind = r" (Street|Road|Avenue|Way|Lane|Circle|Place|Terrace|Drive|Court|Park|Path|Parkway)$"

    def called(word):
        return [n for n in streets if word in (n, re.sub(kind, "", n))]

    pts = []
    for line in text.split(";"):
        a, b, u, v = line.split(",")
        found = []
        for x, y in itertools.product(called(a), called(b)):
            i = streets[x].intersection(streets[y])
            found += [np.array(g.representative_point().coords[0]) for g in getattr(i, "geoms", [i]) if x != y and not g.is_empty]
        if found:
            pts.append(((float(u), float(v)), found))
    printed, hypotheses = PRINTED[50 if number in FIFTY else 100], []
    for (p, ps), (q, qs) in itertools.combinations(pts, 2):
        if math.dist(p, q) < 700:
            continue
        for g, h in itertools.product(ps, qs):
            s = solve([p, q], [g, h])
            if not 0.9 < math.hypot(s[0], s[1]) / printed < 1.1:
                continue
            score, matched = 0, []
            for uv, found in pts:
                d, i = min((np.hypot(*(app(s, uv) - c)), i) for i, c in enumerate(found))
                if d < 120:
                    score += 1 - (d / 120) ** 2
                    matched.append((uv, found[i]))
            hypotheses.append((score, len(hypotheses), solve(*zip(*matched))))
    best = []
    middle = np.array((1600, 1900))
    for _, _, s in sorted(hypotheses, key=lambda h: (-h[0], h[1])):
        if all(np.hypot(*(app(s, middle) - app(t, middle))) > 40 for t in best):
            best.append(s)
        if len(best) == 5:
            break
    return best


def buildings(data, after=False):
    """The outlines of buildings dated 1922 or before (or, for a test, after 1930), in feet."""
    fronts = json.load(open(data / "walk/fronts.json"))
    year = fronts["parcel_fields"].index("year_built")
    built = {s[0]: fronts["parcels"][s[1]][year] for s in fronts["structures"]}
    out = []
    for f in sorted((data / "walk/tiles").glob("*.json")):
        for tile in json.load(open(f)).values():
            for b in tile["b"]:
                y = built.get(b[0], 0)
                if y and (y > 1930 if after else y <= BUILT):
                    ring = max((np.reshape(p[0], (-1, 2)) / 10 for p in b[5]), key=len)
                    x, z = ring.T
                    if abs(np.dot(x, np.roll(z, 1)) - np.dot(z, np.roll(x, 1))) / 2 >= AREA:
                        out.append(ring)
    return out


def ink_of(picture):
    """1 where the sheet is painted a color, 0 where it is paper or black line."""
    rgb = np.asarray(picture, np.int16)
    sat = rgb.max(2) - rgb.min(2)
    paper = np.median(sat[rgb.sum(2) > 300])
    return Image.fromarray(((sat > paper + 14) * 255).astype(np.uint8)).filter(ImageFilter.MedianFilter(5))


def laid(ink, s, west, north, w, h, foot):
    """The ink laid on the ground: a picture of w by h squares of `foot` feet, its corner at west, north."""
    a, b, c, d = s
    q, x, y = a * a + b * b, west - c, north - d
    return np.asarray(ink.transform((w, h), Image.AFFINE, (a * foot / q, -b * foot / q, (a * x + b * y) / q,
                                                          b * foot / q, a * foot / q, (b * x - a * y) / q), Image.BILINEAR), np.float32) / 255


def template(rings, west, north, w, h, foot):
    """Under each outline, and the paper round it."""
    m = Image.new("L", (w, h))
    pen = ImageDraw.Draw(m)
    for r in rings:
        pen.polygon([((x - west) / foot, (north - y) / foot) for x, y in r], fill=255)
    inside = np.asarray(m) > 127
    ring = ndimage.distance_transform_edt(~inside) * foot
    around = (ring > 4) & (ring <= 14)
    return inside.astype(np.float32), around.astype(np.float32)


def usable(number, rings, s, size):
    """The buildings the sheet could draw under s: well inside the picture, outside its insets."""
    W, H = size
    out = []
    for r in rings:
        u, v = inv(s, r.mean(0))
        if 80 < u < W - 80 and 80 < v < H - 80 and not (number in INSET and INSET[number](u, v)):
            out.append(r)
    return out


def turned(s, deg, grow, about):
    """s turned and sized about the picture point `about`, which stays where it is."""
    z = complex(s[0], s[1]) * grow * complex(math.cos(math.radians(deg)), math.sin(math.radians(deg)))
    new = np.array((z.real, z.imag, 0.0, 0.0))
    new[2:] = app(s, about) - app(new, about)
    return new


def whole(number, ink, rings, s, turns=range(-3, 4), grows=(0.97, 0.98, 0.99, 1, 1.01, 1.02, 1.03)):
    """The best shift, turn and size near s for all the old houses at once: (score, place)."""
    foot, reach = 2.0, 75  # 75 squares of 2 feet
    rings = usable(number, rings, s, ink.size)
    if len(rings) < GROUP:
        return 0, s
    xy = np.vstack(rings)
    west, south = xy.min(0) - 20
    east, north = xy.max(0) + 20
    w, h = int((east - west) / foot), int((north - south) / foot)
    inside, around = template(rings, west, north, w, h, foot)
    kernel = (inside / inside.sum() - around / around.sum())[::-1, ::-1]
    middle = np.array(ink.size) / 2
    best = (-9, s)
    for deg, grow in itertools.product(turns, grows):
        t = turned(s, deg, grow, middle)
        ground = laid(ink, t, west - reach * foot, north + reach * foot, w + 2 * reach, h + 2 * reach, foot)
        score = signal.fftconvolve(ground, kernel, "valid")
        j, i = np.unravel_index(score.argmax(), score.shape)
        if score[j, i] > best[0]:
            # the ink that fits the houses lies (dx, dy) from them, so the sheet moves back by that
            dx, dy = (i - reach) * foot, (reach - j) * foot
            best = (float(score[j, i]), t - np.array((0, 0, dx, dy)))
    return best


def groups(rings):
    """Neighbours, GROUP to 2 GROUP - 1 together, by halving across the longer side."""
    if len(rings) < 2 * GROUP:
        return [rings] if len(rings) >= GROUP else []
    mids = np.array([r.mean(0) for r in rings])
    axis = int(np.ptp(mids[:, 1]) > np.ptp(mids[:, 0]))
    order = np.argsort(mids[:, axis], kind="stable")
    half = len(rings) // 2
    return groups([rings[i] for i in order[:half]]) + groups([rings[i] for i in order[half:]])


def drawn(ink, s, rings):
    """Those with some paint within NEAR feet: a sheet draws only its own blocks, and leaves the next ones white."""
    xy = np.vstack(rings)
    west, south = xy.min(0) - NEAR
    east, north = xy.max(0) + NEAR
    w, h = int(east - west) + 1, int(north - south) + 1
    far = ndimage.distance_transform_edt(laid(ink, s, west, north, w, h, 1.0) < 0.5)
    return [r for r in rings if far[int(north - r[:, 1].mean()), int(r[:, 0].mean() - west)] <= NEAR]


def look(ink, s, group):
    """Where one group of houses fits best near s, and how clear that is."""
    xy = np.vstack(group)
    west, south = xy.min(0) - 16
    east, north = xy.max(0) + 16
    w, h = int(east - west) + 1, int(north - south) + 1
    ground = laid(ink, s, west - REACH, north + REACH, w + 2 * REACH, h + 2 * REACH, 1.0)
    inside, around = template(group, west, north, w, h, 1.0)

    def slide(inside):
        score = signal.fftconvolve(ground, (inside / inside.sum() - around / around.sum())[::-1, ::-1], "valid")
        j, i = np.unravel_index(score.argmax(), score.shape)
        return score, int(i) - REACH, REACH - int(j)

    score, dx, dy = slide(inside)
    best = float(score.max())
    jj, ii = np.ogrid[:score.shape[0], :score.shape[1]]
    far = score[np.hypot(ii - REACH - dx, REACH - jj - dy) > RIVAL_AT]
    rival = float(far.max()) / best if best > 0 else 1.0
    alone = [template([r], west, north, w, h, 1.0)[0] for r in group]
    steady = 0.0
    for one in alone:
        _, ex, ey = slide(np.clip(inside - one, 0, 1))
        steady = max(steady, math.hypot(ex - dx, ey - dy))
    mid = np.average([r.mean(0) for r in group], axis=0, weights=[one.sum() for one in alone])
    return dict(pixel=inv(s, mid + (dx, dy)).tolist(), ground=mid.tolist(), score=round(best, 3), rival=round(rival, 2),
                steady=round(steady, 1), edge=max(abs(dx), abs(dy)) >= REACH - 1, shift=[dx, dy])


def clear(p, score=SCORE, rival=RIVAL, steady=STEADY):
    return p["score"] >= score and p["rival"] <= rival and p["steady"] <= steady and not p["edge"]


def measure(number, got, size, houses):
    """The fit to the clear points, each point's error when left out of it, and whether the sheet passes."""
    out = dict(points=len(got))
    if len(got) < 3:
        return out | dict(passes=False)
    px, ground = [g["pixel"] for g in got], [g["ground"] for g in got]
    errors = [float(np.hypot(*(app(solve(px[:k] + px[k + 1:], ground[:k] + ground[k + 1:]), px[k]) - ground[k]))) for k in range(len(got))]
    fit = solve(px, ground)
    scale = math.hypot(fit[0], fit[1])
    quarters = len({(u > size[0] / 2, v > size[1] / 2) for u, v in px})
    middle, worst = float(np.median(errors)), max(errors)
    off = scale / PRINTED[50 if number in FIFTY else 100] - 1
    enclosed = MultiPoint(ground).convex_hull.buffer(SPREAD)
    share = sum(enclosed.contains(Point(*r.mean(0))) for r in houses) / max(1, len(houses))
    return out | dict(share=round(share, 2), place=[round(float(v), 5) for v in fit[:2]] + [round(float(v), 1) for v in fit[2:]],
                      middle=round(middle, 1), worst=round(worst, 1), scale=round(float(off) * 100, 1), quarters=quarters,
                      errors=[round(e, 1) for e in errors],
                      passes=bool(len(got) >= 5 and quarters >= 3 and share >= SHARE and middle <= 10 and worst <= 25 and abs(off) <= 0.03))


def sheet(job):
    number, raw, data, case = job
    picture = Image.open(raw / f"sanborn1922/s{number:02}.jpg").convert("RGB")
    ink = ink_of(picture)
    rings = buildings(data, case == "built after 1930")
    hypotheses = starts(number, data)
    if not hypotheses:
        return number, case, dict(points=0, passes=False, why="no street crossings to start from")
    _, s = max((whole(number, ink, rings, h, turns=(0,), grows=(1,)) + (i,) for i, h in enumerate(hypotheses)),
               key=lambda r: (r[0], -r[2]))[:2]
    middle = np.array(ink.size) / 2
    if case == "a wrong place":  # 500 feet off, out of the reach of the search
        s = s + np.array((500, 0, 0, 0))[[1, 1, 0, 1]]
    if case == "turned 20 degrees":
        s = turned(s, 20, 1, middle)
    s = whole(number, ink, rings, s)[1]
    here = usable(number, rings, s, ink.size)
    if case != "built after 1930":  # for that test, all of them, or hardly any would be left to refuse
        here = drawn(ink, s, here)
    bunches = groups(here)
    seen = [look(ink, s, g) for g in bunches]
    houses = [p for p in seen if clear(p)]
    result = measure(number, houses, ink.size, here)
    result["groups"] = len(bunches)
    result["at"] = houses
    return number, case, result


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("raw", type=Path)
    ap.add_argument("data", type=Path)
    ap.add_argument("sheets", type=int, nargs="*", default=list(range(2, 26)))
    ap.add_argument("--refuse", action="store_true")
    ap.add_argument("--jobs", type=int, default=4)
    args = ap.parse_args()
    cases = ["a wrong place", "turned 20 degrees", "built after 1930"] if args.refuse else [""]
    jobs = [(n, args.raw, args.data, case) for n in args.sheets for case in cases]
    out = HERE / "old_map_places.json"
    found = json.load(open(out)) if out.exists() else {}
    with Pool(args.jobs) as pool:
        for number, case, r in pool.imap(sheet, jobs):
            found[str(number)] = {k: v for k, v in r.items() if k not in ("at", "errors")}
            if r["passes"]:  # where the points are, on the ground: old_map.py shows the sheet no farther from them than SPREAD
                found[str(number)]["at"] = [[round(v) for v in p["ground"]] for p in r["at"]]
            print(f"sheet {number} {case}: {r['points']} points of {r.get('groups', 0)} groups",
                  f"middle {r['middle']} ft, largest {r['worst']} ft, scale {r['scale']:+}%, {r['quarters']} quarters, {r['share']:.0%} in reach" if "middle" in r else r.get("why", ""),
                  "PASS" if r["passes"] else "fail", flush=True)
            if "errors" in r:
                print("    errors", r["errors"], "fit", r["place"], flush=True)
    if not args.refuse:
        out.write_text("{\n" + ",\n".join(f' "{n}": {json.dumps(found[n])}' for n in sorted(found, key=int)) + "\n}\n")


if __name__ == "__main__":
    main()
