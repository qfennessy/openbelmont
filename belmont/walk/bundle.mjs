// Build the site into dist/, ready to publish: node belmont/walk/bundle.mjs
// With TOWN_DIR=<folder>, the town of that folder (its town.json and data/) into its own dist/.
// The landing page is dist/index.html. The walk and everything it loads are in dist/walk/.
// Uses esbuild and three from viewer/node_modules (npm ci --prefix viewer --ignore-scripts).
import {createRequire} from "node:module";
import {cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {dirname, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {buildLanding} from "../landing/build.mjs";
import {CLAIMS, useTown} from "./src/town.mjs";
import {partsOf} from "./parts.mjs";

const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, "../..");
const home = resolve(process.env.TOWN_DIR || root), dist = resolve(home, "dist"), walk = resolve(dist, "walk");
const viewer = resolve(root, "viewer");
const esbuild = createRequire(resolve(viewer, "package.json"))("esbuild");
// A file of the town's own where it has one (town.json, data/), else of the project.
const read = f => readFileSync(resolve(f.startsWith("data/") || f === "town.json" ? home : root, f), "utf8");
const town = JSON.parse(read("town.json")), parts = partsOf(town, f => JSON.parse(read("data/" + f)));
if (existsSync(resolve(home, "data/oldmap/1922/index.json"))) parts.push("oldmap");
const img = resolve(home, home === root ? "belmont/landing/img" : "img");
if (existsSync(img)) parts.push("pictures");
useTown(town, parts);
// A sentence that is reworded must not slip past the rule that keeps it off another town's pages.
const words = ["belmont/walk/src/real.mjs", "belmont/walk/src/ui.mjs", "belmont/landing/index.html", "belmont/walk/src/style.mjs"].map(read).join("\n");
for (const [pattern, part] of CLAIMS) if (!pattern.test(words)) throw new Error(`town.mjs: no sentence matches ${pattern} (${part}) any more`);
// Another town's settings and opening views stand in for the ones the code names.
const theirs = {name: "town", setup(b) {
  if (home === root) return;
  b.onResolve({filter: /town\.json$/}, () => ({path: resolve(home, "town.json")}));
  b.onResolve({filter: /\/views\.mjs$/}, () => ({path: resolve(home, "views.mjs")}));
}};
const result = await esbuild.build({
  absWorkingDir: root, entryPoints: ["belmont/walk/src/app.mjs"], bundle: true, write: false, minify: true, format: "iife",
  platform: "browser", target: "es2022", plugins: [theirs], define: {TOWN_HAS: JSON.stringify(parts)}, nodePaths: [resolve(viewer, "node_modules")], legalComments: "none", metafile: true,
  // Open Cambridge and Open Medford modules are MIT; keep the licences of all the code they carry.
  banner: {js: `/*! ${town.name} Walk. ` + [["Open Cambridge and Open Medford", "LICENSE"], ["three.js", "viewer/THREE-LICENSE"], ["earcut", "viewer/EARCUT-LICENSE"],
    ["Boston Drive (sky cloud banks in viewer/lighting.js)", "viewer/BOSTON-DRIVE-LICENSE"]]
    .map(([name, f]) => name + ": " + read(f).trim().replace(/\*\//g, "* /")).join("\n\n") + " */"},
});
rmSync(dist, {recursive: true, force: true});
mkdirSync(walk, {recursive: true});
writeFileSync(resolve(walk, "app.js"), result.outputFiles[0].text);
for (const [from, to] of [["belmont/walk/walk.css", "walk.css"], [resolve(home, "data"), "data"], ["LICENSE", "LICENSE.txt"]])
  cpSync(resolve(root, from), resolve(walk, to), {recursive: true});
for (const f of ["evsedan24", "suv90", "fastback24"]) cpSync(resolve(root, `tour/traffic/${f}.glb`), resolve(walk, `tour/traffic/${f}.glb`));
cpSync(resolve(root, "audio/sfx"), resolve(walk, "audio/sfx"), {recursive: true, filter: f => !f.endsWith(".py")});
// The building outlines of the city map (citymap.mjs), from the walk tiles: whole feet, each point as a step from the last.
const rings = [], rows = [];
for (const f of readdirSync(resolve(home, "data/walk/tiles")))
  for (const t of Object.values(JSON.parse(read("data/walk/tiles/" + f))))
    for (const b of t.b) for (const poly of b[5]) for (const r of poly) {
      const out = [];
      let x = 0, y = 0;
      for (let k = 0; k < r.length; k += 2) {
        const X = Math.round(r[k] / 10), Y = Math.round(r[k + 1] / 10);
        if (out.length && X === x && Y === y) continue;
        out.push(X - x, Y - y);
        [x, y] = [X, Y];
      }
      if (out.length >= 6) rows.push(b[0]), rings.push(out);
    }
writeFileSync(resolve(walk, "data/walk/outlines.json"), JSON.stringify({unit: "feet, each point as a step from the last; rows: the building of each ring", rows, rings}));
// The style that the State's historic inventory gives a building, which steers how it is drawn (styles.mjs).
writeFileSync(resolve(walk, "data/walk/listed.json"), JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(read("data/walk/card-facts.json")).buildings)
  .map(([row, list]) => [row, {id: list[0].id, style: [...new Set(list.flatMap(r => r.style || []))]}]).filter(([, r]) => r.style.length))));
buildLanding(root, dist, home, img);
console.log("dist/walk/app.js " + result.outputFiles[0].text.length + " bytes");
if (process.argv.includes("--inputs")) console.log(Object.keys(result.metafile.inputs).join("\n"));
