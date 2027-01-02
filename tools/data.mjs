// Checks the files we publish against the promises in CLAUDE.md: no private details, a source and terms for every layer,
// believable heights and a picture for each place. After Open Charlottesville's file of the same name.
//   node tools/data.mjs [folder]     the folder defaults to this repository
// Nothing but Node: no packages, network or raw downloads.
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {centerFront, frontsTable, frontWall, listedStyles, plan, shopWallsOf, streetIndex} from "../belmont/walk/src/fronts.mjs";
import {inRings, terrain, treeRecords} from "../belmont/walk/src/geo.mjs";
import {pavingTest, waterTest} from "../belmont/walk/src/green-plan.mjs";
import {boxOf, roofParts} from "../belmont/walk/src/meshes.mjs";
import {roofTable} from "../belmont/walk/src/roofs.mjs";
import {setSteps} from "../belmont/walk/src/steps.mjs";
import {streetSection} from "../belmont/walk/src/streets.mjs";

const root = resolve(process.argv[2] || fileURLToPath(new URL("..", import.meta.url)));
const read = f => readFileSync(join(root, f), "utf8");
const problems = [], fail = (where, what) => problems.push(`${where}: ${what}`);

// ---------- no field or value that looks like a person's details ----------
const FIELD = /owner|phone|e-?mail|price|sale_?(date|amt)|assessed|appraised|mailing|taxpayer|grantor|grantee|contact|editor|edited_?by/i;
const VALUE = {
  "an email address": /[\w.+-]+@[\w-]+(\.[\w-]+)*\.[A-Za-z]{2,}/,
  "a phone number": /(?<![\w.-])(\+?1[-. ])?(\(\d{3}\) ?|\d{3}[-. ])\d{3}[-. ]\d{4}(?![\w-])/,
};
// Each kind is reported once per file, and the value itself is never printed: the log of a public check is public.
function scan(where, x) {
  const found = new Set();
  (function walk(v, list) {
    if (typeof v === "string") {
      if (list && FIELD.test(v)) found.add(`a field named ${v}`);
      for (const [what, re] of Object.entries(VALUE)) if (re.test(v)) found.add(what);
    } else if (Array.isArray(v)) for (const y of v) walk(y, list);
    else if (v && typeof v === "object") for (const [k, y] of Object.entries(v)) {
      if (FIELD.test(k)) found.add(`a field named ${k}`);
      walk(y, list || /(^|_)fields$|^columns$/.test(k)); // many files name their columns once, at the top
    }
  })(x, false);
  for (const what of found) fail(where, what);
}
const files = readdirSync(join(root, "data"), {recursive: true, withFileTypes: true}).filter(e => !e.isDirectory() && e.name !== ".DS_Store")
  .map(e => join(e.parentPath, e.name).slice(join(root, "data").length + 1)).sort();
const docs = new Map();
for (const f of files) {
  if (/\.(webp|png)$/.test(f)) continue;
  if (!f.endsWith(".json")) { fail("data/" + f, "a kind of file this check cannot read"); continue; }
  docs.set(f, JSON.parse(read("data/" + f)));
  // Owners' names may be shown up to 1940 (the owner's decision, 2027-01-01), and only in this file.
  if (f === "walk/owners-1931.json" && docs.get(f).year <= 1940) {
    const {owners, ...rest} = docs.get(f);
    scan("data/" + f, [rest, Object.values(owners)]);
  } else scan("data/" + f, docs.get(f));
}

