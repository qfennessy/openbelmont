// Outside steps: where each flight of steps of a building starts, which way it goes and where it ends. Worked out once for a plan
// (fronts.mjs), before its walls are painted, so that the painted windows far off (shell.mjs) and the steps and windows close by
// (relief.mjs) agree. All of it is illustration.
//
// Interface: setSteps(p, ground, paved) -> [flight]. It sets w.flights on every wall with a door. paved(x, y) says whether a point
// is on a sidewalk or a street. p.stepsTurn, 1 or -1, says which way the steps of a porch go, where another house stands in the other way (build/front_paths.mjs). flightAt(w, cu) finds a flight again by its door.
import {bays, doorBay, groundAlong, porchDepth, porchLevels, porchSpan, wallRows} from "./fronts.mjs";

const STRAIGHT = 10, RISER = 0.7, STEEP = 0.85; // steps: a flight with more than this turns along the wall. Feet: the most that one step rises on a bank, and where nothing else fits
const HIT = 12; // what it costs, in steps, to run into another wall of the house
const COVER = 0.5; // square feet of a sidewalk or a street that steps may cover
const PORTICO = 4.15, DOOR = 2.65; // feet: half of the landing under a roof on posts, and of any other

/** The wall and bay of a side entry on some wood houses: the longest body wall square to the front, on the bay nearest it. */
export function sideDoor(p) {
  const L = p.look, none = {side: -1, sideBay: -1};
  if (p.cls !== "house" && p.cls !== "threedecker" || L.kind !== "wood" || p.front < 0 || L.seed % 5 >= 3) return none;
  const f = p.walls[p.front];
  let side = -1;
  p.walls.forEach((w, wi) => {
    if (wi === p.front || !w.body || w.facet || w.len < 24 || bays(w).n < 3) return;
    if (Math.abs(w.nx * f.nx + w.ny * f.ny) > 0.3) return;
    if (side < 0 || w.len > p.walls[side].len) side = wi;
  });
  if (side < 0) return none;
  const w = p.walls[side], {n, slot, inset} = bays(w), fm = [(f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2];
  const along = (fm[0] - w.x0) * (w.x1 - w.x0) / w.len + (fm[1] - w.y0) * (w.y1 - w.y0) / w.len, sideBay = along > w.len / 2 ? n - 2 : 1;
  return sideBay < 0 || sideBay >= n || inset + slot * (sideBay + 0.5) < 6 ? none : {side, sideBay};
}

/** The bay with a door on a wall, or -1. */
export function doorOn(p, wi, sides = sideDoor(p)) {
  const front = p.front === wi;
  return front && /^(house|threedecker|apartment|civic|office)$/.test(p.cls) ? doorBay(p, p.walls[wi]) : wi === sides.side ? sides.sideBay : -1;
}

/** The storey that a door is in, and the height of its sill. rows: the storeys of the wall that stand on the ground (wallRows). */
export function doorLevel(p, w, door, rows, ground) {
  const {slot, inset} = bays(w), low = door < 0 ? 0 : groundAlong(ground, w, inset + slot * door, inset + slot * (door + 1));
  const row = p.look.kind === "wood" ? rows.length - 1 : Math.max(0, rows.findIndex(r => low < r.z + 2));
  return {row, sill: Math.max(rows[row].z, Math.min(rows[row].z + 2, low + 0.15))};
}

/** Every door with steps on a wall: {cu, bz, half, deep, most} and, for a porch, {porch: true, stepsAt}. */
function doors(p, w, wi, sides, ground) {
  if (w.layout) { // as in a photograph (given.mjs)
    const back = w.recess > 0;
    return (w.layout[0] || []).filter(t => t.kind === "D" || t.kind === "d").filter((t, i, all) => !back || t === all.find(q => q.kind === "D")).map(t => {
      if (back) return {cu: t.u, bz: p.floor, half: 2.3, deep: 0.2, most: 16};
      const posts = t.kind === "D" && /gable|flat|shed/.test(p.look.portico);
      return {cu: t.u, bz: p.floor, half: posts ? PORTICO : DOOR, deep: posts ? 4.4 : 3.2, most: 16, posts};
    });
  }
  const door = doorOn(p, wi, sides), front = p.front === wi, porch = front ? porchLevels(p) : 0, {slot, inset} = bays(w), {rows} = wallRows(p, w);
  if (porch) {
    const {cu, wide, side} = porchSpan(p, w);
    return [{porch: true, cu, bz: p.floor, half: wide / 2, deep: porchDepth(p), most: 8, stepsAt: side * wide / 4}];
  }
  if (door < 0 || slot - 0.22 < 3.2) return [];
  return [{cu: inset + slot * (door + 0.5), bz: doorLevel(p, w, door, rows, ground).sill, half: DOOR, deep: 3.2, most: 8}];
}

/** The best flight for a door. Each way to go (straight out, or along the wall to one side) is tried, with fewer feet of landing where a sidewalk is close. */
function flight(p, w, d, ground, paved) {
  const ex = (w.x1 - w.x0) / w.len, ey = (w.y1 - w.y0) / w.len, tread = d.porch ? 0.95 : 1;
  const at = (out, side) => [w.x0 + ex * (d.cu + side) + w.nx * out, w.y0 + ey * (d.cu + side) + w.ny * out];
  const fall = (out, side) => d.bz - ground(...at(out, side)), mid = d.porch ? d.stepsAt : 0, half = d.porch ? 2 : Math.min(d.half, DOOR);
  // Where the foot of k steps is, and the ground they stand on, as [from, to] along the wall and out from it.
  const shape = (k, turn, deep) => {
    if (!turn) return {out: deep + (k - 1) * tread, side: mid, rect: [[mid - half, mid + half], [deep, deep + (k - 1) * tread]]};
    const far = d.porch ? deep - 0.5 : deep, close = Math.max(0, far - (d.porch ? 3.6 : 3.2)), to = turn * (d.half + k - 1);
    return {out: (far + close) / 2, side: to, rect: [[Math.min(turn * d.half, to), Math.max(turn * d.half, to)], [close, far]]};
  };
  const covered = ([[a, b], [c, e]]) => {
    if (!paved || b - a < 0.1 || e - c < 0.1) return 0;
    const n = Math.ceil(b - a), m = Math.ceil(e - c);
    let hit = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) if (paved(...at(c + (e - c) * (j + 0.5) / m, a + (b - a) * (i + 0.5) / n))) hit++;
    return hit * (b - a) * (e - c) / (n * m);
  };
  const landing = deep => covered([[-d.half, d.half], [0, deep]]);
  const drop = Math.max(d.porch ? 0.6 : 0, d.porch ? fall(d.deep, 0) : fall(4, 0)), first = Math.min(d.most, Math.max(1, Math.round(drop / 0.62)));
  const made = (k, down, turn, deep, cover, cost) => ({...shape(k, turn, deep), steps: k, riser: down / k, drop: down, turn, deep, cover, cost});
  let best = null;
  if (fall(shape(first, 0, d.deep).out, mid) <= drop + 0.3) {
    const cover = covered(shape(first, 0, d.deep).rect) + landing(d.deep);
    best = made(first, drop, 0, d.deep, cover, first + (cover > COVER ? 20 + cover : 0));
    if (cover <= COVER) return best;
  }
  const depths = d.posts || d.deep < 3 ? [d.deep] : d.porch ? [d.deep, 4.5, 3.8] : [d.deep, 2.4];
  // Steps leave a porch at the end with the door. The far end is tried only where no way at the door's end keeps clear.
  const door = d.porch ? p.stepsTurn || Math.sign(d.stepsAt) : 0, good = () => best && best.cover <= COVER && !(door && best.hit);
  for (const turns of d.porch && p.stepsTurn ? [[door]] : door ? [[0, door], [-door]] : [[0, -1, 1]]) for (const rise of [RISER, STEEP]) for (const deep of depths) {
    if (good()) break;
    const under = landing(deep);
    for (const turn of turns) {
      if (turn && best?.turn === 0 && best.cover <= COVER && best.steps <= Math.max(STRAIGHT, first)) break;
      for (let k = turn ? 2 : first; k <= 48; k++) {
        const {out, side} = shape(k, turn, deep), down = Math.max(0, fall(out, side));
        if (down > k * Math.max(rise, k === first && !turn ? drop / first : 0)) continue;
        const cover = covered(shape(k, turn, deep).rect) + under;
        const way = turn ? past(p, w, d.cu, turn * d.half, side, out) : k > Math.max(STRAIGHT, first) ? 6 : 0;
        const cost = k + way + (cover > COVER ? 20 + cover : 0) + 2 * (d.deep - deep);
        if (!best || cost < best.cost - 1e-6) best = {...made(k, down, turn, deep, cover, cost), hit: way === HIT};
        break;
      }
    }
  }
  return best || made(first, drop, 0, d.deep, covered(shape(first, 0, d.deep).rect) + landing(d.deep), 0);
}

