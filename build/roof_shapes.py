"""The real shape of each roof, from the laser survey, after roof_levels.py: python3 build/roof_shapes.py <raw> <data>

A roof is a set of flat faces that meet at ridges, hips, valleys and steps. This finds the faces in the points of the
survey, cuts the mapped outline along the lines where they meet, and gives each piece the face that fits its points.
It writes data/walk/roofs, one file for each file of data/walk/tiles:

  shapes  [row, high, x0, y0, [dx, dy, ...], [[a, b, c, i, j, k, ...], ...]]
          high: the highest point of the faces over the ground, in feet. x0, y0 and the corners (dx, dy from x0, y0) are
          in tenths of a foot. A face has the height c + a*dx + b*dy, where c is in tenths of a foot above sea level and
          a and b are in thousandths of a foot a foot, and its outline is a list of corners, counter-clockwise. Faces
          cover the mapped outline without overlapping, and share their corners.
  flat    rows whose roof the survey shows as one flat face

Nothing is added that the points do not show, and nothing is guessed: a roof that the faces do not fit is left out, and
the walk then draws one from the assessor's style, as illustration. A small dormer or a chimney has too few points to show.
"""
import json, os, sys, time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import numpy as np
import shapely
from scipy import ndimage
from scipy.spatial import cKDTree
from shapely.geometry import LineString, Polygon, box
import roof_levels as L

RAW, DATA = Path(sys.argv[1]), Path(sys.argv[2])
ROOF = 6           # the survey's class for a building
LOW = (1, 3, 4)    # no class, and low and medium plants: where the survey puts most garages
FLAT = 0.1         # a rise of 1.2 in 12, or less, is flat
NEAR = 0.45        # feet: a point this close to a face is on it
LEAST = 16         # square feet: the smallest face looked for
REACH = 7          # feet: the most that an outline and the survey may disagree
EDGE, JUMP = 0.7, 0.1  # what a foot of edge costs, and each foot of step along it, in square feet of badly fitted roof
LOFT = 12          # feet: a small face this far over the rest of a house is a tree or a pole, not its roof
FIT, GOOD = 0.8, 0.82   # feet, and the share of points that must be within them


def frame(poly):
    """The turn that lines the building's walls up with the axes."""
    a = np.array(poly.exterior.coords)
    e = np.diff(a, axis=0)
    w, t = np.hypot(*e.T), np.arctan2(e[:, 1], e[:, 0])
    m = np.angle(np.sum(w**2 * np.exp(4j * t))) / 4
    c, s = np.cos(m), np.sin(m)
    return np.array([[c, s], [-s, c]])


