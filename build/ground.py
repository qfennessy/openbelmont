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