/** What is in the way of steps along a wall, `out` ft from it, from a to b ft beside the door, as a cost in steps: another wall of the house, or its corner. */
function past(p, w, cu, a, b, out) {
  const ex = (w.x1 - w.x0) / w.len, ey = (w.y1 - w.y0) / w.len, lo = Math.min(a, b), hi = Math.max(a, b);
  const at = (x, y) => [(x - w.x0) * ex + (y - w.y0) * ey - cu, (x - w.x0) * w.nx + (y - w.y0) * w.ny];
  const hit = p.walls.some(v => {
    if (v === w) return false;
    const [u0, o0] = at(v.x0, v.y0), [u1, o1] = at(v.x1, v.y1), clip = o => u0 + (u1 - u0) * (o - o0) / (o1 - o0);
    return [out - 1, out + 1].some(o => o0 > o !== o1 > o && clip(o) > lo && clip(o) < hi);
  });
  return hit ? HIT : cu + lo < -2 || cu + hi > w.len + 2 ? 4 : 0;
}

/** Note each step of a turned flight on any other wall that it runs in front of: w.passing, [ft along the wall, height]. */
function passing(p, f) {
  const [nx, ny] = f.way, [[a, b], [c, e]] = f.rect, mid = (c + e) / 2;
  for (const v of p.walls) {
    if (v.flights?.includes(f) || !v.body || v.nx * nx + v.ny * ny < 0.3) continue;
    const ex = (v.x1 - v.x0) / v.len, ey = (v.y1 - v.y0) / v.len;
    for (let j = -0.5; j <= f.steps - 2; j += 0.5) { // from the landing to the last post of the rail
      const side = f.turn > 0 ? a + j + 0.5 : b - j - 0.5, dx = f.door[0] - ny * side + nx * mid - v.x0, dy = f.door[1] + nx * side + ny * mid - v.y0;
      const u = dx * ex + dy * ey, out = dx * v.nx + dy * v.ny;
      if (u > 0 && u < v.len && out > -1.5 && out < 9) (v.passing ??= []).push([u, f.bz - Math.max(0, j) * f.riser]);
    }
  }
}

