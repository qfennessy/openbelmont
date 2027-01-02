// Trunks beside a driveway: the laser survey saw the crown of a tree and not its trunk, so a trunk is drawn under the middle of its crown.
// Where that is on a driveway, the trunk goes to the nearest free ground and the crown stays where it was seen.
//   node build/trunks.mjs        after driveways.py and front_paths.mjs; adds the east and north of the trunk to the rows of data/walk/canopy.json
import {readFileSync, readdirSync, writeFileSync} from "node:fs";
import {treeRecords} from "../belmont/walk/src/geo.mjs";
import {canopyRows, lidarDbh, polygonTest} from "../belmont/walk/src/green-plan.mjs";
import {streetSection} from "../belmont/walk/src/streets.mjs";

const FAR = 16, WALL = 1.5; // feet: the most that a trunk is moved, and what it keeps off a wall
const file = new URL("../data/walk/canopy.json", import.meta.url), read = path => JSON.parse(readFileSync(new URL("../data/" + path, import.meta.url)));
const manifest = read("walk/manifest.json"), raw = {}, canopy = JSON.parse(readFileSync(file));
for (const s of ["osm", "city"]) for (const r of manifest[s].layers) if (r.key !== "boundary") raw[s + ":" + r.key] = JSON.parse(readFileSync(new URL("../" + r.path, import.meta.url))).features;
const streets = streetSection(raw, []), drives = read("walk/driveways.json").rows.flatMap(r => [r[1], r[2]]).filter(g => g.length);
const paths = read("walk/front-paths.json").rows.map(([, ax, ay, bx, by, w]) => {
  const d = Math.hypot(bx - ax, by - ay), u = (by - ay) / d * w / 2, v = (ax - bx) / d * w / 2;
  return [ax + u, ay + v, bx + u, by + v, bx - u, by - v, ax - u, ay - v];
});
const walls = readdirSync(new URL("../data/walk/tiles", import.meta.url)).flatMap(f => Object.values(read("walk/tiles/" + f))).flatMap(t => t.b.flatMap(b => b[5].map(g => g[0])));
const onDrive = polygonTest(drives), onWall = polygonTest(walls);
const hard = polygonTest([...drives, ...paths, ...["walks", "footpaths", "courts", "sand", "pools", "water", "parking", "gravel"].flatMap(k => streets[k] || [])]);
const free = (x, y, r) => {
  const road = polygonTest(streets.fitRoads(x, y, 30));
  return (px, py) => {
    for (let k = 0; k < 8; k++) {
      const c = Math.cos(k * Math.PI / 4), s = Math.sin(k * Math.PI / 4);
      if (hard(px + c * r, py + s * r) || road(px + c * r, py + s * r) || onWall(px + c * WALL, py + s * WALL)) return false;
    }
    return !hard(px, py) && !road(px, py) && !onWall(px, py) && !near(px, py, x, y);
  };
};
const rows = canopyRows({rows: canopy.rows.map(r => r.slice(0, 6))}), stems = [...treeRecords(read("city/trees.json")), ...rows.filter(r => !r.city)].map(t => [t.x, t.y]);
const near = (x, y, x0, y0) => stems.some(([a, b]) => Math.abs(a - x) < 2.5 && Math.abs(b - y) < 2.5 && (a !== x0 || b !== y0));

const moved = [], left = [];
rows.forEach((t, i) => {
  canopy.rows[i].length = 6;
  if (t.city || !onDrive(t.x, t.y)) return;
  const ok = free(t.x, t.y, lidarDbh(t) / 24 + 0.4);
  for (let r = 0.5; r <= FAR; r += 0.5) for (let k = 0, n = Math.ceil(r * 6); k < n; k++) {
    const a = k * 2 * Math.PI / n, x = Math.round((t.x + r * Math.cos(a)) * 10) / 10, y = Math.round((t.y + r * Math.sin(a)) * 10) / 10;
    if (!ok(x, y)) continue;
    canopy.rows[i].push(Math.round(x * 10), Math.round(y * 10));
    stems.push([x, y]);
    return moved.push(r);
  }
  left.push([t.x, t.y]);
});
writeFileSync(file, JSON.stringify(canopy));
moved.sort((a, b) => a - b);
console.log(`${moved.length} trunks stand beside a driveway, the middle one ${moved[moved.length >> 1]} ft from under the middle of its crown and the farthest ${moved.at(-1)} ft; ${left.length} found no free ground`, left);
