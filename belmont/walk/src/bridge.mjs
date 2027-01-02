// Railway bridges with a road underneath (data/walk/bridges.json, build/bridges.py).
// Measured: the opening, the sides of the deck and the height of the line (USGS lidar, 2021), and the posted clearance
// (OpenStreetMap). Illustration: the curve of the arch, the stonework and the walls that hold the bank.
// The rest of the line (data/walk/rail-bed.json, build/rail_bed.py): the bed and the banks are measured every 20 ft.
// Cuttings with a road above: the shape of the cutting is measured every 10 ft, and each deck's outline is OpenStreetMap's. The
// thickness of the deck, its walls and railings, and the finish of the sides are illustration.
// Level crossings: the place and the half barriers are OpenStreetMap's; the panels, signs and lights are illustration.
import {TILE_FT} from "./geo.mjs";
import {label} from "./life-props.mjs";

export const BRIDGE_LABEL = "stone arch and bank walls of the railway bridge (its opening, deck and height are measured)";
export const UNDER = 0.8; // ft: the survey sees the rails and sleepers, which are drawn on top of this level
export const STONE = 1.2; // ft: the coping along the edge stands this far above the bank
const LANE = 0.68; // the posted clearance holds this far out from the middle of the arch, as a share of the half span

const lerp = (line, x) => {
  let k = 1;
  while (k < line.length - 1 && line[k][0] < x) k++;
  const [x0, z0] = line[k - 1], [x1, z1] = line[k];
  return z0 + (z1 - z0) * Math.max(0, Math.min(1, (x - x0) / (x1 - x0)));
};

/** The measured height of a bridge's line at x. */
export const lineHeight = (b, x) => lerp(b.line, x);

/** The bridge whose measured line passes over (x, y), or undefined. `out` widens the sides. */
export const bridgeAt = (bridges, x, y, out = 0) => bridges.find(b => x >= b.line[0][0] && x <= b.line[b.line.length - 1][0] && y >= b.sides[0] - out && y <= b.sides[1] + out);

const side = (q, a, b) => (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]);

/** The strip of ground taken out for a cutting: one piece for every 10 ft of line, each a ring of four corners in feet. */
const pieces = new WeakMap();
function strip(cut) {
  if (!pieces.has(cut)) {
    const rim = cut.rows.map(([x, y, nx, ny, , l, r]) => [[x + nx * l, y + ny * l], [x - nx * r, y - ny * r]]);
    pieces.set(cut, rim.slice(1).map((b, k) => [rim[k][1], b[1], b[0], rim[k][0]]));
  }
  return pieces.get(cut);
}
/** Every piece of every cutting as a flat ring in tenths of a foot, as the ground's own shapes are (streets.mjs offRoadSteps). */
export const cutRings = cuts => cuts.flatMap(c => strip(c).map(p => [p.flat().map(v => v * 10)]));

const reach = new WeakMap();
/** The cutting that (x, y) is in, or undefined. */
export function cutAt(cuts, x, y) {
  return cuts.find(c => {
    if (!reach.has(c)) {
      const xs = c.rows.map(r => r[0]), ys = c.rows.map(r => r[1]);
      reach.set(c, [Math.min(...xs) - 50, Math.min(...ys) - 50, Math.max(...xs) + 50, Math.max(...ys) + 50]);
    }
    const b = reach.get(c);
    return x > b[0] && x < b[2] && y > b[1] && y < b[3] && strip(c).some(p => p.every((a, k) => side([x, y], a, p[(k + 1) % 4]) >= 0));
  });
}
/** Whether (x, y) is on a bridge over a cutting. */
export const deckAt = (cuts, x, y) => cuts.some(c => c.over.some(({sides: [[a, b], [d, e]]}) => {
  const s = side([x, y], a, b), t = side([x, y], d, e), u = [b[0] - a[0], b[1] - a[1]], l = Math.hypot(...u), k = ((x - a[0]) * u[0] + (y - a[1]) * u[1]) / l;
  return s * t < 0 && k > -30 && k < l + 30;
}));

