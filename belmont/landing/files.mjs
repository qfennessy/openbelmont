// Pages and small files for search engines, AI agents and phones: a page for each place, the site map, robots.txt,
// llms.txt, the list of data files, structured data, and the not-found page. All of it is made from data/, so it
// cannot fall out of step with the walk. build.mjs calls siteFiles().
import {cpSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync} from "node:fs";
import {resolve} from "node:path";
import {unproject} from "../walk/src/vehicles.mjs";

const EDITED = "2026-12-31"; // the last change to the words on these pages, for the site map
const NEAR = 500; // ft: a place page describes what is this close
const REPO = "https://github.com/qfennessy/openbelmont";
const ODBL = "https://opendatacommons.org/licenses/odbl/1-0/", PUBLIC = "https://www.usa.gov/government-works";
const STATE = "MassGIS", OSM = "OpenStreetMap contributors", OSM_PAGE = "https://www.openstreetmap.org/copyright";
const PARCELS = "https://www.mass.gov/info-details/massgis-data-property-tax-parcels", TERMS = "Public domain, by the note inside the file. Not to be resold for more than the cost of copying.";
const LIMITS = ["Facades, windows, doors, colors, tree shapes, cars, people and sounds are drawn, not recorded.",
  "Building outlines were traced from pictures of 2011 to 2025. A building finished after April 2025 is missing.",
  "Most building heights were measured by laser from the air in 2021. Others are estimated: they come from Overture Maps, where many are a computer’s reading of pictures. Some are missing.",
  "Train and bus times are the schedule, not live. Parcel lines are not for legal or survey use.",
  "Years built are the Town assessor's for 2024. Buildings that were torn down are missing, except some of 1922."];

