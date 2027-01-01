// Checks the files we publish against the promises in CLAUDE.md: no private details, a source and terms for every layer,
// believable heights and a picture for each place. After Open Charlottesville's file of the same name.
//   node tools/data.mjs [folder]     the folder defaults to this repository
// Nothing but Node: no packages, network or raw downloads.
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {terrain} from "../belmont/walk/src/geo.mjs";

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

for (const p of problems.slice(0, 40)) console.log("FAIL " + p);
if (problems.length > 40) console.log(`and ${problems.length - 40} more`);
console.log(problems.length ? `${problems.length} problems` : `ok   ${files.length} published files: no private details, and sources, terms, heights and places in order`);
process.exit(problems.length ? 1 : 0);
