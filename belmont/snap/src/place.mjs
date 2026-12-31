// Which building is in the picture: a guess from where the phone is and which way it faces. Pure functions.
// Units are feet on the Belmont grid. A ring is [x, y, x, y ...], its last point the same as its first.
// The guess is only a start: a phone can be 30 ft or more out, so the person always confirms it.

export const DECLINATION = -14; // degrees: a compass in Belmont points about 14 degrees west of true north (2026)

/**
 * How far to turn an iPhone's compass, in degrees, to get the way its camera faces. The compass follows the top edge
 * of the phone, so with the phone held sideways it is a quarter turn off. `beta` and `gamma` are the tilts that come
 * with it, and x and y are how far the phone's right and top edges point at the sky.
 */
export function sideways(beta, gamma) {
  const r = Math.PI / 180, x = -Math.cos(beta * r) * Math.sin(gamma * r), y = Math.sin(beta * r);
  return Math.abs(x) < 0.35 || Math.abs(x) < Math.abs(y) ? 0 : x > 0 ? 90 : -90;
}

const REACH = 400, SHED = 150; // ft to look, and sq ft under which a building is never guessed

export function inside(x, y, rings) {
  let odd = false;
  for (const r of rings) for (let i = 0; i + 3 < r.length; i += 2)
    if (r[i + 1] > y !== r[i + 3] > y && x < (r[i + 2] - r[i]) * (y - r[i + 1]) / (r[i + 3] - r[i + 1]) + r[i]) odd = !odd;
  return odd;
}

/** The nearest point to (x, y) on a line, as [distance, x, y]. */
export function nearest(x, y, g) {
  let best = [Infinity, x, y];
  for (let i = 0; i + 3 < g.length; i += 2) {
    const dx = g[i + 2] - g[i], dy = g[i + 3] - g[i + 1], t = Math.max(0, Math.min(1, ((x - g[i]) * dx + (y - g[i + 1]) * dy) / (dx * dx + dy * dy || 1)));
    const px = g[i] + t * dx, py = g[i + 1] + t * dy, d = Math.hypot(px - x, py - y);
    if (d < best[0]) best = [d, px, py];
  }
  return best;
}

/** How far a point is from a building: 0 inside it. */
export const edgeDistance = (x, y, rings) => inside(x, y, rings) ? 0 : Math.min(...rings.map(r => nearest(x, y, r)[0]));

// How far along a ray the building's first wall is.
function hit(x, y, ux, uy, rings) {
  let best = Infinity;
  for (const r of rings) for (let i = 0; i + 3 < r.length; i += 2) {
    const ex = r[i + 2] - r[i], ey = r[i + 3] - r[i + 1], det = ex * uy - ey * ux;
    if (Math.abs(det) < 1e-9) continue;
    const ax = r[i] - x, ay = r[i + 1] - y, t = (ex * ay - ey * ax) / det, s = (ux * ay - uy * ax) / det;
    if (t > 0 && s >= 0 && s <= 1) best = Math.min(best, t);
  }
  return best;
}

const area = r => {
  let a = 0;
  for (let i = 0; i + 3 < r.length; i += 2) a += r[i] * r[i + 3] - r[i + 2] * r[i + 1];
  return Math.abs(a / 2);
};

/** The likeliest buildings, best first. `heading` is in degrees from true north, or null. */
export function likely(town, x, y, heading, count = 4) {
  // A phone that says it is inside a building is wrong: the picture was taken from the street.
  if (town.buildings.some(b => inside(x, y, b.rings))) {
    const road = town.streets.map(s => nearest(x, y, s.line)).reduce((a, b) => (b[0] < a[0] ? b : a), [Infinity, x, y]);
    if (road[0] < 200) [, x, y] = road;
  }
  const found = [];
  for (const b of town.buildings) {
    if (b.box[0] > x + REACH || b.box[2] < x - REACH || b.box[1] > y + REACH || b.box[3] < y - REACH || area(b.rings[0]) < SHED) continue;
    const d = edgeDistance(x, y, b.rings);
    if (d > REACH) continue;
    // In view: the wall's distance, with 3 ft added for each degree off the middle. Out of view: after all of those.
    let score = 1000 + d;
    if (heading !== null) for (let off = -24; off <= 24; off += 4) {
      const a = (heading + off) * Math.PI / 180;
      score = Math.min(score, hit(x, y, Math.sin(a), Math.cos(a), b.rings) + 3 * Math.abs(off));
    }
    found.push([score, b]);
  }
  return found.sort((a, b) => a[0] - b[0]).slice(0, count).map(f => f[1]);
}

