// Roofs measured in the laser survey (data/walk/roofs.json, made by build/roof_shapes.py): the flat faces of each
// roof, where they meet and how high they are. A record, so Geometry mode draws them too. Everything here is in
// feet, with heights above sea level, as in the rest of the walk. No THREE, so Node can check it.

const STEP = 0.35; // feet: a smaller step between two faces is rounding, and is not drawn
const ALONG = 0.0349; // about 2 degrees: walls this close to one line are one wall

/** Row -> {flat: true}, or the record of its faces, from the file. */
export function roofTable(json) {
  const out = new Map(json.flat.map(row => [row, {flat: true}]));
  for (const s of json.shapes) out.set(s[0], {raw: s, high: s[1], count: s[5].length, survey: json.survey});
  return out;
}

/**
 * The faces of a measured roof: {faces, outer, steps}.
 *   faces  [{pts: [[x, y, z]...], a, b, z(x, y)}], each counter-clockwise from above
 *   outer  the sides on the outline: Map from a corner's index to {next, z0, z1, face}
 *   steps  the sides where one face stands over another: [{x0, y0, x1, y1, lo0, lo1, hi0, hi1}], with the lower
 *          face to the right of the direction of travel, so a wall there faces it
 */
export function roofFaces(rec) {
  if (rec.shape) return rec.shape;
  const [, , x0, y0, d, rows] = rec.raw;
  const v = [];
  for (let k = 0; k < d.length; k += 2) v.push([(x0 + d[k]) / 10, (y0 + d[k + 1]) / 10]);
  return (rec.shape = meet(v, rows.map(([a, b, c, ...ring]) => ({a: a / 1000, b: b / 1000, ring,
    z: (x, y) => c / 10 + a / 1000 * (x - x0 / 10) + b / 1000 * (y - y0 / 10)}))));
}

/** Where the faces of a roof meet, from their corners (v) and their planes. */
function meet(v, faces) {
  const sides = new Map();
  for (const face of faces) {
    const {ring, z} = face;
    face.pts = ring.map(i => [...v[i], z(...v[i])]);
    ring.forEach((i, k) => {
      const j = ring[(k + 1) % ring.length];
      sides.set(i + "," + j, {i, j, z0: z(...v[i]), z1: z(...v[j]), face});
    });
  }
  const outer = new Map(), steps = [];
  for (const s of sides.values()) {
    const o = sides.get(s.j + "," + s.i);
    if (!o) {
      outer.set(s.i, {next: s.j, z0: s.z0, z1: s.z1, face: s.face});
      continue;
    }
    // The higher face has the lower one on its right, as each ring runs counter-clockwise.
    const up0 = s.z0 - o.z1, up1 = s.z1 - o.z0;
    if (up0 + up1 <= 0 || Math.max(up0, up1) < STEP) continue;
    steps.push({x0: v[s.i][0], y0: v[s.i][1], x1: v[s.j][0], y1: v[s.j][1], lo0: Math.min(o.z1, s.z0), lo1: Math.min(o.z0, s.z1), hi0: s.z0, hi1: s.z1, i: s.i, j: s.j});
  }
  return {v, faces, outer, steps: joined(steps), sides};
}

const THIN = 6.5; // feet: a strip of low roof no deeper than this, in front of a taller part of the house
const LOW = 3;    // feet that the roof behind must stand over it
const TILT = 0.2; // how much such a strip must rise along the wall behind it, in feet a foot, to cross that wall

/**
 * The roof as Illustrated draws it. The survey and the mapped outline can be a few feet apart, and then a strip at the edge of
 * a house gets a low piece of roof that slopes sideways: its edge crosses the wall behind it at a slant. There the roof behind
 * is drawn on to the edge of the house. Geometry keeps the measured faces (roofFaces). `thin` counts the strips.
 */
export function drawnFaces(rec) {
  if (rec.drawn) return rec.drawn;
  const shape = roofFaces(rec), v = shape.v.slice(), faces = [];
  let thin = 0;
  for (const f of shape.faces) {
    const cut = strip(shape, f, v);
    if (cut) thin++, faces.push(...cut);
    else faces.push({a: f.a, b: f.b, z: f.z, ring: f.ring});
  }
  return (rec.drawn = thin ? Object.assign(meet(v, faces), {thin}) : shape);
}

