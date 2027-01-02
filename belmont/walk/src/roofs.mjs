// Roofs measured in the laser survey (data/walk/roofs.json, made by build/roof_shapes.py): the flat faces of each
// roof, where they meet and how high they are. A record, so Geometry mode draws them too. Everything here is in
// feet, with heights above sea level, as in the rest of the walk. No THREE, so Node can check it.

import {MENDED} from "./mended.mjs";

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
const DEEP = 8;    // feet: the same, where the two slope against each other and so make half a gable
const LOW = 3;    // feet that the roof behind must stand over it
const MEET = 3;   // feet: two roofs no farther apart than this meet
const HALF = 5;   // feet: half a gable that rises this much to a corner of the house, with the other half farther back
const FORE = 4.5; // feet: and that stands this much in front of the other half. Nearer, it looks like one gable
const SPIKE = 1.5; // feet that it may stand over the roof beside it
const TILT = 0.2; // how much such a strip must rise along the wall behind it, in feet a foot, to cross that wall

/**
 * The roof as Illustrated draws it. The survey and the mapped outline can be a few feet apart, and then a strip at the edge of
 * a house gets a low piece of roof that slopes sideways: its edge crosses the wall behind it at a slant. There the roof behind
 * is drawn on to the edge of the house, on the houses where that was seen to look better (mended.mjs). Geometry keeps the
 * measured faces (roofFaces). `thin` counts the strips.
 */
export function drawnFaces(rec) {
  if (rec.drawn) return rec.drawn;
  if (!MENDED[rec.raw[0]]) return (rec.drawn = roofFaces(rec));
  const shape = atCorners(roofFaces(rec)), v = shape.v.slice(), plain = f => [{a: f.a, b: f.b, z: f.z, ring: f.ring}];
  const parts = shape.faces.map(plain);
  let thin = 0, drawn = shape;
  shape.faces.forEach((f, k) => {
    const out = [], cut = (ring, deep) => {
      const r = deep < 12 && strip(shape, f, v, ring);
      if (!r) return void out.push({a: f.a, b: f.b, z: f.z, ring});
      out.push(...bothSlopes(shape, r, v));
      for (const rest of r.rest) cut(rest, deep + 1);
    };
    cut(f.ring, 0);
    if (out.length === 1 && out[0].ring === f.ring) return;
    // Kept only where the roof line along the walls does not jump more than it did and gets no tower or spike: one fault is not traded for another.
    const next = meet(v, weld(v, shape.v.length, parts.flatMap((p, m) => m === k ? out : p)));
    if (jumps(next) > jumps(drawn) + 0.5 || spikes(next, drawn).length) return;
    parts[k] = out;
    drawn = next;
    thin++;
  });
  return (rec.drawn = thin ? Object.assign(drawn, {thin}) : roofFaces(rec));
}

/** A piece drawn on past the ridge of a gable gets both of its slopes, so that it ends in the same peak. */
function bothSlopes(shape, {on, over}, v) {
  for (const s of shape.sides.values()) {
    const t = shape.sides.get(s.j + "," + s.i);
    if (s.face !== over || !t || Math.abs(s.z0 - t.z1) > 0.5 || Math.abs(s.z1 - t.z0) > 0.5) continue;
    const nx = -(v[s.j][1] - v[s.i][1]), ny = v[s.j][0] - v[s.i][0], len = Math.hypot(nx, ny), g = t.face;
    if (len < 1 || (over.a * nx + over.b * ny) / len > -TILT || (g.a * nx + g.b * ny) / len < TILT) continue;
    if (!on.ring.some(i => [s.i, s.j].some(c => Math.hypot(v[c][0] - v[i][0], v[c][1] - v[i][1]) < 2))) continue;
    const n = on.ring.length, h = on.ring.map(i => over.z(...v[i]) - g.z(...v[i])), cuts = [];
    for (let k = 0; k < n; k++) if (h[k] > 0 !== h[(k + 1) % n] > 0) cuts.push(k);
    if (cuts.length !== 2 || Math.max(...h) < 0.1) continue;
    const from = v.length, at = cuts.map(k => {
      const i = on.ring[k], j = on.ring[(k + 1) % n], u = h[k] / (h[k] - h[(k + 1) % n]), l = Math.hypot(v[j][0] - v[i][0], v[j][1] - v[i][1]);
      return u * l < 0.1 ? i : (1 - u) * l < 0.1 ? j : v.push([v[i][0] + (v[j][0] - v[i][0]) * u, v[i][1] + (v[j][1] - v[i][1]) * u]) - 1;
    });
    const part = (a, b) => {
      const ring = [at[a]];
      for (let k = (cuts[a] + 1) % n; ; k = (k + 1) % n) { ring.push(on.ring[k]); if (k === cuts[b]) break; }
      return [...ring, at[b]].filter((c, m, all) => all.indexOf(c) === m);
    };
    const [one, two] = [part(0, 1), part(1, 0)], first = h[(cuts[0] + 1) % n] > 0;
    if (one.length < 3 || two.length < 3 || planArea(v, one) < 0.05 || planArea(v, two) < 0.05) { v.length = from; continue; }
    return [{...on, ring: first ? two : one}, {a: g.a, b: g.b, z: g.z, ring: first ? one : two}];
  }
  return [on];
}