export function setSteps(p, ground, paved = null) {
  const all = [], shops = new Set(p.shopWalls || []);
  p.stepsSet = true;
  if (p.library !== undefined) return all;
  const sides = sideDoor(p);
  p.walls.forEach((w, wi) => {
    if (!w.body || w.facet || shops.has(wi)) return;
    const list = doors(p, w, wi, sides, ground);
    if (!list.length) return;
    w.flights = list.map(d => {
      const f = {...d, ...flight(p, w, d, ground, paved)}, ex = (w.x1 - w.x0) / w.len, ey = (w.y1 - w.y0) / w.len;
      const at = (out, side) => [w.x0 + ex * (d.cu + side) + w.nx * out, w.y0 + ey * (d.cu + side) + w.ny * out], [[a, b]] = f.rect;
      return Object.assign(f, {front: wi === p.front, door: at(0, 0), at: at(f.out, f.side), way: [w.nx, w.ny], along: [at(0, Math.min(-f.half, a)), at(0, Math.max(f.half, b))],
        up: f.bz - ground(...at(f.out, f.side)) - f.drop + f.riser});
    });
    all.push(...w.flights);
  });
  for (const f of all) if (f.turn) passing(p, f);
  return all;
}

/** A test for points and bushes: whether a disc of r ft at (x, y) touches the steps, the landing or the porch of one of these flights, or the ground that a person needs at the foot of them. */
export function stepsTest(flights) {
  return (x, y, r = 0) => flights.some(f => {
    const dx = x - f.door[0], dy = y - f.door[1];
    if (Math.abs(dx) > 60 || Math.abs(dy) > 60) return false;
    const [nx, ny] = f.way, out = dx * nx + dy * ny, u = dy * nx - dx * ny, [[a, b], [c, e]] = f.rect;
    return out > -r && (u > -f.half - r && u < f.half + r && out < f.deep + r || u > a - r - (f.turn < 0 ? FOOT : 0) && u < b + r + (f.turn > 0 ? FOOT : 0) && out > c - r && out < e + r + (f.turn ? 0 : FOOT));
  });
}

const GRASS = 0.35; // feet: a lawn is drawn 0.31 ft over the ground (ground.mjs)
/** The step of a flight where it meets the ground, counted from the landing (0), and the middle of that step's far edge. On a bank the lowest steps are under the grass. */
export function footOf(f, ground) {
  const [nx, ny] = f.way, tread = f.porch ? 0.95 : 1, mid = (f.rect[1][0] + f.rect[1][1]) / 2;
  const at = j => {
    const [out, side] = f.turn ? [mid, f.turn * (f.half + j)] : [f.deep + j * tread, f.side];
    return [f.door[0] - ny * side + nx * out, f.door[1] + nx * side + ny * out];
  };
  let j = f.steps - 1;
  while (j > 0 && f.bz - j * f.riser < ground(...at(j)) + GRASS) j--;
  return {step: j, at: at(j)};
}

const FOOT = 3; // feet kept free of bushes before the lowest step
export const flightAt = (w, cu) => w.flights?.find(f => Math.abs(f.cu - cu) < 0.05);

/** Whether steps, a landing or a porch stand in front of a window of a lower storey: the one between u0 and u1 ft along the wall, in the storey whose floor is at z. */
export function behindSteps(w, u0, u1, z) {
  return w.passing?.some(([u, top]) => u > u0 - 0.1 && u < u1 + 0.1 && top + RAIL_FT > z + 2.6) || (w.flights || []).some(f => {
    if (z > f.bz - 1) return false;
    if (f.porch) return true;
    const a = u0 - f.cu, b = u1 - f.cu;
    if (b > -f.half && a < f.half) return true;
    if (!f.turn) return false;
    const near = f.turn > 0 ? a : -b, far = f.turn > 0 ? b : -a; // ft from the door, along the steps
    return far > f.half && near < f.half + f.steps - 1 && f.bz - f.riser * Math.max(0, near - f.half) + RAIL_FT > z + 2.6;
  });
}
export const RAIL_FT = 2.9;
