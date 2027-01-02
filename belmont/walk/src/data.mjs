// Data loading and block streaming. Reads the walk manifest, the terrain, every OpenStreetMap, City
// and MBTA layer the manifest names, and the walk tiles; decides which 1,000 ft tiles to draw and at
// what detail. Owns no three.js object.
//
// Interface (see README.md, "Modules"):
//   createData(ctx) -> data
//   data.load()                   manifest and terrain; sets data.manifest, data.terrain, data.viewerTerrain
//   data.loadLayers(city)         every layer; sets data.layers, data.items, data.heights, data.trees,
//                                 data.stations, data.boundary, data.streets and data.nav
//   data.walkTile(key)            Promise of a walk tile {tile, b: structures, p: parcel parts}
//   data.plan(x, y, mode)         {wanted: [{i, j, key, d, level}], drop: [key]}: what to build or drop
//   data.radius(mode)             loading radius in feet
import {roofTable} from "./roofs.mjs";
import {packed, unpack} from "./pack.mjs";
import {createNavigator} from "../../../viewer/navigation.mjs";
import {TILE_FT, bucket, terrain, tileKey, tilesNear, treeRecords} from "./geo.mjs";
import {standClear, streetSection} from "./streets.mjs";
import {again} from "./again.mjs";
import {cutLayer, deckIndex} from "./deck.mjs";

const ROOT = "";

const getJSON = path => again(async () => {
  const res = await fetch(ROOT + path);
  if (!res.ok) throw Object.assign(new Error(path + " " + res.status), {gone: res.status < 500 && res.status !== 429});
  return res.json();
});

// The smaller copy of a data file (pack.mjs), with its numbers put back.
const getPacked = (kind, path) => getJSON(packed(path)).then(d => unpack(kind, d));

/**
 * The terrain in the shape viewer/terrain.js drapes against: {enabled, data.grid.west/north,
 * elevationAt, slopeAt, normalAt}. Heights are the Medford drawn surface, so draped street pieces,
 * structures and the walker all stand on the same ground.
 */
export function viewerTerrain(t, normal) {
  const e = 2;
  const slopeAt = (x, y, out = [0, 0]) => {
    out[0] = (t.surface(x + e, y) - t.surface(x - e, y)) / (2 * e);
    out[1] = (t.surface(x, y + e) - t.surface(x, y - e)) / (2 * e);
    return out;
  };
  return {
    enabled: true,
    data: {grid: {west: t.west, north: t.north, split: "ne"}},
    fine: t.fine,
    elevationAt: (x, y) => t.surface(x, y),
    slopeAt,
    normalAt(x, y, target) {
      const [a, b] = slopeAt(x, y);
      return (target || normal()).set(-a, 1, b).normalize();
    },
  };
}

