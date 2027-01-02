// Front paths: from the foot of the front steps of a house straight out to the sidewalk, to the driveway, or to the pavement where there is no sidewalk.
//   node build/front_paths.mjs        after everything else in build/; writes data/walk/front-paths.json
// No map or picture was read for these. Each is drawn by rule from the front door, which is itself drawn, so "What is real?" and the
// card call them drawn, and Geometry leaves them out.
// A house gets no path where one would run into a building, a tree (on the Town's list, or seen by the laser survey), a parking lot, another lot or water, up a bank steeper than STEEP, or for more than FAR feet.
import {readFileSync, readdirSync, writeFileSync} from "node:fs";
import {inRings, terrain, treeRecords} from "../belmont/walk/src/geo.mjs";
import {boxOf, roofParts} from "../belmont/walk/src/meshes.mjs";
import {roofTable} from "../belmont/walk/src/roofs.mjs";
import {streetSection} from "../belmont/walk/src/streets.mjs";
import {centerFront, frontsTable, frontWall, listedStyles, plan, shopWallsOf, streetIndex} from "../belmont/walk/src/fronts.mjs";
import {canopyRows, lidarDbh, pavingTest} from "../belmont/walk/src/green-plan.mjs";
import {footOf, setSteps, stepsTest} from "../belmont/walk/src/steps.mjs";

const FAR = 70, STEEP = 0.45, CLEAR = 1.5, TRUNK = 1.2; // feet, ft in 1, and feet to keep off a wall and a trunk
const read = path => JSON.parse(readFileSync(new URL("../data/" + path, import.meta.url)));
const manifest = read("walk/manifest.json"), ground = terrain(read("layers/terrain.json")).surface, raw = {};
for (const s of ["osm", "city"]) for (const r of manifest[s].layers) if (r.key !== "boundary") raw[s + ":" + r.key] = JSON.parse(readFileSync(new URL("../" + r.path, import.meta.url))).features;
const heights = new Map(read("walk/heights.json").rows.map(([row, ft]) => [row, {ft}])), levels = new Map(read("walk/levels.json").rows.map(([row, , parts]) => [row, {parts}]));
const roofs = new Map(readdirSync(new URL("../data/walk/roofs", import.meta.url)).flatMap(f => [...roofTable(read("walk/roofs/" + f))]));
const streets = streetSection(raw, []), index = streetIndex(streets.paths), paving = pavingTest(streets), fronts = frontsTable(read("walk/fronts.json"), listedStyles(read("walk/card-facts.json")));
const tiles = readdirSync(new URL("../data/walk/tiles", import.meta.url)).flatMap(f => Object.values(read("walk/tiles/" + f)));

/** Polygons (rings in tenths of a foot) by the 100 ft squares they touch. at(x, y): the first that holds the point, in feet. */
function finder(polygons) {
  const cells = new Map(), KEY = (c, r) => c * 1e5 + r;
  for (const p of polygons) {
    let w = Infinity, e = -Infinity, s = Infinity, n = -Infinity;
    for (let k = 0; k < p.rings[0].length; k += 2) [w, e, s, n] = [Math.min(w, p.rings[0][k]), Math.max(e, p.rings[0][k]), Math.min(s, p.rings[0][k + 1]), Math.max(n, p.rings[0][k + 1])];
    for (let c = Math.floor(w / 1000); c <= Math.floor(e / 1000); c++) for (let r = Math.floor(s / 1000); r <= Math.floor(n / 1000); r++) {
      const k = KEY(c, r);
      cells.has(k) ? cells.get(k).push(p) : cells.set(k, [p]);
    }
  }
  return (x, y) => (cells.get(KEY(Math.floor(x / 100), Math.floor(y / 100))) || []).find(p => inRings(x * 10, y * 10, p.rings));
}
const rings = f => typeof f.g[0] === "number" ? [f.g] : f.g;
const layer = (name, keep = () => true) => (raw[name] || []).filter(keep).map(f => ({rings: rings(f)}));
const sidewalk = finder(layer("city:sidewalks")), street = finder(layer("city:pavement", f => f.p?.part === "road")), lots = finder(tiles.flatMap(t => t.p.flatMap(p => p[3].map(g => ({rings: g, id: p[0]})))));
const house = finder(tiles.flatMap(t => t.b.flatMap(b => b[5].map(g => ({rings: g, row: b[0]})))));
const other = finder(["city:parking", "osm:water", "city:ponds", "osm:parking"].flatMap(n => layer(n, f => typeof f.g[0] === "number" ? f.g.length > 6 : typeof f.g[0]?.[0] === "number")));
const drive = finder(read("walk/driveways.json").rows.map(r => ({rings: [r[1]]})));
const trunks = new Map();
for (const t of treeRecords(read("city/trees.json"))) {
  const k = Math.floor(t.x / 20) * 1e5 + Math.floor(t.y / 20);
  trunks.has(k) ? trunks.get(k).push(t) : trunks.set(k, [t]);
}
// A tree known only from the laser survey is drawn under the middle of its crown. A tree is a record and a path is not, so the path gives way.
// One in a driveway stands beside it instead (trunks.mjs).
for (const c of canopyRows(read("walk/canopy.json"))) if (!c.city && !drive(c.x, c.y)) {
  const k = Math.floor(c.x / 20) * 1e5 + Math.floor(c.y / 20), t = {x: c.x, y: c.y, seen: true, r: lidarDbh(c) / 24 + 0.3};
  trunks.has(k) ? trunks.get(k).push(t) : trunks.set(k, [t]);
}
const trunk = (x, y, half) => {
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const t of trunks.get((Math.floor(x / 20) + i) * 1e5 + Math.floor(y / 20) + j) || []) if (Math.hypot(t.x - x, t.y - y) < half + (t.r ?? TRUNK)) return t;
  return null;
};

