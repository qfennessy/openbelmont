// Checks the ground floor of every building in the city against the drawn ground, without a browser:
//   node tools/floors.mjs
// A shopfront must stand on the ground in front of it, the slope must not cover a drawn window, and a street wall
// of brick or stone must not have tall blank wall under its lowest windows.
import {readFileSync, readdirSync} from "node:fs";
import {terrain} from "../belmont/walk/src/geo.mjs";
import {boxOf, roofParts} from "../belmont/walk/src/meshes.mjs";
import {roofTable} from "../belmont/walk/src/roofs.mjs";
import {streetSection} from "../belmont/walk/src/streets.mjs";
import {GIVEN} from "../belmont/walk/src/given.mjs";
import {bays, centerFront, coveredBays, frontSegments, frontsTable, frontWall, facing, groundAlong, plan, shopWallsOf, streetIndex, wallRows} from "../belmont/walk/src/fronts.mjs";

const read = path => JSON.parse(readFileSync(new URL("../" + path, import.meta.url)));
const manifest = read("data/walk/manifest.json"), ground = terrain(read("data/layers/terrain.json")).surface;
const heights = new Map(read("data/walk/heights.json").rows.map(([row, ft]) => [row, {ft}]));
const levels = new Map(read("data/walk/levels.json").rows.map(([row, , parts]) => [row, {parts}]));
const roofs = new Map(readdirSync(new URL("../data/walk/roofs", import.meta.url)).flatMap(f => [...roofTable(read("data/walk/roofs/" + f))]));
const raw = {};
for (const r of manifest.osm.layers) if (r.key !== "boundary") raw["osm:" + r.key] = read(r.path).features;
for (const r of manifest.city.layers) raw["city:" + r.key] = read(r.path).features;
const index = streetIndex(streetSection(raw, []).paths), fronts = frontsTable(read("data/walk/fronts.json"));

const SHOP = 1, WINDOW = 3.5; // feet of ground allowed over the foot of a shopfront, and over a floor with windows
const BLANK = 6; // feet of plain wall allowed between the pavement and the lowest storey of a masonry street wall
let buildings = 0, shops = 0, plain = 0, blank = 0;
const bad = new Map(), found = {};
const sunk = (b, what, ft) => ft > (bad.get(b[1])?.ft || 0) && bad.set(b[1], {what, ft, at: b[5][0][0].slice(0, 2).map(v => Math.round(v / 10))});
for (const file of readdirSync(new URL("../data/walk/tiles", import.meta.url)))
  for (const tile of Object.values(read("data/walk/tiles/" + file)))
    for (const b of tile.b.flatMap(b => roofParts(b, levels))) {
      const p = plan(b, boxOf(b, heights, ground), fronts.get(b[0]), ground, index, roofs.get(b[0]));
      if (!p || p.shed) continue;
      // Every wall seen in a photograph must still be found on its building.
      if (p.look.given && p.info.main) for (const k of ["walls", "shops"]) found[p.info.address + " " + k] = Math.max(found[p.info.address + " " + k] || 0, p.walls.filter(w => k === "walls" ? w.layout : w.shops).length);
      buildings++;
      p.front = frontWall(p, index);
      centerFront(p);
      const shopWalls = shopWallsOf(p, index);
      p.walls.forEach((w, k) => {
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
console.log(bad.size ? `FAIL ${bad.size} buildings` : "ok   no shopfront or drawn window is under the ground, and none stands high over blank wall on a street");
const lost = Object.entries(GIVEN).filter(([at, g]) => ["walls", "shops"].some(k => (g[k]?.length || 0) > (found[at + " " + k] || 0))).map(([at]) => at);
console.log(lost.length ? `FAIL a wall in given.mjs is not on its building: ${lost.join("; ")}` : `ok   every wall of the ${Object.keys(GIVEN).length} buildings drawn from photographs is found`);
process.exit(bad.size || lost.length ? 1 : 0);