/** The pieces of a thin low face, each with the height of the roof behind it, or null where it is not one. New corners go into v. */
function strip(shape, f, v) {
  const n = f.ring.length, side = k => [f.ring[k % n], f.ring[(k + 1) % n]], open = k => !shape.sides.has(side(k)[1] + "," + side(k)[0]);
  // Its longest side on the outline is the front.
  let front = -1, len = 0;
  for (let k = 0; k < n; k++) {
    const [i, j] = side(k), l = Math.hypot(v[j][0] - v[i][0], v[j][1] - v[i][1]);
    if (open(k) && l > len) front = k, len = l;
  }
  if (len < 2) return null;
  const [p, q] = side(front), ex = (v[q][0] - v[p][0]) / len, ey = (v[q][1] - v[p][1]) / len;
  if (Math.abs(f.a * ex + f.b * ey) < TILT) return null;
  const at = i => [(v[i][0] - v[p][0]) * ex + (v[i][1] - v[p][1]) * ey, -(v[i][0] - v[p][0]) * ey + (v[i][1] - v[p][1]) * ex]; // along the front, and in from it
  const ring = Array.from({length: n - 1}, (_, k) => f.ring[(front + 1 + k) % n]).concat(p); // from q round to p
  if (ring.some(i => at(i)[1] > THIN || at(i)[1] < -0.3)) return null;
  const pieces = [];
  let high = 0, last = q, u = len, inner = []; // the corners of the strip passed since the last piece
  for (let k = 0; k + 1 < ring.length; k++) {
    const i = ring[k], j = ring[k + 1], [u0] = at(i), [u1] = at(j), back = shape.sides.get(j + "," + i);
    if (i !== q && !inner.includes(i)) inner.push(i);
    if (u1 > u0 + 0.6) return null; // it doubles back
    if (u0 - u1 < 0.6) continue; // its end, or a jog
    if (!back) return null; // open behind as well
    const gap = (back.z0 + back.z1 - f.z(...v[i]) - f.z(...v[j])) / 2;
    if (gap > LOW) high += u0 - u1;
    else if (gap < -0.5) return null; // it stands over what is behind it
    const end = u1 < 0.6 ? p : v.push([v[p][0] + ex * u1, v[p][1] + ey * u1]) - 1;
    pieces.push({a: back.face.a, b: back.face.b, z: back.face.z, ring: [end, last, ...inner, ...(j === p ? [] : [j])]});
    last = end;
    inner = [j];
    u = u1;
  }
  const rest = pieces.length ? inner.filter(i => i !== p && !pieces[pieces.length - 1].ring.includes(i)) : [];
  if (rest.length) pieces[pieces.length - 1].ring.push(...rest);
  return high > 0.6 * len && u < 0.6 && pieces.length ? pieces : null;
}

/** Steps along one line, end to end, as one wall: its foot and its top are lists of [feet along it, height]. */
function joined(steps) {
  const from = new Map(steps.map(s => [s.i, s])), into = new Set(steps.map(s => s.j)), used = new Set(), out = [];
  const straight = (a, b) => {
    const ax = a.x1 - a.x0, ay = a.y1 - a.y0, bx = b.x1 - b.x0, by = b.y1 - b.y0;
    return Math.abs(ax * by - ay * bx) < ALONG * Math.hypot(ax, ay) * Math.hypot(bx, by) && ax * bx + ay * by > 0;
  };
  for (const first of [...steps.filter(s => !into.has(s.i)), ...steps]) {
    let s = first;
    while (s && !used.has(s)) {
      const run = [s];
      used.add(s);
      for (let n = from.get(s.j); n && !used.has(n) && straight(run[0], n); n = from.get(n.j)) run.push(n), used.add(n);
      const last = run[run.length - 1], len = Math.hypot(last.x1 - s.x0, last.y1 - s.y0);
      if (len > 0.2) {
        const lo = [], hi = [];
        let u = 0;
        for (const r of run) {
          const l = Math.hypot(r.x1 - r.x0, r.y1 - r.y0);
          lo.push([u, r.lo0], [Math.min(len, u + l), r.lo1]);
          hi.push([u, r.hi0], [Math.min(len, u + l), r.hi1]);
          u += l;
        }
        out.push({x0: s.x0, y0: s.y0, x1: last.x1, y1: last.y1, len, nx: (last.y1 - s.y0) / len, ny: -(last.x1 - s.x0) / len, lo, hi});
      }
      s = from.get(last.j);
    }
  }
  return out;
}

