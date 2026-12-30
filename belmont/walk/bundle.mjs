// Build the site into dist/, ready to publish: node belmont/walk/bundle.mjs
// The landing page is dist/index.html. The walk and everything it loads are in dist/walk/.
// Uses esbuild and three from viewer/node_modules (npm ci --prefix viewer --ignore-scripts).
import {createRequire} from "node:module";
import {cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {dirname, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {buildLanding} from "../landing/build.mjs";

const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, "../.."), dist = resolve(root, "dist"), walk = resolve(dist, "walk");
const viewer = resolve(root, "viewer");
const esbuild = createRequire(resolve(viewer, "package.json"))("esbuild");
const read = f => readFileSync(resolve(root, f), "utf8");
const result = await esbuild.build({
  absWorkingDir: root, entryPoints: ["belmont/walk/src/app.mjs"], bundle: true, write: false, minify: true, format: "iife",
  platform: "browser", target: "es2022", nodePaths: [resolve(viewer, "node_modules")], legalComments: "none", metafile: true,
  // Open Cambridge and Open Medford modules are MIT; keep the licences of all the code they carry.
  banner: {js: "/*! Belmont Walk. " + [["Open Cambridge and Open Medford", "LICENSE"], ["three.js", "viewer/THREE-LICENSE"], ["earcut", "viewer/EARCUT-LICENSE"],
    ["Boston Drive (sky cloud banks in viewer/lighting.js)", "viewer/BOSTON-DRIVE-LICENSE"]]
    .map(([name, f]) => name + ": " + read(f).trim().replace(/\*\//g, "* /")).join("\n\n") + " */"},
});
rmSync(dist, {recursive: true, force: true});
mkdirSync(walk, {recursive: true});
writeFileSync(resolve(walk, "app.js"), result.outputFiles[0].text);
for (const [from, to] of [["belmont/walk/walk.css", "walk.css"], ["data", "data"], ["LICENSE", "LICENSE.txt"]])
  cpSync(resolve(root, from), resolve(walk, to), {recursive: true});
for (const f of ["evsedan24", "suv90", "fastback24"]) cpSync(resolve(root, `tour/traffic/${f}.glb`), resolve(walk, `tour/traffic/${f}.glb`));
cpSync(resolve(root, "audio/sfx"), resolve(walk, "audio/sfx"), {recursive: true, filter: f => !f.endsWith(".py")});
// The building outlines of the city map (citymap.mjs), from the walk tiles: whole feet, each point as a step from the last.
const rings = [], rows = [];
for (const f of readdirSync(resolve(root, "data/walk/tiles")))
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
buildLanding(root, dist);
console.log("dist/walk/app.js " + result.outputFiles[0].text.length + " bytes");
if (process.argv.includes("--inputs")) console.log(Object.keys(result.metafile.inputs).join("\n"));
