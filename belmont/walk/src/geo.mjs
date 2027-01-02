// Pure helpers for the Medford Walk: terrain, tiles, the address bar and point lookups.
// No DOM and no three.js, so Node tests can load them directly.

import {project, unproject} from "./vehicles.mjs";

export const TILE_FT = 1000;
export const EYE_FT = 5.5;
export const SLAB_FT = 1.5;

/**
 * A terrain sampler over data/layers/terrain.json. Heights in feet NAVD88. Beside Route 2, and where a sidewalk runs below a bank, some squares have finer posts of
 * their own (`fine`, build/level_streets.py). fine(c, r) says into how many parts each side of a square is cut: 1, or 5.
 */
export function terrain(json) {
  const g = json.grid;
  const rows = json.values.length, cols = json.values[0].length;
  const v = new Float32Array(rows * cols);
  json.values.forEach((row, r) => row.forEach((x, c) => (v[r * cols + c] = x / 10)));
  const parts = json.fine ? g.step / json.fine.step : 1, finer = new Map();
  for (const [r, c, z] of json.fine?.squares || []) finer.set(r * cols + c, Float32Array.from(z, h => h / 10));
  const fine = (c, r) => (finer.size && c >= 0 && c < cols && finer.has(r * cols + c) ? parts : 1);
  // Where a square with finer posts meets one without, its edge is straight between the two corners, so the two meet exactly.
  for (const [key, z] of finer) {
    const n = parts, side = n + 1;
    for (const [next, from, step, a, b] of [[key - cols, 0, 1, key, key + 1], [key + cols, n * side, 1, key + cols, key + cols + 1], [key - 1, 0, side, key, key + cols], [key + 1, n, side, key + 1, key + cols + 1]]) {
      z[from] = v[a];
      z[from + n * step] = v[b];
      if (!finer.has(next)) for (let k = 1; k < n; k++) z[from + k * step] = v[a] + ((v[b] - v[a]) * k) / n;
    }
  }
  const at = (c, r) => v[Math.min(rows - 1, Math.max(0, r)) * cols + Math.min(cols - 1, Math.max(0, c))];
  /** Ground height at a point in local feet, bilinear between grid posts, clamped at the edge. */
  function height(x, y) {
    const fc = (x - g.west) / g.step, fr = (g.north - y) / g.step;
    const c = Math.floor(fc), r = Math.floor(fr), tc = fc - c, tr = fr - r;
    if (fine(c, r) > 1) return surface(x, y);
    const a = at(c, r), b = at(c + 1, r), d = at(c, r + 1), e = at(c + 1, r + 1);
    return a * (1 - tc) * (1 - tr) + b * tc * (1 - tr) + d * (1 - tc) * tr + e * tc * tr;
  }
  /**
   * Height of the drawn ground mesh at a point: each grid cell is two triangles split from its
   * south-west to its north-east post, as groundMesh builds it. Overlays and the walker use this,
   * so they sit exactly on the drawn surface.
   */
  function surface(x, y) {
    const fc = (x - g.west) / g.step, fs = (y - g.north) / g.step;
    const c = Math.floor(fc), s = Math.floor(fs);
    const u = fc - c, w = fs - s;
    const own = finer.size && c >= 0 && c < cols && finer.get((-s - 1) * cols + c);
    if (own) {
      const a = Math.min(parts - 1, Math.floor(u * parts)), b = Math.min(parts - 1, Math.floor(w * parts)), p = u * parts - a, q = w * parts - b;
      const k = (parts - b) * (parts + 1) + a, sw = own[k], se = own[k + 1], nw = own[k - parts - 1], ne = own[k - parts];
      return p >= q ? sw + p * (se - sw) + q * (ne - se) : sw + q * (nw - sw) + p * (ne - nw);
    }
    const r = -s; // the post row of the cell's south edge, counted south from the north edge
    const za = at(c, r), zb = at(c + 1, r), zc = at(c, r - 1), zd = at(c + 1, r - 1);
    return u >= w ? za + u * (zb - za) + w * (zd - zb) : za + w * (zc - za) + u * (zd - zc);
  }
  /** The triangles of the finer ground beside Route 2 that rise more than `most` ft in 1, as flat rings in tenths of a foot: a wall or a bank, never a street. */
  function steep(most) {
    const out = [], d = g.step / parts, n = parts + 1;
    for (const [key, z] of [...finer].slice(0, json.fine?.beside)) { // level_streets.py writes those first
      const x = g.west + (key % cols) * g.step, y = g.north - Math.floor(key / cols) * g.step;
      for (let j = 0; j < parts; j++) for (let i = 0; i < parts; i++) {
        const k = j * n + i, nw = z[k], ne = z[k + 1], sw = z[k + n], se = z[k + n + 1], x0 = (x + i * d) * 10, x1 = x0 + d * 10, y1 = (y - j * d) * 10, y0 = y1 - d * 10;
        if (Math.hypot(se - sw, ne - se) > most * d) out.push([[x0, y0, x1, y0, x1, y1]]);
        if (Math.hypot(ne - nw, nw - sw) > most * d) out.push([[x0, y0, x1, y1, x0, y1]]);
      }
    }
    return out;
  }
  /** How many feet the drawn ground rises in 1 at a point. */
  const slope = (x, y) => Math.hypot(surface(x + 0.1, y) - surface(x - 0.1, y), surface(x, y + 0.1) - surface(x, y - 0.1)) / 0.2;
  /** Whether a walker's step goes over the edge of a wall or a bank steeper than `most` ft in 1, up or down. One who stands on such a bank may leave it. */
  function edge(from, to, most = 1.5) {
    if (slope(...from) > most) return false;
    const n = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]));
    for (let k = 1; k <= n; k++) if (slope(from[0] + (to[0] - from[0]) * k / n, from[1] + (to[1] - from[1]) * k / n) > most) return true;
    return false;
  }
  const bounds = {west: g.west, north: g.north, east: g.west + (cols - 1) * g.step, south: g.north - (rows - 1) * g.step};
  return {height, surface, fine, steep, edge, step: g.step, west: g.west, north: g.north, bounds, min: json.min_ft, max: json.max_ft};
}

