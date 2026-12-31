// The two commuter rail stations: the platforms, stairs, ramps and benches of both, and the old stone station at Belmont
// Center, 1908, drawn by hand over its measured roof and mapped outline.
//
// Recorded: where each platform, stair, ramp and bench is (OpenStreetMap, data/walk/stations.json), and the height of the
// ground at the top of a stair (USGS lidar, 2021). Estimated: a platform lies level with the rails, as a low platform does.
// The old station's walls follow the words of its National Register form of 1998: fieldstone below, stucco and timber
// above, a colonnade where the ramp climbs, three low arches, and the track side closed with concrete block. The sizes of
// the openings, and every edge, rail and tread here, are drawn. No drawing or photograph is copied.
import {TILE_FT} from "./geo.mjs";
import {railBed} from "./bridge.mjs";
import {label} from "./life-props.mjs";

export const OLD_STATION = "BLM.122";
export const STATION_LABEL = "surfaces, edge strips, treads and railings of the stations (where they are is recorded)";

const PLATFORM = 1.6; // ft over the bed: a little above the rail head, which trackMeshes puts 1.35 ft up
const AT = [632, 490]; // the track beside the old station

// ---------- the old station ----------

// Feet. u runs east along the building from its north-west corner, v north from its Common Street front.
const O = [578.4, 453.4], T = [0.9946, 0.104];
const uOf = (x, y) => (x - O[0]) * T[0] + (y - O[1]) * T[1], vOf = (x, y) => (y - O[1]) * T[0] - (x - O[0]) * T[1] + 43;
const PAINT = {stone: "#d9d2c4", ring: "#b9ad9a", stucco: "#ddd2b4", timber: "#3a2a24", column: "#4f342a", sash: "#3a2a24", dark: "#241d1a", block: "#a8a59d", granite: "#bdb8ae", wood: "#5a3a2a"};

const topOf = (tops, u) => {
  let k = 1;
  while (k < tops.length - 1 && u > tops[k][0]) k++;
  const [a, p] = tops[k - 1], [b, q] = tops[k];
  return p + (q - p) * Math.max(0, Math.min(1, (u - a) / (b - a || 1)));
};