function cutBed(cut, x, y) {
  let best = null;
  for (let k = 1; k < cut.rows.length; k++) {
    const a = cut.rows[k - 1], b = cut.rows[k], dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy))), d = Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
    if (!best || d < best[0]) best = [d, a[4] + t * (b[4] - a[4])];
  }
  return best[0] < 22 ? best[1] : null; // a track may run 17 ft off the line the cutting was measured on
}

const AROUND = [0, 1, 2, 3, 4, 5].map(k => [8 * Math.cos(k * Math.PI / 3), 8 * Math.sin(k * Math.PI / 3)]); // ft
const FLUSH = 1.27, RAMP = 60; // ft the track sinks at a level crossing so its rails meet the road, and the run-up on each side

/** Height of the railway's bed: the drawn ground, the measured line on a bridge or in a cutting, or sunk to the road at a level crossing. */
export const railBed = (data, ground) => (x, y) => {
  const z = ground(x, y), b = bridgeAt(data.bridges, x, y);
  if (b) return Math.max(z, lerp(b.line, x) - UNDER);
  const cut = cutAt(data.cuts, x, y), bed = cut && cutBed(cut, x, y);
  if (bed != null) return bed;
  // A bed is flat from side to side, so on sloping ground it lies as high as the ground on its upper side.
  const flat = AROUND.reduce((m, [dx, dy]) => Math.max(m, ground(x + dx, y + dy)), z);
  for (const c of data.levelCrossings) {
    const far = Math.hypot(x - c.at[0], y - c.at[1]) - c.half;
    if (far < RAMP) return z - FLUSH + (flat - z + FLUSH) * Math.max(0, far / RAMP);
  }
  return flat;
};

/** Underside of the arch above the road, in feet, at a share u (-1 to 1) of the half span. */
export function archRise(b, u) {
  const top = Math.min(...b.line.filter(([x]) => x > b.opening[0] && x < b.opening[1]).map(p => p[1])) - UNDER - Math.max(...b.road);
  const crown = Math.min(top - 2.5, b.clearance_ft + 4), k = (crown - b.clearance_ft) / (LANE * LANE);
  return crown - k * u * u;
}

let stone = null;
function stoneMaterial(THREE) {
  if (stone) return stone;
  // Rough granite blocks in uneven courses, 16 by 8 ft to a tile.
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const g = c.getContext("2d");
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  g.fillStyle = "#6f6a62";
  g.fillRect(0, 0, 512, 256);
  for (let y = 0, row = 0; y < 256; y += 42.67, row++)
    for (let x = -(rnd() * 50); x < 512;) {
      const w = 48 + rnd() * 56, v = 142 + rnd() * 44;
      g.fillStyle = `rgb(${v + 4},${v},${v - 8})`;
      for (const d of [0, 512]) g.fillRect(x + 1.5 + d, y + 1.5, w - 3, 39.6); // wraps, so the tile has no seam
      x += w;
    }
  for (let k = 0; k < 5200; k++) {
    g.fillStyle = rnd() < 0.5 ? "rgba(40,38,34,.13)" : "rgba(255,250,240,.12)";
    g.fillRect(rnd() * 512, rnd() * 256, 2 + rnd() * 4, 1 + rnd() * 3);
  }
  const map = new THREE.CanvasTexture(c);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  stone = new THREE.MeshLambertMaterial({map, vertexColors: true, side: THREE.DoubleSide});
  stone.userData.shared = true;
  return stone;
}