export const tileOf = (x, y) => [Math.floor(x / TILE_FT), Math.floor(y / TILE_FT)];
export const tileKey = (i, j) => i + "_" + j;

/** Tiles whose square comes within r feet of (x, y), nearest first. */
export function tilesNear(x, y, r) {
  const out = [];
  const [i0, j0] = tileOf(x - r, y - r), [i1, j1] = tileOf(x + r, y + r);
  for (let i = i0; i <= i1; i++)
    for (let j = j0; j <= j1; j++) {
      const dx = Math.max(i * TILE_FT - x, 0, x - (i + 1) * TILE_FT);
      const dy = Math.max(j * TILE_FT - y, 0, y - (j + 1) * TILE_FT);
      const d = Math.hypot(dx, dy);
      if (d <= r) out.push({i, j, key: tileKey(i, j), d});
    }
  return out.sort((a, b) => a.d - b.d || a.i - b.i || a.j - b.j);
}

const MODES = ["illustrated", "geometry"];

const onLevel = word => (word === "over" || word === "under" ? word : null);

/** A link any city project can write: #at=latitude,longitude,heading (Open Charlottesville's), with &level=over or under at a
 * bridge over a road. Returns {x, y, heading, level} in local feet and degrees, or null. */
export function readAt(hash) {
  const q = new URLSearchParams(String(hash || "").replace(/^#/, "")), n = "(-?\\d+(?:\\.\\d+)?)";
  const m = new RegExp(`^${n},${n}(?:,${n})?$`).exec(q.get("at") || "");
  if (!m || Math.abs(m[1]) > 90 || Math.abs(m[2]) > 180) return null;
  const [x, y] = project(Number(m[2]), Number(m[1]));
  return {x, y, heading: ((Number(m[3] || 0) % 360) + 360) % 360, level: onLevel(q.get("level"))};
}

/** The same kind of link for a spot in local feet. */
export function writeAt(x, y, heading, level = null) {
  const [lon, lat] = unproject(x, y);
  return `#at=${lat.toFixed(6)},${lon.toFixed(6)},${((Math.round(heading) % 360) + 360) % 360}${level ? "&level=" + level : ""}`;
}

/** View state from location.search and location.hash. Hash: #east,north,heading in local feet and degrees, and "over" or "under" at a bridge over a road. */
/** A spot to face from the nearest street, from the parcel map's and atlas's "Open in the Walk" links:
 * #to=x,y in local feet. Returns {x, y} or null. */
export function readTarget(hash) {
  const m = /^#?to=(-?[\d.]+),(-?[\d.]+)$/.exec(String(hash || ""));
  if (!m) return null;
  const x = Number(m[1]), y = Number(m[2]);
  return Number.isFinite(x) && Number.isFinite(y) ? {x, y} : null;
}

export function readState(search, hash, places, start = {place: "downtown-mall", heading_deg: 0}, bounds = null) {
  const q = new URLSearchParams(String(search || "").replace(/^\?/, ""));
  const mode = MODES.includes(q.get("mode")) ? q.get("mode") : "illustrated";
  const city = q.get("city") !== "0";
  const words = String(hash || "").replace(/^#/, "").split(","), parts = words.map(Number);
  const first = places.find(p => p.key === start.place) || places[0];
  const home = {x: first.point[0] / 10, y: first.point[1] / 10, heading: start.heading_deg || 0, place: first.key};
  let view = home;
  const named = places.find(p => "#" + p.key === hash);
  const target = readTarget(hash), spot = readAt(hash);
  if (named) view = {x: named.point[0] / 10, y: named.point[1] / 10, heading: 0, place: named.key};
  else if (spot) view = {...spot, place: null};
  // Load around the spot; the start moves to the nearest street once the streets are in.
  else if (target) view = {x: target.x, y: target.y, heading: 0, place: null};
  else if (parts.length >= 2 && parts.slice(0, 2).every(Number.isFinite)) {
    view = {x: parts[0], y: parts[1], heading: Number.isFinite(parts[2]) ? ((parts[2] % 360) + 360) % 360 : 0, place: null, level: onLevel(words[3])};
  }
  // A spot off the drawn ground, as a link from another town can be: a search for its street would never end.
  if (bounds && !(view.x >= bounds.west && view.x <= bounds.east && view.y >= bounds.south && view.y <= bounds.north)) view = home;
  const year = /^\d{4}$/.test(q.get("year")) ? Number(q.get("year")) : null; // time.mjs
  return {mode, city, year, ages: q.get("ages") === "1", level: null, ...view};
}

/** The address for a view: query keeps the mode and the City switch, the hash keeps position and heading. */
export function writeState(s) {
  const q = new URLSearchParams();
  if (s.mode !== "illustrated") q.set("mode", s.mode);
  if (!s.city) q.set("city", "0");
  // --- light.mjs: keep a chosen light look in the link ---
  if (s.light && s.light !== "springAfterRain") q.set("light", s.light);
  if (s.light === "time" && s.date) q.set("date", s.date);
  if (s.light === "time" && s.time != null) q.set("time", String(Math.floor(s.time / 60)).padStart(2, "0") + ":" + String(s.time % 60).padStart(2, "0"));
  // --- end light.mjs ---
  // --- movement.mjs [gauntlet feel r4]: keep the pace and the Rooftops view in the link ---
  if (s.pace && s.pace !== 1) q.set("pace", s.pace);
  if (s.view === "roof") q.set("view", "roof");
  // --- end movement.mjs ---
  if (s.year) q.set("year", s.year);
  if (s.ages) q.set("ages", "1");
  const qs = q.toString().replace(/%3A/g, ":");
  const h = ((Math.round(s.heading) % 360) + 360) % 360;
  return (qs ? "?" + qs : "") + "#" + s.x.toFixed(1) + "," + s.y.toFixed(1) + "," + h + (s.level ? "," + s.level : "");
}

/** Puts a change of what is shown in the page's own address, {name: value or ""}, with the spot, so that a reload or a copied address opens the same. */
export function readdress(change, s) {
  const q = new URLSearchParams(location.search);
  for (const [name, value] of Object.entries(change)) value ? q.set(name, value) : q.delete(name);
  const text = q.toString().replace(/%3A/g, ":");
  history.replaceState(null, "", location.pathname + (text ? "?" + text : "") + "#" + writeState(s).split("#")[1]);
}

/** Even-odd point in rings given as flat [x0, y0, x1, y1, ...] lists. */
export function inRings(x, y, rings) {
  let inside = false;
  for (const r of rings)
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  return inside;
}

/** Parcels of a walk tile that hold a point in tenths of a foot. A parcel cut at tile edges is one entry. */
export function parcelsAt(tile, x10, y10) {
  return tile.p.filter(p => p[3].some(poly => inRings(x10, y10, poly)));
}

/** source_row -> height in feet from data/medford/city/heights.csv. Rows with no height are left out. */
export function parseHeights(text) {
  const lines = text.trim().split(/\r?\n/);
  const head = lines[0].split(",");
  const row = head.indexOf("source_row"), h = head.indexOf("height_ft"), id = head.indexOf("struct_id");
  const out = new Map();
  for (let n = 1; n < lines.length; n++) {
    const f = lines[n].split(",");
    if (f[h] !== "" && Number(f[h]) > 0) out.set(Number(f[row]), {ft: Number(f[h]), struct: f[id]});
  }
  return out;
}

/** The City tree inventory as plain records, without the free-text fields. */
export function treeRecords(json) {
  const F = json.fields, S = json.strings;
  const col = name => F.indexOf(name);
  const [id, e, n, cn, dbh] = ["OBJECTID", "east", "north", "Common_Name", "Diameter_at_Breast_Height"].map(col);
  // The Town's list comes first in the file (build/town_trees.py), with a scientific name and a range for the height.
  const [sci, from, to] = ["Scientific_Name", "Height_From", "Height_To"].map(col);
  return json.trees.map((t, i) => {
    const name = t[cn] == null ? "" : S[t[cn]];
    const kind = /^vacant site/i.test(name) ? "vacant" : /^stump/i.test(name) ? "stump" : "tree";
    // Diameter at breast height in inches as the City records it; 0 when not recorded.
    return {id: t[id], x: t[e] / 10, y: t[n] / 10, name, kind, dbh: dbh >= 0 && t[dbh] > 0 ? t[dbh] : 0,
      town: i < (json.town || 0), sci: t[sci] == null ? "" : S[t[sci]], from: t[from] || 0, to: t[to] || 0};
  });
}

/** Bucket features into walk tiles by bounding box. Each feature is {g: rings or lines in tenths, ...}. */
export function bucket(features, into, layer) {
  for (const f of features) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const lines = typeof f.g[0] === "number" ? [f.g] : f.g;
    for (const l of lines)
      for (let k = 0; k < l.length; k += 2) {
        if (l[k] < x0) x0 = l[k];
        if (l[k] > x1) x1 = l[k];
        if (l[k + 1] < y0) y0 = l[k + 1];
        if (l[k + 1] > y1) y1 = l[k + 1];
      }
    const [i0, j0] = tileOf(x0 / 10, y0 / 10), [i1, j1] = tileOf(x1 / 10, y1 / 10);
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        const k = tileKey(i, j);
        if (!into.has(k)) into.set(k, []);
        into.get(k).push({layer, f});
      }
  }
  return into;
}

/** Index of the building a triangle belongs to, from the first triangle of each building. */
export function rangeIndex(starts, tri) {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= tri) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Median and 95th percentile of a list of frame times in milliseconds. */
export function frameStats(times) {
  if (!times.length) return {frames: 0, median: null, p95: null};
  const s = [...times].sort((a, b) => a - b);
  const q = p => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return {frames: s.length, median: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2)};
}