/** Every wall of the old station. `p` is its plan (fronts.mjs), `pen` shell.mjs's. */
export function drawOldStation(p, pen) {
  const ground = p.surface, M = ground(...AT) + PLATFORM; // M: the floor at track level
  for (const w of p.walls) {
    const ex = (w.x1 - w.x0) / w.len, ey = (w.y1 - w.y0) / w.len;
    const face = w.ny < -0.7 ? "south" : w.ny > 0.7 ? "north" : w.nx < 0 ? "west" : "east";
    const tops = w.tops || [[0, w.z0], [w.len, w.z1]];
    const along = face === "south" || face === "north" ? uOf : vOf;
    const s0 = along(w.x0, w.y0), s1 = along(w.x1, w.y1), lo = Math.min(s0, s1), hi = Math.max(s0, s1);
    const local = s => (s - s0) / (s1 - s0) * w.len; // from feet along the face to feet along this wall
    const P = (u, d, z) => [w.x0 + ex * u + w.nx * d, w.y0 + ey * u + w.ny * d, z];
    const top = u => topOf(tops, u), foot = u => ground(...P(u, 0.5, 0).slice(0, 2));
    const quad = (mat, color, u0, u1, a0, a1, b0, b1, d = 0, panes = null) =>
      pen.quad(mat, color, [P(u0, d, a0), P(u1, d, a1), P(u1, d, b1), P(u0, d, b0)], Math.abs(u1 - u0), Math.max(b0 - a0, b1 - a1), panes);
    const box = (u0, u1, z0, z1, d, color, mat = "trim") => {
      quad(mat, color, u0, u1, z0, z0, z1, z1, d);
      pen.quad(mat, color, [P(u0, d, z1), P(u1, d, z1), P(u1, 0, z1), P(u0, 0, z1)], u1 - u0, d);
      for (const u of [u0, u1]) pen.quad(mat, color, [P(u, 0, z0), P(u, d, z0), P(u, d, z1), P(u, 0, z1)], d, z1 - z0);
    };

    // Where the fieldstone ends. On the two ends the stair and the ramp climb from the street to the track.
    const stone = u => {
      const s = s0 + (s1 - s0) * u / w.len;
      const z = face === "west" ? foot(u) + 3 + (M + 2 - foot(u) - 3) * Math.max(0, Math.min(1, s / 40)) : face === "south" && s > 61 ? M - 2.8 : M;
      return Math.min(top(u) - 1, Math.max(z, foot(u) + 1.5));
    };
    const cuts = [...new Set([0, w.len, ...tops.map(t => t[0]), ...Array.from({length: Math.floor(w.len / 6)}, (_, k) => (k + 1) * 6)])].filter(u => u >= 0 && u <= w.len).sort((a, b) => a - b);
    for (let k = 1; k < cuts.length; k++) {
      const a = cuts[k - 1], b = cuts[k];
      if (b - a < 0.05) continue;
      quad("stone", PAINT.stone, a, b, p.base, p.base, stone(a), stone(b));
      quad("plain", PAINT.stucco, a, b, stone(a), stone(b), top(a), top(b));
      quad("trim", PAINT.timber, a, b, stone(a) - 0.25, stone(b) - 0.25, stone(a) + 0.35, stone(b) + 0.35, 0.12);
      // The plate under the eaves, and the cut ends of the rafters where an eave runs level.
      quad("trim", PAINT.timber, a, b, top(a) - 1.2, top(b) - 1.2, top(a) - 0.65, top(b) - 0.65, 0.12);
      if (Math.abs(top(a) - top(b)) < 0.6)
        for (let u = a + 0.6; u < b - 0.4; u += 2.4) box(u, u + 0.35, top(u) - 0.65, top(u) - 0.1, 0.85, PAINT.timber);
    }

    // What stands on each face, by its middle, so a face cut in two by the roof gets each opening once.
    const here = (a, b) => (a + b) / 2 >= lo - 0.01 && (a + b) / 2 < hi - 0.01;
    const span = (a, b) => { const q = [local(a), local(b)]; return [Math.max(0.3, Math.min(...q)), Math.min(w.len - 0.3, Math.max(...q))]; };
    /** A low arch in the stone: the opening dark, and a ring of stones over it. */
    const arch = (a, b, spring, rise, door) => {
      const [u0, u1] = span(a, b), z = Math.min(foot(u0), foot(u1)), m = (u0 + u1) / 2, h = (u1 - u0) / 2, high = t => spring + rise * (1 - t * t);
      for (let k = 0; k < 10; k++) {
        const a0 = -1 + k / 5, a1 = a0 + 0.2;
        quad("trim", PAINT.dark, m + h * a0, m + h * a1, z, z, high(a0), high(a1), 0.14);
        quad("trim", PAINT.ring, m + h * a0, m + h * a1, high(a0), high(a1), high(a0) + 0.9, high(a1) + 0.9, 0.2);
      }
      if (door) box(m - 1.8, m + 1.8, z, spring - 0.4, 0.3, PAINT.wood);
    };
    /** A pair of casements with a light over each, in a frame of boards. */
    const casements = (a, b, z0, z1) => {
      const [u0, u1] = span(a, b), m = (u0 + u1) / 2, t = z1 - (z1 - z0) * 0.28;
      box(u0 - 0.35, u1 + 0.35, z0 - 0.45, z0, 0.3, PAINT.timber);
      box(u0 - 0.35, u1 + 0.35, z1, z1 + 0.35, 0.25, PAINT.timber);
      for (const [c, d] of [[u0, m], [m, u1]]) {
        quad("glass", PAINT.sash, c, d, z0, z0, t, t, 0.16, [1, 1]);
        quad("glass", PAINT.sash, c, d, t, t, z1, z1, 0.16, [1, 1]);
        for (let k = 1; k < 3; k++) box(c + (d - c) * k / 3 - 0.05, c + (d - c) * k / 3 + 0.05, z0, z1, 0.2, PAINT.sash);
        for (let k = 1; k < 5; k++) box(c, d, z0 + (t - z0) * k / 5 - 0.04, z0 + (t - z0) * k / 5 + 0.04, 0.2, PAINT.sash);
      }
      for (const u of [u0, m, u1]) box(u - 0.14, u + 0.14, z0, z1, 0.28, PAINT.sash);
      box(u0, u1, t - 0.14, t + 0.14, 0.28, PAINT.sash);
    };
    /** A column of cast stone, painted dark brown, with a molded base and cap. */
    const column = (s, z0, z1) => {
      const u = Math.max(0.55, Math.min(w.len - 0.55, local(s)));
      box(u - 0.4, u + 0.4, z0, z1, 0.55, PAINT.column);
      box(u - 0.55, u + 0.55, z0, z0 + 0.5, 0.72, PAINT.column);
      box(u - 0.55, u + 0.55, z1 - 0.5, z1, 0.72, PAINT.column);
    };
    /** One bay of the colonnade: open and dark behind it, or filled with block. */
    const bay = (a, b, z0, shut) => {
      const [u0, u1] = span(a, b), z1 = u => Math.max(z0 + 2, top(u) - 1.2);
      quad("plain", shut ? PAINT.block : PAINT.dark, u0, u1, z0, z0, z1(u0), z1(u1), 0.14);
      if (shut) for (let z = z0 + 0.7; z < Math.min(z1(u0), z1(u1)); z += 0.7) quad("trim", "#8d8a83", u0, u1, z, z, z + 0.05, z + 0.05, 0.16);
      box(u0, u1, z0 - 0.3, z0, 0.5, PAINT.granite);
      if (!shut) quad("trim", PAINT.column, u0, u1, z0 + 2.6, z0 + 2.6, z0 + 2.9, z0 + 2.9, 0.4); // the rail of the ramp
      for (const s of [a, b]) column(s, z0, z1(local(s)));
    };
    /** A board on the stucco, from (a, z0) to (b, z1). */
    const board = (a, z0, b, z1) => {
      if (!here(a, b)) return;
      const u0 = local(a), u1 = local(b), half = Math.abs(a - b) < 0.1 ? 0 : 0.3;
      if (half) pen.quad("trim", PAINT.timber, [P(u0, 0.1, z0), P(u1, 0.1, z1), P(u1, 0.1, z1 + 0.55), P(u0, 0.1, z0 + 0.55)], Math.abs(u1 - u0), 0.55);
      else box(Math.max(0, u0 - 0.25), Math.min(w.len, u0 + 0.25), z0, z1, 0.12, PAINT.timber);
    };
    const eave = s => top(Math.max(0, Math.min(w.len, local(s))));

    if (face === "south") {
      // The west half: the way into the stair, then three arches that shorten as the ramp behind them climbs.
      if (here(1.5, 10)) arch(1.5, 10, M - 3, 1.6);
      [[13, 25], [29, 41], [45, 57]].forEach(([a, b], k) => {
        if (!here(a, b)) return;
        arch(a, b, M - 3 + k * 0.3, 1.4);
        casements(a + 2, b - 2, M + 1.8, Math.min(M + 8, eave((a + b) / 2) - 1.8));
      });
      for (const s of [0.4, 11.5, 27, 43, 59, 61]) board(s, M, s, eave(s) - 1);
      for (const [a, b] of [[0, 11], [11, 27], [27, 43], [43, 61]]) board(a, M + 1.2, b, M + 1.2);
      // The east half, five bays: one arched door in the fourth, and the colonnade above, rising to the east.
      for (let k = 0; k < 5; k++) {
        const a = 62 + k * 9, b = a + 9;
        if (!here(a, b)) continue;
        bay(a, b, M - 2.4 + k * 0.5, false);
        if (k === 3) arch(a + 1.5, b - 1.5, M - 4.6, 1.2, true);
      }
    } else if (face === "north") {
      // The covered waiting platform, its bays since filled with block.
      for (let k = 0; k < 12; k++) if (here(k * 9, k * 9 + 9)) bay(k * 9, k * 9 + 9, M + 0.3, true);
    } else if (face === "east") {
      // Four bays under the gable. All but the one by the street are filled.
      for (let k = 0; k < 4; k++) if (here(k * 9.5, k * 9.5 + 9.5)) bay(k * 9.5, k * 9.5 + 9.5, M + 0.6, k > 0);
      for (const s of [9.5, 19, 28.5]) board(s, eave(s) - 1.2, s, eave(s));
    } else {
      // The stair's side: openings that climb over the stone, between columns, and boards set aslant over them.
      for (let k = 0; k < 4; k++) {
        const a = 2 + k * 10, b = a + 10, z = s => stone(Math.max(0, Math.min(w.len, local(s))));
        if (!here(a, b)) continue;
        const [u0, u1] = span(a, b), head = s => Math.min(z(s) + 4.6, eave(s) - 1.4);
        const high = [head(a), head(b)], low = [z(a) + 0.2, z(b) + 0.2], [i, j] = local(a) < local(b) ? [0, 1] : [1, 0];
        quad("plain", PAINT.dark, u0, u1, low[i], low[j], high[i], high[j], 0.14);
        for (const s of [a, b]) column(s, z(s), head(s));
        board(a, head(a), b, head(b));
        board(a, head(a) + 0.3, b, Math.max(head(b) + 0.6, eave(b) - 2));
      }
    }
  }
}

