// Fronts: how the Walk draws a Medford structure in Illustrated mode, worked out from its records.
// Pure functions, no three.js, so Node tests can run them.
//
// Records: the MassGIS outline, the City height when one is recorded, and the assessor style, storeys,
// year and use of the structure's rank 1 parcel (data/medford/walk/fronts/, medford_walk/fronts.py).
// Everything a plan adds is illustration: the roof form, wall finish, paint, storey lines, window bays,
// the door and stoop, and a shopfront. A measured roof is a record (roofs.mjs). Any other is fitted inside the
// recorded height, never above it.
// A structure with no recorded height is raised from its parcel's assessor storeys only when it is the
// largest structure on that parcel; the plan says so (plan.drawnFrom), and Geometry mode never asks.
//
// Units are feet on the Medford grid: x east, y north, z up (NAVD88 from the terrain).

import {cutTop, drawnFaces, stepsIn, topAt, wallTop} from "./roofs.mjs";
import {inRings} from "./geo.mjs";
import {behindSteps} from "./steps.mjs";
import {GIVEN, setWalls} from "./given.mjs";
import {BRICK_TINTS, LANDMARKS, SLATES, STONE_TRIM, familyOf, homeLook, publicFinish} from "./styles.mjs";

export const STOREY_FT = 10.5;
export const BAY_FT = 8.1;

export function hash(n) {
  n = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b);
  n ^= n >>> 13;
  n = Math.imul(n, 0xc2b2ae35);
  return (n ^ (n >>> 16)) >>> 0;
}

/** The style that the State's historic inventory gives a building, which steers how it is drawn (styles.mjs), from card-facts.json. */
export const listedStyles = facts => Object.fromEntries(Object.entries(facts.buildings)
  .map(([row, list]) => [row, {id: list[0].id, style: [...new Set(list.flatMap(r => r.style || []))]}]).filter(([, r]) => r.style.length));

/** The fronts file as a lookup: get(source_row) -> assessor fields of the structure's parcel, or null. */
export function frontsTable(json, listed = {}) {
  const byRow = new Map(), mainOf = new Map();
  for (const [row, parcel, main, share] of json.structures) {
    byRow.set(row, [parcel, main, share]);
    if (main) mainOf.set(parcel, row);
  }
  return {
    snapshot: json.snapshot,
    /** The year on record of a parcel's main building, or 0. A shed does not take the year of the house (time.mjs). */
    built(row) {
      const s = byRow.get(row);
      return s && s[1] && (this.opened(row) || json.parcels[s[0]][4]) || 0;
    },
    /** The year a building newer than the State's pictures opened (REBUILT in build_data.py), or 0. */
    opened: row => json.rebuilt?.[row]?.[0] || 0,
    years: () => json.structures.map(s => s[2] && (json.rebuilt?.[s[0]]?.[0] || json.parcels[s[1]][4]) || 0).filter(Boolean).sort((a, b) => a - b),
    get(row) {
      const s = byRow.get(row);
      if (!s) return null;
      const [loc, use, style, stories, year, units, front, useDesc, address, walls, roof, name] = json.parcels[s[0]], as = json.fronts[front];
      return {loc, use, address: address || "", walls: walls || "", roof: roof || "", name: name || "", style: json.styles[style], stories, year, units, 
        front: as === "outbuilding" ? as : as === "other" && /\bBank\b/.test(name) ? "shop" : DRAWN_AS[String(use).slice(0, 3)] || as,
        useDesc: json.uses[useDesc], main: !!s[1], share: s[2],
        // The main building of the parcel, which a garage is painted to match, and what the State's inventory says of it.
        house: mainOf.get(s[0]) ?? row, listed: listed[row] || null, houseListed: listed[mainOf.get(s[0])] || null};
    },
  };
}

// ---------- geometry helpers ----------

/** The outer rings of a structure in feet, largest first, each counter-clockwise, with its area. */
export function outlines(b) {
  const out = [];
  for (const poly of b[5]) {
    const r = poly[0], pts = [];
    for (let k = 0; k < r.length; k += 2) pts.push([r[k] / 10, r[k + 1] / 10]);
    if (pts.length > 2 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
    let a = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
    if (a < 0) pts.reverse();
    // Drop repeated and nearly collinear points so walls are whole runs.
    const clean = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[(i + pts.length - 1) % pts.length], q = pts[i], n = pts[(i + 1) % pts.length];
      const ax = q[0] - p[0], ay = q[1] - p[1], bx = n[0] - q[0], by = n[1] - q[1];
      const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
      if (la < 0.3) continue;
      if (lb > 0.3 && Math.abs(ax * by - ay * bx) / (la * lb) < 0.035 && ax * bx + ay * by > 0) continue;
      clean.push(q);
    }
    if (clean.length >= 3) out.push({pts: clean, area: Math.abs(a) / 2, holes: poly.length - 1});
  }
  return out.sort((p, q) => q.area - p.area);
}

/** The smallest rectangle around a ring: centre, long axis (unit), half length and half width, and fill. */
export function orientedBox(pts, area) {
  let best = null;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (len < 1e-6) continue;
    const ux = (q[0] - p[0]) / len, uy = (q[1] - p[1]) / len;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const [x, y] of pts) {
      const a = x * ux + y * uy, b = -x * uy + y * ux;
      a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b);
    }
    const s = (a1 - a0) * (b1 - b0);
    if (!best || s < best.s) best = {s, ux, uy, a0, a1, b0, b1};
  }
  const {ux, uy, a0, a1, b0, b1, s} = best;
  const ca = (a0 + a1) / 2, cb = (b0 + b1) / 2;
  const cx = ca * ux - cb * uy, cy = ca * uy + cb * ux;
  let ax = ux, ay = uy, L = (a1 - a0) / 2, W = (b1 - b0) / 2;
  if (W > L) [ax, ay, L, W] = [-uy, ux, W, L];
  return {cx, cy, ax, ay, L, W, fill: s > 0 ? area / s : 0};
}

// ---------- the look, chosen from the assessor record (illustration) ----------

const PAINT = ["#f7f3e4", "#b3d3d0", "#d2c3a6", "#83a893", "#a9c0d4", "#e3d8ac", "#8fb0c8", "#f3ecd8", "#e8c8b0",
  "#a3b59c", "#dfe5df", "#6590ae", "#f6d68e", "#4f8093", "#86a67c", "#c6c39f", "#7298c4", "#efe2c6", "#c6d8bd",
  "#bd5f49", "#6f8f52", "#dba148", "#446e92", "#9c5a72", "#efcd6b", "#5a7a50", "#c4463a", "#36607f", "#e5b48e"];
const TRIM = ["#efe8d6", "#ede6db", "#fbf8f0", "#e7e4dc", "#f4efe2", "#2f3a33", "#e9dfc5", "#4a3f36"];
const ACCENT = ["#3f5054", "#4f5a44", "#704738", "#354b57", "#745d50", "#454744", "#7a3b32", "#2f3f4f"];
const BRICK = ["#ffffff", "#f3e6dc", "#e8ddd8", "#fbeee2"];
const STUCCO = ["#e6dac0", "#dccba8", "#ece4d2", "#cdbfa2", "#d8caa6"];
const ROOFS = [[0.58, 0.58, 0.6], [0.5, 0.47, 0.45], [0.42, 0.44, 0.48], [0.62, 0.56, 0.5], [0.36, 0.37, 0.4]];

const lum = c => {
  const n = parseInt(c.slice(1), 16);
  return (0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255)) / 255;
};
/** Trim colour: mostly whites and creams; a dark trim only on a light wall, a light one on a dark wall. */
function trimFor(wall, seed) {
  const t = TRIM[seed % TRIM.length];
  return lum(t) < 0.4 && lum(wall) < 0.62 ? TRIM[(seed >>> 5) % 5] : t;
}

// Medford assessor styles in the words the shared Cambridge detail code reads (viewer/details.js period()).
const PERIOD_WORDS = [[/^Col|Garr|Tudor/i, "COLONIAL"], [/Cape/i, "CAPE"], [/Victorian/i, "VICTORIAN"],
  [/3 Family/i, "THREE-DECKER"], [/2 Family|Duplex|Conv 2/i, "TWO-FAMILY"], [/Convent/i, "CONVENTIONAL"],
  [/Modern|Contemp/i, "MODERN"], [/Mid\/Hi|Office/i, "CONDO-MID"], [/4-8|Apart|Garden|Dorm/i, "APARTMENTS"]];

/** Wall finish for the City assessor's ExternalWalls words (a record; the exact colour is illustration). */
const WALLS = [[/block|precast/i, "block"], [/^brick|masonry$/i, "brick"], [/stucco|drivet/i, "stucco"], [/stone/i, "tan"],
  [/asbestos|shingle|shakes/i, "shingle"], [/\S/, "boards"]];
