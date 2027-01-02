// What the town's bridges and its railway are to something that flies (air.mjs): the top of each bridge, what is solid under it and along
// its edge, and the ground where the railway's banks and cuttings are drawn in place of it. It says where things are and draws nothing:
// deck.mjs draws the two bridges over Route 2, and bridge.mjs the railway's own.
//
// Interface: createSpans(ctx) -> {ground(x, y), at(x, y, out)}
//   ground(x, y)   the height of the ground as it is drawn: of the bank or the cutting, where the railway has one
//   at(x, y, out)  every bridge over a point, or within `out` ft of it: {z, on, open, posts, rails, rail}. z is its top, `on` whether the point itself
//                  is on it, `open` whether there is air below. posts and rails are [[foot, head]], solid between those heights. `rail` is a bridge for trains.
import {STONE, UNDER, archRise, bridgeAt, lineHeight, pieceOf} from "./bridge.mjs";

const SQUARE = 20;           // ft
const DEEP = 3.8, BEAM = 2.8, POST = 2.2, RAIL = 3.5; // ft, as deck.mjs draws the bridges over Route 2
const OUT = 14, WALL = 2.9, FOOT_RAIL = 4.5; // ft, as deckMesh in bridge.mjs draws a bridge over a cutting: how far past its outline it runs, and how high its sides stand
const LOW = 6;               // ft from the top of a bridge down to where its side ends, and the least depth that one can pass through
const HEAD = 2;              // ft kept below an arch
const mix = (a, b, t) => a + (b - a) * t;

/** The height of a triangle over a point, or null beside it. */
export function onFace([a, b, c], x, y) {
  const all = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
  const u = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / all, v = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / all;
  return all && u > -1e-6 && v > -1e-6 && u + v < 1 + 1e-6 ? u * a[2] + v * b[2] + (1 - u - v) * c[2] : null;
}

export function createSpans(ctx) {
  const {data} = ctx, land = (x, y) => data.terrain.surface(x, y);
  // The strip that the railway takes out of the ground, in the triangles that bridge.mjs draws there, by squares.
  let squares = null, of = null;
  function faces(x, y) {
    if (of !== data.cuts) {
      of = data.cuts;
      squares = new Map();
      for (const cut of data.cuts) for (let k = 1; k < cut.rows.length; k++) {
        const [p, q] = pieceOf(cut, k, data.section, land);
        for (let m = 1; m < p.length; m++) for (const face of [[p[m - 1], p[m], q[m]], [p[m - 1], q[m], q[m - 1]]]) {
          const [x0, x1, y0, y1] = [0, 1].flatMap(c => [Math.min, Math.max].map(f => Math.floor(f(...face.map(v => v[c])) / SQUARE)));
          for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) {
            const key = i + "_" + j;
            squares.has(key) ? squares.get(key).push(face) : squares.set(key, [face]);
          }
        }
      }
    }
    return squares.get(Math.floor(x / SQUARE) + "_" + Math.floor(y / SQUARE)) || [];
  }
  /** The height of the railway's strip, or null beside it. */
  function strip(x, y) {
    let most = null;
    for (const f of faces(x, y)) {
      const z = onFace(f, x, y);
      if (z !== null && (most === null || z > most)) most = z;
    }
    return most;
  }
  const ground = (x, y) => strip(x, y) ?? land(x, y);

  /** One of the two bridges over Route 2. */
  function road(x, y, out) {
    const h = data.decks?.at(x, y, out);
    if (!h) return [];
    const {d, z, edge} = h, [w, e] = d.walls, posts = [];
    const open = h.at > w + out && h.at < e - out;
    if (open && d.beam) {
      const {a, b} = d.beam, dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)));
      if (Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t) < BEAM / 2 + out) posts.push([z - DEEP - BEAM - 1, z - DEEP]);
      if (d.beam.posts.some(p => Math.hypot(x - p[0], y - p[1]) < POST * Math.SQRT1_2 + out)) posts.push([-Infinity, z - DEEP]);
    }
    return [{z, on: edge >= 0, open, posts, rails: edge < 1.1 ? [[open ? z - LOW : -Infinity, z + RAIL]] : []}];
  }

  /** A bridge that carries the railway over a road: an arch in a bank with upright walls. */
  function arch(x, y, out) {
    const b = bridgeAt(data.bridges || [], x, y, out);
    if (!b) return [];
    const [w, e] = b.opening, [s, n] = b.sides, side = Math.min(y - s, n - y), bed = lineHeight(b, x) - UNDER, over = x > w + out && x < e - out; // over: over the road
    if (!over && bed < land(x, y) + 0.5) return []; // the ground covers the bank here
    const z = bed + (side < 1.7 ? STONE : 0), half = (e - w) / 2;
    // The arch is lowest at the far side of what is near.
    const u = Math.min(1, (Math.abs(x - (w + e) / 2) + Math.min(out, 1.5)) / half);
    const under = Math.max(...b.road) + archRise(b, u);
    return [{z, on: side >= 0, open: over, posts: over ? [[under - HEAD, z - LOW / 2]] : [], rails: side < 0 ? [[over ? under : -Infinity, bed + STONE]] : [], rail: true}];
  }

  /** The bridges over a cutting: as high as the ground beside it, with a wall or a railing on each side. */
  function crossing(x, y, out) {
    const found = [];
    for (const c of data.cuts) for (const {sides: [[a, b], [p, q]], foot} of c.over) {
      const off = ([ax, ay], [bx, by]) => ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / Math.hypot(bx - ax, by - ay), s = off(a, b), t = off(p, q);
      const edge = s * t < 0 ? Math.min(Math.abs(s), Math.abs(t)) : -Math.min(Math.abs(s), Math.abs(t));
      if (edge < -out) continue;
      // How far along it. The two sides of a bridge that crosses at a slant start at different places, and what lies between them in between.
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]), along = ([u, v]) => ((u - a[0]) * (b[0] - a[0]) + (v - a[1]) * (b[1] - a[1])) / l, w = s * t < 0 ? s / (s - t) : Math.abs(s) < Math.abs(t) ? 0 : 1;
      if (along([x, y]) < mix(0, along(p), w) - OUT || along([x, y]) > mix(l, along(q), w) + OUT) continue;
      const z = land(x, y) + (foot ? 0.42 : 0), open = z - ground(x, y) > LOW;
      found.push({z, on: edge >= 0, open, posts: [], rails: edge < (foot ? 0.8 : 1.2) ? [[open ? z - LOW : -Infinity, z + (foot ? FOOT_RAIL : WALL)]] : []});
    }
    return found;
  }
  return {ground, at: (x, y, out = 0) => (ctx.state.mode === "geometry" ? road(x, y, out) : [...road(x, y, out), ...arch(x, y, out), ...crossing(x, y, out)])};
}
