// What a roof drawn on to the edge of its house (belmont/walk/src/mended.mjs) makes worse, for tools/floors.mjs.
// Each check is for a fault found by eye on the first try: a tower, a flap of roof in the air, windows gone, a roof edge
// over a window, and a door, porch or shopfront that moved.
import {eaves} from "../belmont/walk/src/roofs.mjs";
import {atticSpot, bays, centerFront, coveredBays, doorBay, frontSegments, frontWall, levelZ, porchLevels, shopWallsOf, storeyH} from "../belmont/walk/src/fronts.mjs";

const TOWER = 3;        // feet that the roof line may rise over its highest point as measured
const FLAP = [1.5, 3];  // feet: a new step this high in the roof line is too low for a wall, and looks like a loose flap
const BAY = 12;         // feet from a small window that is gone to the new one that takes its place
const LOST = 3;         // full windows gone from a wall

/** The windows of a house: the middle of each, which way it looks, its foot and head, and half its width. */
function windows(p) {
  const out = [], put = (w, u, z0, z1, half, kind) => out.push({x: w.x0 + (w.x1 - w.x0) * u / w.len, y: w.y0 + (w.y1 - w.y0) * u / w.len, nx: w.nx, ny: w.ny, z0, z1, half, kind});
  for (const w of p.walls) {
    if (!w.body || w.facet || w.inner) continue;
    const {n, slot, inset} = bays(w), body = Math.min(p.floor + levelZ(p, w.levels ?? p.levels), w.low ?? Infinity);
    for (let l = 0; l < (w.levels ?? p.levels); l++) {
      const z = p.floor + levelZ(p, l), h = Math.min(storeyH(p, l), body - z), covered = coveredBays(p, w, z);
      if (h >= 5) for (let i = 0; i < n; i++) if (!covered[i]) put(w, inset + slot * (i + 0.5), z + 2.5, z + Math.min(7, h - 0.6), 2.6, "wall");
    }
    const a = w.tops && (p.look.kind === "wood" || p.cls === "house") && atticSpot(w, body);
    if (a) for (let i = 0; i < a.count; i++) put(w, a.mid - a.half + 4.2 * (i + 0.5), a.z - 6, a.z - 1, 1.2, "attic");
  }
  for (const w of p.steps) if (w.dormer) for (let i = 0, n = Math.max(1, Math.round(w.len / 5)); i < n; i++) put(w, w.len * (0.12 + 0.76 * (i + 0.5) / n), w.dormer[0] + 1, w.dormer[1] - 1, 1.2, "dormer");
  return out;
}

/** Whether the edge of the roof, a board half a foot high, passes in front of a window. */
const crossed = (o, edge) => edge.some(([a, b]) => {
  for (let t = 0; t <= 1; t += 0.02) {
    const [x, y, z] = [0, 1, 2].map(k => a[k] + (b[k] - a[k]) * t), out = (x - o.x) * o.nx + (y - o.y) * o.ny;
    if (out > -0.1 && out < 4 && Math.abs((y - o.y) * o.nx - (x - o.x) * o.ny) < o.half && z - 0.5 < o.z1 - 0.3 && z > o.z0 + 0.3) return true;
  }
  return false;
});

/** The roof line at each corner of the outline: its height on both sides. */
const corners = ({outer, v}) => [...outer.values()].filter(e => outer.has(e.next)).map(e => ({x: v[e.next][0], y: v[e.next][1], a: e.z1, b: outer.get(e.next).z0}));