/** The faces with each new corner (from `from` on) put into every side that it lies on, so that they still meet. */
function weld(v, from, faces) {
  return faces.map(f => ({a: f.a, b: f.b, z: f.z, ring: f.ring.flatMap((i, k) => {
    const j = f.ring[(k + 1) % f.ring.length], dx = v[j][0] - v[i][0], dy = v[j][1] - v[i][1], l = Math.hypot(dx, dy), on = [];
    for (let c = from; c < v.length; c++) {
      const u = ((v[c][0] - v[i][0]) * dx + (v[c][1] - v[i][1]) * dy) / l;
      if (c !== i && c !== j && u > 0.01 && u < l - 0.01 && Math.abs((v[c][0] - v[i][0]) * dy - (v[c][1] - v[i][1]) * dx) / l < 0.01 && !f.ring.includes(c)) on.push([u, c]);
    }
    return [i, ...on.sort((a, b) => a[0] - b[0]).map(c => c[1])];
  })}));
}

const NARROW = 10; // feet: a piece of wall less wide than this that stands over what is beside it looks like a tower

/**
 * Where the roof line along the walls has a narrow tower, or half a gable that stands up like a spike, and did not have it in
 * `was`: [{x, y, kind, ft}].
 */
export function spikes({outer, v, faces}, was = null) {
  const out = [], seen = new Set();
  const top = (x, y) => Math.max(...[...(was?.outer || [])].flatMap(([i, e]) => [[i, e.z0], [e.next, e.z1]]).filter(([i]) => Math.hypot(was.v[i][0] - x, was.v[i][1] - y) < 0.5).map(c => c[1]), -Infinity);
  for (const start of outer.keys()) {
    if (seen.has(start)) continue;
    const ring = [];
    for (let i = start; outer.has(i) && !seen.has(i); i = outer.get(i).next) {
      const e = outer.get(i), dx = v[e.next][0] - v[i][0], dy = v[e.next][1] - v[i][1], len = Math.hypot(dx, dy) || 0.001;
      seen.add(i);
      ring.push({i, j: e.next, z0: e.z0, z1: e.z1, len, ex: dx / len, ey: dy / len});
    }
    const n = ring.length, line = (a, b) => a.ex * b.ex + a.ey * b.ey > 0.94, back = (a, b) => a.ex * b.ey - a.ey * b.ex > 0.5, runs = [];
    const whole = k => line(ring[k], ring[(k + 1) % n]) && Math.abs(ring[(k + 1) % n].z0 - ring[k].z1) < SPIKE;
    let first = 0;
    while (first < n && whole((first + n - 1) % n)) first++;
    for (let k = 0; k < n;) {
      const run = [ring[(first + k) % n]];
      while (k + run.length < n && whole((first + k + run.length - 1) % n)) run.push(ring[(first + k + run.length) % n]);
      k += run.length;
      runs.push(run);
    }
    runs.forEach((run, k) => {
      const a = run[0], b = run[run.length - 1], before = runs[(k + runs.length - 1) % runs.length], after = runs[(k + 1) % runs.length], p = before[before.length - 1], q = after[0];
      const wide = run.reduce((t, s) => t + s.len, 0), left = a.z0 - p.z1, right = b.z1 - q.z0, note = (i, kind, ft, z) => z > top(...v[i]) + 1 && out.push({x: v[i][0], y: v[i][1], kind, ft});
      if (wide < NARROW && (left > SPIKE && right > SPIKE || left > LOW && back(b, q) || right > LOW && back(p, a))) note(left > right ? a.i : b.j, left > SPIKE && right > SPIKE ? "tower" : "tower at a corner", Math.max(left, right), left > right ? a.z0 : b.z1);
      // Each end of the run: it rises to there, and then the roof is lower or the wall turns back.
      const up = (list, z) => { // feet that it rises to this end, over as many sides as it takes
        let ft = 0, l = 0;
        for (const e of list) {
          if (e.len < 1) continue;
          const [near, far] = z ? [e.z1, e.z0] : [e.z0, e.z1];
          if ((near - far) / e.len < TILT) break;
          ft += near - far;
          l += e.len;
        }
        return l > 1 ? ft : 0;
      };
      const deep = list => list.reduce((t, e) => t + e.len, 0);
      const atB = up([...run].reverse(), true), atA = up(run, false);
      if (atB && (right > SPIKE || !line(b, q) && atB > HALF && deep(after) > FORE)) note(b.j, right > SPIKE ? "half gable" : "half gable at a corner", atB, b.z1);
      if (atA && (left > SPIKE || !line(p, a) && atA > HALF && deep(before) > FORE)) note(a.i, left > SPIKE ? "half gable" : "half gable at a corner", atA, a.z0);
    });
  }
  return out;
}