// ---------- platforms, stairs, ramps and benches ----------

/** The point of a line of [x, y] nearest to (x, y). */
export function onTrack(line, x, y) {
  let best = null;
  for (let k = 1; k < line.length; k++) {
    const [ax, ay] = line[k - 1], dx = line[k][0] - ax, dy = line[k][1] - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    const d = Math.hypot(x - ax - t * dx, y - ay - t * dy);
    if (!best || d < best.d) best = {d, x: ax + t * dx, y: ay + t * dy};
  }
  return best;
}

const middle = st => {
  const rows = st.platforms.flatMap(p => p.rows);
  return [rows.reduce((a, r) => a + r[0], 0) / rows.length, rows.reduce((a, r) => a + r[1], 0) / rows.length];
};

export function createStations(ctx) {
  const {THREE, data} = ctx;
  const material = new THREE.MeshLambertMaterial({vertexColors: true, side: THREE.DoubleSide});
  material.userData.shared = true;

  /** One station's parts. In Geometry mode only what is on record: the outlines, the run of each stair, and each bench's spot. */
  function station(st, illustrated) {
    const ground = data.terrain.surface, bed = railBed(data, ground), line = data.transit.rail.shapes[0].line;
    const level = (x, y) => { const q = onTrack(line, x, y); return bed(q.x, q.y) + PLATFORM; };
    const pos = [], col = [], c = new THREE.Color();
    const quad = (pts, color) => {
      c.set(color);
      for (const k of [0, 1, 2, 0, 2, 3]) {
        pos.push(pts[k][0], pts[k][2], -pts[k][1]);
        col.push(c.r, c.g, c.b);
      }
    };
    /** A slab from a to b ([x, y, z]), `w` wide and `thick` deep. */
    const beam = (a, b, w, thick, color) => {
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / l * w / 2, ny = (b[0] - a[0]) / l * w / 2;
      const top = [[a[0] + nx, a[1] + ny, a[2]], [b[0] + nx, b[1] + ny, b[2]], [b[0] - nx, b[1] - ny, b[2]], [a[0] - nx, a[1] - ny, a[2]]];
      const under = top.map(([x, y, z]) => [x, y, z - thick]);
      quad(top, color);
      quad(under, color);
      for (let k = 0; k < 4; k++) quad([top[k], top[(k + 1) % 4], under[(k + 1) % 4], under[k]], color);
    };
    for (const p of st.platforms) {
      const rows = p.rows.map(([ax, ay, bx, by]) => ({a: [ax, ay, level(ax, ay)], b: [bx, by, level(bx, by)]}));
      for (let k = 1; k < rows.length; k++) {
        const q = rows[k - 1], r = rows[k];
        if (!illustrated) {
          quad([q.a, r.a, r.b, q.b], "#b9b7b2");
          continue;
        }
        const inset = ({a, b}, f) => { const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, t = Math.min(1, f / d); return a.map((v, i) => v + (b[i] - v) * t); };
        quad([q.a, r.a, r.b, q.b], k % 2 ? "#b4b1a9" : "#aeaba3");
        // The warning strip along the track edge: its place is on record (tactile_paving), its color is ours.
        if (p.tactile) quad([inset(q, 0.3), inset(r, 0.3), inset(r, 2.1), inset(q, 2.1)].map(([x, y, z]) => [x, y, z + 0.04]), "#d9b53a");
        for (const side of ["a", "b"]) {
          const u = q[side], v = r[side], down = ([x, y, z]) => [x, y, Math.min(ground(x, y), z - PLATFORM) - 0.8];
          quad([u, v, down(v), down(u)], "#77746d");
        }
      }
      if (illustrated) for (const end of [rows[0], rows.at(-1)]) quad([end.a, end.b, [end.b[0], end.b[1], end.b[2] - PLATFORM - 0.8], [end.a[0], end.a[1], end.a[2] - PLATFORM - 0.8]], "#77746d");
    }
    /** A walk or a flight from a to b: flat, or a slab with treads and a rail on each side. */
    function run(a, b, steps) {
      if (!illustrated) return beam(a, b, 5, 0.05, "#b9b7b2");
      const n = steps ? Math.max(1, Math.round(Math.abs(b[2] - a[2]) / 0.6)) : 1;
      const at = t => a.map((v, i) => v + (b[i] - v) * t);
      if (steps) for (let k = 0; k < n; k++) {
        const z = Math.max(at(k / n)[2], at((k + 1) / n)[2]), tread = t => [...at(t).slice(0, 2), z];
        beam(tread(k / n), tread((k + 1) / n), 5.4, 0.7, k % 2 ? "#a9a69e" : "#b6b3ab");
      }
      else beam(a, b, 6, 0.5, "#b0ada6");
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, side = [-(b[1] - a[1]) / l * 2.9, (b[0] - a[0]) / l * 2.9];
      for (const s of [-1, 1]) {
        const move = q => [q[0] + side[0] * s, q[1] + side[1] * s, q[2]], up = (q, h) => [q[0], q[1], q[2] + h];
        beam(up(move(a), 3.2), up(move(b), 3.2), 0.25, 0.25, "#33373a");
        for (let k = 0; k <= Math.ceil(l / 6); k++) {
          const q = move(at(k / Math.ceil(l / 6)));
          beam(up([q[0] - 0.12, q[1], q[2]], 3.1), up([q[0] + 0.12, q[1], q[2]], 3.1), 0.24, 3.3, "#33373a");
        }
      }
      // A post down to the ground under the high end, so no flight hangs in the air.
      for (const q of [a, b]) {
        const g = ground(q[0], q[1]), low = Math.min(g, bed(q[0], q[1]));
        if (q[2] - low > 3) beam([q[0] - 0.3, q[1], q[2] - 0.4], [q[0] + 0.3, q[1], q[2] - 0.4], 0.6, q[2] - 0.4 - low, "#6d6a63");
      }
    }
    for (const s of st.stairs) {
      const [top, l1, l2, end] = s.at, down = level(end[0], end[1]);
      // The fall is shared between the two flights by their length.
      const first = Math.hypot(l1[0] - top[0], l1[1] - top[1]), second = Math.hypot(end[0] - l2[0], end[1] - l2[1]);
      const landing = s.top - (s.top - down) * first / (first + second);
      run([...top, s.top], [...l1, landing], true);
      run([...l1, landing], [...l2, landing], false);
      run([...l2, landing], [...end, down], true);
    }
    for (const r of st.ramps) for (let k = 1; k < r.length; k++) run(r[k - 1], r[k], false);
    for (const [x, y] of st.benches) {
      const q = onTrack(line, x, y), z = level(x, y), d = Math.hypot(x - q.x, y - q.y) || 1, nx = (x - q.x) / d, ny = (y - q.y) / d;
      const at = (s, out, h) => [x - ny * s + nx * out, y + nx * s + ny * out, z + h];
      if (!illustrated) { beam(at(-2.5, 0, 0.1), at(2.5, 0, 0.1), 1.5, 0.05, "#77746d"); continue; }
      beam(at(-2.6, 0, 1.6), at(2.6, 0, 1.6), 1.5, 0.2, "#6b4a32");
      beam(at(-2.6, 0.7, 3.1), at(2.6, 0.7, 3.1), 0.2, 1.1, "#6b4a32");
      for (const s of [-2.3, 2.3]) beam(at(s - 0.12, 0, 1.45), at(s + 0.12, 0, 1.45), 1.3, 1.45, "#2f3234");
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, material);
    m.name = "station " + st.name;
    m.receiveShadow = true;
    m.userData = {kind: "platforms", station: st.name};
    return illustrated ? label(m, STATION_LABEL) : m;
  }

  return {
    tile(t) {
      if (!data.transit.rail) return null;
      const here = (data.stationParts || []).filter(st => { const [x, y] = middle(st); return Math.floor(x / TILE_FT) === t.i && Math.floor(y / TILE_FT) === t.j; });
      if (!here.length) return null;
      const group = new THREE.Group();
      group.name = "station platforms";
      for (const st of here) group.add(station(st, ctx.state.mode === "illustrated"));
      return group;
    },
  };
}