/** Roof tint for the City assessor's Roof words. */
const COVERS = [[/metal/i, [[0.62, 0.65, 0.66], [0.44, 0.5, 0.47], [0.55, 0.36, 0.32]]], [/copper/i, [[0.42, 0.6, 0.53]]], [/slate/i, [[0.36, 0.39, 0.44]]],
  [/tile/i, [[0.66, 0.42, 0.32]]]];

export function periodStyle(style) {
  for (const [re, word] of PERIOD_WORDS) if (re.test(style || "")) return word;
  return String(style || "").toUpperCase();
}

/**
 * The drawing class of a structure: the parcel's front class for its largest structure, otherwise a
 * garage or shed when small, or a house-like secondary building.
 */
export function classOf(info, area) {
  if (!info) return area < 450 ? "outbuilding" : "other";
  if (!info.main) return area < 900 ? "outbuilding" : info.front === "house" ? "house" : info.front;
  if (info.front === "house" && area < 300) return "outbuilding";
  return info.front;
}

/**
 * The look of a structure: wall finish (boards, shingle, brick, tan, stucco or block), paint, trim and
 * door colours, window shape and roof tint. All illustration; the assessor style and year only steer it.
 */
export function lookOf(row, cls, info, area = 0) {
  const seed = hash(row);
  const mark = LANDMARKS[info?.listed?.id];
  if (mark) return {...publicLook(seed, cls, info), ...mark, landmark: true};
  if (HOMES.has(cls)) return homeOf(seed, cls, info, area);
  const given = GIVEN[info?.address];
  if (given) return {...publicLook(seed, cls, info), ...given, given: true};
  if (PUBLIC.has(cls) && !info?.walls) return publicLook(seed, cls, info);
  const year = info?.year || 0;
  const style = periodStyle(info?.style);
  let finish;
  const r = (seed >>> 8) % 100;
  if (cls === "house" || cls === "threedecker" || cls === "outbuilding" || cls === "other")
    finish = cls === "outbuilding" ? (r < 70 ? "boards" : "stucco") :
      r < 66 ? "boards" : r < 84 ? "shingle" : year && year < 1950 && r < 93 ? "brick" : "stucco";
  else if (cls === "apartment") finish = r < 55 ? "brick" : r < 80 ? "tan" : "stucco";
  else if (cls === "shop") finish = r < 50 ? "brick" : r < 70 ? "tan" : "stucco";
  else if (cls === "office" || cls === "civic") finish = r < 45 ? "brick" : r < 70 ? "tan" : "stucco";
  else finish = r < 60 ? "block" : r < 80 ? "brick" : "stucco";
  if (info?.walls && cls !== "outbuilding") finish = WALLS.find(([re]) => re.test(info.walls))[1];
  else if (info && !info.walls && cls === "civic") finish = "brick"; // schools, churches and the University are mostly brick here: illustration
  const cover = info?.roof && COVERS.find(([re]) => re.test(info.roof));
  const masonry = finish === "brick" || finish === "tan";
  const wall = masonry ? BRICK[(seed >>> 4) % BRICK.length] :
    finish === "stucco" || finish === "block" ? STUCCO[(seed >>> 4) % STUCCO.length] : PAINT[(seed >>> 10) % PAINT.length];
  // An older masonry block (before 1950, or of no recorded year) keeps punched windows with stone sills
  // and lintels even where its assessor style reads as an office: the detail bays take an apartment
  // style word for it (bayStyle) and its far walls the single-window mask.
  const oldMasonry = masonry && cls !== "industrial" && (!year || year < 1950);
  const shape = cls === "industrial" || (cls === "office" && !oldMasonry) || style === "MODERN" || style === "CONDO-MID" ||
    (year >= 1960 && cls !== "house") ? "modern" :
    cls === "threedecker" || cls === "apartment" || cls === "shop" || /COLONIAL/.test(style) ? "paired" : "single";
  const bayStyle = oldMasonry && /MODERN|CONTEMP|CONDO-?MID|OFFICE|LAB/.test(style) ? "APARTMENT" : style;
  return {
    seed, finish, wall, shape, year, style, bayStyle,
    kind: finish === "boards" || finish === "shingle" ? "wood" : masonry ? "brick" : "stucco",
    trim: trimFor(wall, seed),
    accent: ACCENT[(seed >>> 3) % ACCENT.length],
    roofTint: cover ? cover[1][(seed >>> 6) % cover[1].length] : ROOFS[(seed >>> 6) % ROOFS.length],
    flatTint: Array(3).fill(0.62 + ((seed >>> 20) % 10) * 0.025),
  };
}

const HOMES = new Set(["house", "threedecker", "outbuilding", "other"]), PUBLIC = new Set(["shop", "office", "civic", "industrial", "apartment"]);

/** A home in its family (styles.mjs). A garage or shed has the wall and paint of the house on its parcel. */
function homeOf(seed, cls, info, area) {
  const own = !info || info.main || cls !== "outbuilding", row = own ? seed : hash(info.house);
  const found = familyOf(info, (own ? info?.listed : info.houseListed)?.style) || {key: "colonial", from: "", word: ""};
  const home = homeLook(row, found.key, {year: info?.year, big: area > 1900, word: found.word, garage: cls === "outbuilding"});
  const given = GIVEN[info?.address];
  if (given) Object.assign(home, {shutters: false, group: "one"}, given, {given: true});
  const wood = home.finish === "boards" || home.finish === "shingle";
  // A garage is wood, or brick beside a brick house, and has no shutters.
  return {...home, seed, styleFrom: found.from, style: home.period, bayStyle: home.period, kind: wood ? "wood" : home.finish,
    shape: found.key === "modern" ? "modern" : home.shutters && cls !== "outbuilding" ? "shuttered" : home.group === "pair" ? "paired" : "single",
    shutters: home.shutters && cls !== "outbuilding", stone: home.finish === "brick" ? "#9a5546" : home.trim, flatTint: Array(3).fill(0.62 + ((seed >>> 20) % 10) * 0.025)};
}

/** A shop, office, school, church or block of flats: Belmont's red brick with light stone (styles.mjs). */
function publicLook(seed, cls, info) {
  const year = info?.year || 0, finish = publicFinish(cls, info?.listed?.style, ((seed >>> 8) % 1000) / 1000), masonry = finish !== "stucco" && finish !== "block";
  const modern = cls === "industrial" || year >= 1960 || /Modern|Contemporary|International|Art Deco/.test(info?.listed?.style?.join() || "");
  return {seed, finish, year: modern ? year : Math.min(year || 1930, 1950), style: modern ? "MODERN" : "COLONIAL", bayStyle: modern ? "MODERN" : "COLONIAL",
    wall: finish === "brick" ? BRICK_TINTS[(seed >>> 4) % BRICK_TINTS.length] : finish === "stone" ? "#e6e0d6" : masonry ? "#dfe0e4" : STUCCO[(seed >>> 4) % STUCCO.length],
    kind: finish === "stone" ? "stone" : masonry ? "brick" : "stucco", shape: modern ? "modern" : "single", group: "one", panes: [[3, 2], [3, 2]], shutters: false,
    trim: modern ? "#dcd8cf" : "#f3efe4", stone: STONE_TRIM[(seed >>> 6) % STONE_TRIM.length], accent: modern ? "#3b4044" : ACCENT[(seed >>> 3) % 4], door: ACCENT[(seed >>> 3) % ACCENT.length],
    roofTint: SLATES[(seed >>> 6) % SLATES.length], flatTint: Array(3).fill(0.62 + ((seed >>> 20) % 10) * 0.025)};
}

/** Roof form and pitch (rise over half span), from the class and assessor style. Illustration. */
export function roofOf(cls, info, box, seed) {
  const style = info?.style || "";
  const rect = box.fill > 0.86;
  if (cls === "threedecker" || cls === "apartment" || cls === "shop" || cls === "office" || cls === "industrial")
    return {form: "flat"};
  if (cls === "civic") return /Church/i.test(style) && box.W < 40 ? {form: "gable", pitch: 1.0} : {form: "flat"};
  if (/Built Up|Rubber|Roll/.test(info?.roof || "")) return {form: "flat"};
  if (box.W > 24 || box.fill < 0.6) return {form: "flat"};
  if (cls === "outbuilding") return rect && box.W < 14 ? {form: "gable", pitch: 0.45} : {form: "flat"};
  if (/Modern|Contemp/i.test(style)) return {form: "flat"};
  let pitch = 0.72;
  if (/Cape/i.test(style)) pitch = 0.92;
  else if (/Ranch|Split|^1 St/i.test(style)) pitch = 0.45;
  else if (/^[12]\.5 St/i.test(style)) pitch = 0.9;
  else if (/Bungalow/i.test(style)) pitch = 0.62;
  // An irregular outline under one ridge would make a steep tower of a roof: keep it low.
  if (!rect) pitch *= 0.6;
  const hip = rect && ((/Ranch|Bungalow|^1 St/i.test(style) && seed % 3 === 0) || (/Col|Convent|Family|^2 St/i.test(style) && seed % 7 === 0));
  return {form: hip ? "hip" : "gable", pitch};
}

