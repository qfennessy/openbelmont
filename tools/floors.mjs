// Checks the ground floor of every building in the city against the drawn ground, without a browser:
//   node tools/floors.mjs
// A shopfront must stand on the ground in front of it, the slope must not cover a drawn window, and a street wall
// of brick or stone must not have tall blank wall under its lowest windows.
// The lowest step at every outside door must stand no more than one step over the ground.
// No wall may end over the ground.
// No garage door may cover a window or end over the ground in front of it.
// Then the two bridges over Route 2: each end against the ground over its whole width, the room below, and the ground beside Route 2.
// Then how many points on the Town's sidewalks lean from side to side. --sidewalks lists the worst of them.
import {readFileSync, readdirSync} from "node:fs";
import {terrain} from "../belmont/walk/src/geo.mjs";
import {deckIndex} from "../belmont/walk/src/deck.mjs";
import {boxOf, roofParts} from "../belmont/walk/src/meshes.mjs";
import {drawnFaces, porch, roofFaces, roofTable, spikes} from "../belmont/walk/src/roofs.mjs";
import {MENDED} from "../belmont/walk/src/mended.mjs";
import {faults} from "./mended.mjs";
import {streetSection} from "../belmont/walk/src/streets.mjs";
import {pavingTest, polygonTest} from "../belmont/walk/src/green-plan.mjs";
import {setSteps} from "../belmont/walk/src/steps.mjs";
import {reliefSteps} from "../belmont/walk/src/relief.mjs";
import * as THREE from "../viewer/node_modules/three/build/three.module.js";
import {GIVEN} from "../belmont/walk/src/given.mjs";
import {atticSpot, bays, centerFront, coveredBays, frontSegments, frontsTable, frontWall, facing, garageDoorAt, garageDoors, groundAlong, listedStyles, plan, porchLevels, porchRoof, porchSpan, shopWallsOf, streetIndex, wallRows} from "../belmont/walk/src/fronts.mjs";

const read = path => JSON.parse(readFileSync(new URL("../" + path, import.meta.url)));
const manifest = read("data/walk/manifest.json"), land = terrain(read("data/layers/terrain.json")), ground = land.surface;
const heights = new Map(read("data/walk/heights.json").rows.map(([row, ft]) => [row, {ft}]));
const levels = new Map(read("data/walk/levels.json").rows.map(([row, , parts]) => [row, {parts}]));
const roofs = new Map(readdirSync(new URL("../data/walk/roofs", import.meta.url)).flatMap(f => [...roofTable(read("data/walk/roofs/" + f))]));
const raw = {};
for (const r of manifest.osm.layers) if (r.key !== "boundary") raw["osm:" + r.key] = read(r.path).features;
for (const r of manifest.city.layers) raw["city:" + r.key] = read(r.path).features;
for (const [, g, mouth] of read("data/walk/driveways.json").rows) (raw["state:driveways"] ??= []).push({g}, ...(mouth.length ? [{g: mouth, mouth: true}] : []));
const streets = streetSection(raw, []), onDrive = polygonTest(streets.drives), index = streetIndex(streets.paths), onPaving = pavingTest(streets);
const fronts = frontsTable(read("data/walk/fronts.json"), listedStyles(read("data/walk/card-facts.json")));