export function createData(ctx) {
  const packs = new Map(); // tile files hold a 4 by 4 square of tiles, so the walk stays under a few hundred files
  const data = {
    manifest: null, terrain: null, viewerTerrain: null,
    layers: {}, items: new Map(), heights: null, levels: null, roofs: new Map(), bridges: [], decks: null, cuts: [], trains: null, levelCrossings: [], section: [], trees: [], stations: [], transit: {}, boundary: null,
    streets: null, nav: null, tiles: new Map(), frontPaths: new Set(), stepTurns: new Map(), driveways: new Set(), whole: false,
  };
  let tell = null;
  data.wholeReady = new Promise(r => (tell = r)); // what flies waits for the streets and the water (flight.mjs)

  data.load = async () => {
    data.manifest = await getJSON("data/walk/manifest.json");
    const layers = Object.fromEntries(data.manifest.layers.map(r => [r.key, r]));
    data.terrain = terrain(await getPacked("terrain", layers.terrain.path));
    data.viewerTerrain = viewerTerrain(data.terrain, () => new ctx.THREE.Vector3());
    return data;
  };

  data.loadLayers = async city => {
    const m = data.manifest;
    const items = new Map(), raw = {};
    let boundary = null, stations = [], heights = null, levels = null, trees = [];
    // The two bridges over Route 2 come first (build/road_bridges.py): what lies on one is left out of the ground, and deck.mjs draws it.
    const decks = deckIndex(await getJSON("data/walk/road-bridges.json"), data.terrain.surface), drawn = {};
    const split = (ring, holes = []) => {
      const flat = r => Array.from({length: r.length / 2}, (_, k) => new ctx.THREE.Vector2(r[2 * k], r[2 * k + 1])), all = [ring, ...holes].map(flat), pts = all.flat();
      return ctx.THREE.ShapeUtils.triangulateShape(all[0], all.slice(1)).map(t => t.flatMap(k => [pts[k].x, pts[k].y]));
    };
    // Beside Route 2 the wall or bank next to the pavement is narrower than the posts of the ground, so it starts on the asphalt. Ground this steep is drawn as a bank.
    data.banks = cutLayer(data.terrain.steep(0.5).map(g => ({g})), decks, split).map(f => f.g);
    const streets = getPacked("features", m.osm.layers.find(r => r.key === "streets").path).then(d => (decks.streets(d.features), d));
    const tasks = m.osm.layers.map(async ref => {
      const d = await (ref.key === "streets" ? streets : getPacked("features", ref.path));
      if (ref.key === "boundary") return void (boundary = d.features.flatMap(f => f.g));
      raw["osm:" + ref.key] = d.features;
      const lines = d.features.filter(f => f.kind === "line" && (ref.key === "water" || ref.key === "crossings"));
      const rest = d.features.filter(f => !lines.includes(f) && !f.deck);
      bucket(ref.key === "sidewalks" ? cutLayer(rest, decks, split, "osm:sidewalks") : rest, items, "osm:" + ref.key);
      bucket(lines, items, "osm:" + ref.key + "-line");
    });
    const layers = Object.fromEntries(m.layers.map(r => [r.key, r]));
    tasks.push(getJSON(layers["service-shapes"].path).then(d => {
      const names = new Map(d.routes.map(r => [r.id, r.name]));
      bucket(d.shapes.map(s => ({g: s.line.flat().map(v => Math.round(v * 10)), route: s.route, name: names.get(s.route)})), items, "mbta:rail");
      stations = d.stations;
      data.transit.rail = d;
    }));
    tasks.push(getJSON(layers["bus-routes"].path).then(d => {
      const lines = [];
      for (const r of d.routes) for (const p of r.patterns) if (p.typicality === "typical") lines.push({g: p.line.flat().map(v => Math.round(v * 10)), route: r.name, toward: p.toward});
      data.transit.bus = d;
      bucket(lines, items, "mbta:bus-whole"); // what the buses follow
      bucket(cutLayer(lines, decks, split, "mbta:bus"), items, "mbta:bus");
      bucket(d.stops.map(s => ({g: s.point.map(v => Math.round(v * 10)), stop: s})), items, "mbta:stops");
    }));
    // The railway's bridges and cuttings, then its bed and banks everywhere else (build/bridges.py, build/rail_bed.py).
    tasks.push(Promise.all([getJSON("data/walk/bridges.json"), getJSON("data/walk/rail-bed.json")]).then(([d, bed]) =>
      Object.assign(data, {bridges: d.bridges, cuts: [...d.cuts, ...bed.cuts], levelCrossings: d.level, section: d.section})));
    // The two tracks and the train times (build/trains.py).
    tasks.push(getJSON("data/walk/trains.json").then(d => (data.trains = d)));
    tasks.push(getJSON("data/walk/stations.json").then(d => (data.stationParts = d.stations))); // build/stations.py
    // Driveways, read from the State's aerial pictures (build/driveways.py), each with its mouth at the curb.
    tasks.push(getPacked("drives", "data/walk/driveways.json").then(d => {
      for (const [row] of d.rows) data.driveways.add(row);
      const mouths = d.rows.filter(r => r[2].length).map(r => ({g: r[2], mouth: true}));
      raw["state:mouths"] = mouths;
      bucket((raw["state:driveways"] = [...d.rows.map(r => ({g: r[1]})), ...mouths]), items, "state:driveways");
    }));
    // The paths to front doors, drawn by rule (build/front_paths.mjs).
    tasks.push(getPacked("paths", "data/walk/front-paths.json").then(d => (data.stepTurns = new Map(d.turns), raw["drawn:front-paths"] = d.rows.map(([row, ax, ay, bx, by, w]) => {
      data.frontPaths.add(row);
      const n = Math.hypot(bx - ax, by - ay), x = (by - ay) / n * w / 2, y = (ax - bx) / n * w / 2;
      return {g: [ax + x, ay + y, bx + x, by + y, bx - x, by - y, ax - x, ay - y]};
    }))));
    // The islands down the middle of a street (build/islands.py).
    tasks.push(getJSON("data/walk/islands.json").then(d => bucket((raw["state:islands"] = d.features), items, "state:islands")));
    if (city && m.city) {
      tasks.push(...m.city.layers.map(async ref => {
        let features = (await getPacked("features", ref.path)).features;
        raw["city:" + ref.key] = features; // street life walks by the whole records
        await streets;
        if (/^(pavement|sidewalks|crosswalks)$/.test(ref.key)) features = drawn["city:" + ref.key] = cutLayer(features, decks, split);
        // The Town's pavement is drawn by part, each its own layer (style.mjs).
        if (ref.key === "pavement") for (const part of ["road", "edge", "rest", "verge"]) bucket(features.filter(f => f.p.part === part), items, "city:pavement-" + part);
        else bucket(features, items, "city:" + ref.key);
      }));
      tasks.push(getJSON(m.city.heights.path).then(d => (heights = new Map(d.rows.map(([row, ft, src, was, wasSrc]) =>
        [row, {ft, source: d.sources[src], was: was || 0, wasSource: d.sources[wasSrc] || ""}])))));
      tasks.push(getJSON(m.city.heights.levels).then(d => (levels = new Map(d.rows.map(([row, survey, parts]) => [row, {source: d.sources[survey], parts}])))));
      tasks.push(getJSON(m.city.trees.path).then(d => {
        trees = treeRecords(d);
        bucket(trees.map(t => ({g: [t.x * 10, t.y * 10], kind: t.kind, tree: t})), items, "city:trees");
      }));
    }
    await Promise.all(tasks);
    for (const f of [...raw["osm:streets"], ...raw["osm:sidewalks"]]) f.paved = !!raw["city:pavement"]; // drawn from the Town's outline instead
    Object.assign(data, {decks, layers: raw, items, boundary, stations, heights, levels, trees});
    data.treesMoved = standClear(raw, trees); // after bucket(), so Geometry mode marks the recorded places
    data.streets = streetSection({...raw, ...drawn}, trees);
    data.nav = data.streets.paths.length ? createNavigator(data.streets.paths) : null;
    data.whole = true;
    tell();
    return data;
  };

  data.walkTile = key => {
    if (data.tiles.has(key)) return data.tiles.get(key);
    const entry = data.manifest.tiles.find(t => tileKey(...t.tile) === key);
    // The measured roofs of a file of tiles come with it.
    const load = file => Promise.all([getPacked("tiles", "data/walk/" + file), getJSON("data/walk/" + file.replace("tiles/", "roofs/"))]).then(([pack, roofs]) => {
      for (const [row, r] of roofTable(roofs)) data.roofs.set(row, r);
      return pack;
    });
    const p = entry ? (packs.has(entry.file) ? packs : packs.set(entry.file, load(entry.file))).get(entry.file).then(pack => pack[key]) : Promise.resolve({tile: key.split("_").map(Number), b: [], p: []});
    data.tiles.set(key, p);
    // A square lost to a weak signal is asked for again the next time it is wanted.
    p.catch(e => e.gone || (data.tiles.delete(key), packs.delete(entry.file)));
    return p;
  };

  data.radius = mode => (ctx.phone() ? 1400 : 2000) * (mode === "illustrated" ? 0.75 : 1);

  // Detail of a tile by its distance: 3 is vector ground (geometry mode only; illustrated mode draws a
  // street section block near the camera instead), 2 a fine raster, 1 a coarse one.
  data.level = (d, mode) => (mode === "geometry" && d <= (ctx.phone() ? 200 : 320) ? 3 : d <= 900 ? 2 : 1);

  data.plan = (x, y, mode, built) => {
    const r = data.radius(mode), b = data.terrain.bounds;
    const wanted = tilesNear(x, y, r)
      .filter(w => (w.i + 1) * TILE_FT > b.west && w.i * TILE_FT < b.east && (w.j + 1) * TILE_FT > b.south && w.j * TILE_FT < b.north)
      .map(w => ({...w, level: data.level(w.d, mode)}));
    const keys = new Set(wanted.map(w => w.key));
    const drop = [...built].filter(key => {
      const [i, j] = key.split("_").map(Number);
      return !keys.has(key) && Math.hypot((i + 0.5) * TILE_FT - x, (j + 0.5) * TILE_FT - y) > r + 900;
    });
    return {wanted, drop};
  };

  return data;
}