// ---------- the plan ----------

/**
 * A structure's drawing plan, or null when it is drawn as a plain marker.
 *   b      walk tile structure [row, struct, imageryDate, imagery, type, rings]
 *   box    {base, top, height} from meshes.boxOf (height null when none is recorded)
 *   info   fronts table entry or null
 *   ground (x, y) -> z
 *   measured  the roof in the laser survey (roofs.mjs roofTable), or null: its faces, or that it is flat
 *   index  the street index (streetIndex), when known: a masonry block's ground storey is set to the
 *          street it fronts
 * Returns {row, cls, look, roof, base, floor, eave, top, levels, storey, rings, walls, drawnFrom, ...}.
 * With a measured roof, roof.form is "measured", the walls follow it (w.tops, roofs.mjs wallTop), each wall has its
 * own number of storeys (w.levels), and steps are the walls between two of its faces.
 * walls: [{x0, y0, x1, y1, len, nx, ny, z0, z1, body}] where z0/z1 are the tops at each end (a gable end
 * rises to its peak), and body is true for a wall that carries storeys of windows.
 */
export function plan(b, box, info, ground, index = null, measured = null) {
  if (!index || b.whole || !measured?.raw || !drawnFaces(measured).thin) return planned(b, box, info, ground, index, measured);
  // A roof drawn on to the edge of the house changes the walls. The storeys, the front door and the porch stay as the measured roof puts them.
  const was = planned(b, box, info, ground, index, {...measured, drawn: measured.shape}), at = was ? frontWall(was, index) : -1, w = was?.walls[at];
  if (!w || w.layout || COMMERCIAL.has(was.cls) || was.cls === "industrial") return planned(b, box, info, ground, index, measured, was && {eave: was.eave});
  was.front = at;
  const porch = porchLevels(was), p = planned(b, box, info, ground, index, measured, {eave: was.eave, front: w});
  const k = p ? p.walls.findIndex(o => o.body && Math.hypot(o.x0 - w.x0, o.y0 - w.y0) < 0.1 && Math.hypot(o.x1 - w.x1, o.y1 - w.y1) < 0.1) : -1;
  return k < 0 ? p : Object.assign(p, {keep: {front: k, porch}});
}

/** The plan itself. keep: what stays from the plan under the measured roof, the height of its eaves and the wall with the front door, whole. */
function planned(b, box, info, ground, index, measured, keep = null) {
  // Only the tallest of a building's measured roof levels (meshes.mjs roofParts) has the storeys on record.
  if (b.whole && info && b.part < b.levels.parts.length - 1) info = {...info, stories: 0};
  // A wall between two parts looks into the building, so no door or shopfront goes on it.
  const inner = w => !!b.whole && b.whole.some(poly => inRings(((w.x0 + w.x1) / 2 + w.nx * 1.5) * 10, ((w.y0 + w.y1) / 2 + w.ny * 1.5) * 10, poly));
  const shapes = outlines(b);
  if (!shapes.length) return null;
  const main = shapes[0];
  const area = shapes.reduce((a, s) => a + s.area, 0);
  const cls = classOf(info, area);
  let top = box.top, drawnFrom = 0, shed = false;
  if (box.height === null) {
    // Height not recorded: only the largest structure on its parcel, with assessor storeys, is raised.
    const st = info && info.main && info.stories > 0 && area >= 250 ? info.stories : 0;
    // A small outbuilding with neither (a garage or shed) is drawn as one low storey under a roof, as
    // labelled illustration, rather than as a pale sheet on the lawn.
    if (!st && cls === "outbuilding" && area >= 60 && area <= 900) shed = true;
    else if (!st) return null;
    else drawnFrom = st;
  }
  const obb = orientedBox(main.pts, main.area);
  let hiGround = -Infinity, loGround = Infinity;
  for (const s of shapes)
    for (const [x, y] of s.pts) {
      const g = ground(x, y);
      hiGround = Math.max(hiGround, g);
      loGround = Math.min(loGround, g);
    }
  const look = lookOf(b[0], cls, info, area);
  const low = shed || cls === "outbuilding" ? 0.35 : look.kind === "wood" ? 1.75 : COMMERCIAL.has(cls) || cls === "industrial" ? 0.35 : 0.9;
  // Where the first floor meets a slope. A wood house sits on a foundation above its highest ground.
  // A shop or office stands at the foot of its street wall, and each shopfront along that wall then
  // steps up with the pavement (frontSegments). Any other masonry building stands above the highest
  // ground along its front, and lets the slope behind cover no more than SILL_FT, so no window or door
  // is under the ground. Where a wall stands well above its ground, shell.mjs draws a lower storey.
  const street = look.kind === "wood" ? null : frontGround(main.pts, index, ground, inner);
  const low1 = Math.max(box.base + 0.3, (street ? street.lo : Math.min(hiGround, loGround + 2.5)) + low);
  let floor, roof = b.whole || measured?.flat ? {form: "flat"} : roofOf(cls, info, obb, look.seed); // a measured level is flat
  // A measured roof: its walls come first, as they give the height of the eaves.
  let surveyed = measured?.raw && !b.whole && shapes.length === 1 && !main.holes && !drawnFrom ? roofWalls(measured, main.pts, keep?.front) : null;
  if (surveyed && keep) surveyed.eave = keep.eave;
  if (surveyed) {
    if (shed) shed = false;
    top = surveyed.eave + 1.2;
    roof = {form: "flat"}; // for the fit of the floor below
  }
  if (look.kind === "wood") floor = Math.max(box.base + 0.3, hiGround + low);
  else {
    const want = COMMERCIAL.has(cls) || cls === "industrial" ? (street ? street.hi - STEP_FT : hiGround - SILL_FT)
      : Math.max(street ? street.hi : loGround, hiGround - SILL_FT);
    // The roof stays at its recorded height, so the floor never rises so far that a storey is lost.
    const wall = 7.7 * Math.max(1, info && info.main ? Math.floor((info.stories || 1) + 0.01) : 1) + 0.4;
    const need = roof.form === "flat" ? wall + 1.2 : Math.min(wall + obb.W * roof.pitch, wall / 0.52);
    const room = box.height === null ? Infinity : top - need;
    floor = Math.max(low1, Math.min(want + low, room));
  }
  if (surveyed) {
    // The lowest storey needs a door's height under the eaves.
    floor = Math.max(box.base + 0.3, Math.min(floor, surveyed.eave - 7.7));
    top = measured.drawn.top;
    if (surveyed.eave - floor < 5) return null;
  }
  if (shed) {
    const eave = floor + 8.5;
    top = roof.form !== "flat" ? eave + Math.min(obb.W * roof.pitch, 5) : eave + 1;
  } else if (drawnFrom) {
    const levels = Math.max(1, Math.floor(drawnFrom + 0.01));
    const attic = drawnFrom - levels > 0.2;
    const eave = floor + levels * (cls === "shop" || cls === "industrial" ? 12 : 10);
    if (roof.form !== "flat") top = eave + Math.min(obb.W * roof.pitch, attic ? 12 : 9);
    else top = eave + 2;
  }
  if (top - floor < (surveyed ? 5 : 6)) return null;
  // Fit the roof inside the height: the eave keeps at least one 7.5 ft storey under it.
  let rise = 0;
  if (surveyed) {
    roof = {form: "measured", shape: measured.drawn};
    rise = top - surveyed.eave;
  } else if (roof.form !== "flat" && shapes.length === 1 && !main.holes) {
    rise = Math.min(obb.W * roof.pitch, 0.48 * (top - floor), top - floor - 7.5);
    if (rise < 2.5) roof = {form: "flat"};
  } else roof = {form: "flat"};
  const eave = surveyed ? surveyed.eave : roof.form === "flat" ? top : top - rise;
  // Storeys: the assessor count when it fits the wall, else the height over 10.5 ft.
  const wallH = eave - floor - (roof.form === "flat" ? 1.6 : 0.4);
  const seen = b.whole && b.part === b.levels.parts.length - 1 ? look.levels : 0; // counted in a photograph
  let levels = seen || (info && info.main && info.stories >= 1 ? Math.floor(info.stories + 0.01) : 0);
  if (!seen && (!levels || wallH / levels < 7.6 || wallH / levels > 14.5))
    levels = Math.max(1, Math.round(wallH / (cls === "industrial" ? 14 : STOREY_FT)));
  if (!seen && wallH / levels > 14.5) levels = Math.ceil(wallH / 13);
  let storey = wallH / levels, groundH = storey;
  if (COMMERCIAL.has(cls)) {
    // A shop or office block: a tall ground storey for the shopfronts, the upper storeys share the rest.
    if (levels === 1) groundH = wallH;
    else {
      groundH = Math.min(15, Math.max(13.5, storey));
      if ((wallH - groundH) / (levels - 1) < 8.5) groundH = Math.max(storey, wallH - (levels - 1) * 8.5);
      // Where the street climbs along the front, the shops need a taller ground storey to reach its high
      // end. The room comes from the storeys over them, down to 7.6 ft each, or from a storey that no
      // record gives.
      const need = street ? street.hi + 0.35 + SHOP_FT - floor : 0;
      if (need > groundH) {
        const recorded = info && info.main ? Math.floor((info.stories || 0) + 0.01) : 0;
        while (levels > Math.max(1, recorded) && wallH - need < (levels - 1) * 7.6) levels--;
        groundH = levels === 1 ? wallH : Math.max(groundH, Math.min(need, wallH - (levels - 1) * 7.6));
      }
      if (levels > 1) storey = (wallH - groundH) / (levels - 1);
    }
  }
  const walls = [];
  const rings = [];
  for (const s of surveyed ? [] : shapes) {
    let pts = s.pts;
    const tops = [];
    if (roof.form === "gable" && s === main) {
      // Insert the points where the outline crosses the ridge line, so each wall is planar.
      const side = ([x, y]) => -(x - obb.cx) * obb.ay + (y - obb.cy) * obb.ax;
      const out = [];
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i], q = pts[(i + 1) % pts.length], sp = side(p), sq = side(q);
        out.push(p);
        if ((sp > 0.05 && sq < -0.05) || (sp < -0.05 && sq > 0.05)) {
          const t = sp / (sp - sq);
          out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
        }
      }
      pts = out;
      for (const p of pts) tops.push(eave + rise * Math.max(0, 1 - Math.abs(side(p)) / obb.W));
    } else for (let i = 0; i < pts.length; i++) tops.push(eave);
    rings.push({pts, tops, main: s === main});
    for (let i = 0; i < pts.length; i++) {
      const j = (i + 1) % pts.length;
      const [x0, y0] = pts[i], [x1, y1] = pts[j];
      const len = Math.hypot(x1 - x0, y1 - y0);
      if (len < 0.05) continue;
      // Counter-clockwise ring: the outward normal is to the right of the direction of travel.
      walls.push({x0, y0, x1, y1, len, nx: (y1 - y0) / len, ny: -(x1 - x0) / len, z0: tops[i], z1: tops[j],
        body: !shed && len >= 5.5 && wallH >= 6.5, g: Math.min(ground(x0, y0), ground(x1, y1)), ring: rings.length - 1});
    }
    if (b.whole) for (const w of walls) w.inner = inner(w);
    if (!shed) facets(walls.filter(w => w.ring === rings.length - 1), wallH, ground);
  }
  // How many storeys stand under a height, with a foot of the last one lost to the eaves at most.
  const under = z => {
    let n = 0;
    while (n < 40 && floor + groundH + n * storey <= z + 1.4) n++;
    return n;
  };
  const steps = [];
  if (surveyed) {
    rings.push({pts: main.pts, tops: main.pts.map(() => eave), main: true});
    for (const w of surveyed.walls) {
      const {x0, y0, x1, y1} = w;
      w.levels = under(w.low);
      walls.push(Object.assign(w, {body: w.len >= 5.5 && w.levels > 0, g: Math.min(ground(x0, y0), ground(x1, y1)), ring: 0}));
    }
    facets(walls, wallH, ground);
    for (const w of walls) if (w.facet) w.body = (w.levels = Math.max(0, w.levels)) > 0;
    for (const s of measured.drawn.steps) {
      const lo = Math.max(...s.lo.map(p => p[1])), hi = Math.min(...s.hi.map(p => p[1]));
      // The storeys that show over the lower roof, from the first whose floor clears it.
      let from = 0;
      while (from < 40 && floor + levelZ({ground: groundH, storey}, from) < lo - 1) from++;
      steps.push({...s, from, levels: s.len >= 5.5 ? under(hi) : 0, dormer: (cls === "house" || cls === "threedecker") && s.len >= 3 && s.len < 30 && hi - lo >= 3 && hi - lo < 8 ? [lo, hi] : null});
    }
  }
  const made = {row: b[0], cls, look, steps, roof: {...roof, rise, box: obb}, base: box.base, floor, eave, top, levels, storey,
    ground: groundH, wallH, rings, walls, drawnFrom, shed, area, info,
    trade: tradeOf(info), surface: ground};
  setWalls(made);
  return made;
}