/** The height of a roof over a point, or null outside it. */
function over({faces}, x, y) {
  let z = null;
  for (const f of faces) {
    let inside = false;
    f.pts.forEach((a, i) => {
      const b = f.pts[(i + 1) % f.pts.length];
      if (a[1] > y !== b[1] > y && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    });
    if (inside) z = Math.max(z ?? -Infinity, f.z(x, y));
  }
  return z;
}

/** Where the front door is, the storeys of porch and the shopfronts, as one text for each. */
function entrance(p, index) {
  p.front = frontWall(p, index);
  centerFront(p);
  const w = p.walls[p.front], shops = shopWallsOf(p, index).map(k => [p.walls[k], frontSegments(p, p.walls[k], k)]);
  if (shops.length) return shops.map(([w, list]) => [w.x0, w.y0, ...list.flatMap(s => [s.u0, s.u1, s.floor, s.seed])].map(Math.round).join(",")).join(";");
  if (!w) return null;
  const {n, slot, inset} = bays(w), u = n ? (inset + slot * (doorBay(p, w) + 0.5)) / w.len : 0.5;
  return [w.x0 + (w.x1 - w.x0) * u, w.y0 + (w.y1 - w.y0) * u, porchLevels(p)];
}

/** The faults of a changed roof. was, now: the two plans, and measured, drawn: the two roofs. */
export function faults(was, now, measured, drawn, index) {
  const out = [], top = s => Math.max(...corners(s).flatMap(c => [c.a, c.b])), a = entrance(was, index), b = entrance(now, index);
  if (top(drawn) > top(measured) + TOWER) out.push("a new tower");
  const before = corners(measured);
  let flap = corners(drawn).some(c => {
    const o = before.find(o => Math.hypot(o.x - c.x, o.y - c.y) < 0.3), step = Math.abs(c.a - c.b);
    return step > FLAP[0] + (o ? Math.abs(o.a - o.b) : 0) && step < FLAP[1];
  });
  const [xs, ys] = [0, 1].map(k => measured.v.map(p => p[k]));
  for (let x = Math.min(...xs) + 0.25; !flap && x < Math.max(...xs); x += 0.5) for (let y = Math.min(...ys) + 0.25; y < Math.max(...ys); y += 0.5) {
    const z0 = over(measured, x, y), z1 = over(drawn, x, y);
    if (z0 !== null && z1 !== null && z1 < z0 - 0.5) flap = true;
  }
  if (flap) out.push("a flap of roof in the air");
  const old = windows(was), fresh = windows(now), near = (o, list, ft) => list.some(q => q.kind === o.kind && Math.hypot(q.x - o.x, q.y - o.y) < ft && Math.abs(q.z0 - o.z0) < 5);
  // A dormer that still stands must keep its windows.
  const blind = old.filter(o => o.kind === "dormer" && !near(o, fresh, 4)).some(o => over(drawn, o.x - o.nx * 0.4, o.y - o.ny * 0.4) - over(drawn, o.x + o.nx * 0.4, o.y + o.ny * 0.4) > 1.5);
  if (blind || old.filter(o => o.kind === "wall" && !near(o, fresh, 8)).length >= LOST) out.push("windows gone");
  // A small window over the low strip may go with it, when a new window takes its place: upstairs, or at most 10 ft lower on a house of one storey.
  const upstairs = o => now.levels < 2 || o.z0 > was.floor + 8, added = fresh.filter(o => upstairs(o) && !near(o, old, 4));
  if (old.some(o => o.kind === "dormer" && !fresh.some(q => q.nx * o.nx + q.ny * o.ny > 0.9 && Math.hypot(q.x - o.x, q.y - o.y) < 5 && q.z1 > o.z0 - 3) && !added.some(q => Math.hypot(q.x - o.x, q.y - o.y) < BAY && o.z0 - q.z0 < 10))) out.push("a small window upstairs gone, and blank wall left");
  // The new roof may not stop halfway along a wall with windows: its end covers the window beside it.
  const ends = w => [[w.x0, w.y0], [w.x1, w.y1]], same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.3, kept = w => now.steps.some(o => ends(o).every((e, k) => same(e, ends(w)[k])));
  const half = was.steps.some(w => w.dormer && !kept(w) && was.steps.some(o => o !== w && o.dormer && kept(o) && o.nx * w.nx + o.ny * w.ny > 0.94 && ends(o).some(e => ends(w).some(q => same(e, q)))));
  const edge = eaves(measured, 0.9).edge, edges = eaves(drawn, 0.9).edge;
  if (half || fresh.some(o => crossed(o, edges) && !old.some(q => Math.hypot(q.x - o.x, q.y - o.y) < 1 && crossed(q, edge)))) out.push("a roof edge over a window");
  if (typeof a === "string" || typeof b === "string" ? a !== b : a && (!b || Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.5 || a[2] !== b[2])) out.push("a door, porch or shopfront moved");
  return out;
}