// ---------- the town map's layers ----------
const layers = docs.get("maplayers/index.json").layers, sources = read("SOURCES.md");
for (const l of layers) {
  if (!l.source || !l.licence || !/^https:\/\//.test(l.url)) fail("data/maplayers/index.json", `${l.name} has no source, terms or link`);
  const f = "maplayers/" + (l.file || (l.folder ? l.folder + "index.json" : l.picture.file));
  if (!files.includes(f)) fail("data/" + f, "listed but not there");
  else if (l.file) for (const r of docs.get(f).rows) if (!l.key[r[0]]) { fail("data/" + f, "a row has no line in the key"); break; }
}
for (const f of files) if (/^maplayers\/[^/]+$/.test(f) && f !== "maplayers/index.json" && !layers.some(l => f === "maplayers/" + (l.file || l.picture?.file))) fail("data/" + f, "not in index.json, so no terms are stated for it");
for (const row of sources.split("\n").filter(l => /^\|(?!\s*-)/.test(l))) if (row.split("|").length < 5 || row.split("|").slice(1, 4).some(c => !c.trim())) fail("SOURCES.md", `a row with no source or terms: ${row.slice(0, 60)}`);

// ---------- heights and places ----------
for (const [row, h] of docs.get("walk/heights.json").rows) if (!(h >= 3 && h <= 250)) fail("data/walk/heights.json", `building ${row} is ${h} ft tall`);
for (const p of docs.get("walk/manifest.json").places) if (!existsSync(join(root, `belmont/landing/img/${p.key}.jpg`))) fail("data/walk/manifest.json", `no picture for the place ${p.key}`);
if (docs.get("walk/manifest.json").counts.trees !== docs.get("walk/canopy.json").rows.length) fail("data/walk/manifest.json", "the number of tree crowns is not the number in canopy.json: run laser_trees.py and town_trees.py");

// ---------- streets that lie level from side to side ----------
// Every 20 ft along a street, the drawn ground may not rise or fall over 2 ft from the middle to 10 ft out. A few real corners
// and steep lanes do. A hundred means the ground has gone back to a coarse grid (build/level_streets.py).
{
  const {surface} = terrain(docs.get("layers/terrain.json")), tilted = [];
  for (const f of docs.get("osm/streets.json").features) {
    if (!/^(primary|secondary|tertiary|unclassified|residential)$/.test(f.tags.highway)) continue;
    for (const g of typeof f.g[0] === "number" ? [f.g] : f.g) for (let i = 2; i < g.length; i += 2) {
      const [ax, ay, bx, by] = g.slice(i - 2, i + 2).map(v => v / 10), n = Math.hypot(bx - ax, by - ay), u = (bx - ax) / n, v = (by - ay) / n;
      for (let s = 10; s < n; s += 20) {
        const x = ax + u * s, y = ay + v * s, z = surface(x, y);
        if (Math.max(...[10, -10].map(o => Math.abs(surface(x - v * o, y + u * o) - z))) > 2) tilted.push(f.tags.name);
      }
    }
  }
  if (tilted.length > 100) fail("data/layers/terrain.json", `streets tilt to one side at ${tilted.length} places, such as ${tilted[0]}`);
  else console.log(`     streets tilt over 1 in 5 at ${tilted.length} places`);
}

// ---------- front paths and driveways ----------
// None may run through a building or a tree, on the Town's list or seen by the laser survey. A driveway stays on one lot. Looked at every 2 ft.
{
  const cells = new Map(), key = (x, y) => Math.floor(x / 1000) * 1e5 + Math.floor(y / 1000), lots = new Map();
  const put = (m, rings, id) => {
    const r = rings[0], xs = r.filter((_, i) => i % 2 === 0), ys = r.filter((_, i) => i % 2);
    for (let x = Math.floor(Math.min(...xs) / 1000) * 1000; x <= Math.max(...xs); x += 1000) for (let y = Math.floor(Math.min(...ys) / 1000) * 1000; y <= Math.max(...ys); y += 1000) {
      const k = key(x, y);
      m.has(k) ? m.get(k).push({rings, id}) : m.set(k, [{rings, id}]);
    }
  };
  const at = (m, x, y) => (m.get(key(x, y)) || []).find(p => inRings(x, y, p.rings))?.id;
  for (const [f, d] of docs) if (f.startsWith("walk/tiles/")) for (const t of Object.values(d)) {
    for (const b of t.b) for (const g of b[5]) put(cells, g, b[0]);
    for (const p of t.p) for (const g of p[3]) put(lots, g, p[0]);
  }
  const trees = new Map();
  for (const t of treeRecords(docs.get("city/trees.json"))) {
    const k = key(t.x * 10, t.y * 10);
    trees.has(k) ? trees.get(k).push(t) : trees.set(k, [t]);
  }
  const trunk = (x, y) => [[0, 0], [10, 0], [-10, 0], [0, 10], [0, -10]].some(([a, b]) => (trees.get(key(x + a, y + b)) || []).some(t => Math.hypot(t.x * 10 - x, t.y * 10 - y) < 8));
  let n = 0;
  const look = (where, row, points, own) => {
    const on = new Set();
    for (const [x, y] of points) {
      const b = at(cells, x, y), lot = own && at(lots, x, y);
      if (b !== undefined) return fail(where, `the one of building ${row} runs through building ${b}`);
      if (trunk(x, y)) return fail(where, `the one of building ${row} runs through a tree`);
      if (lot) on.add(lot);
    }
    if (on.size > 1) fail(where, `the one of building ${row} lies on ${on.size} lots`);
    n++;
  };
  for (const [row, ax, ay, bx, by, w] of docs.get("walk/front-paths.json").rows) {
    const d = Math.hypot(bx - ax, by - ay), u = (bx - ax) / d, v = (by - ay) / d, points = [];
    for (let s = 20; s < d; s += 20) for (const o of [-w / 2, 0, w / 2]) points.push([ax + u * s - v * o, ay + v * s + u * o]);
    look("data/walk/front-paths.json", row, points);
  }
  for (const [row, ring] of docs.get("walk/driveways.json").rows) {
    const xs = ring.filter((_, i) => i % 2 === 0), ys = ring.filter((_, i) => i % 2), points = [];
    for (let x = Math.min(...xs); x < Math.max(...xs); x += 20) for (let y = Math.min(...ys); y < Math.max(...ys); y += 20) if ([[0, 0], [5, 0], [-5, 0], [0, 5], [0, -5]].every(([a, b]) => inRings(x + a, y + b, [ring]))) points.push([x, y]);
    look("data/walk/driveways.json", row, points, true);
  }
  // A tree that only the laser survey saw is not drawn on paving, so a trunk there would take the tree away (build/trunks.mjs).
  const paved = new Map();
  for (const [row, ring, mouth] of docs.get("walk/driveways.json").rows) for (const g of [ring, mouth]) if (g.length) put(paved, [g], row);
  for (const [row, ax, ay, bx, by, w] of docs.get("walk/front-paths.json").rows) {
    const d = Math.hypot(bx - ax, by - ay), u = (by - ay) / d * w / 2, v = (ax - bx) / d * w / 2;
    put(paved, [[ax + u, ay + v, bx + u, by + v, bx - u, by - v, ax - u, ay - v]], row);
  }
  for (const [x, y, , , listed, , tx = x, ty = y] of docs.get("walk/canopy.json").rows) if (!listed && at(paved, tx, ty) !== undefined) fail("data/walk/canopy.json", `a tree stands on the path or driveway of building ${at(paved, tx, ty)}: run trunks.mjs`);
  // Each path starts at the lowest step that shows. The steps are worked out again here, and a path that was made for other steps fails.
  const ground = terrain(docs.get("layers/terrain.json")).surface, raw = {}, lines = new Map(), met = new Set();
  for (const s of ["osm", "city"]) for (const r of docs.get("walk/manifest.json")[s].layers) if (r.key !== "boundary") raw[s + ":" + r.key] = docs.get(r.path.slice(5)).features;
  const tables = f => new Map(docs.get(f).rows.map(r => [r[0], f.includes("heights") ? {ft: r[1]} : {parts: r[2]}])), heights = tables("walk/heights.json"), levels = tables("walk/levels.json");
  const roofs = new Map([...docs].filter(([f]) => f.startsWith("walk/roofs/")).flatMap(([, d]) => [...roofTable(d)])), streets = streetSection(raw, []), index = streetIndex(streets.paths), paving = pavingTest(streets), fronts = frontsTable(docs.get("walk/fronts.json"), listedStyles(docs.get("walk/card-facts.json")));
  // No trunk stands in a pond or a brook. One that only the laser survey saw is moved to the bank, or left out when it has no place of its own.
  const ponds = waterTest(streets.water);
  let out = 0;
  for (const [x, y, , , listed, , tx, ty] of docs.get("walk/canopy.json").rows) if (!listed && (tx !== undefined ? ponds(tx / 10, ty / 10) : ponds(x / 10, y / 10) && ++out > 20)) fail("data/walk/canopy.json", `a trunk stands in the water at ${Math.round((tx ?? x) / 10)},${Math.round((ty ?? y) / 10)}: run trunks.mjs`);
  // A trunk drawn far past the edge of its crown bends the whole tree. At a pond the crown is wide, or the bank is the only place.
  for (const [x, y, , w, , , tx, ty] of docs.get("walk/canopy.json").rows) if (tx !== undefined && !ponds(x / 10, y / 10) && Math.hypot(tx - x, ty - y) > w / 2 + 55) fail("data/walk/canopy.json", `a trunk stands too far from its crown at ${Math.round(tx / 10)},${Math.round(ty / 10)}: run trunks.mjs`);
  for (const t of treeRecords(docs.get("city/trees.json"))) if (ponds(t.x, t.y)) fail("data/city/trees.json", `a tree on the Town's list stands in the water at ${Math.round(t.x)},${Math.round(t.y)}: run shores.py`);
  console.log(`     no trunk stands in the water; ${out} trees far out over a pond are left out`);
  const turns = new Map(docs.get("walk/front-paths.json").turns);
  for (const r of docs.get("walk/front-paths.json").rows) lines.set(r[0], [...(lines.get(r[0]) || []), r]);
  for (const [f, d] of docs) if (f.startsWith("walk/tiles/")) for (const t of Object.values(d)) for (const b of t.b) if (lines.has(b[0])) for (const part of roofParts(b, levels)) {
    const p = plan(part, boxOf(part, heights, ground), fronts.get(part[0]), ground, index, roofs.get(part[0]));
    if (!p || p.shed) continue;
    p.front = frontWall(p, index);
    centerFront(p);
    p.shopWalls = shopWallsOf(p, index);
    p.stepsTurn = turns.get(p.row);
    for (const s of setSteps(p, ground, paving)) {
      const [nx, ny] = s.way, tread = s.porch ? 0.95 : 1, [[a, b2], [c, e]] = s.rect, seen = [[-s.half, s.half, 0, s.deep]];
      for (let j = 1; j < s.steps; j++) {
        const r = s.turn ? (s.turn > 0 ? [a + j - 1, a + j, c, e] : [b2 - j, b2 - j + 1, c, e]) : [a, b2, c + (j - 1) * tread, c + j * tread], u = s.turn ? (s.turn > 0 ? r[1] : r[0]) : (a + b2) / 2, o = s.turn ? (c + e) / 2 : r[3];
        if (s.bz - j * s.riser > ground(s.door[0] - ny * u + nx * o, s.door[1] + nx * u + ny * o) + 0.35) seen.push(r); // a lawn lies 0.31 ft over the ground
      }
      const [u0, u1, o0, o1] = seen.at(-1);
      for (const l of lines.get(b[0])) {
        const dx = l[1] / 10 - s.door[0], dy = l[2] / 10 - s.door[1], out = dx * nx + dy * ny, u = dy * nx - dx * ny, h = l[5] / 20;
        if (!s.hit && Math.max(u0 - u - h, u - h - u1, out - o1, o0 - out - 3) < 0.5) met.add(l);
      }
    }
  }
  for (const [row, all] of lines) for (const l of all) if (!met.has(l)) fail("data/walk/front-paths.json", `the path of building ${row} does not touch the foot of its steps: run front_paths.mjs`);
  console.log(`     ${n} front paths and driveways run through no building and no tree, and ${met.size} paths start at the lowest step that shows`);
}

for (const p of problems.slice(0, 40)) console.log("FAIL " + p);
if (problems.length > 40) console.log(`and ${problems.length - 40} more`);
console.log(problems.length ? `${problems.length} problems` : `ok   ${files.length} published files: no private details, and sources, terms, heights and places in order`);
process.exit(problems.length ? 1 : 0);
