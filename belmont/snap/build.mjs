// The photo app at /snap/: a phone page for photographing buildings on a walk. bundle.mjs calls buildSnap().
// town.json holds only what the page's small map needs, made from data/, so it cannot fall out of step with the walk.
import {cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from "node:fs";
import {resolve} from "node:path";
import {frontsTable} from "../walk/src/fronts.mjs";
import {edgeDistance} from "./src/place.mjs";

const SIGN_FT = 30; // a shop's point may lie this far outside the outline it belongs to

// A line of [x, y, x, y ...] in tenths of a foot, as whole feet, each point a step from the last.
function steps(g) {
  const out = [];
  let x = 0, y = 0;
  if (!g.every(Number.isFinite)) throw Error("not a line of numbers: " + JSON.stringify(g).slice(0, 60));
  for (let k = 0; k < g.length; k += 2) {
    const X = Math.round(g[k] / 10), Y = Math.round(g[k + 1] / 10);
    if (out.length && X === x && Y === y) continue;
    out.push(X - x, Y - y);
    [x, y] = [X, Y];
  }
  return out;
}

export async function buildSnap({root, dist, esbuild}) {
  const json = f => JSON.parse(readFileSync(resolve(root, "data", f), "utf8")), out = resolve(dist, "snap");
  mkdirSync(out, {recursive: true});
  const fronts = frontsTable(json("walk/fronts.json")), buildings = [], shapes = [];
  for (const f of readdirSync(resolve(root, "data/walk/tiles")))
    for (const t of Object.values(json("walk/tiles/" + f)))
      for (const b of t.b) {
        shapes.push(b[5].map(poly => poly[0].map(v => v / 10)));
        const p = fronts.get(b[0]);
        buildings.push([b[0], b[1].replace("MassGIS STRUCT_ID ", ""), p?.address || "", [], b[5].map(poly => steps(poly[0])), p && !p.main ? 1 : 0]);
      }
  for (const [x, y, name] of json("walk/signs.json").signs) {
    let best = SIGN_FT, at = -1;
    shapes.forEach((rings, i) => {
      if (Math.abs(rings[0][0] - x / 10) > 700 || Math.abs(rings[0][1] - y / 10) > 700) return;
      const d = edgeDistance(x / 10, y / 10, rings);
      if (d < best) [best, at] = [d, i];
    });
    if (at >= 0) buildings[at][3].push([name, Math.round(x / 10), Math.round(y / 10)]);
  }
  writeFileSync(resolve(out, "town.json"), JSON.stringify({
    about: "Building: row, record, address, shops with a point for each, outlines, 1 if it is not the main one on its lot. Lines in feet, each point a step from the last.", snapshot: json("walk/manifest.json").snapshot, buildings,
    streets: json("osm/streets.json").features.filter(f => f.kind === "line").flatMap(f => f.g.map(g => [f.tags.name || "", steps(g)])),
    parks: json("osm/parks.json").features.filter(f => f.kind === "area").flatMap(f => f.g.map(g => [f.tags.name || "", steps(g)])),
  }));
  await esbuild.build({absWorkingDir: root, entryPoints: ["belmont/snap/src/snap.mjs"], outfile: resolve(out, "snap.js"), bundle: true, minify: true, format: "iife", platform: "browser", target: "es2022"});
  for (const f of ["index.html", "snap.css"]) cpSync(resolve(root, "belmont/snap", f), resolve(out, f));
  writeFileSync(resolve(out, "manifest.webmanifest"), JSON.stringify({name: "Belmont Photos", short_name: "Photos", start_url: "/snap/", scope: "/snap/", display: "standalone",
    background_color: "#f3f6f5", theme_color: "#1f2d45", icons: [192, 512].map(s => ({src: `/icon-${s}.png`, sizes: `${s}x${s}`, type: "image/png"}))}));
}