const why = {}, out = [], seen = new Set(), no = k => (why[k] = (why[k] || 0) + 1, null);
function path(row, f) {
  // Steps along the wall end at one side: the path starts on the ground past the lowest one.
  // Where the lowest steps are under the grass of a bank, it starts at the last one that shows.
  const foot = footOf(f, ground).at, [nx, ny] = f.way, wide = f.turn ? 3 : 3.8, half = wide / 2, x = foot[0] - ny * f.turn * half, y = foot[1] + nx * f.turn * half, lot = lots(x, y)?.id;
  if (f.hit || house(x, y) || house(...foot)) return no("steps end at another wall");
  let last = ground(x, y);
  for (let s = 0; s <= FAR; s += 0.5) {
    const at = (o, side = 0) => [x + nx * o - ny * side, y + ny * o + nx * side], [px, py] = at(s);
    const walk = sidewalk(px, py), road = !walk && street(px, py);
    const paved = !walk && !road && drive(px, py); // the path may end at a driveway
    if (walk || road || paved) {
      if (s < 2) return no(paved ? "steps reach the driveway" : "steps reach the sidewalk");
      const ends = [...at(f.turn ? -1.5 : -0.2), ...at(s + (walk || paved ? 0.6 : 0.1))];
      return {row, to: walk ? "sidewalk" : paved ? "driveway" : "street", ft: s, line: [...ends, wide].map(v => Math.round(v * 10))};
    }
    for (const side of [-half - CLEAR, 0, half + CLEAR]) if (s > 0.5 && house(...at(s, side))) return no("a building in the way");
    if (porches(px, py, f, s ? half : 0.5)) return no("the porch or steps of another house");
    const tree = trunk(px, py, half);
    if (tree) return no(tree.seen ? "a tree seen by the laser survey" : "a tree on the Town's list");
    if (other(px, py)) return no("a parking lot or water");
    const here = lots(px, py)?.id;
    if (lot && here && here !== lot) return no("another lot");
    const z = ground(...at(s + 2));
    if (Math.abs(z - ground(px, py)) / 2 > STEEP) return no("a steep bank");
  }
  return no("too far from a street");
}
const all = [], spots = new Map(), turns = [];
const KEY = f => Math.floor(f.door[0] / 60) * 1e5 + Math.floor(f.door[1] / 60);
const put = f => {
  const k = KEY(f), spot = {row: f.row, f, on: stepsTest([f])};
  spots.has(k) ? spots.get(k).push(spot) : spots.set(k, [spot]);
};
/** The square feet of steps that stand in another house, or on its porch or steps. */
function inOther(f) {
  const [[a, b], [c, e]] = f.rect, [nx, ny] = f.way;
  let n = 0;
  for (let u = a + 0.25; u < b; u += 0.5) for (let o = c + 0.25; o < e; o += 0.5) {
    const x = f.door[0] - ny * u + nx * o, y = f.door[1] + nx * u + ny * o, other = house(x, y);
    if (other && other.row !== f.row || porches(x, y, f, 0)) n++;
  }
  return n / 4;
}
/** Whether (x, y) is within r ft of the steps, the landing or the porch of another house than that of flight f. */
const porches = (x, y, f, r) => {
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const o of spots.get((Math.floor(x / 60) + i) * 1e5 + Math.floor(y / 60) + j) || []) if (o.row !== f.row && o.on(x, y, r)) return true;
  return false;
};
function steps(part, turn) {
  const p = plan(part, boxOf(part, heights, ground), fronts.get(part[0]), ground, index, roofs.get(part[0]));
  if (!p || p.shed || p.library !== undefined || p.townHall) return [];
  p.front = frontWall(p, index);
  centerFront(p);
  p.shopWalls = shopWallsOf(p, index);
  p.stepsTurn = turn;
  return setSteps(p, ground, paving).map(f => Object.assign(f, {row: part[0], part}));
}
for (const t of tiles) for (const b of t.b) for (const part of roofParts(b, levels)) for (const f of steps(part)) {
  put(f);
  if (f.front) all.push(f);
}
// A long flight from a porch goes along the wall. Where it would run into the house next door, it goes the other way if that is free.
all.forEach((f, i) => {
  if (!f.porch || !f.turn || inOther(f) <= 1) return;
  const g = steps(f.part, -f.turn).find(g => g.front && g.porch);
  if (!g || g.turn !== -f.turn || g.hit || g.cover > f.cover + 0.5 || inOther(g) > 1) return;
  turns.push([f.row, g.turn]);
  all[i] = g;
  spots.set(KEY(f), spots.get(KEY(f)).filter(s => s.f !== f));
  put(g);
});
for (const f of all) {
  const made = path(f.row, f);
  if (made) out.push(made), seen.add(f.row);
}
out.sort((a, b) => a.row - b.row);
writeFileSync(new URL("../data/walk/front-paths.json", import.meta.url), JSON.stringify({
  note: "Drawn by rule from the front steps of each house to the sidewalk. Not a record (build/front_paths.mjs)",
  fields: ["building row, then the east and north of the steps, then of the other end, and the width, in tenths of a foot"],
  turns, rows: out.map(o => [o.row, ...o.line])}) + "\n");
console.log(`${out.length} front paths at ${seen.size} buildings; ${out.filter(o => o.to === "street").length} of them to a street with no sidewalk, ${out.filter(o => o.to === "driveway").length} to a driveway; the middle one is ${out.map(o => o.ft).sort((a, b) => a - b)[out.length >> 1]} ft long`);
console.log("no path:", why);
console.log("steps that go the other way, off another house:", turns.join(" "));