// The published data files: [path under /walk/data/, what it holds, source, source page, licence address or null, licence name, units].
const DATA = [
  ["walk/tiles/", "Building and parcel outlines, in tiles of 1,000 ft", STATE, PARCELS, null, "Parcels: " + TERMS + " Buildings: public domain.", "Outlines in tenths of a foot from the origin"],
  ["walk/heights.json", "Building heights", "USGS lidar of 2021, else Overture Maps and " + OSM, "https://www.usgs.gov/3d-elevation-program", ODBL, "Measured rows are public domain. The others are ODbL 1.0", "rows: building, height in feet above its ground, source, then for a measured row the height it replaced and its source"],
  ["walk/levels.json", "Roof levels of large buildings", "USGS lidar of 2021", "https://www.usgs.gov/3d-elevation-program", PUBLIC, "Public domain", "Roof heights in feet above sea level (NAVD88). Outlines in tenths of a foot from the origin"],
  ["walk/roofs/", "The shape of each roof, as the flat faces it is made of", "USGS lidar of 2021", "https://www.usgs.gov/3d-elevation-program", PUBLIC, "Public domain", "shapes: building, its highest point in feet above the ground, a first corner, then corners and faces. A face is at c + a*dx + b*dy: c in tenths of a foot above sea level (NAVD88), a and b in thousandths. flat: buildings with one flat roof"],
  ["walk/roof-colors.json", "The color of each roof as seen in the State's aerial pictures of spring 2025", "MassGIS", "https://www.arcgis.com/home/item.html?id=a3bbd504c80746ac9aedc7b5ca4e0d00", null, "No restrictions, says the picture's own page", "rows: building, color of its pitched roof, color of its flat roof, as rrggbb or empty. usual: the middle color of all of each kind"],
  ["walk/bridges.json", "Where the railway meets a street: bridges, cuttings and the level crossing", "USGS lidar of 2021, and " + OSM, "https://www.usgs.gov/3d-elevation-program", ODBL, "Measurements are public domain. Outlines, crossing and clearance are ODbL 1.0", "Feet from the origin. Heights in feet above sea level (NAVD88)"],
  ["walk/road-bridges.json", "The top of the two bridges that carry Park Avenue and Pleasant Street over Route 2", "USGS lidar of 2021, and " + OSM, "https://www.usgs.gov/3d-elevation-program", ODBL, "Measurements are public domain. The ends of each bridge are ODbL 1.0", "Lines across each bridge, every 10 ft. Feet from the origin. Heights in feet above sea level (NAVD88)"],
  ["walk/rail-bed.json", "The railway’s own bed and banks between its bridges and cuttings", "USGS 3D Elevation Program", "https://www.usgs.gov/3d-elevation-program", PUBLIC, "Public domain", "A cross section every 20 ft. Feet from the origin. Heights in feet above sea level (NAVD88)"],
  ["walk/stations.json", "Platforms, stairs, ramps and benches of the two commuter rail stations", OSM + ", and USGS lidar of 2021 for heights", OSM_PAGE, ODBL, "ODbL 1.0. Heights are public domain", "Feet from the origin. Heights in feet above sea level (NAVD88)"],
  ["walk/card-facts.json", "Historic inventory, Town historic district and demolition delay list by building; precinct, open space, National Register district, flood map and zoning by parcel", "Massachusetts Historical Commission and " + STATE + ", FEMA, and the Town of Belmont", "https://www.mass.gov/info-details/massgis-data-mhc-historic-inventory", null, "Public domain, except zoning and town: the Town states no terms", "No positions. zone and overlay are codes of zones and overlays, which give a name, what is allowed in short, and the height limit. Buildings and town by row in the tiles, parcels by LOC_ID. town gives the local historic district, and the address the demolition delay list has. Flood figures are percent of the parcel. parcel_of joins some buildings to their parcel"],
  ["walk/fronts.json", "Assessor facts used to draw buildings: use, style, stories and year built", STATE + " and the Town of Belmont Assessors", PARCELS, null, TERMS + " Building names are from OpenStreetMap, ODbL 1.0.", "No positions. structures joins a building in the tiles to its parcel"],
  ["walk/addresses.json", "Street addresses with a point for each", STATE + " and the Town of Belmont Assessors", PARCELS, null, TERMS, "Address, east and north in tenths of a foot from the origin, parcel"],
  ["walk/canopy.json", "Tree crowns: measured height, and a rougher width and place", "USGS lidar of 2021", "https://www.usgs.gov/3d-elevation-program", PUBLIC, "Public domain",
    "rows: east, north, tree height above the ground, crown width, ID of a listed tree or 0, distance to the nearest building (60 ft at most). Lengths are in tenths of a foot"],
  ["city/trees.json", "Public trees, and others mapped one by one", "Town of Belmont, and " + OSM, "https://belmontma.treekeepersoftware.com/", null, "The Town states no terms for its list. The OpenStreetMap trees are ODbL 1.0", "The first `town` rows are the Town's. east and north in tenths of a foot from the origin, trunk in inches, height range in feet"],
  ["city/pavement.json", "Pavement, curb to curb", "Town of Belmont GIS, and " + OSM, "https://services5.arcgis.com/HyKtfpTKzT5f04qT/arcgis/rest/services", null, "The Town states no terms. Features marked `rest` are OpenStreetMap, ODbL 1.0", "Tenths of a foot from the origin. p.part: road and edge are the Town's outline of 2021, rest is an OpenStreetMap street outside it, verge is worked out here and not a record"],
  ["city/sidewalks.json", "Sidewalks", "Town of Belmont GIS, and " + OSM, "https://services5.arcgis.com/HyKtfpTKzT5f04qT/arcgis/rest/services", null, "The Town states no terms. Features marked `osm` are OpenStreetMap, ODbL 1.0", "Outlines of 2021, cut into pieces, in tenths of a foot from the origin"],
  ["city/crosswalks.json", "Crosswalks", "Town of Belmont GIS", "https://services5.arcgis.com/HyKtfpTKzT5f04qT/arcgis/rest/services", null, "The Town states no terms", "Outlines in tenths of a foot from the origin"],
  ["osm/streets.json", "Streets", OSM, OSM_PAGE, ODBL, "ODbL 1.0", "Lines in tenths of a foot from the origin. pavement_ft, in feet, is from the MassDOT Road Inventory (public domain). drawn_ft is how wide the walk draws the street beside an island. town_ft is the width across the Town's pavement. Lines are moved to its middle, 12 ft at most"],
  ["walk/islands.json", "Islands down the middle of Concord Avenue and Trapelo Road, read by eye from aerial pictures of spring 2025", "MassGIS", "https://www.arcgis.com/home/item.html?id=a3bbd504c80746ac9aedc7b5ca4e0d00", null, "No restrictions, says the picture's own page", "Outlines in tenths of a foot from the origin. A planted bed inside a brick island is listed on its own"],
  ["osm/sidewalks.json", "Mapped sidewalks", OSM, OSM_PAGE, ODBL, "ODbL 1.0", "Lines in tenths of a foot from the origin"],
  ["layers/bus-routes.json", "MBTA bus routes and stops", "MassDOT and MBTA", "https://www.mbta.com/developers/gtfs", null, "MassDOT Developers License Agreement. Read it before you reuse them.", "Positions in feet from the origin, not tenths"],
  ["walk/trains.json", "The two railway tracks and the commuter train times through town, from the schedule, not live", "MassDOT and MBTA, and " + OSM, "https://www.mbta.com/developers/gtfs", null, "Times: MassDOT Developers License Agreement. Read it before you reuse them. Tracks and platforms: ODbL 1.0", "Feet from the origin. Times in seconds from the start of the service day"],
  ["walk/stop-times.json", "When the schedule has a bus at each stop, not live", "MassDOT and MBTA", "https://www.mbta.com/developers/gtfs", null, "MassDOT Developers License Agreement. Read it before you reuse them", "Minutes from the start of the service day. The first number of a row is a time and each one after it is the step to the next"],
  ["layers/terrain.json", "Height of the ground on a 25 ft grid, set to keep each street as level as it was measured and each sidewalk level beside it", "USGS 3D Elevation Program", "https://www.usgs.gov/3d-elevation-program", PUBLIC, "Public domain", "grid in feet from the origin. values in tenths of a foot above sea level (NAVD88), north row first"],
];