/** The walls under a measured roof, whole between corners and steps, and the height of most of its eaves. */
function roofWalls(rec, pts, front = null) {
  const shape = drawnFaces(rec), walls = [];
  shape.top ??= Math.max(...shape.faces.flatMap(f => f.pts.map(p => p[2])));
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length], len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (len < 0.05) continue;
    const whole = wallTop(shape, p, q);
    if (!whole) return null;
    // One wall under each height of roof: a wing of one storey has its own wall beside the two storeys of the house.
    const ex = (q[0] - p[0]) / len, ey = (q[1] - p[1]) / len;
    let cuts = stepsIn(whole, 3).filter(u => u > 1 && u < len - 1);
    if (front) {
      // The wall with the front door keeps its ends, and no step divides it.
      const [[f0, d0], [f1, d1]] = [[front.x0, front.y0], [front.x1, front.y1]].map(([x, y]) => [(x - p[0]) * ex + (y - p[1]) * ey, Math.abs((y - p[1]) * ex - (x - p[0]) * ey)]);
      if (Math.max(d0, d1) < 0.1 && f0 > -0.1 && f1 < len + 0.1 && f1 > f0) cuts = [...cuts.filter(u => u < f0 - 0.1 || u > f1 + 0.1), f0, f1].filter(u => u > 0.1 && u < len - 0.1).sort((a, b) => a - b);
    }
    cuts = [0, ...cuts, len];
    for (let k = 0; k + 1 < cuts.length; k++) {
      const u0 = cuts[k], u1 = cuts[k + 1], tops = cutTop(whole, u0, u1);
      if (tops.length < 2) return null;
      walls.push({x0: p[0] + ex * u0, y0: p[1] + ey * u0, x1: p[0] + ex * u1, y1: p[1] + ey * u1, len: u1 - u0, nx: ey, ny: -ex,
        tops, z0: tops[0][1], z1: tops[tops.length - 1][1], low: Math.min(...tops.map(t => t[1]))});
    }
  }
  // The height at which half the length of the walls is lower, leaving out short ones.
  const long = walls.filter(w => w.len >= 5).sort((a, b) => a.low - b.low), all = long.length ? long : walls;
  let left = all.reduce((a, w) => a + w.len, 0) / 2;
  const eave = (all.find(w => (left -= w.len) <= 0) || all[all.length - 1]).low;
  return {walls, eave};
}

/** Brick of either color, or fieldstone. */
export const isMasonry = finish => finish === "brick" || finish === "tan" || finish === "stone";

const SILL_FT = 2.5; // the foot of a window over its floor: ground this high against a wall covers no glass
const STEP_FT = 4;   // how far the shopfronts along one street wall may step up from its lowest one
const SHOP_MAX_FT = 18; // a taller ground storey is a shopfront with windows over it
const SHOP_FT = 8.4; // the least height of a shopfront: a door, its transom and a sign board

/** For each window bay of a wall, whether the slope outside covers the glass of a storey whose floor is at `floor`, or steps or a porch stand in front of it. */
export function coveredBays(p, w, floor = p.floor) {
  // Shutters may stand behind a rail. The window itself may not.
  const {n, slot, inset} = bays(w), half = Math.min(p.look.group === "one" ? 3.2 : 6.5, slot - 0.22) / 2;
  return Array.from({length: n}, (_, i) => !w.facet && !!p.surface &&
    (groundAlong(p.surface, w, inset + slot * i, inset + slot * (i + 1)) > floor + SILL_FT + 0.5 ||
      behindSteps(w, inset + slot * (i + 0.5) - half, inset + slot * (i + 0.5) + half, floor)));
}

/** The lowest drawn ground along a wall, a foot out from its face. */
function groundUnder(ground, w) {
  let z = Infinity;
  const n = Math.max(1, Math.ceil(w.len / 5));
  for (let k = 0; k <= n; k++) z = Math.min(z, ground(w.x0 + (w.x1 - w.x0) * k / n + w.nx, w.y0 + (w.y1 - w.y0) * k / n + w.ny));
  return z;
}

/**
 * How one wall meets its own ground: {foot, rows}. A building has one floor level, and where the ground falls
 * away under a wall that would leave tall blank stone below the first windows. So the wall gets its own storeys
 * from `foot` up to the floor over the first storey: rows of {z, h}, lowest first. On masonry the first storey
 * itself reaches down. A wood house keeps its floor and foundation, and a drop of a whole storey becomes a
 * lower one. Illustration, like every window: the height of the building is not changed.
 */