const turns = new Map(read("data/walk/front-paths.json").turns); // the steps that go the other way, off another house
const SHOP = 1, WINDOW = 3.5; // feet of ground allowed over the foot of a shopfront, and over a floor with windows
const BLANK = 6; // feet of plain wall allowed between the pavement and the lowest storey of a masonry street wall
const AIR = 1; // feet that the foot of a wall may stand over the ground
const OVER = 1; // feet that the lowest outside step may stand over the ground
let porches = 0, high = 0; // porches, and those whose roof stands over the edge of the roof of the house
let flights = 0, turned = 0, hanging = 0;
const over = [];
let doors = 0, noDoor = 0, airy = 0, blinded = 0; // garage doors, those left out under a roof too low, and those over the ground or a window
/** The garage doors of a small building, against the ground half a foot in front of them and the windows of the walls beside. */
function garage(b, p) {
  if (!garageDoors(p, onDrive)) return;
  for (const w of p.walls) for (const t of w.layout?.[0] || []) if (t.kind === "G") {
    const zBody = Math.min(p.floor + p.ground + ((w.levels ?? p.levels) - 1) * p.storey, w.low ?? Infinity), d = garageDoorAt(p, w, t, zBody), ex = (w.x1 - w.x0) / w.len, ey = (w.y1 - w.y0) / w.len;
    if (!d) {
      noDoor++;
      continue;
    }
    doors++;
    let air = 0;
    for (let k = 0; k <= 20; k++) {
      const u = d.u0 + (d.u1 - d.u0) * k / 20;
      air = Math.max(air, d.foot - ground(w.x0 + ex * u + w.nx / 2, w.y0 + ey * u + w.ny / 2));
    }
    if (air > 0.25) airy++, sunk(b, "a garage door ends", air);
    // Windows on the walls in the same plane, each at its place along this one.
    const over = p.walls.some(v => {
      const off = (v.x0 - w.x0) * w.nx + (v.y0 - w.y0) * w.ny, from = (v.x0 - w.x0) * ex + (v.y0 - w.y0) * ey;
      if (v === w || v.layout || !v.body || v.nx * w.nx + v.ny * w.ny < 0.98 || off > 0.6 || off < -1.5) return false;
      const {n, slot, inset} = bays(v), covered = coveredBays(p, v, p.floor), half = Math.min(p.look.group === "one" ? 3.2 : 6.5, slot - 0.22) / 2;
      return covered.some((c, i) => {
        const u = from + inset + slot * (i + 0.5) - (v.run ? v.run[0] : 0);
        return !c && Math.min(u + half, from + v.len, d.u1 + 0.5) - Math.max(u - half, from, d.u0 - 0.5) > 0.05;
      });
    });
    const attic = w.tops && p.look.kind === "wood" && atticSpot(w, zBody);
    if (over || attic && Math.min(attic.mid + attic.half, d.u1) > Math.max(attic.mid - attic.half, d.u0) && d.top + d.trim > zBody + 1.5) blinded++, sunk(b, "a garage door covers a window,", 0.1);
  }
}
let buildings = 0, shops = 0, plain = 0, blank = 0;
const bad = new Map(), found = {};
// Roofs drawn on to the edge of the house. To try more houses: --also 4088,3269 (rows in the data).
for (const row of (process.argv[process.argv.indexOf("--also") + 1] || "").split(",")) if (process.argv.includes("--also")) MENDED[row] ??= fronts.get(+row)?.address;
const worse = []; // what such a roof makes worse
const sunk = (b, what, ft) => ft > (bad.get(b[1])?.ft || 0) && bad.set(b[1], {what, ft, at: b[5][0][0].slice(0, 2).map(v => Math.round(v / 10))});
for (const file of readdirSync(new URL("../data/walk/tiles", import.meta.url)))
  for (const tile of Object.values(read("data/walk/tiles/" + file)))
    for (const b of tile.b.flatMap(b => roofParts(b, levels))) {
      const p = plan(b, boxOf(b, heights, ground), fronts.get(b[0]), ground, index, roofs.get(b[0]));
      if (!p) continue;
      if (p.cls === "outbuilding") {
        // A plan of its own: a wall with a door is drawn by other rules than the ones below look at.
        const own = plan(b, boxOf(b, heights, ground), fronts.get(b[0]), ground, index, roofs.get(b[0]));
        own.front = frontWall(own, index);
        centerFront(own);
        own.shopWalls = shopWallsOf(own, index);
        garage(b, own);
      }
      if (p.shed) continue;
      const roof = roofs.get(b[0]);
      if (roof?.raw && !b.whole && drawnFaces(roof).thin) {
        const was = plan(b, boxOf(b, heights, ground), fronts.get(b[0]), ground, index, {...roof, drawn: {...roofFaces(roof), thin: 0}});
        for (const f of was ? faults(was, p, roofFaces(roof), drawnFaces(roof), index) : []) worse.push(`${p.info?.address || b[0]} (${b[0]}): ${f}`);
      }
      // Every wall seen in a photograph must still be found on its building.
      if (p.look.given && p.info.main) for (const k of ["walls", "shops"]) found[p.info.address + " " + k] = Math.max(found[p.info.address + " " + k] || 0, p.walls.filter(w => k === "walls" ? w.layout : w.shops).length);
      buildings++;
      p.front = frontWall(p, index);
      centerFront(p);
      p.stepsTurn = turns.get(b[0]);
      const shopWalls = p.shopWalls = shopWallsOf(p, index), steps = [], known = setSteps(p, ground, onPaving);
      for (const _ of reliefSteps(THREE, [p], {eye: [b[5][0][0][0] / 10, b[5][0][0][1] / 10], fine: 400, ground, flights: steps}));
      if (steps.length !== known.length) hanging++, sunk(b, `${steps.length} flights drawn of ${known.length},`, 9);
      for (const f of steps) {
        flights++;
        if (f.turn) turned++;
        if (f.cover > 2) over.push(`${p.info?.address}: ${f.steps} steps cover ${f.cover.toFixed(0)} square feet of a sidewalk or street`);
        if (f.up > Math.max(OVER, f.riser + 0.35)) hanging++, sunk(b, "lowest step", f.up);
      }
      const porch = porchLevels(p), front = p.walls[p.front];
      if (porch && !front.layout) {
        // The edge of the roof is looked up again here, every half foot along the porch.
        const {cu, wide} = porchSpan(p, front), tops = front.tops || [[0, front.z0], [front.len, front.z1]], top = p.floor + porchRoof(p, porch).top;
        let edge = Infinity;
        for (let u = Math.max(0, cu - wide / 2); u <= Math.min(front.len, cu + wide / 2); u += 0.5) {
          const i = Math.max(1, tops.findIndex(t => t[0] >= u)), [a, za] = tops[i - 1], [b2, zb] = tops[i];
          edge = Math.min(edge, za + (zb - za) * (u - a) / (b2 - a || 1));
        }
        porches++;
        if (top > edge + 0.2) high++, sunk(b, "roof of the porch over the edge of the roof of the house, not", top - edge);
      }
      p.walls.forEach((w, k) => {
        for (let u = 0; !w.inner && u < w.len; u += 2) {
          const ft = p.base - ground(w.x0 + (w.x1 - w.x0) * u / w.len, w.y0 + (w.y1 - w.y0) * u / w.len);
          if (ft > AIR) sunk(b, "air under a wall,", ft);
        }
        if (!w.body || w.facet || w.inner) return;
        if (shopWalls.includes(k)) {
          for (const s of frontSegments(p, w, k)) {
            if (s.shut) {
              plain++;
              continue;
            }
            shops++;
            const ft = groundAlong(ground, w, s.u0, s.u1) - s.floor;
            if (ft > SHOP) sunk(b, "shopfront", ft);
            if (-ft > BLANK) blank++, sunk(b, "shopfront over blank wall", -ft);
          }
          return;
        }
        const {n, slot, inset} = bays(w), {foot, rows} = wallRows(p, w);
        for (const {z} of rows) {
          const covered = coveredBays(p, w, z);
          for (let i = 0; i < n; i++) {
            const ft = groundAlong(ground, w, inset + slot * i, inset + slot * (i + 1)) - z;
            if (!covered[i] && ft > WINDOW) sunk(b, "window", ft);
          }
        }
        const street = facing(index, w);
        if (p.look.kind !== "wood" && (k === p.front || street && street.d < 60)) {
          const ft = foot - groundAlong(ground, w);
          if (ft > BLANK) blank++, sunk(b, "windows over blank wall,", ft);
        }
      });
    }
