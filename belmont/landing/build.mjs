// The landing page. buildLanding() fills index.html from the data manifest, so its counts and places always
// match the walk, and copies the styles and pictures. files.mjs makes the place pages and the files for crawlers. belmont/walk/bundle.mjs calls it.
import {cpSync, existsSync, readdirSync, readFileSync, writeFileSync} from "node:fs";
import {resolve} from "node:path";
import {siteFiles} from "./files.mjs";
import {CREDIT, drawnNote, estimatedNote, isEstimate, listHTML} from "../walk/src/real.mjs";
import {has, say} from "../walk/src/town.mjs";

// The public address, for sharing tags and the site map. Set SITE_URL where the site is built.
const SITE = (process.env.SITE_URL || "http://localhost:8000").replace(/\/$/, "");

// `home` holds the town's data/; `img` its pictures for the landing page, if it has any.
export function buildLanding(root, dist, home = root, img = resolve(root, "belmont/landing/img")) {
  const here = resolve(root, "belmont/landing"), pictures = existsSync(img);
  const json = f => JSON.parse(readFileSync(resolve(home, "data", f), "utf8"));
  const esc = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
  const n = v => v.toLocaleString("en-US");
  const day = s => new Date(s).toLocaleDateString("en-US", {year: "numeric", month: "long", day: "numeric", timeZone: "UTC"});
  const m = json("walk/manifest.json"), heights = json("walk/heights.json"), routes = json("layers/bus-routes.json");
  const layer = (set, key) => m[set].layers.find(l => l.key === key)?.count || 0;
  // Buildings by where their height comes from: measured roof levels stand over any other height (buildings.mjs).
  const levelRows = new Set(json("walk/levels.json").rows.map(r => r[0])), tall = new Set([...levelRows, ...heights.rows.map(r => r[0])]);
  const overture = heights.rows.filter(r => !levelRows.has(r[0]) && isEstimate(heights.sources[r[2]])).length;
  const extra = siteFiles({root, folder: home, dist, site: SITE, json, esc, n, day, pictures});
  const trees = json("city/trees.json"), townTrees = trees.town || 0;
  const values = {
    SITE, STRUCTURED: extra.home, PLACE_LINKS: extra.placeLinks,
    PLACE_KEYS: JSON.stringify(m.places.map(p => p.key)),
    PLACES: m.places.map(p => `<li><a href="walk/#${esc(p.key)}">${pictures ? `<img src="img/${esc(p.key)}.jpg" alt="" width="640" height="400" loading="lazy">` : ""}<span>${esc(p.name)}</span></a><a class="about" href="places/${esc(p.key)}/" aria-label="Facts about ${esc(p.name)}">Facts</a></li>`).join("\n      "),
    SNAPSHOT: day(m.snapshot), OSM_DATE: day(m.osm.extract_timestamp),
    BUILDINGS: n(m.counts.buildings), PARCELS: n(m.counts.parcels), CROWNS: n(m.counts.trees), HEIGHTS: n(heights.rows.length),
    MEASURED: n(heights.rows.filter(r => /lidar/.test(heights.sources[r[2]])).length), HISTORIC: n(Object.keys(json("walk/card-facts.json").buildings).length), TOWN_HISTORIC: n(Object.keys(json("walk/card-facts.json").town).length),
    ADDRESSES: n(json("walk/addresses.json").addresses.length), TOWN_TREES: n(townTrees), OSM_TREES: n(trees.trees.length - townTrees),
    ROOFS: n(readdirSync(resolve(home, "data/walk/roofs")).map(f => json("walk/roofs/" + f)).reduce((a, d) => a + d.shapes.length + d.flat.length, 0)),
    WIDTHS: n(json("osm/streets.json").features.filter(f => f.tags.pavement_ft).length),
    CROSSWALKS: n(layer("city", "crosswalks")),
    SIDEWALKS: n(layer("osm", "sidewalks")), STREETS: n(layer("osm", "streets")),
    ROUTES: n(routes.routes.length), STOPS: n(routes.stops.length), TRAINS: n(json("walk/trains.json")?.trains.length || 0),
    OVERTURE: n(overture), NOHEIGHT: n(m.counts.buildings - tall.size),
    SIGNS: n(json("walk/signs.json").signs.length), EYE: n(json("walk/islands.json").features.filter(f => f.by !== "Town").length),
  };
  Object.assign(values, {REAL: listHTML(values), REAL_CREDIT: CREDIT, NOTE: `${drawnNote()} ${estimatedNote()}`});
  // The home page, and the few lines of the walk's page that search engines and link previews read.
  // An element with data-needs="part" is about something that not every town has. Without the part, the landing page
  // leaves it out and the walk hides it, as its script still looks for it.
  const landing = text => text.replace(/[ \t]*<(figure|tr|a|section)\b[^>]*?data-needs="(\w+)"[\s\S]*?<\/\1>\n|[ \t]*<meta\b[^>]*?data-needs="(\w+)"[^>]*>\n/g, (all, _, a, b) => has(a || b) ? all : "")
    .replace(/ data-needs="\w+"/g, "");
  const walking = text => text.replace(/[ \t]*<meta\b[^>]*?data-needs="(\w+)"[^>]*>\n/g, (all, part) => has(part) ? all : "").replace(/ data-needs="(\w+)"/g, (_, part) => has(part) ? "" : " hidden");
  for (const [from, to, keep] of [[resolve(here, "index.html"), "index.html", landing], [resolve(here, "../walk/index.html"), "walk/index.html", walking]])
    writeFileSync(resolve(dist, to), say(keep(readFileSync(from, "utf8"))).replace(/\{\{(\w+)\}\}/g, (_, key) => {
      if (!(key in values)) throw new Error(to + ": no value for " + key);
      return values[key];
    }));
  cpSync(resolve(here, "landing.css"), resolve(dist, "landing.css"));
  if (pictures) cpSync(img, resolve(dist, "img"), {recursive: true});
}