export function wallRows(p, w) {
  if (w.rows) return w.rows;
  const plain = {foot: p.floor, rows: [{z: p.floor, h: p.ground}]};
  if (!p.surface || !w.body || p.shed) return plain;
  const lo = w.runLo ?? groundUnder(p.surface, w), hi = w.runHi ?? groundAlong(p.surface, w), wood = p.look.kind === "wood";
  const low = COMMERCIAL.has(p.cls) || p.cls === "industrial" ? 0.35 : 0.9;
  const foot = Math.max(p.base + 0.3, hi - lo > 8 ? lo + low : Math.max(lo + low, hi + low - SILL_FT)), gap = p.floor - foot;
  if (gap < (wood ? 7 : 0.6)) return (w.rows = plain);
  const over = wood ? gap : gap + p.ground, n = wood ? Math.max(1, Math.round(gap / 9.5)) : over <= 17 ? 1 : Math.ceil(over / 12.5);
  const rows = Array.from({length: n}, (_, k) => ({z: foot + over * k / n, h: over / n}));
  if (wood) rows.push(plain.rows[0]);
  return (w.rows = {foot, rows});
}

/** The highest drawn ground along a wall between u0 and u1 feet, a foot out from its face. */
export function groundAlong(ground, w, u0 = 0, u1 = w.len) {
  let z = -Infinity;
  const n = Math.max(1, Math.ceil((u1 - u0) / 5));
  for (let k = 0; k <= n; k++) {
    const t = (u0 + (u1 - u0) * k / n) / w.len;
    z = Math.max(z, ground(w.x0 + (w.x1 - w.x0) * t + w.nx, w.y0 + (w.y1 - w.y0) * t + w.ny));
  }
  return z;
}

/** Where a gable that stands high enough over the storeys has its one or two attic windows: {mid, half, count, z}, or null. */
export function atticSpot(w, zBody) {
  const z = zBody + 7.5;
  // The widest part of the gable that is 7 feet over the storeys.
  let best = null, from = null;
  const n = Math.ceil(w.len / 0.5);
  for (let i = 0; i <= n + 1; i++) {
    const u = Math.min(w.len, i * w.len / n), high = i <= n && topAt(w.tops, u) >= z;
    if (high && from === null) from = u;
    if (!high && from !== null) {
      const to = Math.min(w.len, (i - 1) * w.len / n);
      if (!best || to - from > best[1] - best[0]) best = [from, to];
      from = null;
    }
  }
  if (!best || best[1] - best[0] < 3.6) return null;
  const count = best[1] - best[0] >= 8.5 ? 2 : 1;
  return {mid: (best[0] + best[1]) / 2, half: count * 2.1, count, z};
}

/** Classes whose street walls carry shopfronts on a tall ground storey. */
export const COMMERCIAL = new Set(["shop", "office"]);

/** Height above the floor of storey `level`, and that storey's height. */
export function levelZ(p, level) {
  return level <= 0 ? 0 : p.ground + (level - 1) * p.storey;
}
export function storeyH(p, level) {
  return level <= 0 ? p.ground : p.storey;
}

/**
 * Curved and many-sided runs: consecutive short walls (under 9 ft) that turn less than 45 degrees
 * between them. Each wall in a run of at least 10 ft is a facet: it carries the run's window rhythm
 * (w.run = [offset along the run, run length]) in the painted far walls, so a rounded corner keeps
 * its windows and storey lines instead of going blank.
 */
function facets(ring, wallH, ground) {
  const n = ring.length;
  if (n < 3 || wallH < 6.5) return;
  const short = w => w.len < 9;
  const turn = (a, b) => Math.acos(Math.max(-1, Math.min(1, a.nx * b.nx + a.ny * b.ny)));
  const joined = i => short(ring[i]) && short(ring[(i + 1) % n]) && turn(ring[i], ring[(i + 1) % n]) < Math.PI / 4;
  // Start at a wall that does not continue the previous one.
  let start = -1;
  for (let i = 0; i < n; i++) if (!joined((i + n - 1) % n)) { start = i; break; }
  if (start < 0) start = 0; // a fully round ring: one run all the way round
  for (let k = 0; k < n;) {
    const run = [ring[(start + k) % n]];
    while (k + run.length < n && joined((start + k + run.length - 1) % n)) run.push(ring[(start + k + run.length) % n]);
    k += run.length;
    const total = run.reduce((a, w) => a + w.len, 0);
    if (run.length < 2 || total < 10) continue;
    let u = 0;
    const lo = Math.min(...run.map(w => groundUnder(ground, w))), hi = Math.max(...run.map(w => groundAlong(ground, w)));
    for (const w of run) {
      [w.runLo, w.runHi] = [lo, hi]; // one row of windows all the way round
      w.run = [u, total];
      w.facet = true;
      w.body = true;
      u += w.len;
    }
  }
}

/** Every body wall that faces a street within 60 ft of its centreline: shopfront walls on a corner block. */
export function streetWalls(p, index) {
  if (!index) return [];
  const out = [];
  p.walls.forEach((w, k) => {
    if (!w.body || w.inner || w.facet || w.len < 9) return;
    if (k === p.front) return void out.push(k);
    const f = facing(index, w);
    if (w.shops || f && f.d < 60) { // within 60 ft of a street, or with shops in a photograph
      w.street = true;
      w.streetD ??= f?.d ?? 60;
      out.push(k);
    }
  });
  return out;
}

// ---------- streets: which wall faces one ----------

/** A grid of street centreline segments (feet) from data.streets.paths (tenths). */
export function streetIndex(paths, cell = 120) {
  const grid = new Map();
  for (const [name, line, major] of paths || []) {
    for (let k = 0; k + 3 < line.length; k += 2) {
      const s = {x0: line[k] / 10, y0: line[k + 1] / 10, x1: line[k + 2] / 10, y1: line[k + 3] / 10, name, major};
      const i0 = Math.floor(Math.min(s.x0, s.x1) / cell), i1 = Math.floor(Math.max(s.x0, s.x1) / cell);
      const j0 = Math.floor(Math.min(s.y0, s.y1) / cell), j1 = Math.floor(Math.max(s.y0, s.y1) / cell);
      for (let i = i0; i <= i1; i++)
        for (let j = j0; j <= j1; j++) {
          const key = i + "," + j;
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key).push(s);
        }
    }
  }
  return {
    near(x, y, r) {
      const out = new Set();
      for (let i = Math.floor((x - r) / cell); i <= Math.floor((x + r) / cell); i++)
        for (let j = Math.floor((y - r) / cell); j <= Math.floor((y + r) / cell); j++)
          for (const s of grid.get(i + "," + j) || []) out.add(s);
      return out;
    },
  };
}

/** Distance from a wall's midpoint, straight out along its normal, to the first street centreline. */
export function facing(index, w, max = 75) {
  const mx = (w.x0 + w.x1) / 2, my = (w.y0 + w.y1) / 2;
  let best = null;
  for (const s of index.near(mx + w.nx * max / 2, my + w.ny * max / 2, max / 2 + 10)) {
    const ex = s.x1 - s.x0, ey = s.y1 - s.y0;
    const den = w.nx * ey - w.ny * ex;
    if (Math.abs(den) < 1e-6) continue;
    const t = ((s.x0 - mx) * ey - (s.y0 - my) * ex) / den;
    const u = ((s.x0 - mx) * w.ny - (s.y0 - my) * w.nx) / den;
    if (t <= 0 || t > max || u < -0.02 || u > 1.02) continue;
    const el = Math.hypot(ex, ey);
    const along = Math.abs(w.nx * ex + w.ny * ey) / el; // 0 when the street runs along the wall
    if (along > 0.55) continue;
    if (!best || t < best.d) best = {d: t, name: s.name, major: s.major, square: 1 - along};
  }
  return best;
}

/**
 * The ground at the foot of the wall of an outline `pts` that a front door would go on (frontWall's
 * choice, made on the bare outline before a plan exists): {lo, hi}, its lower end and the highest ground
 * along it. Null when no wall looks at a street within 70 ft, or without a street index.
 */
export function frontGround(pts, index, ground, inner = () => false) {
  if (!index || !pts || pts.length < 3) return null;
  let best = null, score = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length];
    const len = Math.hypot(x1 - x0, y1 - y0);
    if (len < 7.5) continue;
    const w = {x0, y0, x1, y1, len, nx: (y1 - y0) / len, ny: -(x1 - x0) / len};
    const f = facing(index, w);
    if (!f || f.d > 70 || inner(w)) continue;
    const sc = Math.min(len, 40) * 0.6 - f.d * 0.5 + (f.name ? 6 : 0) + f.major * 4 + f.square * 8;
    if (sc > score) [score, best] = [sc, w];
  }
  return best && {lo: Math.min(ground(best.x0, best.y0), ground(best.x1, best.y1)), hi: groundAlong(ground, best)};
}