/** The top of the wall from one corner of the outline to the next: [[feet along it, height]...], with two heights at a step. */
export function wallTop(shape, p, q) {
  const near = ([x, y]) => {
    let best = -1, bd = 0.6;
    for (const i of shape.outer.keys()) {
      const d = Math.hypot(shape.v[i][0] - x, shape.v[i][1] - y);
      if (d < bd) best = i, bd = d;
    }
    return best;
  };
  const len = Math.hypot(q[0] - p[0], q[1] - p[1]), ex = (q[0] - p[0]) / len, ey = (q[1] - p[1]) / len;
  const end = near(q), top = [];
  let i = near(p);
  if (i < 0 || end < 0) return null;
  for (let n = 0; i !== end; n++) {
    const s = shape.outer.get(i);
    if (!s || n > 200) return null;
    const at = k => Math.max(0, Math.min(len, (shape.v[k][0] - p[0]) * ex + (shape.v[k][1] - p[1]) * ey));
    const u0 = at(i), u1 = at(s.next);
    if (!top.length || Math.abs(top[top.length - 1][1] - s.z0) > 0.02 || top[top.length - 1][0] < u0 - 0.02) top.push([u0, s.z0]);
    top.push([u1, s.z1]);
    i = s.next;
  }
  if (top.length < 2) return null;
  top[0][0] = 0;
  top[top.length - 1][0] = len;
  return top;
}

/** The part of a wall top between u0 and u1, starting from u = 0. */
export function cutTop(top, u0, u1) {
  const out = [];
  for (let k = 0; k + 1 < top.length; k++) {
    const [a, za] = top[k], [b, zb] = top[k + 1], lo = Math.max(a, u0), hi = Math.min(b, u1);
    if (hi - lo < 0.01) continue;
    const z = u => za + (zb - za) * (u - a) / (b - a);
    if (!out.length || Math.abs(out[out.length - 1][1] - z(lo)) > 0.02) out.push([lo - u0, z(lo)]);
    out.push([hi - u0, z(hi)]);
  }
  return out;
}

/** The height of a wall top at u feet: the lower one at a step. */
export function topAt(top, u) {
  let z = Infinity;
  for (let k = 0; k + 1 < top.length; k++) {
    const [a, za] = top[k], [b, zb] = top[k + 1];
    if (u < a - 1e-6 || u > b + 1e-6) continue;
    z = Math.min(z, b - a < 1e-6 ? Math.min(za, zb) : za + (zb - za) * (u - a) / (b - a));
  }
  return Number.isFinite(z) ? z : top[top.length - 1][1];
}

/** Where a wall top steps by more than `ft`: feet along the wall. */
export function stepsIn(top, ft) {
  const out = [];
  for (let k = 0; k + 1 < top.length; k++) if (top[k + 1][0] - top[k][0] < 0.02 && Math.abs(top[k + 1][1] - top[k][1]) > ft) out.push(top[k][0]);
  return out;
}

/**
 * The corners of each face pushed out over the walls by the eaves, so roof planes run past the outline: a list of
 * [x, y, z] rings, one a face, and the outer sides [[x, y, z], [x, y, z]] of them for the boards along the edge.
 * A corner where two faces meet slides along the line between them, so they still meet.
 */
export function eaves(shape, o) {
  if (shape.eaves) return shape.eaves;
  const {v, faces, outer, sides} = shape, before = new Map();
  for (const [i, s] of outer) before.set(s.next, i);
  const moved = new Map();
  for (const [i, s] of outer) {
    const h = before.get(i);
    if (h === undefined) continue;
    const A = v[h], P = v[i], B = v[s.next];
    const l1 = Math.hypot(P[0] - A[0], P[1] - A[1]) || 1, l2 = Math.hypot(B[0] - P[0], B[1] - P[1]) || 1;
    const n1 = [(P[1] - A[1]) / l1, -(P[0] - A[0]) / l1], n2 = [(B[1] - P[1]) / l2, -(B[0] - P[0]) / l2];
    const k = o / Math.max(0.35, 1 + n1[0] * n2[0] + n1[1] * n2[1]);
    let d = [(n1[0] + n2[0]) * k, (n1[1] + n2[1]) * k];
    const other = outer.get(h).face, f = s.face;
    if (other !== f) {
      // Along the line where the two faces have one height.
      const gx = f.a - other.a, gy = f.b - other.b, g = Math.hypot(gx, gy);
      if (g > 0.05 && Math.abs(f.z(...P) - other.z(...P)) < STEP) {
        let t = [-gy / g, gx / g];
        const out = t[0] * d[0] + t[1] * d[1];
        if (out < 0) t = [-t[0], -t[1]];
        if (Math.abs(out) > 0.3 * Math.hypot(...d)) d = [t[0] * Math.abs(out), t[1] * Math.abs(out)];
      }
    }
    moved.set(i, [P[0] + d[0], P[1] + d[1]]);
  }
  const rings = faces.map(f => f.ring.map(i => {
    const [x, y] = moved.get(i) || v[i];
    return [x, y, f.z(x, y)];
  }));
  const edge = [];
  faces.forEach((f, n) => f.ring.forEach((i, k) => {
    const j = f.ring[(k + 1) % f.ring.length];
    if (!sides.has(j + "," + i)) edge.push([rings[n][k], rings[n][(k + 1) % f.ring.length]]);
  }));
  return (shape.eaves = {rings, edge});
}