def place(poly, p):
    """How far to move the points so that they sit in the outline. Outlines are often a few feet off the survey."""
    if len(p) < 20:
        return np.zeros(2)
    s = np.arange(-REACH, REACH + 1.0)
    G = np.array([[dx, dy] for dx in s for dy in s if np.hypot(dx, dy) <= REACH + 0.5])
    o = p[:: max(1, len(p) // 1500), :2]
    n = shapely.contains_xy(poly, (o[:, 0] + G[:, :1]).ravel(), (o[:, 1] + G[:, 1:]).ravel()).reshape(len(G), -1).sum(1)
    best = n >= n.max() - max(1, 0.006 * n.max())  # any of these is as good, so take their middle
    return G[best].mean(0) if n.max() > n[np.hypot(*G.T).argmin()] * 1.02 else np.zeros(2)


def walls(q, z):
    """The points on walls: well below another point almost straight above them."""
    i = cKDTree(q).query(q, min(16, len(q)), distance_upper_bound=1.6)[1]
    return np.append(z, -1e9)[i].max(1) - z > 2.6


def slopes(q, z):
    """The slope of the roof at each point, from its nearest points, and how flat that patch is."""
    k = min(12, len(q))
    i = cKDTree(q).query(q, k)[1]
    A = np.concatenate([q[i] - q[i].mean(1, keepdims=True), np.ones((len(q), k, 1))], 2)
    Z = z[i] - z[i].mean(1, keepdims=True)
    M = np.einsum("nki,nkj->nij", A, A) + np.eye(3) * 1e-6
    s = np.linalg.solve(M, np.einsum("nki,nk->ni", A, Z)[..., None])[..., 0]
    return s[:, :2], np.sqrt(np.mean((np.einsum("nki,ni->nk", A, s) - Z) ** 2, 1))


def fit(q, z, kind):
    """The face through some points, in one of three kinds: 'f' flat, 'u' or 'v' sloping along one axis, or 'x' any way."""
    if kind == "f":
        return np.array([0, 0, np.median(z)])
    if kind == "x":
        A = np.c_[q, np.ones(len(q))]
        return np.linalg.lstsq(A, z, rcond=None)[0]
    t = q[:, "uv".index(kind)]
    m = t.mean()
    s = ((t - m) * (z - z.mean())).sum() / max(1e-6, ((t - m) ** 2).sum())
    return np.array([s, 0, z.mean() - s * m] if kind == "u" else [0, s, z.mean() - s * m])


def kind_of(g):
    n = np.hypot(*g)
    if n < FLAT:
        return "f"
    if n > 0.2 and min(abs(g)) > 0.36 * n:
        return "x"
    return "u" if abs(g[0]) > abs(g[1]) else "v"


def patch(q, on, size=3.0):
    """The largest connected patch of the points in `on`."""
    k = np.floor((q - q.min(0)) / size).astype(int)
    G = np.zeros(k.max(0) + 1, bool)
    G[tuple(k[on].T)] = True
    lab, n = ndimage.label(G, np.ones((3, 3)))
    if n < 2:
        return on
    at = lab[tuple(k.T)]
    return on & (at == np.bincount(at[on], minlength=n + 1).argmax())


def faces(q, z, density, rng, most):
    """The planes of a roof, largest first: [(plane, kind, points on it)]."""
    g, rough = slopes(q, z)
    left, out, miss = np.ones(len(q), bool), [], 0
    least = max(12, LEAST * density)
    A = np.c_[q, np.ones(len(q))]
    while left.sum() >= least and len(out) < most and miss < 4:
        pool = np.flatnonzero(left & (rough < 0.35))
        if len(pool) < least / 2:
            break
        best, score = None, 0
        for i in rng.choice(pool, min(48, len(pool)), replace=False):
            k = kind_of(g[i])
            s = {"f": np.zeros(2), "u": g[i] * [1, 0], "v": g[i] * [0, 1], "x": g[i]}[k]
            on = left & (np.abs(z - z[i] - (q - q[i]) @ s) < NEAR) & (np.hypot(*(g - s).T) < 0.4)
            if on.sum() > score:
                best, score = (k, on), on.sum()
        if best is None or score < least / 2:
            break
        k, on = best
        for _ in range(3):
            on = patch(q, on)
            if on.sum() < 6:
                break
            P = fit(q[on], z[on], k)
            on = left & (np.abs(z - A @ P) < NEAR) & (np.hypot(*(g - P[:2]).T) < 0.45)
        on = patch(q, on)
        if on.sum() < least * 0.6:
            miss += 1
            left[on] = False
            if not on.any():
                left[pool[0]] = False
            continue
        P = fit(q[on], z[on], k)
        full = patch(q, left & (np.abs(z - A @ P) < NEAR))  # with the points at its edges, where the slope is unclear
        if full.sum() < least:
            miss += 1
            left[on] = False
            continue
        out.append([P, k, full])
        left &= ~full
    # Faces of one roof usually share their pitch, so near-equal pitches become one.
    pitch = np.array([np.hypot(*f[0][:2]) if f[1] in "uv" else np.nan for f in out])
    for i in np.argsort([-f[2].sum() for f in out]):
        same = np.abs(pitch - pitch[i]) < 0.07 if np.isfinite(pitch[i]) else np.zeros(len(out), bool)
        if same.sum() > 1:
            pitch_ = np.average(pitch[same], weights=[f[2].sum() for f, s in zip(out, same) if s])
            for j in np.flatnonzero(same):
                P, _, on = out[j]
                s = P[:2] * pitch_ / pitch[j]
                out[j][0] = np.array([*s, np.median(z[on] - q[on] @ s)])
                pitch[j] = np.nan
    # Two patches of one face, such as the roof on each side of a dormer, are one face.
    k = 0
    while k < len(out):
        P, kind, on = out[k]
        for j in range(len(out) - 1, k, -1):
            R, _, on2 = out[j]
            if np.hypot(*(P - R)[:2]) < 0.1 and np.abs(A[on2] @ (P - R)).max() < 0.6 and np.abs(A[on] @ (P - R)).max() < 0.9:
                on = out[k][2] = on | on2
                out.pop(j)
        k += 1
    return out


def lines(poly, q, found):
    """The lines a roof may be cut along: where two faces meet, where one steps down to another, and the ends of small ones."""
    a = np.array(poly.exterior.coords)[:-1]
    e0, e1 = a - np.roll(a, 1, 0), np.roll(a, -1, 0) - a
    turn = e0[:, 0] * e1[:, 1] - e0[:, 1] * e1[:, 0]
    if not poly.exterior.is_ccw:
        turn = -turn
    reflex = a[turn < -0.5]
    out = []  # (unit normal, distance), the most certain first

    def add(n, d, near=0.8):
        n = np.asarray(n, float)
        if n[0] < -1e-9 or (abs(n[0]) < 1e-9 and n[1] < 0):
            n, d = -n, -d
        for m, f in out:
            if abs(n @ m) > 0.9995 and abs(d - f) < near:
                return
        out.append((n, d))
    N = len(found)
    trees = [cKDTree(q[f[2]]) for f in found]
    touch = {}
    for i in range(N):
        for j in range(i + 1, N):
            di = trees[j].query(q[found[i][2]], distance_upper_bound=5)[0] < 5
            if di.sum() < 2:
                continue
            dj = trees[i].query(q[found[j][2]], distance_upper_bound=5)[0] < 5
            touch[i, j] = q[found[i][2]][di], q[found[j][2]][dj]
    steps = []
    for (i, j), (a_, b_) in touch.items():
        D = found[i][0] - found[j][0]
        m = np.hypot(*D[:2])
        both = np.r_[a_, b_]
        off = both @ D[:2] + D[2]
        if m > 0.1 and np.abs(off / m).min() < 4:
            add(D[:2] / m, -D[2] / m, 0.4)
        if np.abs(off).max() > 1:
            steps.append((a_, b_))
    for r in reflex:
        add([1, 0], r[0], 1.0)
        add([0, 1], r[1], 1.0)
    for a_, b_ in steps:
        best = None
        for ax in (0, 1):
            t, s = np.r_[a_[:, ax], b_[:, ax]], np.r_[np.ones(len(a_)), -np.ones(len(b_))]
            o = np.argsort(t)
            run = np.cumsum(s[o])
            for sign in (1, -1):
                k = int(np.argmax(sign * run))
                wrong = (len(b_) if sign > 0 else len(a_)) - sign * run[k]
                bad = (len(t) - (sign * run[k] + (len(b_) if sign > 0 else len(a_)))) / len(t)
                if k + 1 < len(t) and (best is None or bad < best[0]):
                    best = bad, ax, (t[o[k]] + t[o[k + 1]]) / 2
        if best and best[0] < 0.35:
            add(np.eye(2)[best[1]], best[2], 1.2)
    for P, _, on in found:
        if on.sum() < 0.3 * len(q):
            for ax in (0, 1):
                lo, hi = np.percentile(q[on][:, ax], [2, 98])
                add(np.eye(2)[ax], lo - 0.6, 1.4)
                add(np.eye(2)[ax], hi + 0.6, 1.4)
    return out


def rkey(p):
    return round(p[0], 3), round(p[1], 3)


def label(poly, q, z, found, cuts, low, high, density):
    """Cut the outline along the lines, and give each piece the face that fits. Returns the pieces and their faces."""
    x0, y0, x1, y1 = poly.bounds
    mid, far = np.array([(x0 + x1) / 2, (y0 + y1) / 2]), np.hypot(x1 - x0, y1 - y0)
    work = [poly.boundary]
    for n, d in cuts:
        p, t = mid + n * (d - mid @ n), np.array([-n[1], n[0]])
        work.append(LineString([p - t * far, p + t * far]))
    net = shapely.unary_union(work, grid_size=0.01)
    cells = [c for c in shapely.get_parts(shapely.polygonize([net])) if c.area > 1e-3 and poly.contains(c.representative_point())]
    if not cells:
        return None
    cells = np.array(cells)
    A = np.c_[q, np.ones(len(q))]
    planes = np.array([f[0] for f in found])
    R = np.abs(z[:, None] - A @ planes.T)
    cost = np.minimum((R / 0.7) ** 2, 4) / 4 / density
    pi, ci = shapely.STRtree(cells).query(shapely.points(q), predicate="intersects")
    first = np.unique(pi, return_index=True)[1]
    pi, ci = pi[first], ci[first]
    D = np.zeros((len(cells), len(found)))
    np.add.at(D, ci, cost[pi])
    # A face must not be stretched far under or over the roof.
    for i, c in enumerate(cells):
        h = np.c_[np.array(c.exterior.coords), np.ones(len(c.exterior.coords))] @ planes.T
        D[i] += c.area * ((h.min(0) < low) * 3.0 + (h.max(0) > high) * 3.0) + c.area * 0.002 * np.arange(len(found))
    sides = {}
    for i, c in enumerate(cells):
        for ring in [c.exterior, *c.interiors]:
            r = list(ring.coords)
            for a, b in zip(r, r[1:]):
                sides.setdefault(tuple(sorted((rkey(a), rkey(b)))), []).append(i)
    nb = [[] for _ in cells]
    for (a, b), who in sides.items():
        if len(who) == 2:
            h = np.array([[(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 1]]) @ planes.T
            W = np.hypot(a[0] - b[0], a[1] - b[1]) * (EDGE * (1 - np.eye(len(found))) + JUMP * np.minimum(np.abs(h.T - h), 4))
            nb[who[0]].append((who[1], W))
            nb[who[1]].append((who[0], W))
    lab = D.argmin(1)

    def groups():
        seen, out = np.zeros(len(cells), bool), []
        for s in range(len(cells)):
            if seen[s]:
                continue
            todo, got = [s], []
            seen[s] = True
            while todo:
                i = todo.pop()
                got.append(i)
                for j, _ in nb[i]:
                    if not seen[j] and lab[j] == lab[s]:
                        seen[j] = True
                        todo.append(j)
            out.append(got)
        return out

    def settle(force=False):
        moved = False
        for G in sorted(groups(), key=lambda G: sum(cells[i].area for i in G)):
            if len({lab[i] for i in G}) > 1:
                continue
            inside, was = set(G), lab[G[0]]
            total, near = D[G].sum(0), set()
            for i in G:
                for j, W in nb[i]:
                    if j not in inside:
                        total = total + W[lab[j]]
                        near.add(lab[j])
            near -= {was}
            if not near:
                continue
            k = min(near, key=lambda k: total[k])
            thin = force and shapely.unary_union(cells[G]).buffer(-0.8).area < 6
            if thin or total[k] < total[was] - 1e-9:
                lab[G] = k
                moved = True
        return moved
    for _ in range(12):
        before = lab.copy()
        for i in range(len(cells)):
            t = D[i] + sum((W[lab[j]] for j, W in nb[i]), np.zeros(len(found)))
            lab[i] = t.argmin()
        settle()
        if (lab == before).all():
            break
    for _ in range(6):
        if not settle(True):
            break
    out = [(shapely.unary_union(cells[G]), lab[G[0]]) for G in groups()]
    out = [(Polygon(g.exterior, [h for h in g.interiors if Polygon(h).area > 0.2]) if g.geom_type == "Polygon" else g, k) for g, k in out]
    for _ in range(20):  # a face around another is cut in two
        k = next((i for i, (g, _) in enumerate(out) if g.geom_type == "Polygon" and g.interiors), None)
        if k is None:
            break
        g, on = out.pop(k)
        x = g.interiors[0].centroid.x
        out += [(h, on) for side in (box(x0 - 9, y0 - 9, x, y1 + 9), box(x, y0 - 9, x1 + 9, y1 + 9)) for h in L.polygons(g.intersection(side)) if h.area > 0.01]
    return out


def tidy(r):
    """A ring without repeated corners, or sides that go out and straight back."""
    n = -1
    while n != len(r):
        n = len(r)
        r = [v for i, v in enumerate(r) if v != r[i - 1]]
        for i in range(len(r)):
            if len(r) > 2 and r[i - 1] == r[(i + 1) % len(r)]:
                r = [v for j, v in enumerate(r) if j not in (i, (i + 1) % len(r))]
                break
    return r


def loops(r):
    """A ring that touches itself at a corner, as rings that don't."""
    seen = {}
    for i, v in enumerate(r):
        if v in seen:
            j = seen[v]
            return loops(tidy(r[j:i])) + loops(tidy(r[:j] + r[i:]))
        seen[v] = i
    return [r]


def close(pieces, turn, middle, outline):
    """Corners on a grid of a tenth of a foot, shared by the faces that meet there, without the ones no face needs."""
    ring = np.array(outline)
    rows, known = [], [tuple(v) for v in ring.tolist()]
    tree = cKDTree(ring)

    def corner(v):  # one corner for all that lie within a few inches
        for k in known[len(ring):]:
            if (k[0] - v[0]) ** 2 + (k[1] - v[1]) ** 2 < 16:
                return k
        known.append(v)
        return v
    for g, k in pieces:
        if g.geom_type != "Polygon" or g.interiors:
            return None
        w = np.array(shapely.geometry.polygon.orient(g).exterior.coords)[:-1] @ turn * 10 + middle * 10
        d, i = tree.query(w)
        r = [known[j] if e < 4 else corner(tuple(np.rint(v).astype(int).tolist())) for v, e, j in zip(w, d, i)]
        rows.append((tidy(r), k))
    corners = np.array(sorted({v for r, _ in rows for v in r} | {tuple(v) for v in ring.tolist()}))
    out = []
    for r, k in rows:  # each corner that lies on a side of a face becomes a corner of that face
        full = []
        for a, b in zip(r, r[1:] + r[:1]):
            a_, e = np.array(a), np.subtract(b, a)
            n2 = e @ e
            t = (corners - a_) @ e / n2
            off = np.abs((corners - a_) @ [-e[1], e[0]]) / np.sqrt(n2)
            on = np.flatnonzero((t > 1e-6) & (t < 1 - 1e-6) & (off < 1.2))
            full += [a, *[tuple(corners[i].tolist()) for i in on[np.argsort(t[on])]]]
        full = tidy(full)
        out += [(part, k) for part in loops(full) if len(part) > 2]
    ways = {}
    for r, _ in out:
        for a, b in zip(r, r[1:] + r[:1]):
            ways.setdefault(a, set()).add(b)
            ways.setdefault(b, set()).add(a)
    keep, gone = {tuple(v) for v in ring.tolist()}, set()
    for v in sorted(ways):
        w = ways[v]
        if len(w) != 2 or v in keep:
            continue
        a, b = w
        e, d = np.subtract(b, a), np.subtract(v, a)
        if b not in ways[a] and 0 < d @ e < e @ e and abs(d[0] * e[1] - d[1] * e[0]) < 1.5 * np.hypot(*e):
            gone.add(v)
            ways[a] = ways[a] - {v} | {b}
            ways[b] = ways[b] - {v} | {a}
    return [([v for v in r if v not in gone], k) for r, k in out]


def shape(poly, p, ground, outline):
    """One roof: ('shape', record), ('flat',) or a word for why there is none. `outline` is the mapped ring in tenths."""
    area = poly.area
    p = p.astype(float)
    p[:, :2] += place(poly, p)
    p = p[shapely.contains_xy(poly, p[:, 0], p[:, 1])]
    if len(p) >= 20:
        p = p[~walls(p[:, :2], p[:, 2])]
    if len(p) < 20 or len(p) / area < 0.12:
        return "too few points"
    turn = frame(poly)
    middle = np.array(poly.centroid.coords[0])
    q, z = (p[:, :2] - middle) @ turn.T, p[:, 2].astype(float)
    P = Polygon((np.array(poly.exterior.coords)[:-1] - middle) @ turn.T)
    # How much of the outline has points at all.
    k = np.unique(np.floor(q / 4).astype(int), axis=0)
    if len(k) * 16 < 0.6 * area:
        return "partly hidden"
    if len(q) > 9000:
        o = np.random.default_rng(1).permutation(len(q))[:9000]
        q, z = q[o], z[o]
    density = len(q) / area
    rng = np.random.default_rng(len(q))
    found = faces(q, z, density, rng, 14 if area < 4000 else 30)
    if not found:
        return "no clear faces"
    cuts = lines(P, q, found)
    if len(cuts) > 60:
        cuts = cuts[:60]
    pieces = label(P, q, z, found, cuts, z.min() - 2.5, z.max() + 2.5, density) if len(found) > 1 else [(P, 0)]
    if not pieces:
        return "no clear faces"
    planes = np.array([f[0] for f in found])
    ok = np.zeros(len(q), bool)
    A = np.c_[q, np.ones(len(q))]
    for g, k in pieces:
        on = shapely.contains_xy(g, q[:, 0], q[:, 1])
        ok |= on & (np.abs(z - A @ planes[k]) < FIT)
    good = ok.mean()
    if good < GOOD:
        return "faces do not fit"
    mid = float(np.median(z))
    if len({k for _, k in pieces}) == 1 and found[pieces[0][1]][1] == "f":
        return ("flat", good, mid)
    done = close(pieces, turn, middle, outline)
    if not done:
        return "corners do not close"
    whole = Polygon(outline).area
    if abs(sum(Polygon(r).area for r, _ in done) - whole) > 0.02 * whole:
        return "corners do not close"
    v = sorted({c for r, _ in done for c in r})
    at = {c: i for i, c in enumerate(v)}
    x0, y0 = outline[0]
    O = (np.array([x0, y0]) / 10 - middle) @ turn.T
    recs, top = [], -1e9
    for r, k in done:
        s = planes[k][:2] @ turn
        c = planes[k] @ [*O, 1]
        recs.append([round(s[0] * 1000), round(s[1] * 1000), round(c * 10), *[at[x] for x in r]])
        top = max(top, *(c + ((np.array(r) - [x0, y0]) / 10) @ s))
    return ("shape", good, mid, [round(top - ground, 1), x0, y0, [int(n) for c in v for n in (c[0] - x0, c[1] - y0)], recs])


def lower(rec):
    """A small face that floats far over the rest of a house is a tree over it. It gets the slope of the face beside it."""
    high, x0, y0, v, faces = rec
    v = np.array(v).reshape(-1, 2)
    top = lambda f, by: f[2] / 10 + v[by[3:]] @ f[:2] / 1e4  # the heights of the plane of f at the corners of by
    area = np.array([Polygon(v[f[3:]]).area for f in faces]) / 100
    main = area > 0.12 * area.sum()
    if not main.any():
        return rec, 0
    tops = np.array([top(f, f).max() for f in faces])
    order = np.argsort(tops)  # the top of a main face, or of the faces that cover half the house where that is higher
    roof = max(tops[main].max(), tops[order][np.searchsorted(np.cumsum(area[order]), 0.55 * area.sum())])
    over = np.array([not m and top(f, f).min() > roof + LOFT for f, m in zip(faces, main)])
    if not over.any() or area[over].sum() > 0.5 * area.sum():
        return rec, 0
    sides = [{tuple(sorted(e)) for e in zip(f[3:], f[4:] + f[3:4])} for f in faces]
    long = lambda i, j: sum(np.hypot(*(v[a] - v[b])) for a, b in sides[i] & sides[j])
    out, todo = [list(f) for f in faces], set(np.flatnonzero(over).tolist())
    while todo:
        i, j = max(((i, j) for i in todo for j in range(len(faces)) if j not in todo), key=lambda p: long(*p))
        out[i][:3] = out[j][:3]
        if top(out[i], out[i]).max() > roof + 1:  # a steep face beside it does not carry on up
            out[i][:3] = [0, 0, round(roof * 10)]
        todo.discard(i)
    return [round(high - tops.max() + max(top(f, f).max() for f in out), 1), x0, y0, v.ravel().tolist(), out], int(over.sum())


def work(job):
    row, poly, p, ground, outline = job
    try:
        return row, shape(poly, p, ground, outline)
    except (shapely.errors.GEOSException, np.linalg.LinAlgError, ValueError) as e:
        return row, "failed: " + type(e).__name__


def survey(polys):
    """The points of roofs and of the ground near them: those of roof_levels.py, and the roofs of the next finer layer."""
    path = RAW / "lidar.npz"
    if not path.exists():
        sys.exit("run build/roof_levels.py first")
    squares = set()
    for g in polys:
        x0, y0, x1, y1 = g.buffer(14).bounds
        x, y = np.meshgrid(np.arange(x0, x1 + 20, 20), np.arange(y0, y1 + 20, 20))
        squares.update(L.Points.key(x.ravel(), y.ravel()).tolist())
    corners = np.concatenate([shapely.get_coordinates(g) for g in polys])
    d = np.load(path)
    p, c = d["p"], d["c"]
    on = np.isin(c[:, 0], (2, ROOF)) | np.isin(c[:, 0], LOW) & (c[:, 2] == 1)
    p2, c2 = L.survey(corners, np.array(sorted(squares)), "roofs.npz", [L.DEPTH + 1], ROOF)
    return L.Points(np.concatenate([p[on], p2]), np.concatenate([c[on], c2]))


def jobs(only=None):
    tiles = [b for f in sorted((DATA / "walk/tiles").glob("*.json")) for t in json.load(open(f)).values() for b in t["b"]]
    F = json.load(open(DATA / "walk/fronts.json"))
    year = {s[0]: F["parcels"][s[1]][4] or 0 for s in F["structures"] if s[2]}
    levels = {r[0] for r in json.load(open(DATA / "walk/levels.json"))["rows"]}
    polys = {}
    for b in tiles:
        polys[b[0]] = [Polygon(np.reshape(r[0], (-1, 2)) / 10).buffer(0) for r in b[5]]
    P = survey([g for gs in polys.values() for g in gs])
    every = [(row, g) for row, gs in polys.items() for g in gs]
    tree = shapely.STRtree([g for _, g in every])
    skipped, out = {}, []
    for b in tiles:
        row = b[0]
        if only and row not in only:
            continue
        why = ("newer than the survey" if year.get(row, 0) >= L.YEAR or int(b[4][-4:]) > L.YEAR else
               "drawn by its levels" if row in levels else "several outlines or a courtyard" if len(b[5]) > 1 or len(b[5][0]) > 1 else None)
        if why:
            skipped[why] = skipped.get(why, 0) + 1
            continue
        ring = np.reshape(b[5][0][0], (-1, 2))
        if (ring[0] == ring[-1]).all():
            ring = ring[:-1]
        poly = Polygon(ring / 10)
        if not poly.is_valid:
            skipped["bad outline"] = skipped.get("bad outline", 0) + 1
            continue
        near, k = P.near(poly.buffer(12).bounds)
        g = near[(k[:, 0] == 2) & shapely.contains_xy(poly.buffer(12), near[:, 0], near[:, 1]), 2]
        g = float(np.median(g)) if len(g) else float(near[:, 2].min()) if len(near) else 0.0
        on = (near[:, 2] > g + 5) & shapely.contains_xy(poly.buffer(REACH + 1), near[:, 0], near[:, 1])
        roof, other = near[on & (k[:, 0] == ROOF)], near[on & np.isin(k[:, 0], LOW) & (near[:, 2] < g + 22)]
        # The survey classes most garages as shrubs, by their height. A roof sends one echo back, and shrubs don't fit a face.
        near = np.concatenate([roof, other]) if poly.area < 900 and len(roof) < 0.4 * poly.area else roof
        for i in tree.query(poly.buffer(REACH + 1), "intersects"):  # not the neighbour's roof
            if every[i][0] != row and len(near):
                near = near[~shapely.contains_xy(every[i][1], near[:, 0], near[:, 1])]
        out.append((row, poly, near, g, [tuple(v) for v in ring.tolist()]))
    return out, skipped


def heights(middle):
    """Give the roofs found here a height in heights.json where roof_levels.py found none, mostly garages."""
    path = DATA / "walk/heights.json"
    H = json.load(open(path))
    src, rows = H["sources"].index(L.SOURCE), {r[0]: r for r in H["rows"]}
    first = {r[0]: r for r in H["dropped"]}
    T = json.load(open(DATA / "layers/terrain.json"))
    grid, V = T["grid"], np.array(T["values"], float).reshape(T["grid"]["rows"], T["grid"]["cols"]) / 10
    n = 0
    for f in sorted((DATA / "walk/tiles").glob("*.json")):
        for b in [b for t in json.load(open(f)).values() for b in t["b"]]:
            row = b[0]
            if row not in middle or rows.get(row, [0, 0, -1])[2] == src:
                continue
            x, y = np.mean([c for r in b[5] for c in np.reshape(r[0], (-1, 2))], 0) / 10  # as boxOf in meshes.mjs
            g = ndimage.map_coordinates(V, [[(grid["north"] - y) / grid["step"]], [(x - grid["west"]) / grid["step"]]], order=1, mode="nearest")[0]
            h, old = round(middle[row] - float(g), 1), rows.get(row) or first.get(row)
            if h > 5:
                rows[row] = [row, h, src, *(old[1:3] if old else (0, 0))]
                n += 1
    H["dropped"] = [r for r in H["dropped"] if r[0] not in rows]
    H["rows"] = [rows[k] for k in sorted(rows)]
    json.dump(H, open(path, "w"), separators=(",", ":"))
    return n


def main():
    t0 = time.time()
    todo, n = jobs()
    with ProcessPoolExecutor(max(1, (os.cpu_count() or 2) - 4)) as pool:
        done = list(pool.map(work, todo, chunksize=40))
    shapes, flat, good, middle = [], [], [], {}
    F = json.load(open(DATA / "walk/fronts.json"))
    house = {s[0] for s in F["structures"] if s[1] >= 0 and F["parcels"][s[1]][1][:1] == "1"}
    size_of, lowered = {row: poly.area for row, poly, *_ in todo}, {}
    for row, r in done:
        if isinstance(r, str):
            n[r] = n.get(r, 0) + 1
            continue
        if r[0] == "shape" and row in house and size_of[row] < 5000:
            rec, n_ = lower(r[3])
            if n_:
                r, lowered[row] = (*r[:3], rec), n_
        good.append(r[1])
        flat.append(row) if r[0] == "flat" else shapes.append([row, *r[3]])
        middle[row] = r[2]
    added = heights(middle)
    folder, size = DATA / "walk/roofs", 0
    folder.mkdir(exist_ok=True)
    for f in sorted((DATA / "walk/tiles").glob("*.json")):
        rows = {b[0] for t in json.load(open(f)).values() for b in t["b"]}
        doc = dict(source="USGS lidar of 2021, public domain: roof faces, heights above sea level (NAVD88)", survey=L.YEAR,
                   fields=["row", "high", "x0", "y0", "corners", "faces: [a, b, c, corners]"],
                   shapes=sorted(s for s in shapes if s[0] in rows), flat=sorted(r for r in flat if r in rows))
        json.dump(doc, open(folder / f.name, "w"), separators=(",", ":"))
        size += (folder / f.name).stat().st_size
    print(len(shapes), "roofs with", sum(len(s[5]) for s in shapes), "faces, and", len(flat), "flat, of", len(todo) + sum(v for k, v in n.items() if k in ("newer than the survey", "drawn by its levels", "several outlines or a courtyard", "bad outline")))
    print("trees taken off", len(lowered), "houses:", *sorted(lowered))
    print("left out:", n, "; heights added:", added)
    print("points within", FIT, "ft of their face: half the roofs over", round(float(np.median(good)) * 100), "percent;", size, "bytes;", round(time.time() - t0), "s")


if __name__ == "__main__":
    main()