/** The arch, the deck and the walled bank of one bridge. `ground` is the drawn ground. */
export function bridgeMesh(THREE, b, ground) {
  const pos = [], uv = [], col = [];
  const push = (pts, uvs, v) => {
    for (const k of [0, 1, 2, 0, 2, 3]) {
      const [x, y, z] = pts[k];
      pos.push(x, z, -y);
      uv.push(uvs[k][0] / 16, uvs[k][1] / 8);
      col.push(...v);
    }
  };
  const wall = [1, 1, 1], ring = [1.14, 1.12, 1.08], shade = [0.72, 0.72, 0.72], gravel = [0.68, 0.66, 0.62];
  const [w, e] = b.opening, [s, n] = b.sides, first = b.line[0][0], last = b.line[b.line.length - 1][0];
  const bed = x => lerp(b.line, x) - UNDER, half = (e - w) / 2, mid = (e + w) / 2, road = Math.max(...b.road);
  const arch = x => road + archRise(b, (x - mid) / half);
  // Stations along the line: every 5 ft of bank, closer over the arch, with both walls of the opening.
  const xs = [];
  for (let x = first; x < w; x += 5) xs.push(x);
  for (let k = 0; k <= 24; k++) xs.push(w + ((e - w) * k) / 24);
  for (let x = Math.ceil((e + 0.1) / 5) * 5; x <= last; x += 5) xs.push(x);
  for (let k = 1; k < xs.length; k++) {
    const a = xs[k - 1], c = xs[k], over = a >= w - 1e-6 && c <= e + 1e-6, za = bed(a), zc = bed(c);
    // Bank that the drawn ground already covers needs no wall.
    if (!over && [a, c].every(x => [s, n].every(y => ground(x, y) > bed(x) - 0.4))) continue;
    push([[a, s, za], [c, s, zc], [c, n, zc], [a, n, za]], [[a, s], [c, s], [c, n], [a, n]], gravel);
    for (const [y, out] of [[s, -1], [n, 1]]) {
      const la = over ? arch(a) : Math.min(ground(a, y) - 1.5, za), lc = over ? arch(c) : Math.min(ground(c, y) - 1.5, zc);
      push([[a, y, la], [c, y, lc], [c, y, zc + STONE], [a, y, za + STONE]], [[a, la], [c, lc], [c, zc + STONE], [a, za + STONE]], wall);
      // Coping: a paler cap, 2 ft wide, that stands a little proud of the wall.
      const y0 = y + out * 0.35, y1 = y - out * 1.65, ta = za + STONE, tc = zc + STONE;
      push([[a, y0, ta], [c, y0, tc], [c, y1, tc], [a, y1, ta]], [[a, 0.3], [c, 0.3], [c, 1], [a, 1]], ring);
      push([[a, y0, ta - 0.7], [c, y0, tc - 0.7], [c, y0, tc], [a, y0, ta]], [[a, 0.3], [c, 0.3], [c, 1], [a, 1]], ring);
      push([[a, y1, za], [c, y1, zc], [c, y1, tc], [a, y1, ta]], [[a, 0.3], [c, 0.3], [c, 1], [a, 1]], wall);
      if (over) {
        // The ring of cut stones round the arch.
        const yr = y + out * 0.25;
        push([[a, yr, la], [c, yr, lc], [c, yr, lc + 1.8], [a, yr, la + 1.8]], [[a, 2.9], [c, 2.9], [c, 5.1], [a, 5.1]], ring);
      }
    }
    if (over) push([[a, s, arch(a)], [c, s, arch(c)], [c, n, arch(c)], [a, n, arch(a)]], [[s, a], [s, c], [n, c], [n, a]], shade);
  }
  // The two walls of the opening, from the road up to the foot of the arch.
  for (const x of [w, e])
    for (let y = s; y < n; y += 10) {
      const y1 = Math.min(n, y + 10), top = arch(x);
      push([[x, y, ground(x, y) - 1.5], [x, y1, ground(x, y1) - 1.5], [x, y1, top], [x, y, top]], [[y, ground(x, y) - 1.5], [y1, ground(x, y1) - 1.5], [y1, top], [y, top]], shade);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, stoneMaterial(THREE));
  m.name = "railway bridge";
  m.castShadow = m.receiveShadow = true;
  return label(m, BRIDGE_LABEL);
}