console.log(`${buildings} buildings, ${shops} shopfronts, ${plain} stretches of shop wall left plain on a slope`);
for (const [id, {what, ft, at}] of [...bad].sort((a, b) => b[1].ft - a[1].ft).slice(0, 20)) console.log("FAIL", id, what, ft.toFixed(1) + " ft from the ground at", at.join(","));
console.log(bad.size ? `FAIL ${bad.size} buildings` : "ok   no shopfront or drawn window is under the ground, no wall ends over it, and none stands high over blank wall on a street");
console.log(`${airy || blinded ? "FAIL" : "ok  "} of ${doors} garage doors ${airy || "none"} ends over the ground and ${blinded || "none"} covers a window; ${noDoor} more under a roof too low for one`);
console.log(`${hanging ? "FAIL" : "ok  "} ${flights} flights of outside steps reach the ground; ${turned} turn along the wall${hanging ? `; ${hanging} stop over it` : ""}`);
console.log(`${high ? "FAIL" : "ok  "} ${high || "none"} of ${porches} porches has a roof above the edge of the roof of its house`);
console.log(`     ${over.length} flights cover more than 2 square feet of a sidewalk or street`);
if (process.argv.includes("--steps")) for (const o of over) console.log("     " + o);
const lost = Object.entries(GIVEN).filter(([at, g]) => ["walls", "shops"].some(k => (g[k]?.length || 0) > (found[at + " " + k] || 0))).map(([at]) => at);
console.log(lost.length ? `FAIL a wall in given.mjs is not on its building: ${lost.join("; ")}` : `ok   every wall of the ${Object.keys(GIVEN).length} buildings drawn from photographs is found`);