/** Feet that the roof line jumps up and down on its way round the walls, without the small steps. */
function jumps({outer}) {
  let sum = 0;
  for (const e of outer.values()) {
    const n = outer.get(e.next), ft = n && n.face !== e.face ? Math.abs(n.z0 - e.z1) : 0;
    if (ft > LOW) sum += ft;
  }
  return sum;
}

/** The same roof, with a corner added on each side between two faces where the outline in front of it ends or turns. */
function atCorners(shape) {
  const v = shape.v.slice(), added = new Map();
  for (const f of shape.faces) f.ring.forEach((p, e) => {
    const q = f.ring[(e + 1) % f.ring.length], l = Math.hypot(v[q][0] - v[p][0], v[q][1] - v[p][1]), ex = (v[q][0] - v[p][0]) / l, ey = (v[q][1] - v[p][1]) / l;
    if (shape.sides.has(q + "," + p) || l < 2 || Math.abs(f.a * ex + f.b * ey) < TILT) return;
    const along = i => (v[i][0] - v[p][0]) * ex + (v[i][1] - v[p][1]) * ey, deep = i => -(v[i][0] - v[p][0]) * ey + (v[i][1] - v[p][1]) * ex;
    f.ring.forEach((i, k) => {
      const j = f.ring[(k + 1) % f.ring.length], u0 = along(i), u1 = along(j);
      if (!shape.sides.has(j + "," + i) || Math.max(deep(i), deep(j)) > DEEP || Math.min(deep(i), deep(j)) < 0 || Math.min(u0, l) - Math.max(u1, 0) < 1.5) return;
      for (const u of [0, l]) if (u0 - u > 1 && u - u1 > 1) {
        const t = (u0 - u) / (u0 - u1), key = i < j ? i + "," + j : j + "," + i, list = added.get(key) || added.set(key, []).get(key), at = i < j ? t : 1 - t;
        if (!list.some(c => Math.abs(c.at - at) * (u0 - u1) < 0.6)) list.push({at, i: v.push([v[i][0] + (v[j][0] - v[i][0]) * t, v[i][1] + (v[j][1] - v[i][1]) * t]) - 1});
      }
    });
  });
  if (!added.size) return shape;
  for (const list of added.values()) list.sort((a, b) => a.at - b.at);
  return meet(v, shape.faces.map(f => ({a: f.a, b: f.b, z: f.z, ring: f.ring.flatMap((i, k) => {
    const j = f.ring[(k + 1) % f.ring.length], list = (added.get(i < j ? i + "," + j : j + "," + i) || []).map(c => c.i);
    return [i, ...(i < j ? list : list.reverse())];
  })})));
}