/** Triangles gathered with colours, then made into one mesh. */
function builder(THREE) {
  const pos = [], uv = [], col = [];
  return {
    quad(pts, uvs, v) {
      for (const k of [0, 1, 2, 0, 2, 3]) {
        pos.push(pts[k][0], pts[k][2], -pts[k][1]);
        uv.push(uvs[k][0] / 16, uvs[k][1] / 8);
        col.push(...v);
      }
    },
    /** A box from a to b (feet, on the ground plan), `w` wide, between two heights at each end. */
    beam(a, b, w, lo, hi, v) {
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = (-(b[1] - a[1]) / l) * w / 2, ny = ((b[0] - a[0]) / l) * w / 2;
      const p = [[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]], h = [0, 1, 1, 0];
      const at = (k, z) => [...p[k], z[h[k]]], u = [[0, 0.3], [l, 0.3], [l, 1], [0, 1]];
      this.quad([0, 1, 2, 3].map(k => at(k, hi)), u, v);
      this.quad([3, 2, 1, 0].map(k => at(k, lo)), u, v);
      for (let k = 0; k < 4; k++) {
        const m = (k + 1) % 4, d = k % 2 ? w : l;
        this.quad([at(k, lo), at(m, lo), at(m, hi), at(k, hi)], [[0, lo[0]], [d, lo[0]], [d, hi[0]], [0, hi[0]]], v);
      }
    },
    mesh(material, name, what) {
      if (!pos.length) return null;
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, material);
      m.name = name;
      m.castShadow = m.receiveShadow = true;
      return label(m, what);
    },
  };
}

let earth = null;
function earthMaterial(THREE) {
  if (earth) return earth;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  g.fillStyle = "#e4e4e4";
  g.fillRect(0, 0, 128, 128);
  for (let k = 0; k < 3400; k++) {
    g.fillStyle = rnd() < 0.55 ? "rgba(70,70,60,.22)" : "rgba(255,255,255,.35)";
    g.fillRect(rnd() * 128, rnd() * 128, 1 + rnd() * 3, 1 + rnd() * 2);
  }
  const map = new THREE.CanvasTexture(c);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  earth = new THREE.MeshLambertMaterial({map, vertexColors: true, side: THREE.DoubleSide});
  earth.userData.shared = true;
  return earth;
}

export const CUT_LABEL = "finish of the railway cutting (its shape is measured)";
export const DECK_LABEL = "thickness, walls and railings of the bridge (its outline and level are records)";
const GRAVEL = [0.42, 0.4, 0.37], GRASS = [[0.25, 0.33, 0.13], [0.22, 0.3, 0.11], [0.28, 0.35, 0.15]], WALL = [0.9, 0.89, 0.86];

/** The points across a cutting at one measured row: [x, y, height, feet to the left of its line]. */
function profile(cut, [x, y, nx, ny, , l, rr, z], section, ground) {
  const pts = [];
  section.forEach((o, k) => {
    if (o <= -rr || o >= l) return;
    pts.push([x + nx * o, y + ny * o, z[k], o]);
  });
  // The top of the side meets the lawn, or stays hidden under a street that crosses here.
  const rim = o => {
    const px = x + nx * o, py = y + ny * o;
    return [px, py, ground(px, py) + (deckAt([cut], px, py) ? -0.6 : 0.32), o];
  };
  return [rim(-rr), ...pts, rim(l)];
}
/** The points of both ends of the piece of a cutting before row k, as many at one as at the other. */
export function pieceOf(cut, k, section, ground) {
  const p = profile(cut, cut.rows[k - 1], section, ground), q = profile(cut, cut.rows[k], section, ground);
  // The two sections may differ in width: the shorter one repeats its rim, so no gap opens.
  const lo = Math.min(p[1][3], q[1][3]), hi = Math.max(p[p.length - 2][3], q[q.length - 2][3]);
  const pad = r => {
    const left = [], right = [];
    for (let o = lo; o < r[1][3]; o += 5) left.push(r[0]);
    for (let o = r[r.length - 2][3]; o < hi; o += 5) right.push(r[r.length - 1]);
    return [r[0], ...left, ...r.slice(1, -1), ...right, r[r.length - 1]];
  };
  return [pad(p), pad(q)];
}