export function siteFiles({root, dist, site, json, esc, n, day}) {
  const m = json("walk/manifest.json"), changed = [EDITED, m.snapshot].sort().at(-1);
  const here = resolve(root, "belmont/landing"), icon = readFileSync(resolve(here, "index.html"), "utf8").match(/<link rel="icon"[^>]*>/)[0];
  const write = (path, text) => {
    mkdirSync(resolve(dist, path, ".."), {recursive: true});
    writeFileSync(resolve(dist, path), text);
  };
  const ld = o => `<script type="application/ld+json">${JSON.stringify({"@context": "https://schema.org", ...o}).replace(/</g, "\\u003c")}</script>`;
  // `up` leads from a page to the top of the site. The not-found page is served at any address, so its links start at /.
  const shell = ({title, about, path, up, image, body, head = ""}) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(about)}">
${path === null ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${site}/${path}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(about)}">
<meta property="og:url" content="${site}/${path}">
<meta property="og:image" content="${site}/${image}">
<meta name="twitter:card" content="summary_large_image">`}
${icon}
<link rel="stylesheet" href="${up}landing.css">
${head}
</head>
<body>
<a class="skip" href="#main">Skip to the main content</a>
<header class="top">
  <a class="brand" href="${up}">Open Belmont</a>
  <nav aria-label="Main"><a href="${up}walk/">Walk</a> <a href="${up}#places">Places</a> <a href="${up}#records">Sources</a></nav>
</header>
<main id="main" class="wrap page" tabindex="-1">
${body}
</main>
<footer class="foot"><div class="wrap">
  <p><strong>An independent project.</strong> This is not a Town of Belmont or MassGIS site, and neither endorses it.</p>
  <p>Map data <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>, ODbL. Buildings and parcels: MassGIS. <a href="${up}#records">All sources</a></p>
</div></footer>
</body>
</html>
`;

  // ---------- what the records say near a place ----------
  const fronts = json("walk/fronts.json"), routes = json("layers/bus-routes.json"), signs = json("walk/signs.json").signs;
  const height = new Map(json("walk/heights.json").rows.map(r => [r[0], r[1]])), parcelOf = new Map(fronts.structures.map(s => [s[0], fronts.parcels[s[1]]]));
  const buildings = [];
  for (const f of readdirSync(resolve(root, "data/walk/tiles")))
    for (const t of Object.values(json("walk/tiles/" + f)))
      for (const b of t.b) {
        const r = b[5][0][0];
        let x = 0, y = 0;
        for (let k = 0; k < r.length; k += 2) x += r[k], y += r[k + 1];
        buildings.push({row: b[0], x: x / r.length / 5, y: y / r.length / 5}); // the middle of its corners, in feet
      }
  const names = list => list.length < 2 ? list.join("") : list.slice(0, -1).join(", ") + " and " + list.at(-1);
  function near(p) {
    const X = p.point[0] / 10, Y = p.point[1] / 10, away = (x, y) => Math.hypot(x - X, y - Y), close = (x, y) => away(x, y) <= NEAR;
    const all = buildings.filter(b => close(b.x, b.y)), parcels = [...new Set(all.map(b => parcelOf.get(b.row)).filter(Boolean))];
    const years = parcels.map(q => q[4]).filter(y => y > 1700);
    const named = signs.map(s => [away(s[0] / 10, s[1] / 10), s[2]]).filter(s => s[0] <= NEAR).sort((a, b) => a[0] - b[0]).map(s => s[1]);
    const stops = routes.stops.filter(s => close(...s.point)), [lon, lat] = unproject(X, Y);
    return {count: all.length, oldest: years.length >= 5 ? Math.min(...years) : null, tallest: Math.round(Math.max(0, ...all.map(b => height.get(b.row) || 0))),
      named: [...new Set(named)].slice(0, 8),
      stops: stops.length, lines: [...new Set(stops.flatMap(s => s.routes))].sort(), lat: lat.toFixed(5), lon: lon.toFixed(5)};
  }

  // ---------- a page for each place ----------
  for (const p of m.places) {
    const f = near(p), path = `places/${p.key}/`, name = p.name.replace(/^The /, "the "), rows = [];
    const row = (k, v) => v && rows.push(`<tr><th scope="row">${esc(k)}</th><td>${v}</td></tr>`);
    row("Buildings drawn", f.count && n(f.count));
    row("Oldest year built, from the Town assessor", f.oldest);
    row("Tallest building", f.tallest && f.tallest + " ft");
    row("Bus stops", f.stops && `${f.stops}, on ${f.lines.length === 1 ? "route" : "routes"} ${esc(names(f.lines))}`);
    row("Named on OpenStreetMap", esc(names(f.named)));
    row("Latitude and longitude", `${f.lat}, ${f.lon}`);
    const about = `Walk around ${name} in Belmont, Massachusetts, in 3D, free in your browser.${f.count > 1 ? ` See ${n(f.count)} buildings within ${NEAR} ft, drawn from public records.` : " Drawn from public records."}`;
    write(path + "index.html", shell({title: `${p.name}, Belmont: walk it in 3D`, about, path, up: "../../", image: `img/${p.key}.jpg`,
      head: ld({"@type": "Place", name: p.name, url: `${site}/${path}`, image: `${site}/img/${p.key}.jpg`, geo: {"@type": "GeoCoordinates", latitude: Number(f.lat), longitude: Number(f.lon)},
        containedInPlace: {"@type": "Place", name: "Belmont", address: {"@type": "PostalAddress", addressLocality: "Belmont", addressRegion: "MA", addressCountry: "US"}}}),
      body: `<h1>${esc(p.name)}</h1>
<p class="lead">Stand on the street at ${esc(name)} in Belmont, Massachusetts, and walk or bike from there to anywhere in town.</p>
<p><a class="go" href="../../walk/#${esc(p.key)}">Walk here in 3D</a></p>
<img src="../../img/${esc(p.key)}.jpg" alt="${esc(p.name)} in the 3D walk" width="640" height="400">
<p class="hint">The picture is from the walk. Facades, tree shapes, cars and people are drawn, not recorded.</p>
<h2>Within ${NEAR} ft</h2>
<div class="scroll"><table><tbody>${rows.join("\n")}</tbody></table></div>
<p class="hint">From MassGIS, the Town assessor, OpenStreetMap, Overture Maps and USGS, put together on ${day(m.snapshot)}. Most buildings that were torn down are missing, and many old years look like round guesses.</p>
<h2>Other places</h2>
<ul class="others">${m.places.filter(q => q !== p).map(q => `<li><a href="../${esc(q.key)}/">${esc(q.name)}</a></li>`).join("")}</ul>`}));
  }
  write("404.html", shell({title: "Page not found: Open Belmont", about: "There is no page at this address.", path: null, up: "/",
    body: `<h1>There is no page here</h1>
<p class="lead">The address may be old or mistyped.</p>
<p><a class="go" href="/walk/">Start walking</a></p>
<ul class="others"><li><a href="/">Home page</a></li>${m.places.map(q => `<li><a href="/places/${esc(q.key)}/">${esc(q.name)}</a></li>`).join("")}</ul>`}));

  // ---------- the list of data files ----------
  const base = `${site}/walk/data/`, bytes = p => {
    const s = statSync(resolve(root, "data", p));
    return s.isDirectory() ? readdirSync(resolve(root, "data", p)).reduce((t, f) => t + statSync(resolve(root, "data", p, f)).size, 0) : s.size;
  };
  const layers = json("maplayers/index.json").layers.map(l => ["maplayers/" + (l.file || (l.folder ? l.folder + "index.json" : l.picture.file)), `${l.title}, a layer of the town map. ${l.note}`, l.source, l.url, l.licence === "Public domain" ? PUBLIC : null, l.licence,
    l.folder ? "Feet from the origin. The list names square WebP pictures in five sizes, in the same folder" : l.picture ? "A picture. west and north in maplayers/index.json are feet from the origin to its top left corner, and each pixel is " + l.picture.cell + " ft"
      : l.kind === "buildings" ? "No positions: each row names a building by its number in walk/tiles" : "Whole feet from the origin. In a line or ring, every point after the first is the step from the one before it"]);
  layers.unshift(["maplayers/index.json", "The layers of the town map: names, colors, notes, sources and what the facts in each layer's file mean", "Open Belmont. Each layer names its own source", REPO, null, "Each layer names its own", "A row starts with the number of its line in key, and its last facts fill {0}, {1} in say"]);
  const files = [...DATA, ...layers].map(([path, holds, source, page, licence, terms, units]) => ({url: base + (path.endsWith("/") ? "walk/manifest.json" : path), path: "walk/data/" + path, holds, source, source_url: page, licence: terms, licence_url: licence, units, bytes: bytes(path),
    ...(path.endsWith("/") ? {note: "The url is the list of tiles. Each tile's file is relative to walk/data/walk/."} : {})}));
  write("data/index.json", JSON.stringify({title: "Open Belmont data files", home: site + "/", put_together: m.snapshot, code: REPO,
    coordinates: {crs: m.crs, name: "NAD83 / Massachusetts Mainland, US survey feet", origin: m.origin, how: "Turn a position into feet from the origin, using the units given with each file. Then add the origin to get EPSG:2249 east and north."},
    limits: LIMITS, files}, null, 1) + "\n");

  // ---------- for crawlers ----------
  const pages = ["", "walk/", ...m.places.map(p => `places/${p.key}/`)];
  write("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map(p => `<url><loc>${site}/${p}</loc><lastmod>${changed}</lastmod></url>`).join("\n")}\n</urlset>\n`);
  write("robots.txt", `# Everyone is welcome, AI crawlers included. A guide for agents: ${site}/llms.txt\nUser-agent: *\n${/localhost/.test(site) ? "Disallow" : "Allow"}: /\n\nSitemap: ${site}/sitemap.xml\n`);
  write("llms.txt", `# Open Belmont

> A free, walkable 3D map of Belmont, Massachusetts, drawn from open public records. It is an independent project, not a Town of Belmont or MassGIS site.

Data was put together on ${m.snapshot}. The 3D walk needs a browser with WebGL. To answer questions about the town, read the place pages or the data files instead.

## Pages

- [Home](${site}/): what it is, every source, and who makes it
- [The walk](${site}/walk/): the 3D town
${m.places.map(p => `- [${p.name}](${site}/places/${p.key}/): what the records say within ${NEAR} ft`).join("\n")}

## Links into the walk

- \`${site}/walk/#belmont-center\` opens a named place. The names are: ${m.places.map(p => p.key).join(", ")}
- \`${site}/walk/#-300,900,20\` opens a spot: feet east and north of the origin, then a compass heading
- Add \`?mode=geometry\` before the # for records only or \`?year=1920\` for the buildings of today that stood then

## Data

- [List of data files](${site}/data/index.json): source, licence, size and coordinates of each
- [Sources in full](${REPO}/blob/main/SOURCES.md)
- [Code](${REPO}): MIT

## Limits

${LIMITS.map(l => "- " + l).join("\n")}
- Owner names of today, crime and contact details are left out on purpose. The maps of 1898 to 1931 print names of their time, and a card can give the owner of 1931.
- When you use the data, credit MassGIS and OpenStreetMap contributors.
`);

  // ---------- for phones, browsers and people who find a security fault ----------
  write("manifest.webmanifest", JSON.stringify({name: "Open Belmont", short_name: "Belmont Walk", description: "Walk any street in Belmont, Massachusetts, in 3D.", start_url: "/walk/", scope: "/", display: "standalone", background_color: "#e7eff1", theme_color: "#176d78",
    icons: [192, 512].map(s => ({src: `/icon-${s}.png`, sizes: `${s}x${s}`, type: "image/png"}))}, null, 1) + "\n");
  const until = new Date(Date.now() + 330 * 864e5).toISOString().slice(0, 10); // each build renews it, and the standard wants under a year
  write(".well-known/security.txt", `Contact: ${site}/#about\nExpires: ${until}T00:00:00Z\nPreferred-Languages: en\nCanonical: ${site}/.well-known/security.txt\n`);
  cpSync(resolve(here, "icons"), dist, {recursive: true});

  // ---------- words for the home page and the walk ----------
  const home = ld({"@graph": [
    {"@type": "WebSite", "@id": site + "/#site", name: "Open Belmont", url: site + "/", description: "A walkable 3D Belmont, Massachusetts, drawn from open public records.", inLanguage: "en"},
    {"@type": "WebApplication", name: "Belmont Walk", url: site + "/walk/", applicationCategory: "TravelApplication", operatingSystem: "Any", browserRequirements: "Needs WebGL", isAccessibleForFree: true, image: site + "/img/share.jpg",
      offers: {"@type": "Offer", price: 0, priceCurrency: "USD"}, isPartOf: {"@id": site + "/#site"}},
    // Only files with a stated licence are offered as datasets.
    ...files.filter(f => f.licence_url).map(f => ({"@type": "Dataset", name: "Belmont: " + f.holds, description: `${f.holds}, for Belmont, Massachusetts, converted for the Open Belmont walk. Source: ${f.source}. Terms: ${f.licence}.`,
      license: f.licence_url, isBasedOn: f.source_url, dateModified: m.snapshot, isAccessibleForFree: true, spatialCoverage: "Belmont, Massachusetts", creator: {"@type": "Organization", name: f.source},
      distribution: {"@type": "DataDownload", encodingFormat: "application/json", contentUrl: f.url}})),
  ]});
  return {home, placeLinks: m.places.map(p => `<li><a href="../places/${esc(p.key)}/">${esc(p.name)}</a></li>`).join("")};
}
