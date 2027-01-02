// Trunks beside a driveway or a pond: the laser survey saw the crown of a tree and not its trunk, so a trunk is drawn under the middle of its crown.
// Where that is on a driveway or in water, the trunk goes to the nearest free ground and the crown stays where it was seen. A tree with
// no free ground near it stands out in a pond, and is left out of Illustrated. A narrow tree would bend too much on the way, so where one
// stands in the mouth of a driveway at the curb, the mouth ends beside it instead.
//   node build/trunks.mjs        after shores.py, driveways.py and front_paths.mjs; adds the east and north of the trunk to the rows of data/walk/canopy.json, and cuts mouths in driveways.json
import {readFileSync, readdirSync, writeFileSync} from "node:fs";
import {treeRecords} from "../belmont/walk/src/geo.mjs";
import {canopyRows, lidarDbh, polygonTest, waterTest} from "../belmont/walk/src/green-plan.mjs";
import {streetSection} from "../belmont/walk/src/streets.mjs";

const FAR = 16, LEAN = 5, WALL = 1.5; // feet: the most that a trunk is moved, how far past the edge of its crown it may stand, and what it keeps off a wall
const ROOM = 3, CAR = 9; // feet: between a trunk and a mouth that is cut short for it, and the least that is left of the mouth
const file = new URL("../data/walk/canopy.json", import.meta.url), read = path => JSON.parse(readFileSync(new URL("../data/" + path, import.meta.url)));
const manifest = read("walk/manifest.json"), raw = {}, canopy = JSON.parse(readFileSync(file));
for (const s of ["osm", "city"]) for (const r of manifest[s].layers) if (r.key !== "boundary") raw[s + ":" + r.key] = JSON.parse(readFileSync(new URL("../" + r.path, import.meta.url))).features;
const streets = streetSection(raw, []), drives = read("walk/driveways.json").rows.flatMap(r => [r[1], r[2]]).filter(g => g.length);
const paths = read("walk/front-paths.json").rows.map(([, ax, ay, bx, by, w]) => {
  const d = Math.hypot(bx - ax, by - ay), u = (by - ay) / d * w / 2, v = (ax - bx) / d * w / 2;
  return [ax + u, ay + v, bx + u, by + v, bx - u, by - v, ax - u, ay - v];
});
const walls = readdirSync(new URL("../data/walk/tiles", import.meta.url)).flatMap(f => Object.values(read("walk/tiles/" + f))).flatMap(t => t.b.flatMap(b => b[5].map(g => g[0])));
const onDrive = polygonTest(drives), wet = waterTest(streets.water), onWall = polygonTest(walls);
const hard = polygonTest([...drives, ...paths, ...["walks", "footpaths", "courts", "sand", "pools", "parking", "gravel"].flatMap(k => streets[k] || [])]);
const free = (x, y, r) => {
  const road = polygonTest(streets.fitRoads(x, y, 30));
  return (px, py) => {
    for (let k = 0; k < 8; k++) {
      const c = Math.cos(k * Math.PI / 4), s = Math.sin(k * Math.PI / 4);
      if (hard(px + c * r, py + s * r) || wet(px + c * r, py + s * r) || road(px + c * r, py + s * r) || onWall(px + c * WALL, py + s * WALL)) return false;
    }
    return !hard(px, py) && !wet(px, py) && !road(px, py) && !onWall(px, py) && !near(px, py, x, y);
  };
};
const rows = canopyRows({rows: canopy.rows.map(r => r.slice(0, 6))}), stems = [...treeRecords(read("city/trees.json")), ...rows.filter(r => !r.city)].map(t => [t.x, t.y]);
const near = (x, y, x0, y0) => stems.some(([a, b]) => Math.abs(a - x) < 2.5 && Math.abs(b - y) < 2.5 && (a !== x0 || b !== y0));

const roads = read("walk/driveways.json"), cut = [];
/** The mouth g, ended beside the tree at (x, y) on the side where more of it is left, or null where too little is left. A mouth is [curb, curb, lot, lot]. */
function shorter(g, x, y) {
  if (g.length !== 8) return null;
  const [ax, ay, bx, by, cx, cy, dx, dy] = g.map(v => v / 10), l = Math.hypot(bx - ax, by - ay), at = ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l, far = at > l / 2;
  const t = (far ? at - ROOM : at + ROOM) / l, mix = (p, q) => Math.round((p + (q - p) * t) * 10);
  if ((far ? t : 1 - t) * l < CAR) return null;
  const top = [mix(ax, bx), mix(ay, by)], low = [mix(dx, cx), mix(dy, cy)];
  return far ? [...g.slice(0, 2), ...top, ...low, ...g.slice(6)] : [...top, ...g.slice(2, 6), ...low];
}
/** Shortens every mouth that holds (x, y): two neighbors can share one. Whether that was possible. */
function shorten(x, y) {
  const held = roads.rows.filter(r => r[2].length && polygonTest([r[2]])(x, y)), to = held.map(r => shorter(r[2], x, y));
  if (!held.length || to.includes(null)) return false;
  held.forEach((r, i) => (r[2] = to[i]));
  return true;
}
const moved = [], left = [], banks = [];
rows.forEach((t, i) => {
  canopy.rows[i].length = 6;
  const pond = wet(t.x, t.y);
  if (t.city || !pond && !onDrive(t.x, t.y)) return;
  const ok = free(t.x, t.y, lidarDbh(t) / 24 + 0.4);
  for (let r = 0.5; r <= FAR; r += 0.5) for (let k = 0, n = Math.ceil(r * 6); k < n; k++) {
    const a = k * 2 * Math.PI / n, x = Math.round((t.x + r * Math.cos(a)) * 10) / 10, y = Math.round((t.y + r * Math.sin(a)) * 10) / 10;
    if (!ok(x, y)) continue;
    if (!pond && r > t.w / 2 + LEAN && shorten(t.x, t.y)) return cut.push([t.x, t.y]);
    canopy.rows[i].push(Math.round(x * 10), Math.round(y * 10));
    stems.push([x, y]);
    return (pond ? banks : moved).push(r);
  }
  left.push([t.x, t.y]);
});
writeFileSync(file, JSON.stringify(canopy));
if (cut.length) writeFileSync(new URL("../data/walk/driveways.json", import.meta.url), JSON.stringify(roads) + "\n");
moved.sort((a, b) => a - b);
banks.sort((a, b) => a - b);
console.log(`${moved.length} trunks stand beside a driveway, the middle one ${moved[moved.length >> 1]} ft from under the middle of its crown and the farthest ${moved.at(-1)} ft. ${banks.length} stand on the bank of a pond, the farthest ${banks.at(-1)} ft. ${cut.length} stay, and the mouth of the driveway ends beside them ${JSON.stringify(cut)}. ${left.length} found no free ground`, JSON.stringify(left));