const planArea = (v, ring) => ring.reduce((s, i, k) => s + v[i][0] * v[ring[(k + 1) % ring.length]][1] - v[i][1] * v[ring[(k + 1) % ring.length]][0], 0) / 2;

/**
 * One thin low piece of a face: {on, rest}, with the piece under the roof behind it and what is left of the face, or null where
 * it has none. ring is the face, or what is left of it. New corners go into v, all on the outline or on a side that f itself had.
 */
function strip(shape, f, v, ring) {
  const high = (shape.high ??= Math.max(...shape.faces.flatMap(g => g.pts.map(c => c[2]))));
  const n = ring.length, known = i => i < shape.v.length, next = k => ring[(k + 1) % n], out = ring.map((i, k) => onOutline(shape, f, v, i, next(k)));
  for (let e = 0; e < n; e++) {
    if (!out[e] || Math.hypot(v[next(e)][0] - v[ring[e]][0], v[next(e)][1] - v[ring[e]][1]) < 2) continue;
    const a = ring[e], l = Math.hypot(v[next(e)][0] - v[a][0], v[next(e)][1] - v[a][1]), ex = (v[next(e)][0] - v[a][0]) / l, ey = (v[next(e)][1] - v[a][1]) / l;
    const tilt = f.a * ex + f.b * ey;
    if (Math.abs(tilt) < TILT) continue;
    const at = i => [(v[i][0] - v[a][0]) * ex + (v[i][1] - v[a][1]) * ey, -(v[i][0] - v[a][0]) * ey + (v[i][1] - v[a][1]) * ex]; // along the front, and in from it
    // The front: this side, and those that run on from it in line.
    let from = e, sides = 1;
    const inLine = (i, j) => Math.abs(at(i)[1]) < 0.5 && Math.abs(at(j)[1]) < 0.5 && at(j)[0] > at(i)[0];
    while (sides < n - 2 && out[(from + n - 1) % n] && inLine(ring[(from + n - 1) % n], ring[from])) from = (from + n - 1) % n, sides++;
    while (sides < n - 2 && out[(from + sides) % n] && inLine(ring[(from + sides) % n], next((from + sides) % n))) sides++;
    const front = Array.from({length: sides + 1}, (_, k) => ring[(from + k) % n]), p = front[0], q = front[sides], start = at(p)[0], end = at(q)[0];
    const back = Array.from({length: n - sides + 1}, (_, k) => ring[(from + sides + k) % n]); // from q round to p
    for (let k = 0; k + 1 < back.length; k++) {
      const i = back[k], j = back[k + 1], [u0, d0] = at(i), [u1, d1] = at(j);
      if (!known(i) || !known(j) || u0 - u1 < 1.5 || Math.max(d0, d1) > DEEP || d0 < 0 || d1 < 0 || u0 > end + 1 || u1 < start - 1) continue;
      const over = shape.sides.get(j + "," + i);
      if (!over) continue;
      const gap = [over.z1 - f.z(...v[i]), over.z0 - f.z(...v[j])], against = tilt * (over.face.a * ex + over.face.b * ey) < -0.03;
      // Where the two meet at one end and slope the same way, the roof behind is a dormer or a wing set in from the gable. That is real, and stays.
      if (gap[0] + gap[1] < 2 * LOW || Math.min(...gap) < (against ? -0.5 : MEET) || Math.max(d0, d1) > (against ? DEEP : THIN) || porch(shape, f, at, i, j)) continue;
      // Nothing else of the face may stand between it and the front.
      if (back.some(c => c !== i && c !== j && at(c)[0] < Math.min(u0, end) - 0.1 && at(c)[0] > Math.max(u1, start) + 0.1 && at(c)[1] > -0.1 && at(c)[1] < Math.max(d0, d1) + 0.1)) continue;
      const foot = u => {
        const near = front.find(c => Math.abs(at(c)[0] - u) < 0.6);
        if (near !== undefined) return near;
        if (u > end || u < start) return u > end ? q : p;
        const m = front.findIndex(c => at(c)[0] > u), [c, d] = [front[m - 1], front[m]], t = (u - at(c)[0]) / (at(d)[0] - at(c)[0]);
        return v.push([v[c][0] + (v[d][0] - v[c][0]) * t, v[c][1] + (v[d][1] - v[c][1]) * t]) - 1;
      };
      const fi = foot(u0), fj = foot(u1), hi = at(fi)[0], lo = at(fj)[0], one = r => r.filter((c, m) => r.indexOf(c) === m);
      const right = one([fi, ...front.filter(c => at(c)[0] > hi), ...back.slice(0, k + 1)]), left = one([...back.slice(k + 1), ...front.filter(c => at(c)[0] < lo), fj]);
      // What is left at each end, or a sliver of it, which goes with the piece.
      const sliver = r => r.length < 3 || Math.abs(planArea(v, r)) < 1, rest = [right, left].filter(r => !sliver(r));
      const on = one([fj, ...front.filter(c => at(c)[0] > lo && at(c)[0] < hi), ...(sliver(right) ? right : [fi, i]), ...(sliver(left) ? left : [j])]);
      // Nothing is drawn higher than the highest point measured.
      if (on.some(c => over.face.z(...v[c]) > high + 0.5)) continue;
      // A roof drawn on that comes down below the strip it covers would hang in front of the wall.
      if (on.some(c => over.face.z(...v[c]) < f.z(...v[c]) - 0.5)) continue;
      if (on.length < 3 || planArea(v, on) < 0.5 || rest.some(r => planArea(v, r) < 0)) continue;
      return {on: {a: over.face.a, b: over.face.b, z: over.face.z, ring: on}, rest, over: over.face};
    }
  }
  return null;
}