/** The wall a front door or shopfront goes on: the longest-facing, nearest wall that looks at a street. */
export function frontWall(p, index) {
  if (!index) return -1;
  // The wall with the front door in a photograph.
  const seen = p.walls.findIndex(w => w.layout?.[0].some(t => t.kind === "D"));
  if (seen >= 0) {
    Object.assign(p.walls[seen], {street: true, streetD: facing(index, p.walls[seen])?.d ?? 40});
    return seen;
  }
  if (p.keep) {
    Object.assign(p.walls[p.keep.front], {street: true, streetD: facing(index, p.walls[p.keep.front])?.d ?? 40});
    return p.keep.front;
  }
  let best = -1, score = -Infinity;
  p.walls.forEach((w, k) => {
    if (!w.body || w.inner || w.len < 7.5) return;
    const f = facing(index, w);
    if (!f || f.d > 70) return;
    const s = Math.min(w.len, 40) * 0.6 - f.d * 0.5 + (f.name ? 6 : 0) + f.major * 4 + f.square * 8;
    if (s > score) [score, best, w.streetD] = [s, k, f.d];
  });
  if (best >= 0) p.walls[best].street = true;
  return best;
}

/**
 * The window bays of a body wall: n bays of equal width, centred in the run. Shared by the painted far
 * walls and the near relief, so a window sits in the same place in both.
 */
export function bays(w) {
  if (w.run) {
    const n = Math.max(1, Math.round(w.run[1] / BAY_FT));
    return {n, slot: w.run[1] / n, inset: 0};
  }
  // Keep windows clear of the corners: a margin at each end, and no window at all on a wall too short
  // to hold a whole one (no slivers against a corner board or a step in the outline).
  const inset = w.len >= 12 ? 0.9 : 0.55, usable = w.len - 2 * inset;
  if (usable < 4.4) return {n: 0, slot: w.len, inset: 0};
  const n = w.bayCount || Math.max(1, Math.round(usable / BAY_FT));
  return {n, slot: usable / n, inset};
}

// ---------- commercial frontage: a row of storefront buildings (illustration) ----------

const SEG_BRICK = BRICK_TINTS;
const SEG_PAINT = ["#f0e2c0", "#e0c89a", "#bcd6c0", "#f3e8cf", "#aecbd6", "#ecc894", "#e0b79c", "#f8efda"];
const SEG_ACCENT = ["#1f5a40", "#8a2326", "#1f4377", "#2f2e2c", "#6b4a26", "#2f6650", "#a0651c", "#513a5c", "#14676a"];
const SEG_TRIM = ["#e9e1cf", "#d8cfbf", "#c9c0b0", "#efe9dc"];

/**
 * A long street wall of a shop or office record drawn as a row of storefront buildings, 25 to 40 ft
 * each: its own finish and tone, shop colour, cornice profile and parapet step, with a pier between.
 * The two end segments keep the structure's own finish so the corners match its side walls. Each shopfront
 * stands on the pavement in front of it: `floor` to `shopTop`. It fills the first storey, or the next one up
 * where the building's first storey is under this street. A taller gap gets rows of windows (`mids`) over the
 * shop. The building's own storeys go on from `line`, at level `from`. Returns
 * [{u0, u1, floor, shopTop, mids, line, from, shut, finish, wall, accent, trim, cornice, parapet, awning, seed}]; illustration throughout.
 */
export function frontSegments(p, w, wi) {
  const L = p.look;
  const seed0 = hash(p.row * 131 + wi * 7 + 3);
  const target = 25 + (seed0 % 16);
  let m = w.len < 34 ? 1 : Math.max(1, Math.round(w.len / target));
  // Uneven widths: each cut moves up to a fifth of a segment.
  const doors = p.trade?.doors && wi === p.front ? p.trade.doors : null;
  const cuts = [0];
  if (doors) {
    // A small office at one end, where there is room, then the doors, and plain windows along what is left.
    const office = w.len >= doors[0] + 14 ? Math.min(16, w.len * 0.36) : 0, row = Math.min(w.len - office, doors[2] * doors[4] + 3);
    const marks = office ? [office] : [];
    if (w.len - office - row > 9) marks.push(office + row);
    cuts.push(...(seed0 % 2 ? marks : marks.map(u => w.len - u).reverse()));
  } else for (let i = 1; i < m; i++) cuts.push((i + (((hash(seed0 + i) % 1000) / 1000) - 0.5) * 0.4) * w.len / m);
  cuts.push(w.len);
  m = cuts.length - 1;
  const doorAt = !doors ? -1 : m === 1 ? 0 : m === 2 ? (w.len >= doors[0] + 14 ? (seed0 % 2 ? 1 : 0) : 0) : 1;
  const out = [];
  const zG = p.floor + p.ground;
  for (let i = 0; i < m; i++) {
    const h = hash(seed0 * 17 + i * 101);
    // Where no storey leaves room for a shopfront, `shut` leaves the wall plain.
    const foot = p.surface ? groundAlong(p.surface, w, cuts[i], cuts[i + 1]) + 0.35 : p.floor;
    let from = 1, line = zG;
    while (from < (w.levels ?? p.levels) && foot > line - SHOP_FT + 0.8) line = zG + p.storey * from++;
    const shut = foot > line - SHOP_FT + 0.8;
    if (shut) [from, line] = [1, zG];
    const floor = shut ? p.floor : Math.min(line - SHOP_FT, foot), room = line - floor, mids = [];
    let shopTop = line;
    if (!shut && room > SHOP_MAX_FT) {
      const n = Math.ceil((room - SHOP_MAX_FT) / 11), h = Math.max(7, Math.min(11, (room - 11) / n));
      shopTop = line - n * h;
      for (let k = 0; k < n; k++) mids.push({z: shopTop + k * h, h});
    }
    const windows = doors && m === 3 && i === (seed0 % 2 ? 2 : 0);
    if (windows && !shut) mids.splice(0, mids.length, {z: floor, h: line - floor}), shopTop = floor;
    const end = i === 0 || i === m - 1;
    const r = h % 100;
    const finish = end && m > 1 ? L.finish : m === 1 ? L.finish : r < 88 ? "brick" : r < 95 ? "tan" : "stucco";
    const masonry = isMasonry(finish);
    out.push({
      u0: cuts[i], u1: cuts[i + 1], floor, shopTop, mids, line, from, shut, finish, seed: h,
      wall: finish === L.finish && end ? L.wall : finish === "tan" ? "#dfe0e4" : masonry ? SEG_BRICK[(h >>> 5) % SEG_BRICK.length] : SEG_PAINT[(h >>> 5) % SEG_PAINT.length],
      accent: SEG_ACCENT[(h >>> 9) % SEG_ACCENT.length],
      trim: SEG_TRIM[(h >>> 13) % SEG_TRIM.length],
      cornice: p.roof.form === "flat" ? (h >>> 17) % 3 : 1,
      parapet: p.roof.form !== "flat" ? 0 : m > 1 ? [0, 1, 2, 3, 1.5][(h >>> 19) % 5] : [0, 0, 1.5, 2.5][(h >>> 19) % 4],
      // A crown over the cornice: 0 none, 1 a raised centre panel with its own cap, 2 corner blocks.
      crown: p.roof.form === "flat" && cuts[i + 1] - cuts[i] >= 18 ? [0, 1, 2, 0, 1][(h >>> 26) % 5] : 0,
      awning: (h >>> 21) % 5 < 2,
      shape: end ? L.shape : ["paired", "single", "modern", "paired"][(h >>> 23) % 4],
      ...(p.trade?.awning === "none" ? {awning: false} : {}),
      ...(L.row ? {finish: L.finish, shape: L.shape, ...L.row} : {}),
      // One building, so one cornice; the longer part has the doors.
      ...(doors ? {doors: i === doorAt ? doors : null, windows, finish: L.finish, wall: L.wall, cornice: 1, crown: 0, parapet: p.roof.form === "flat" ? 1 : 0, trim: SEG_TRIM[seed0 % SEG_TRIM.length], one: true} : {}),
    });
  }
  return out;
}

/** Upper-storey window bays inside one shop-row segment (fronts.mjs frontSegments): shared by the
 * painted mask in the shell and the relief windows so the two line up. */
export const SEG_INSET = 0.9;
export const RECESS_FT = 6; // how far a porch is set into the house (given.mjs)
export function segBays(sg) {
  const usable = sg.u1 - sg.u0 - 2 * SEG_INSET;
  const n = Math.max(1, Math.round(usable / BAY_FT));
  return {n, slot: usable / n};
}

/**
 * Storeys of front porch on the front wall of a wood house or three-decker, or 0. Medford's two-families
 * and three-deckers often carry stacked porches; this is illustration, and only drawn with room to the
 * street (the wall is at least 30 ft from the centreline).
 */