/** The part of a cutting inside tile (i, j): gravel by the track, grass on the slopes, stone where the side is steep. */
export function cutMeshes(THREE, cut, section, i, j, ground) {
  const soft = builder(THREE), hard = builder(THREE), out = [];
  for (let k = 1; k < cut.rows.length; k++) {
    const a = cut.rows[k - 1], b = cut.rows[k], mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    if (Math.floor(mx / TILE_FT) !== i || Math.floor(my / TILE_FT) !== j) continue;
    const [p, q] = pieceOf(cut, k, section, ground);
    for (let m = 1; m < p.length; m++) {
      const [c, d, e, f] = [p[m - 1], p[m], q[m], q[m - 1]], run = Math.max(1, Math.abs(d[3] - c[3]), Math.abs(e[3] - f[3]));
      let steep = Math.max(Math.abs(d[2] - c[2]), Math.abs(e[2] - f[2])) / run;
      const step = Math.hypot(b[0] - a[0], b[1] - a[1]), along = k * step, g = [e[0] - c[0], e[1] - c[1], e[2] - c[2]], h = [f[0] - d[0], f[1] - d[1], f[2] - d[2]];
      const nx = g[1] * h[2] - g[2] * h[1], ny = g[2] * h[0] - g[0] * h[2], nz = Math.abs(g[0] * h[1] - g[1] * h[0]);
      // Where the cutting changes width, a side can rise along the track instead of across it.
      if (c === d || e === f) steep = Math.max(steep, Math.hypot(nx, ny) / Math.max(nz, 1e-6));
      // The courses of stone run along the face, whichever way it looks.
      const facing = Math.abs(nx * a[2] + ny * a[3]) < 0.7 * Math.hypot(nx, ny), u = (x, o) => (facing ? o : x);
      if (steep > 1.25 && cut.over.length) hard.quad([c, d, e, f], [[u(along - step, c[3]), c[2]], [u(along - step, d[3]), d[2]], [u(along, e[3]), e[2]], [u(along, f[3]), f[2]]], WALL);
      else soft.quad([c, d, e, f], [[along - step, c[3]], [along - step, d[3]], [along, e[3]], [along, f[3]]],
        Math.max(Math.abs(c[3]), Math.abs(d[3])) <= 15 ? GRAVEL : GRASS[(k * 7 + m * 3) % 3]);
    }
  }
  // The drawn ground bends between two sections, so a narrow skirt runs out under it from each edge and hides the seam.
  for (let k = 1; k < cut.rows.length; k++) {
    const a = cut.rows[k - 1], b = cut.rows[k];
    if (Math.floor((a[0] + b[0]) / 2 / TILE_FT) !== i || Math.floor((a[1] + b[1]) / 2 / TILE_FT) !== j) continue;
    for (const side of [1, -1]) {
      const at = ([x, y, nx, ny, , l, r], out, drop) => {
        const o = side > 0 ? l + out : -r - out, px = x + nx * o, py = y + ny * o;
        return [px, py, ground(px, py) + (deckAt([cut], px, py) ? -0.9 : drop), o];
      };
      const q = [at(a, 0, 0.32), at(a, 3, -0.5), at(b, 3, -0.5), at(b, 0, 0.32)];
      soft.quad(side > 0 ? q : q.reverse(), q.map(v => [v[0], v[1]]), GRASS[0]);
    }
  }
  // An end is closed up to the ground beyond it, so no sky shows between the two. Most ends carry on into the next piece.
  const ends = cut.ends || [0, 0];
  for (const r of [cut.rows[0], cut.rows[cut.rows.length - 1]].filter((_, k) => ends[k])) {
    if (Math.floor(r[0] / TILE_FT) !== i || Math.floor(r[1] / TILE_FT) !== j) continue;
    const p = profile(cut, r, section, ground), up = ([x, y, z, o]) => [x, y, Math.max(z, ground(x, y) + 0.32), o];
    for (let m = 1; m < p.length; m++) {
      const c = p[m - 1], d = p[m], e = up(d), f = up(c);
      if (e[2] > d[2] || f[2] > c[2]) soft.quad([c, d, e, f], [c, d, e, f].map(q => [q[3], q[2]]), GRASS[0]);
    }
  }
  out.push(soft.mesh(earthMaterial(THREE), "railway cutting", CUT_LABEL), hard.mesh(stoneMaterial(THREE), "walls of the railway cutting", CUT_LABEL));
  return out.filter(Boolean);
}

