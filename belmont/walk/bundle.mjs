// Build the site into dist/, ready to publish: node belmont/walk/bundle.mjs
// The landing page is dist/index.html. The walk and everything it loads are in dist/walk/.
// The photo app is in dist/snap/.
// Uses esbuild and three from viewer/node_modules (npm ci --prefix viewer --ignore-scripts).
import {createRequire} from "node:module";
import {cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {dirname, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {buildLanding} from "../landing/build.mjs";
import {buildSnap} from "../snap/build.mjs";
import {isDeepStrictEqual} from "node:util";
import {pack, packed, unpack} from "./src/pack.mjs";
import {listedStyles} from "./src/fronts.mjs";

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
// What flies loads when it is chosen (flight.mjs). It takes three.js from the walk, which has it already.
const shared = {name: "three from the walk", setup(build) {
  build.onResolve({filter: /^three$/}, () => ({path: "three", namespace: "walk"}));
  build.onLoad({filter: /.*/, namespace: "walk"}, () => ({contents: "module.exports = window.belmontWalk.ctx.THREE;", loader: "js"}));
}};
const flyers = await esbuild.build({
  absWorkingDir: root, outdir: walk, entryPoints: {drone: "belmont/walk/src/drone.mjs", jetpack: "belmont/walk/src/jetpack.mjs"}, bundle: true, write: false, minify: !process.env.PLAIN, format: "iife",
  platform: "browser", target: "es2022", nodePaths: [resolve(viewer, "node_modules")], legalComments: "none", plugins: [shared],
  banner: {js: "/*! What flies in Belmont Walk. The drone is from Open Cambridge: " + read("LICENSE").trim().replace(/\*\//g, "* /") +
    "\n\nThe flying of the jet pack is from Open Brookline: " + read("viewer/OPEN-BROOKLINE-LICENSE").trim().replace(/\*\//g, "* /") + " */"},
});
rmSync(dist, {recursive: true, force: true});
mkdirSync(walk, {recursive: true});
writeFileSync(resolve(walk, "app.js"), result.outputFiles[0].text);
for (const f of flyers.outputFiles) writeFileSync(f.path, f.text);
// The first screen's own styles come after the town's.
writeFileSync(resolve(walk, "walk.css"), read("belmont/walk/walk.css") + read("screen/screen.css"));
for (const [from, to] of [["data", "data"], ["LICENSE", "LICENSE.txt"]])
  cpSync(resolve(root, from), resolve(walk, to), {recursive: true});
cpSync(resolve(root, "belmont/cars"), resolve(walk, "cars"), {recursive: true, filter: f => !f.endsWith(".md")});
cpSync(resolve(root, "audio/sfx"), resolve(walk, "audio/sfx"), {recursive: true, filter: f => !f.endsWith(".py")});
// Smaller copies of what the first view loads most of (pack.mjs). Only ground, outlines and lines: the same numbers.
const manifest = JSON.parse(read("data/walk/manifest.json"));
for (const [kind, path] of [["terrain", manifest.layers.find(l => l.key === "terrain").path],
  ...[...manifest.osm.layers, ...manifest.city.layers].map(l => ["features", l.path]),
  ...readdirSync(resolve(root, "data/walk/tiles")).map(f => ["tiles", "data/walk/tiles/" + f]), ["paths", "data/walk/front-paths.json"], ["drives", "data/walk/driveways.json"]]) {
  const out = JSON.stringify(pack(kind, JSON.parse(read(path))));
  if (!isDeepStrictEqual(unpack(kind, JSON.parse(out)), JSON.parse(read(path)))) throw Error("packing changed " + path);
  mkdirSync(dirname(resolve(walk, packed(path))), {recursive: true});
  writeFileSync(resolve(walk, packed(path)), out);
}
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
writeFileSync(resolve(walk, "data/walk/listed.json"), JSON.stringify(listedStyles(JSON.parse(read("data/walk/card-facts.json")))));
buildLanding(root, dist);
await buildSnap({root, dist, esbuild});
console.log("dist/walk/app.js " + result.outputFiles[0].text.length + " bytes");
if (process.argv.includes("--inputs")) console.log(Object.keys(result.metafile.inputs).join("\n"));