export function porchLevels(p) {
  const k = porchAsked(p);
  return k > 1 && roomAt(p) < k * p.storey + PORCH_ROOF - PORCH_CUT ? k - 1 : k; // one storey less, where the roof of the house comes down too low
}
function porchAsked(p) {
  if (p.front < 0 || p.look.kind !== "wood" || (p.cls !== "house" && p.cls !== "threedecker")) return 0;
  const w = p.walls[p.front];
  if (!w || w.len < 15 || !(w.streetD >= 25) || bays(w).n < 2) return 0;
  if (p.keep) return Math.min(p.keep.porch, w.levels ?? p.levels);
  const levels = w.levels ?? p.levels;
  if (p.cls === "threedecker") return Math.min(3, levels);
  if (p.look.family) return Math.min(p.look.entry, levels);
  if (/TWO-FAMILY|CONVENTIONAL/.test(p.look.style) && levels >= 2) return p.look.seed % 3 ? 2 : 1;
  return p.look.seed % 4 === 0 ? 0 : 1;
}

/**
 * A front with its door in the middle needs an odd number of bays: three or five windows across, as on Belmont's
 * Colonial Revival houses. Set before anything is drawn, so the painted windows and the relief agree.
 */
export function centerFront(p) {
  const w = p.walls[p.front];
  if (!w || !p.look.center || w.facet || (p.cls !== "house" && p.cls !== "threedecker")) return;
  const {n, slot} = bays(w), usable = n * slot;
  if (n < 2 || n % 2) return;
  if (usable / (n + 1) >= 5.3) w.bayCount = n + 1;
  else if (n > 3) w.bayCount = n - 1;
}

// Feet: how far the roof of a porch stands over its top storey, how much of that can be given up, and the least and the usual fall of it.
const PORCH_ROOF = 0.9, PORCH_CUT = 1.2, FALL = [0.35, 1.2];
/** The porch on the two bays at the front door: its middle along the wall and its width. */
export function porchSpan(p, w) {
  const db = doorBay(p, w), other = db === 0 ? 1 : db - 1, {slot, inset} = bays(w);
  return {cu: inset + slot * ((db + other) / 2 + 0.5), wide: Math.min(2 * slot - 0.4, 17), side: db < other ? -1 : 1};
}
/** From the floor to the lowest edge of the house's roof over the porch. */
function roomAt(p) {
  const w = p.walls[p.front], {cu, wide} = porchSpan(p, w), a = Math.max(0, cu - wide / 2 - 0.4), b = Math.min(w.len, cu + wide / 2 + 0.4), tops = w.tops || [[0, w.z0], [w.len, w.z1]];
  const at = u => {
    for (let i = 1; i < tops.length; i++) if (u <= tops[i][0] && tops[i][0] > tops[i - 1][0]) return tops[i - 1][1] + (tops[i][1] - tops[i - 1][1]) * (u - tops[i - 1][0]) / (tops[i][0] - tops[i - 1][0]);
    return tops.at(-1)[1];
  };
  return Math.min(at(a), at(b), ...tops.filter(t => t[0] > a && t[0] < b).map(t => t[1])) - p.floor;
}
/** The roof of a porch: how far over the floor it meets the wall, how far it falls, and how far over the floor the edge of the house's roof is. */
export function porchRoof(p, levels) {
  const room = roomAt(p), full = levels * p.storey + PORCH_ROOF, top = Math.min(full, Math.max(room, 6.8));
  return {top, fall: Math.max(FALL[0], FALL[1] - (full - top)), room};
}

/**
 * A garage door on the wall of a small building that a driveway ends at, or two where it is wide enough. Drawn: no record says where the
 * doors are. onDrive(x, y) says whether a point is on a driveway. Set before anything is drawn, as with centerFront.
 */
export function garageDoors(p, onDrive) {
  if (p.cls !== "outbuilding" || p.walls.some(w => w.layout)) return 0;
  const found = [];
  for (const w of p.walls) if (w.len >= 5.5 && (w.body || p.shed || (w.low ?? w.z0) - w.g >= 6)) {
    const ex = (w.x1 - w.x0) / w.len, ey = (w.y1 - w.y0) / w.len, at = (u, o) => onDrive(w.x0 + ex * u + w.nx * o, w.y0 + ey * u + w.ny * o), on = [];
    for (let u = 0.5; u < w.len; u++) if ([2, 4, 7].some(o => at(u, o))) on.push(u);
    // A driveway that runs on away from the wall ends here. One that runs along the wall only passes it.
    if (on.length >= Math.min(6, w.len * 0.6)) found.push({w, on, ends: on.length + (on.filter(u => at(u, 13)).length >= 4 ? 100 : 0)});
  }
  const best = found.sort((a, b) => b.ends - a.ends)[0];
  let doors = 0;
  if (!best) return doors;
  // The outline of some garages has a corner in the middle of the front, so the wall beside the best one gets a door too, like a pair that swings open.
  const flush = w => w.nx * best.w.nx + w.ny * best.w.ny > 0.98 && Math.abs((w.x0 - best.w.x0) * w.nx + (w.y0 - best.w.y0) * w.ny) < 1;
  const meets = (w, x, y) => w !== best.w && flush(w) && Math.min(Math.hypot(w.x0 - x, w.y0 - y), Math.hypot(w.x1 - x, w.y1 - y)) < 0.1;
  const beside = [[best.w.x0, best.w.y0], [best.w.x1, best.w.y1]].map(([x, y]) => p.walls.find(w => meets(w, x, y)));
  // One half of such a pair, where the driveway reaches only the other half.
  for (const w of beside) if (w && !found.some(f => f.w === w) && Math.abs(w.len - best.w.len) < 1 && w.len < 10) found.push({w, on: [w.len / 2]});
  for (const {w, on} of found) if (w === best.w || flush(w)) {
    // A wall too short for a door of its own lends its width to the door beside it.
    const [less, more] = w === best.w ? beside.map(v => v && v.len < 5.5 ? v.len : 0) : [0, 0], narrow = w.len < 9.8 && less + more > 0;
    const n = w.len >= 18 && on.length >= 12 ? 2 : 1, wide = narrow ? Math.min(8.8, w.len + less + more - 1) : Math.min(8.8, (w.len - 1) / n - 1), pitch = wide + 1.2, half = wide / 2 + 0.5;
    const mid = narrow ? (w.len + more - less) / 2 : n === 2 ? w.len / 2 : Math.max(half, Math.min(w.len - half, (on[0] + on.at(-1)) / 2));
    w.layout = [Array.from({length: n}, (_, i) => ({kind: "G", count: 0, u: mid + (i - (n - 1) / 2) * pitch, wide})), []];
    [w.body, w.facet, w.levels] = [true, false, Math.max(1, w.levels ?? p.levels)];
    // The door stands over the wall that lends its width, so that wall is plain: its window was drawn by rule, not recorded.
    if (narrow) for (const v of beside) if (v && v.len < 5.5) [v.layout, v.body, v.facet, v.levels] = [[[], []], true, false, Math.max(1, v.levels ?? p.levels)];
    doors += n;
  }
  return doors;
}

/** How high a wall is between two places along it: up to its own edge of the roof, which is over the lowest edge of the building on some sides. */
function wallRoom(w, u0, u1, z) {
  if (!w.tops) return z;
  const at = u => {
    const i = Math.max(1, w.tops.findIndex(t => t[0] >= u)), [a, za] = w.tops[i - 1], [b, zb] = w.tops[i];
    return b > a ? za + (zb - za) * (u - a) / (b - a) : Math.min(za, zb);
  };
  return Math.max(z, Math.min(...Array.from({length: 9}, (_, k) => at(Math.max(0, Math.min(w.len, u0 + (u1 - u0) * k / 8))))));
}
/**
 * Where a garage door (kind "G" in w.layout) stands on its wall: {u0, u1, foot, top, trim}, or null where the wall is too low for one. `zBody` is
 * the top of the storeys there. The foot goes down to the lowest ground in front of it, and a slope covers the rest. The top is measured from the
 * highest ground, so that a car gets in, unless the ground falls so far that the door would look too tall.
 */
export function garageDoorAt(p, w, t, zBody) {
  const half = (t.wide || 8.8) / 2, u0 = t.u - half, u1 = t.u + half, ex = (w.x1 - w.x0) / w.len, ey = (w.y1 - w.y0) / w.len, high = groundAlong(p.surface, w, u0, u1) + 0.1;
  let low = Infinity;
  for (let k = 0, n = Math.ceil(u1 - u0); k <= n; k++) for (const out of [0.3, 1]) {
    const u = u0 + (u1 - u0) * k / n;
    low = Math.min(low, p.surface(w.x0 + ex * u + w.nx * out, w.y0 + ey * u + w.ny * out));
  }
  let trim = 0.6, tall = zBody - high - 0.9;
  if (tall < 5) { // too low under the lowest edge of the roof: measure this wall alone
    const over = wallRoom(w, u0, u1, zBody) - high;
    trim = over < 6.5 ? 0.3 : 0.6;
    tall = over - trim - 0.3;
    if (tall < 4) return null;
  }
  return {u0, u1, foot: low - 0.05, top: Math.min(high + Math.min(7.3, tall), Math.max(low + 8, high + 6.5)), trim};
}