/** One bridge over a cutting: a slab under the street, a wall or a railing on each side. The street itself is drawn with the others. */
export function deckMesh(THREE, deck, ground) {
  const b = builder(THREE), [[a0, a1], [c0, c1]] = deck.sides, OUT = 14, thick = deck.foot ? 1.5 : 3.4, tint = deck.foot ? [0.52, 0.4, 0.28] : [0.93, 0.92, 0.89];
  const stretch = (p, q) => {
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]), ux = (q[0] - p[0]) / l, uy = (q[1] - p[1]) / l;
    return t => [p[0] + ux * (t * (l + 2 * OUT) - OUT), p[1] + uy * (t * (l + 2 * OUT) - OUT)];
  };
  const A = stretch(a0, a1), C = stretch(c0, c1), N = deck.foot ? 10 : 24, M = deck.foot ? 1 : 12;
  const at = (t, w) => {
    const p = A(t), q = C(t);
    return [p[0] + (q[0] - p[0]) * w, p[1] + (q[1] - p[1]) * w];
  };
  const top = p => ground(p[0], p[1]) + (deck.foot ? 0.42 : -0.5); // the road and its sidewalks are drawn over a road deck
  for (let k = 0; k < N; k++)
    for (let m = 0; m < M; m++) {
      const ps = [at(k / N, m / M), at((k + 1) / N, m / M), at((k + 1) / N, (m + 1) / M), at(k / N, (m + 1) / M)], uv = ps.map(p => [p[0], 0.3 + (p[1] % 0.6)]);
      b.quad(ps.map(p => [...p, top(p)]), uv, tint);
      b.quad(ps.map(p => [...p, top(p) - thick]).reverse(), uv, tint.map(v => v * 0.6));
    }
  for (const side of [A, C])
    for (let k = 0; k < N; k++) {
      const p = side(k / N), q = side((k + 1) / N), zp = top(p), zq = top(q);
      if (deck.foot) {
        b.beam(p, q, 0.6, [zp - thick, zq - thick], [zp + 0.1, zq + 0.1], tint);
        for (const h of [1.2, 2.5, 3.8]) b.beam(p, q, 0.25, [zp + h, zq + h], [zp + h + 0.3, zq + h + 0.3], tint);
        b.beam(p, [p[0] + 0.35, p[1]], 0.35, [zp, zp], [zp + 4.2, zp + 4.2], tint);
      } else {
        b.beam(p, q, 1.1, [zp - thick, zq - thick], [zp + 2.9, zq + 2.9], tint);
        b.beam(p, q, 1.6, [zp + 2.9, zq + 2.9], [zp + 3.4, zq + 3.4], [1.05, 1.04, 1]);
      }
    }
  return b.mesh(deck.foot ? earthMaterial(THREE) : stoneMaterial(THREE), deck.name, DECK_LABEL);
}