/**
 * Whether a walker of radius r at (x, y) in feet touches a structure. `structures` are records with
 * `bbox` [x0, y0, x1, y1] in feet and `rings` as polygons of flat rings in tenths of a foot.
 */
export function blocked(x, y, r, structures) {
  const x10 = x * 10, y10 = y * 10, r10 = r * 10;
  for (const s of structures) {
    const b = s.bbox;
    if (x < b[0] - r || x > b[2] + r || y < b[1] - r || y > b[3] + r) continue;
    for (const poly of s.rings) {
      if (inRings(x10, y10, poly)) return s;
      for (const ring of poly)
        for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
          const ax = ring[j], ay = ring[j + 1], dx = ring[i] - ax, dy = ring[i + 1] - ay;
          const t = Math.max(0, Math.min(1, ((x10 - ax) * dx + (y10 - ay) * dy) / (dx * dx + dy * dy || 1)));
          if (Math.hypot(ax + t * dx - x10, ay + t * dy - y10) < r10) return s;
        }
    }
  }
  return null;
}

/** Move from (x, y) by (dx, dy), sliding along a structure instead of entering it. */
export function step(x, y, dx, dy, r, structures) {
  if (blocked(x, y, r, structures)) return [x + dx, y + dy]; // already inside one: let the walker out
  if (!blocked(x + dx, y + dy, r, structures)) return [x + dx, y + dy];
  if (!blocked(x + dx, y, r, structures)) return [x + dx, y];
  if (!blocked(x, y + dy, r, structures)) return [x, y + dy];
  return [x, y];
}