/** Whether the side from p to q is on the outline: a side of the face with no other face behind it, or a part of one. */
function onOutline(shape, f, v, p, q) {
  if (p < shape.v.length && q < shape.v.length) return shape.sides.get(p + "," + q)?.face === f && !shape.sides.has(q + "," + p);
  return f.ring.some((i, k) => {
    const j = f.ring[(k + 1) % f.ring.length], a = v[i], b = v[j], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const off = c => Math.abs((b[0] - a[0]) * (v[c][1] - a[1]) - (b[1] - a[1]) * (v[c][0] - a[0])) / l;
    const along = c => ((b[0] - a[0]) * (v[c][0] - a[0]) + (b[1] - a[1]) * (v[c][1] - a[1])) / l;
    return !shape.sides.has(j + "," + i) && off(p) < 0.05 && off(q) < 0.05 && along(p) > -0.1 && along(q) < l + 0.1 && along(q) > along(p);
  });
}

/** Whether the piece of f in front of the side from a to b ends at a ridge: a small gable of its own in front of a wall, as over an entry. It is real, and stays. */
export function porch(shape, f, at, a, b) {
  const low = g => g.ring.every(i => at(i)[1] < THIN + 2);
  return low(f) && f.ring.some((i, k) => {
    const j = f.ring[(k + 1) % f.ring.length], s = shape.sides.get(j + "," + i);
    return s && s.face !== f && [i, j].some(c => Math.hypot(shape.v[c][0] - shape.v[a][0], shape.v[c][1] - shape.v[a][1]) < 1 || Math.hypot(shape.v[c][0] - shape.v[b][0], shape.v[c][1] - shape.v[b][1]) < 1) && Math.abs(s.z1 - f.z(...shape.v[i])) < 0.5 && Math.abs(s.z0 - f.z(...shape.v[j])) < 0.5 && f.a * s.face.a + f.b * s.face.b < -0.03;
  });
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
    // A roof drawn on to the edge has no overhang where it ends at its high side: that would stand up over the peak.
    const high = shape.thin ? [other.a * n1[0] + other.b * n1[1] > TILT, f.a * n2[0] + f.b * n2[1] > TILT] : [], det = n1[0] * n2[1] - n1[1] * n2[0];
    if (high[0] !== high[1] && Math.abs(det) > 0.3) {
      const [o1, o2] = high.map(up => up ? 0 : o);
      d = [(o1 * n2[1] - o2 * n1[1]) / det, (o2 * n1[0] - o1 * n2[0]) / det];
    }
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