/** The spot on a building that the phone faced: the wall ahead, else the nearest wall. */
export function faced(b, x, y, heading) {
  if (heading !== null) {
    const a = heading * Math.PI / 180, ux = Math.sin(a), uy = Math.cos(a), t = hit(x, y, ux, uy, b.rings);
    if (t < REACH) return [x + t * ux, y + t * uy];
  }
  return b.rings.map(r => nearest(x, y, r)).reduce((p, q) => (q[0] < p[0] ? q : p)).slice(1);
}

/** A building's shops, the nearest to a spot first. */
export const shopsFrom = (b, [x, y]) => b.shops.map(([name, sx, sy]) => [Math.hypot(sx - x, sy - y), name]).sort((p, q) => p[0] - q[0]).map(s => s[1]);

/** town.json, with its steps added up. */
export function readTown(json) {
  const line = g => {
    const out = [];
    let x = 0, y = 0;
    for (let k = 0; k < g.length; k += 2) out.push(x += g[k], y += g[k + 1]);
    return out;
  };
  return {
    snapshot: json.snapshot,
    buildings: json.buildings.map(([row, record, address, shops, g, second]) => {
      const rings = g.map(line), all = rings.flat(), xs = all.filter((_, i) => i % 2 === 0), ys = all.filter((_, i) => i % 2);
      return {row, record, address, shops, second: !!second, rings, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]};
    }),
    streets: json.streets.map(([name, g]) => ({name, line: line(g)})),
    parks: json.parks.map(([name, g]) => ({name, line: line(g)})),
  };
}

/** A building's street number, or "": only the main building on a lot has one, so a garage does not repeat the house's. */
export const houseNumber = b => b.second ? "" : /^\d[^\s;]*/.exec(b.address)?.[0] || "";

/**
 * The best place inside a building for a label, as [x, y, room], where room is how far the walls are. Only the part
 * inside the frame [left, top, right, bottom] counts, so a long building is labeled where it shows, and
 * only where `free(x, y)` says that nothing is in the way. Null if there is no such place.
 */
export function labelSpot(rings, [left, top, right, bottom], free) {
  const all = rings.flat(), xs = all.filter((_, i) => i % 2 === 0), ys = all.filter((_, i) => i % 2), N = 9;
  const x0 = Math.max(left, Math.min(...xs)), x1 = Math.min(right, Math.max(...xs)), y0 = Math.max(top, Math.min(...ys)), y1 = Math.min(bottom, Math.max(...ys));
  let best = null;
  if (x0 < x1 && y0 < y1) for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const x = x0 + (x1 - x0) * (i + 0.5) / N, y = y0 + (y1 - y0) * (j + 0.5) / N;
    if (!inside(x, y, rings) || !free(x, y)) continue;
    const room = Math.min(x - left, right - x, y - top, bottom - y, ...rings.map(r => nearest(x, y, r)[0]));
    if (!best || room > best[2]) best = [x, y, room];
  }
  return best;
}

/** What to call a building: its address, then its shops, or how many when there are more than two. */
export function title(b) {
  const shops = b.shops.length > 2 ? b.shops.length + " shops" : b.shops.map(s => s[0]).join(", ");
  return [(b.address && b.address + (b.second ? ", garage or other building" : "")) || (shops ? "" : "Building with no address"), shops].filter(Boolean).join(": ");
}