/** Porch depth: up to 6.5 ft, less where the house stands close to its street. */
export function porchDepth(p) {
  const w = p.walls[p.front];
  return Math.max(4.5, Math.min(6.5, (w.streetD || 30) - 19));
}

/** The bay that holds the front door on a front wall (index), chosen so it repeats. */
export function doorBay(p, w) {
  const {n} = bays(w);
  if (n <= 1) return 0;
  if (p.look.center && n % 2) return (n - 1) / 2;
  if (n === 3 && /COLONIAL|CAPE/.test(p.look.style)) return 1;
  return p.look.seed % 2 ? 0 : n - 1;
}

/** Interior kind of a shopfront from the OpenStreetMap tag of its sign: 0 home-like (a cafe or
 * restaurant), 1 shop, 2 office. Illustration steered by a record. */
export function signRoom(tag) {
  if (/^amenity=(restaurant|cafe|fast_food|bar|pub|ice_cream)/.test(tag)) return 0;
  if (/^(office=|amenity=(bank|dentist|clinic|doctors|post_office|library))/.test(tag)) return 2;
  return 1;
}

/**
 * The kind of business in a building, from the state use code of its parcel: the Town assessors' record, the first
 * three digits. It steers the drawing only.
 *   word     what a board says where OpenStreetMap records no name; empty for a plain board
 *   show     the display behind the glass (relief.mjs shopDisplay), or -1 for office rooms
 *   front    a front is drawn although the building is not a shop or an office
 *   doors    roll-up doors: [width, height, feet from one to the next, color, the most there are]
 *   setback  no shopfront where the wall stands farther than this from the middle of the street
 */
const OFFICES = {trade: "office", word: "", show: -1, awning: "none", setback: 50};
export const TRADES = {
  300: {trade: "hotel", word: "", show: -1},
  330: {trade: "car showroom", word: "", show: -1, front: true, awning: "none"},
  332: {trade: "car repair shop", word: "Auto Repair", show: -1, front: true, awning: "none", doors: [10, 10, 13, "#dcdad2", 6]},
  334: {trade: "gas station", word: "Service Station", show: -1, front: true, awning: "none", doors: [10, 10, 13, "#e6e4dd", 3]},
  335: {trade: "car wash", word: "Car Wash", show: -1, front: true, awning: "none", doors: [11, 10, 14, "#9fb3bd", 3]},
  340: OFFICES,
  341: {trade: "bank", word: "Bank", show: 4, awning: "none"},
  342: {...OFFICES, trade: "doctors' office", show: 4},
  343: OFFICES,
  362: {trade: "cinema", word: "", show: 5, front: true, awning: "none", marquee: true},
  400: {trade: "factory", word: "", show: -1, front: true, awning: "none", doors: [10, 11, 26, "#a7abab", 4]},
  401: {trade: "warehouse", word: "", show: -1, front: true, awning: "none", doors: [10, 11, 26, "#a7abab", 4]},
};
const FIRE = {trade: "fire station", word: "", show: -1, front: true, awning: "none", doors: [12, 12, 15, "#8e2420", 4]};
// Buildings on "civic" land that look like something else, by the same code.
const DRAWN_AS = {321: "shop", 345: "shop", 355: "house", 959: "house", 961: "house", 970: "apartment"};

/** The trade of a parcel's main building, with the words of its use code, or null. */
export function tradeOf(info) {
  if (!info?.main || info.front === "outbuilding") return null;
  const code = String(info.use || "").slice(0, 3);
  // Land that waits for a new building can still have a bank on it, by the name in OpenStreetMap.
  const t = code === "935" ? (/\bFire\b/.test(info.name) ? FIRE : null) : code[0] === "3" && /\bBank\b/.test(info.name) ? TRADES[341] : TRADES[code];
  return t ? {...t, use: info.useDesc} : null;
}

/**
 * The walls with a row of shopfronts, once p.front is set: whole street walls of a shop or an office, never a facet of
 * a curved run. A gas station, a fire station or a cinema has one too. An office far from its street has none.
 */
export function shopWallsOf(p, index) {
  if (p.trade?.doors) return p.front >= 0 && !p.walls[p.front].facet && p.walls[p.front].len >= 13 ? [p.front] : [];
  if (!COMMERCIAL.has(p.cls) && !p.trade?.front) return [];
  return streetWalls(p, index).filter(k => !p.walls[k].facet && p.walls[k].len >= 8 && !(p.walls[k].streetD > p.trade?.setback));
}

/** The roll-up doors in a segment: the middle of each along the wall, and one size for all. */
export function rollDoors(sg, doors) {
  const [dw, dh, every] = doors, len = sg.u1 - sg.u0, n = Math.max(1, Math.floor(len / every)), slot = len / n;
  return {at: Array.from({length: n}, (_, i) => sg.u0 + slot * (i + 0.5)), w: Math.min(dw, slot - 1.6), h: Math.min(dh, sg.shopTop - sg.floor - (sg.shopTop - sg.floor < 11 ? 0.9 : 2.4))};
}

/** The segment of a cinema that has the marquee: the one with its name on it, or none. */
export function marqueeSegment(p) {
  if (!p.trade?.marquee) return "";
  for (const [key, sign] of p.signs || []) if (/cinema|theatre/.test(sign.tag)) return key;
  return "";
}

/**
 * The one shop-row segment of a plan that carries its trade word: the longest segment of the front wall
 * when that is a shop wall, otherwise of the longest shop wall. "wall:segment", or "" for none.
 */
export function tradeSegment(p) {
  if (!p.trade || !(p.trade.word || p.info?.name) || !p.shopWalls?.length) return "";
  const wi = p.shopWalls.includes(p.front) ? p.front : p.shopWalls.reduce((a, b) => (p.walls[b].len > p.walls[a].len ? b : a));
  let best = -1, bl = 0;
  frontSegments(p, p.walls[wi], wi).forEach((sg, si) => {
    if (!sg.shut && !sg.windows && !(sg.doors && sg.shopTop - sg.floor < 10.5) && sg.u1 - sg.u0 > bl) [best, bl] = [si, sg.u1 - sg.u0];
  });
  return best < 0 ? "" : wi + ":" + best;
}

/**
 * The lettering on a sign board, or null for a plain one: a business name recorded in OpenStreetMap
 * first; otherwise, on the plan's trade segment only, the building's own name in OpenStreetMap or the word for the
 * use on record. Never a name made up here, and never an owner. Returns {text, from: "osm" | "assessor"}.
 */
export function boardText(sign, trade, isTradeSegment, name = "") {
  if (sign && sign.name) return {text: sign.name, from: "osm"};
  if (trade && name && isTradeSegment) return {text: name, from: "osm"};
  if (trade && trade.word && isTradeSegment) return {text: trade.word, from: "assessor"};
  return null;
}

/**
 * Business names recorded in OpenStreetMap, each on the shop-row segment nearest its point: a segment
 * of a street wall of a shop or office record within 70 ft, one name per segment (the nearest wins).
 * signs: [[x, y, name, tag, osm]] in tenths of a foot (data/medford/walk/fronts/signs.json.gz).
 * Sets p.signs, a Map from "wall:segment" to {name, tag, osm}, on each plan and returns the count.
 */
export function matchSigns(plans, signs, keep = () => true) {
  const segs = [];
  for (const p of plans) {
    p.signs = new Map();
    for (const wi of p.shopWalls || []) {
      const w = p.walls[wi], ex = (w.x1 - w.x0) / w.len, ey = (w.y1 - w.y0) / w.len;
      frontSegments(p, w, wi).forEach((sg, si) => {
        if (sg.shut || sg.windows || sg.u1 - sg.u0 < 9) return;
        segs.push({p, key: wi + ":" + si, ax: w.x0 + ex * sg.u0, ay: w.y0 + ey * sg.u0, bx: w.x0 + ex * sg.u1, by: w.y0 + ey * sg.u1});
      });
    }
  }
  const best = new Map();
  for (const s of signs) {
    const x = s[0] / 10, y = s[1] / 10;
    if (!keep(x, y)) continue;
    let pick = null, d = 70;
    for (const g of segs) {
      const dx = g.bx - g.ax, dy = g.by - g.ay, l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((x - g.ax) * dx + (y - g.ay) * dy) / l2)) : 0;
      const e = Math.hypot(x - g.ax - dx * t, y - g.ay - dy * t);
      if (e < d) [d, pick] = [e, g];
    }
    if (pick && !(best.get(pick)?.d <= d)) best.set(pick, {d, name: s[2], tag: s[3], osm: s[4]});
  }
  for (const [g, v] of best) g.p.signs.set(g.key, {name: v.name, tag: v.tag, osm: v.osm});
  return best.size;
}
