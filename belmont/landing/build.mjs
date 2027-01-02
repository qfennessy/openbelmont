// The landing page. buildLanding() fills index.html from the data manifest, so its counts and places always
// match the walk, and copies the styles and pictures. files.mjs makes the place pages and the files for crawlers. belmont/walk/bundle.mjs calls it.
import {cpSync, readdirSync, readFileSync, writeFileSync} from "node:fs";
import {resolve} from "node:path";
import {siteFiles} from "./files.mjs";
import {CREDIT, drawnNote, estimatedNote, isEstimate, listHTML} from "../walk/src/real.mjs";

// The public address, for sharing tags and the site map. Set SITE_URL where the site is built.
const SITE = (process.env.SITE_URL || "http://localhost:8000").replace(/\/$/, "");

export function buildLanding(root, dist) {
  const here = resolve(root, "belmont/landing");
  const json = f => JSON.parse(readFileSync(resolve(root, "data", f), "utf8"));
  const esc = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
  const n = v => v.toLocaleString("en-US");
  const day = s => new Date(s).toLocaleDateString("en-US", {year: "numeric", month: "long", day: "numeric", timeZone: "UTC"});
  const m = json("walk/manifest.json"), heights = json("walk/heights.json"), routes = json("layers/bus-routes.json");
  const layer = (set, key) => m[set].layers.find(l => l.key === key).count;
  // Buildings by where their height comes from: measured roof levels stand over any other height (buildings.mjs).
  const levelRows = new Set(json("walk/levels.json").rows.map(r => r[0])), tall = new Set([...levelRows, ...heights.rows.map(r => r[0])]);
  const overture = heights.rows.filter(r => !levelRows.has(r[0]) && isEstimate(heights.sources[r[2]])).length;
  const extra = siteFiles({root, dist, site: SITE, json, esc, n, day});
  const values = {
    SITE, STRUCTURED: extra.home, PLACE_LINKS: extra.placeLinks,
    PLACE_KEYS: JSON.stringify(m.places.map(p => p.key)),
    PLACES: m.places.map(p => `<li><a href="walk/#${esc(p.key)}"><img src="img/${esc(p.key)}.jpg" alt="" width="640" height="400" loading="lazy"><span>${esc(p.name)}</span></a><a class="about" href="places/${esc(p.key)}/" aria-label="Facts about ${esc(p.name)}">Facts</a></li>`).join("\n      "),
    WALKS: json("walk/walks.json").walks.map(w => `<li><a href="walk/?walk=${esc(w.key)}">${esc(w.title)}</a><p>${esc(w.about)} ${w.stops.length} stops.</p></li>`).join("\n      "),
    SNAPSHOT: day(m.snapshot), OSM_DATE: day(m.osm.extract_timestamp),
    BUILDINGS: n(m.counts.buildings), PARCELS: n(m.counts.parcels), CROWNS: n(m.counts.trees), HEIGHTS: n(heights.rows.length),
    MEASURED: n(heights.rows.filter(r => /lidar/.test(heights.sources[r[2]])).length), HISTORIC: n(Object.keys(json("walk/card-facts.json").buildings).length), TOWN_HISTORIC: n(Object.keys(json("walk/card-facts.json").town).length),
    ADDRESSES: n(json("walk/addresses.json").addresses.length), TOWN_TREES: n(json("city/trees.json").town), OSM_TREES: n(json("city/trees.json").trees.length - json("city/trees.json").town),
    ROOFS: n(readdirSync(resolve(root, "data/walk/roofs")).map(f => json("walk/roofs/" + f)).reduce((a, d) => a + d.shapes.length + d.flat.length, 0)),
    GONE: n(json("walk/gone-1922.json").buildings.length),
    OWNERS_1931: n(Object.keys(json("walk/owners-1931.json").owners).length),
    ROOF_COLORS: n(json("walk/roof-colors.json").rows.length),
    WIDTHS: n(json("osm/streets.json").features.filter(f => f.tags.pavement_ft).length),
    CROSSWALKS: n(layer("city", "crosswalks")),
    SIDEWALKS: n(layer("osm", "sidewalks")), STREETS: n(layer("osm", "streets")),
    LAYERS: n(json("maplayers/index.json").layers.length),
    MAP_LAYERS: json("maplayers/index.json").layers.map(l => `<tr><th scope="row">${esc(l.title)}</th><td>${l.count ? n(l.count) + " " + esc(l.unit) : "Whole town"}</td><td><a href="${esc(l.url)}">${esc(l.source)}</a>. A layer of the town map.</td><td>${esc(l.licence)}</td></tr>`).join("\n          "),
    ROUTES: n(routes.routes.length), STOPS: n(routes.stops.length), TRAINS: n(json("walk/trains.json").trains.length),
    OVERTURE: n(overture), NOHEIGHT: n(m.counts.buildings - tall.size),
    PATHS: n(json("walk/front-paths.json").rows.length), DRIVEWAYS: n(json("walk/driveways.json").rows.length),
    SIGNS: n(json("walk/signs.json").signs.length), EYE: n(json("walk/islands.json").features.filter(f => f.by !== "Town").length),
  };
  Object.assign(values, {SCREEN: readFileSync(resolve(root, "screen/screen.html"), "utf8").trim(), REAL: listHTML(values), REAL_CREDIT: CREDIT, NOTE: `${drawnNote()} ${estimatedNote()}`});
  // The home page, and the few lines of the walk's page that search engines and link previews read.
  for (const [from, to] of [[resolve(here, "index.html"), "index.html"], [resolve(here, "../walk/index.html"), "walk/index.html"]])
    writeFileSync(resolve(dist, to), readFileSync(from, "utf8").replace(/\{\{(\w+)\}\}/g, (_, key) => {
      if (!(key in values)) throw new Error(to + ": no value for " + key);
      return values[key];
    }));
  cpSync(resolve(here, "landing.css"), resolve(dist, "landing.css"));
  cpSync(resolve(here, "img"), resolve(dist, "img"), {recursive: true});
}