export const LEVEL_LABEL = "road panels, signs, lights and arms of the level crossing (its place and half barriers are records)";

/** A level crossing: panels between the rails, and on each approach a post with a crossed sign, two red lights and an arm. */
export function levelCrossing(THREE, c, dir, ground, tracks = [0]) {
  const group = new THREE.Group(), b = builder(THREE), [x, y] = c.at, [ux, uy] = dir, vx = -uy, vy = ux; // u along the track, v along the street
  const at = (s, t) => [x + ux * s + vx * t, y + uy * s + vy * t];
  for (const [t, w] of tracks.flatMap(o => [[o, 4.1], [o + 3.8, 2.6], [o - 3.8, 2.6]]))
    for (let s = -c.half + 3; s < c.half - 3; s += 8) {
      const p = at(s, t), q = at(Math.min(c.half - 3, s + 7.9), t);
      b.beam(p, q, w, [ground(...p) - 0.2, ground(...q) - 0.2], [ground(...p) + 0.09, ground(...q) + 0.09], [0.36, 0.36, 0.37]);
    }
  const white = [1.6, 1.6, 1.58], red = [1.3, 0.12, 0.1], grey = [0.62, 0.63, 0.65];
  for (const end of [-1, 1]) {
    // On the right of the street for a driver who comes up to the track, clear of the sidewalk.
    const p = at(end * (c.road / 2 + 2.5), end * -c.stop), z = ground(...p), sx = ux * -end, sy = uy * -end; // s: from the post over the lane
    b.beam([p[0] - 0.25, p[1]], [p[0] + 0.25, p[1]], 0.5, [z, z], [z + 13, z + 13], grey);
    const face = [p[0] + vx * -end * 0.4, p[1] + vy * -end * 0.4];
    for (const lean of [-1, 1]) {
      const q = [[-2.2, -lean * 1.5], [2.2, lean * 1.5]].map(([s, h]) => [face[0] + ux * s, face[1] + uy * s, z + 11.4 + h]);
      b.quad([[q[0][0], q[0][1], q[0][2] - 0.4], [q[1][0], q[1][1], q[1][2] - 0.4], [q[1][0], q[1][1], q[1][2] + 0.4], [q[0][0], q[0][1], q[0][2] + 0.4]], [[0, 0], [1, 0], [1, 1], [0, 1]], white);
    }
    b.beam([face[0] - ux * 1.9, face[1] - uy * 1.9], [face[0] + ux * 1.9, face[1] + uy * 1.9], 0.25, [z + 8, z + 8], [z + 8.3, z + 8.3], grey);
    for (const s of [-1.5, 1.5]) {
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.45, 10, 8), new THREE.MeshBasicMaterial({color: 0x3a0e0b}));
      lamp.position.set(face[0] + ux * s, z + 8.15, -(face[1] + uy * s));
      lamp.userData.lamp = Math.sign(s); // trains.mjs lights them
      group.add(lamp);
    }
    // The arm stands up until a train comes: trains.mjs turns it.
    const arm = builder(THREE), reach = c.road / 2 + 1;
    for (let k = 0; k * 2.5 < reach; k++) arm.beam([k * 2.5, 0], [Math.min(reach, k * 2.5 + 2.5), 0], 0.3, [-0.2, -0.2], [0.2, 0.2], k % 2 ? red : white);
    const m = arm.mesh(earthMaterial(THREE), "crossing arm", LEVEL_LABEL), hinge = new THREE.Group();
    hinge.position.set(p[0], z + 3.5, -p[1]);
    hinge.rotation.y = Math.atan2(sy, sx);
    hinge.add(m);
    m.rotation.z = 1.45;
    group.add(hinge);
  }
  group.add(b.mesh(earthMaterial(THREE), "level crossing", LEVEL_LABEL));
  label(group, LEVEL_LABEL);
  group.name = "level crossing";
  return group;
}
