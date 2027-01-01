"""Places an old line map (streets and lot lines in ink) by sliding it over today's lot lines.

    lots(raw)               today's parcels, in feet from the walk's origin
    Slide(rings)            .find(points, scales, turns, near) tries every place, turn and scale and returns the best ones,
                            .fine(points, guess) tightens one
    ink(picture, frame)     the long ink lines of a scan, as points: letters and numbers are left out
    put(points, s, turn)    picture points to feet: s feet to a pixel, turned left by so many degrees round the middle

A map of 400 lots finds its place in all of Belmont in about half a minute. The lead, how far the best place beats the
next one at another turn, says how sure it is: over 1.3 was right for every plan of 1931, near 1 is a guess.
"""
import numpy as np
import shapefile
from PIL import Image, ImageDraw
from rasterio.warp import transform
from scipy import fft, ndimage as nd

ORIGIN = (743000, 2969000)
WEST, NORTH, SPAN = -9500, 11500, 20480  # the square searched, in feet
MID = (1200, 880)  # the point of a 2400 pixel scan that a place is given for


def lots(raw):
    out = []
    with shapefile.Reader(str(raw / "parcels/M026TaxPar_CY24_FY24"), encoding="latin1") as r:
        for s in r.iterShapes():
            p = np.array(s.points)
            x, y = transform("EPSG:26986", "EPSG:2249", p[:, 0], p[:, 1])
            q = np.c_[x, y] - ORIGIN
            out += [q[a:b] for a, b in zip(s.parts, list(s.parts[1:]) + [len(p)])]
    return out


def dark(grey, by=.72):
    """Ink: darker than the paper round it. The black cloth behind the book is not paper."""
    a = np.asarray(grey, dtype=np.float32)
    k = max(1, round(a.shape[1] / 300))
    paper = nd.median_filter(a[::k, ::k], 9)
    paper = np.asarray(Image.fromarray(paper).resize(a.shape[::-1]))
    return (a < paper * by) & (paper > 90), paper


def ink(grey, frame=(.145, .095, .935, .91), long=70):
    a, _ = dark(grey)
    h, w = a.shape
    inside = np.zeros_like(a)
    inside[int(frame[1] * h):int(frame[3] * h), int(frame[0] * w):int(frame[2] * w)] = True
    label, count = nd.label(a & inside, np.ones((3, 3)))
    keep = np.zeros(count + 1, bool)
    for i, s in enumerate(nd.find_objects(label), 1):
        keep[i] = max(s[0].stop - s[0].start, s[1].stop - s[1].start) > long
    y, x = np.nonzero(keep[label])
    return np.c_[x, y].astype(np.float32)


def put(points, s, turn):
    c, v = np.cos(np.radians(turn)) * s, np.sin(np.radians(turn)) * s
    x, y = points[:, 0] - MID[0], MID[1] - points[:, 1]
    return np.c_[c * x - v * y, v * x + c * y]


def matrix(s, turn, x, y):
    """The same place as six numbers: east = a px + b py + c, north = d px + e py + f."""
    c, v = np.cos(np.radians(turn)) * s, np.sin(np.radians(turn)) * s
    return [c, v, x - c * MID[0] - v * MID[1], v, -c, y - v * MID[0] + c * MID[1]]


class Slide:
    def __init__(self, rings, coarse=10):
        self.f, self.n = coarse, SPAN // coarse
        self.near = nd.distance_transform_edt(self.draw(rings, 2) < .5) * 2
        g = nd.gaussian_filter(self.draw(rings, coarse), 1.0)
        self.wave = fft.rfft2(g - nd.gaussian_filter(g, 12))

    def draw(self, rings, f):
        im = Image.new("L", (SPAN // f, SPAN // f))
        d = ImageDraw.Draw(im)
        for q in rings:
            d.line([((x - WEST) / f, (NORTH - y) / f) for x, y in q], fill=255)
        return np.asarray(im, dtype=np.float32) / 255

    def find(self, points, scales, turns=np.arange(0, 360, 1.5), near=None, reach=900):
        """[(score, scale, turn, x, y)], best first, and the lead. near=(x, y) looks only within reach feet of it."""
        f, n, best = self.f, self.n, []
        points = points[np.random.default_rng(0).permutation(len(points))[:40000]]
        box = (slice(0, n), slice(0, n))
        if near is not None:
            i, j, r = int((NORTH - near[1]) / f), int((near[0] - WEST) / f), int(reach / f)
            box = (slice(max(0, i - r), i + r), slice(max(0, j - r), j + r))
        for s in scales:
            for t in turns:
                q = put(points, s, t)
                g = np.zeros((n, n), np.float32)
                g[np.round(-q[:, 1] / f).astype(int) % n, np.round(q[:, 0] / f).astype(int) % n] = 1
                c = fft.irfft2(self.wave * np.conj(fft.rfft2(g)), s=(n, n))[box]
                i, j = np.unravel_index(c.argmax(), c.shape)
                best.append((float(c[i, j] / g.sum()), float(s), float(t), float(WEST + (j + box[1].start) * f), float(NORTH - (i + box[0].start) * f)))
        best.sort(reverse=True)
        other = next((b for b in best if abs((b[2] - best[0][2] + 180) % 360 - 180) > 6 or np.hypot(b[3] - best[0][3], b[4] - best[0][4]) > 150), best[-1])
        return best, best[0][0] / other[0]

    def away(self, q):
        """How far each point is from a lot line, in feet."""
        i = np.round((NORTH - q[:, 1]) / 2).astype(int).clip(0, self.near.shape[0] - 1)
        return self.near[i, np.round((q[:, 0] - WEST) / 2).astype(int).clip(0, self.near.shape[1] - 1)]

    def fine(self, points, guess):
        v = list(guess)
        points = points[np.random.default_rng(0).permutation(len(points))[:40000]]
        for cut, step in ((30, (.02, .8, 10, 10)), (20, (.008, .3, 5, 5)), (12, (.003, .1, 2, 2)), (8, (.001, .04, 1, 1))):
            score = lambda u: float(np.minimum(self.away(put(points, *u[:2]) + u[2:]), cut).mean() / cut)
            now, moved = score(v), True
            while moved:
                moved = False
                for d in range(4):
                    for sign in (-1, 1):
                        u = list(v)
                        u[d] += sign * step[d]
                        if (c := score(u)) < now - 1e-5:
                            now, v, moved = c, u, True
        return [float(a) for a in v]