// ---------- Route 2 and the two bridges over it ----------
const wrong = [], decks = deckIndex(read("data/walk/road-bridges.json"), ground), spot = p => p.slice(0, 2).map(Math.round).join(",");
decks.streets(raw["osm:streets"]);
let joint = 0, room = Infinity, bend = 0, seam = 0, flat = 0;
for (const d of decks.list) {
  if (d.ways.length < 2 || d.below.length !== 2) wrong.push(`${d.name}: ${d.ways.length} streets on top and ${d.below.length} halves of Route 2 below`);
  for (const [end, past] of [[0, -1], [d.long, 1]]) for (let j = 0; j < 5; j++) for (let s = 0; s <= 1; s += 0.1) {
    // As measured there, and as drawn there, against the ground 2 ft past the end.
    const p = decks.top(d, end, j, s), [x, y] = [0, 1].map(i => p[i] + past * 2 * d.u[i]), lift = j % 2 ? 0 : 0.39;
    const from = Math.abs(p[2] - lift - ground(x, y)), k = end ? d.z.length - 1 : 0, as = d.z[k][2 * j] + (d.z[k][2 * j + 1] - d.z[k][2 * j]) * s;
    joint = Math.max(joint, from, Math.abs(as - lift - ground(p[0], p[1])));
    if (from > 0.5) wrong.push(`${d.name}: a step of ${from.toFixed(1)} ft where it meets the ground at ${spot(p)}`);
  }
  for (const v of d.below) for (let o = -28; o <= 28; o += 4) for (let j = 0; j < 5; j++) for (const s of [0, 0.5, 1]) {
    const p = decks.top(d, v + o, j, s), ft = p[2] - 3.8 - ground(p[0], p[1]);
    room = Math.min(room, ft);
    if (ft < 13) wrong.push(`${d.name}: only ${ft.toFixed(1)} ft over Route 2 at ${spot(p)}`);
  }
}
// Route 2 lies flat from the middle of each half to near the edge of its pavement: no lane climbs the bank.
// Left out: the place east of town where Route 2 is itself on a bridge, which is not drawn yet.
const aloft = raw["osm:streets"].filter(f => f.tags.highway === "motorway" && f.tags.bridge).map(f => [0, 1].map(k => f.g.flat()[k + 2] / 10));
for (const f of raw["osm:streets"]) if (f.tags.highway === "motorway") for (const l of typeof f.g[0] === "number" ? [f.g] : f.g) for (let i = 2; i < l.length; i += 2) {
  const [ax, ay, bx, by] = l.slice(i - 2, i + 2).map(v => v / 10), n = Math.hypot(bx - ax, by - ay), u = (bx - ax) / n, v = (by - ay) / n, out = (Number(f.tags.pavement_ft) || 40) / 2 - 1;
  for (let s = 5; s < n; s += 10) {
    const x = ax + u * s, y = ay + v * s, at = o => ground(x - v * o, y + u * o);
    if (x < land.bounds.west + 60 || x > land.bounds.east - 60 || y < land.bounds.south + 60 || y > land.bounds.north - 60 || aloft.some(p => Math.hypot(x - p[0], y - p[1]) < 200)) continue;
    flat++;
    for (const side of [-1, 1]) {
      const rise = Math.abs(at(side * out) - at(0)) / out;
      bend = Math.max(bend, rise);
      if (rise > 0.1) wrong.push(`Route 2 tilts ${rise.toFixed(2)} ft in 1 at ${spot([x, y])}`);
    }
  }
}
// The finer ground meets the ordinary ground with no step: what is walked on (surface) and what is seen far off (height).
for (const [r, c] of read("data/layers/terrain.json").fine.squares) {
  const x = land.west + c * land.step, y = land.north - r * land.step, e = 1e-3;
  for (let k = 0.5; k < land.step; k++) for (const [px, py, qx, qy] of [[x - e, y - k, x + e, y - k], [x + land.step - e, y - k, x + land.step + e, y - k], [x + k, y + e, x + k, y - e], [x + k, y - land.step + e, x + k, y - land.step - e]])
    for (const f of [land.surface, land.height]) {
      const ft = Math.abs(f(px, py) - f(qx, qy));
      seam = Math.max(seam, ft);
      if (ft > 0.05) wrong.push(`a step of ${ft.toFixed(2)} ft in the ground at ${spot([px, py])}`);
    }
}
// Sidewalks lie nearly flat from side to side, and the grass behind them takes the climb (build/level_walks.py). One point every 2.5 ft
// on the Town's sidewalks, and the lean there square to the nearest street. A few real ramps and steep corners lean.
const LEAN = 1 / 12, STEEP = 1 / 3, MOST = 0.015, STEEPEST = 300; // ft in 1, the share of points that may lean more than LEAN, and how many points more than STEEP
let paved = 0, leans = 0;
const tipped = [], streetsNear = new Map(), CELL = 60;
const key = (x, y) => Math.floor(x / CELL) * 1e5 + Math.floor(y / CELL);
for (const f of raw["osm:streets"]) {
  const t = f.tags;
  if (/^(footway|path|steps|cycleway|pedestrian|corridor|proposed|construction|service|track)$/.test(t.highway) || (t.tunnel || "no") !== "no" || (t.bridge || "no") !== "no") continue;
  for (const l of typeof f.g[0] === "number" ? [f.g] : f.g) for (let i = 2; i < l.length; i += 2) {
    const [ax, ay, bx, by] = l.slice(i - 2, i + 2).map(v => v / 10), n = Math.hypot(bx - ax, by - ay);
    for (let s = Math.min(2, n / 2); s < n; s += 4) {
      const p = [ax + (bx - ax) * s / n, ay + (by - ay) * s / n, (ay - by) / n, (bx - ax) / n, t.name || "a street with no name"], k = key(p[0], p[1]);
      streetsNear.has(k) ? streetsNear.get(k).push(p) : streetsNear.set(k, [p]);
    }
  }
}
for (const f of read("data/city/sidewalks.json").features) {
  const rings = (typeof f.g[0] === "number" ? [f.g] : f.g).map(r => r.map(v => v / 10)), xs = rings[0].filter((v, k) => k % 2 === 0), ys = rings[0].filter((v, k) => k % 2);
  for (let y = Math.ceil(Math.min(...ys) / 2.5) * 2.5; y < Math.max(...ys); y += 2.5) {
    const cross = []; // where the outline crosses this line, from west to east: inside is between the first and the second, and so on
    for (const r of rings) for (let k = 0, n = r.length; k < n; k += 2) {
      const ax = r[k], ay = r[k + 1], bx = r[(k + 2) % n], by = r[(k + 3) % n];
      if (ay > y !== by > y) cross.push(ax + (bx - ax) * (y - ay) / (by - ay));
    }
    cross.sort((a, b) => a - b);
    for (let k = 0; k + 1 < cross.length; k += 2) for (let x = Math.ceil(cross[k] / 2.5) * 2.5; x < cross[k + 1]; x += 2.5) {
      let near = null, far = CELL;
      for (const dx of [-CELL, 0, CELL]) for (const dy of [-CELL, 0, CELL]) for (const p of streetsNear.get(key(x + dx, y + dy)) || []) {
        const d = Math.hypot(p[0] - x, p[1] - y);
        if (d < far) [near, far] = [p, d];
      }
      if (!near) continue;
      const [, , u, v, name] = near, lean = Math.abs(ground(x + u * 0.05, y + v * 0.05) - ground(x - u * 0.05, y - v * 0.05)) / 0.1;
      paved++;
      if (lean > LEAN) leans++;
      if (lean > STEEP) tipped.push({lean, name, at: [x, y]});
    }
  }
}
tipped.sort((a, b) => b.lean - a.lean);
const tips = leans > paved * MOST || tipped.length > STEEPEST;
console.log(`${tips ? "FAIL" : "ok  "} ${leans} of ${paved} points on sidewalks (${(leans / paved * 100).toFixed(2)}%) lean more than 1 ft in 12 from side to side, and ${tipped.length} more than 1 in 3`);
if (process.argv.includes("--sidewalks")) for (const t of tipped.slice(0, 40)) console.log(`     ${t.lean.toFixed(2)} ft in 1, ${t.name}, ${spot(t.at)}`);
// A thin low strip of roof that slopes along a taller wall right behind it: its edge would cross that wall at a slant.
function strips({v, faces, sides}) {
  let n = 0;
  for (const f of faces) for (const [e, p] of f.ring.entries()) {
    const q = f.ring[(e + 1) % f.ring.length], len = Math.hypot(v[q][0] - v[p][0], v[q][1] - v[p][1]), ex = (v[q][0] - v[p][0]) / len, ey = (v[q][1] - v[p][1]) / len;
    if (sides.has(q + "," + p) || len < 2 || Math.abs(f.a * ex + f.b * ey) < 0.2) continue;
    const at = i => [(v[i][0] - v[p][0]) * ex + (v[i][1] - v[p][1]) * ey, -(v[i][0] - v[p][0]) * ey + (v[i][1] - v[p][1]) * ex];
    for (const [k, i] of f.ring.entries()) {
      const j = f.ring[(k + 1) % f.ring.length], s = sides.get(j + "," + i), [u0, d0] = at(i), [u1, d1] = at(j);
      if (!s || Math.min(u0, len) - Math.max(u1, 0) < 1.5 || Math.min(d0, d1) < 0 || Math.max(d0, d1) > 6.5) continue;
      const gap = [s.z1 - f.z(...v[i]), s.z0 - f.z(...v[j])];
      if (Math.min(...gap) >= 3 && !porch({v, sides}, f, at, i, j)) n++;
    }
  }
  return n;
}
const shapes = [...roofs.values()].filter(r => r.raw), crossed = shapes.filter(r => strips(roofFaces(r))).length, still = shapes.filter(r => strips(drawnFaces(r))).length;
const changed = [...roofs].filter(([, r]) => r.raw && drawnFaces(r).thin).map(([row]) => row);
for (const [row, address] of Object.entries(MENDED)) {
  if (fronts.get(+row)?.address !== address) worse.push(`${address}: row ${row} is now ${fronts.get(+row)?.address || "another building"}, so mended.mjs needs new numbers`);
  else if (!changed.includes(+row)) worse.push(`${address} (${row}): on the list in mended.mjs, but its roof does not change`);
}
for (const r of roofs.values()) if (r.raw && drawnFaces(r).thin) for (const s of spikes(drawnFaces(r), roofFaces(r))) worse.push(`${MENDED[r.raw[0]]} (${r.raw[0]}): a ${s.kind}`);
console.log(`     a low strip of roof crosses a taller wall on ${still} houses, of ${crossed} in the survey; those stay as measured`);
for (const w of wrong.slice(0, 20)) console.log("FAIL " + w);
console.log(wrong.length ? `FAIL ${wrong.length} places on or beside Route 2` : `ok   both bridges over Route 2 meet the ground within ${joint.toFixed(1)} ft, with ${room.toFixed(1)} ft of room below; Route 2 tilts at most ${bend.toFixed(2)} ft in 1 at ${flat} places; no step in the ground beside it`);
for (const w of worse.slice(0, 20)) console.log("FAIL " + w);
console.log(worse.length ? `FAIL ${worse.length} faults on roofs drawn on to their edge` : `ok   ${changed.length} roofs are drawn on to their edge, with no new tower, loose flap, lost or crossed window, or moved door, porch or shopfront`);
process.exit(bad.size || worse.length || lost.length || wrong.length || tips ? 1 : 0);
