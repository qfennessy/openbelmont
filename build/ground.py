"""The drawn ground, for the other steps: the same surface that the viewer stands on (terrain() in belmont/walk/src/geo.mjs)."""
import numpy as np


class Ground:
    """ground(x, y) is the height in feet. Each square of posts is split from its south-west to its north-east corner, and the
    squares beside Route 2 that have finer posts of their own ("fine" in terrain.json) are split the same way, five by five."""

    def __init__(self, T):
        self.T, self.g = T, T["grid"]
        self.fine = {(r, c): z for r, c, z in T.get("fine", {}).get("squares", [])}
        self.parts = self.g["step"] // T["fine"]["step"] if self.fine else 1

    def _edges(self, r, c):
        """The posts of a fine square, its edge straight where the next square is not fine."""
        n, v = self.parts, self.T["values"]
        z = np.array(self.fine[r, c], float).reshape(n + 1, n + 1)
        nw, ne, sw, se = v[r][c], v[r][c + 1], v[r + 1][c], v[r + 1][c + 1]
        for line, a, b, next_to in ((z[0], nw, ne, (r - 1, c)), (z[n], sw, se, (r + 1, c)), (z[:, 0], nw, sw, (r, c - 1)), (z[:, n], ne, se, (r, c + 1))):
            line[0], line[n] = a, b
            if next_to not in self.fine:
                line[:] = np.linspace(a, b, n + 1)
        return z

    def is_fine(self, x, y):
        g = self.g
        return (int((g["north"] - y) // g["step"]), int((x - g["west"]) // g["step"])) in self.fine

    def __call__(self, x, y):
        g, v = self.g, self.T["values"]
        fc, fs = (x - g["west"]) / g["step"], (y - g["north"]) / g["step"]
        c, s = int(np.floor(fc)), int(np.floor(fs))
        u, w, r = fc - c, fs - s, -s
        if (r - 1, c) in self.fine:
            n, z = self.parts, self._edges(r - 1, c)
            i, j = min(n - 1, int(u * n)), min(n - 1, int(w * n))
            u, w = u * n - i, w * n - j
            a, b, d, e = z[n - j][i], z[n - j][i + 1], z[n - j - 1][i], z[n - j - 1][i + 1]
        else:
            a, b, d, e = v[r][c], v[r][c + 1], v[r - 1][c], v[r - 1][c + 1]
        return (a + u * (b - a) + w * (e - b) if u >= w else a + w * (d - a) + u * (e - d)) / 10

    def height(self, x, y):
        """As height() in geo.mjs, which gives a building its base: smooth between the four posts, or the drawn ground of a fine square."""
        if self.is_fine(x, y):
            return self(x, y)
        g, v = self.g, self.T["values"]
        fc, fr = (x - g["west"]) / g["step"], (g["north"] - y) / g["step"]
        c, r = int(fc), int(fr)
        u, w = fc - c, fr - r
        return ((v[r][c] * (1 - u) + v[r][c + 1] * u) * (1 - w) + (v[r + 1][c] * (1 - u) + v[r + 1][c + 1] * u) * w) / 10


def surface(T):
    """The same as Ground, for many points at once: surface(T)(p) for an array of x and y."""
    g, V = T["grid"], np.asarray(T["values"], float) / 10
    step, cols, flat, squares = g["step"], V.shape[1], V.ravel(), T.get("fine", {}).get("squares", [])
    index = np.full(V.size, -1)
    if squares:
        n = step // T["fine"]["step"]
        q = np.array([r * cols + c for r, c, _ in squares])
        Z = np.array([z for *_, z in squares], float).reshape(-1, n + 1, n + 1) / 10
        index[q] = np.arange(len(q))
        for line, next_to, a, b in ((np.s_[:, 0, :], -cols, 0, 1), (np.s_[:, n, :], cols, cols, cols + 1), (np.s_[:, :, 0], -1, 0, cols), (np.s_[:, :, n], 1, 1, cols + 1)):
            z, a, b = Z[line].copy(), flat[q + a], flat[q + b]
            alone = index[q + next_to] < 0
            z[alone] = (a[:, None] + (b - a)[:, None] * np.arange(n + 1) / n)[alone]
            z[:, 0], z[:, n] = a, b
            Z[line] = z

    def split(sw, se, nw, ne, u, w):
        return np.where(u >= w, sw + u * (se - sw) + w * (ne - se), sw + w * (nw - sw) + u * (ne - nw))

    def at(p):
        u, w = (p[:, 0] - g["west"]) / step, (p[:, 1] - g["north"]) / step
        c, s = np.floor(u).astype(int), np.floor(w).astype(int)
        u, w, r = u - c, w - s, -s
        z = split(V[r, c], V[r, c + 1], V[r - 1, c], V[r - 1, c + 1], u, w)
        if squares:
            k = index[(r - 1) * cols + c]
            m = np.flatnonzero(k >= 0)
            k, u, w = k[m], u[m] * n, w[m] * n
            i, j = np.minimum(n - 1, u.astype(int)), np.minimum(n - 1, w.astype(int))
            z[m] = split(Z[k, n - j, i], Z[k, n - j, i + 1], Z[k, n - j - 1, i], Z[k, n - j - 1, i + 1], u - i, w - j)
        return z

    return at
