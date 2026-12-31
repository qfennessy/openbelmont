// Belmont's house styles: which family a building is drawn in, and what goes with it. Pure functions, no three.js.
//
// The family comes from records: the style in the Massachusetts Historical Commission's inventory where the building
// has one (data/walk/card-facts.json), and otherwise the assessor's style, year and number of homes. Everything a
// family then adds is illustration: the wall, the paint, the shutters, the panes, the porch and the door.
//
// The mix in each family follows the 201 forms of the Town's 2014-2016 historic survey, read for wall material,
// panes, shutters and porches, and looked at for color. The survey chose notable houses, and many more of those are
// brick or stucco than on an ordinary street, so brick is turned down here on small houses. See SOURCES.md.

// Paint, as [wall, trim, shutters or sash accent, door]. White clapboard with black or dark green shutters leads.
const WHITE = ["#f4f2ea", "#fbfaf5"], BLACK = "#22282a", GREEN = "#26402f";
const DOORS = ["#7a2622", "#23282b", "#26402f", "#28384f", "#6b4428", "#f1ede2"];
const PAINT = {
  white: [WHITE[0], "#f6f3e9", "#efede6"],
  cream: ["#efe3bd", "#ead9a4", "#f0e8d0"],
  yellow: ["#e6cc84", "#e0c274"],
  gray: ["#c3c5c0", "#a9adab", "#b9b6ab", "#8d9396"],
  taupe: ["#c8bba2", "#b5a88f"],
  blue: ["#8fa3b3", "#6d8497", "#a9b9c4"],
  sage: ["#a7b09a", "#87947f", "#6f7f6c"],
  red: ["#7d342c", "#8a3f33"],
  brown: ["#6b4a37", "#59402f", "#7b5b45"],
  weathered: ["#a39a8a", "#8f8878"],
};
const BRICK = ["#ffffff", "#ece4de", "#fff4ea", "#e2d6d0"]; // tints over the brick texture: Belmont's is a deep red
const STUCCO = ["#e6dfcd", "#dcd3bd", "#ece8dc", "#cfc7b4", "#d9cba9"];
const SLATE = [[0.4, 0.43, 0.47], [0.35, 0.38, 0.42], [0.45, 0.46, 0.47]];
const ASPHALT = [[0.5, 0.5, 0.51], [0.42, 0.42, 0.44], [0.36, 0.36, 0.38], [0.52, 0.48, 0.43], [0.45, 0.4, 0.36]];

/**
 * What each family is drawn with. Numbers in `walls`, `paint` and `roof` are weights.
 *   period   the word viewer/details.js reads for the window casings
 *   panes    choices of [upper sash, lower sash], each [columns, rows]
 *   shutters share of the houses with shutters, of those with boards, shingles or brick
 *   group    "one" window to a bay, or a "pair"
 *   door     "center" of the front, or at a "side" of it
 *   entry    choices of porch: 0 a portico or hood, 1 a porch along the front, 2 porches one over the other
 */
export const FAMILIES = {
  colonial: {name: "Colonial Revival", period: "COLONIAL", walls: {boards: 68, brick: 17, shingle: 13, stucco: 2}, big: {boards: 46, brick: 42, shingle: 9, stucco: 3},
    paint: {white: 56, cream: 11, yellow: 6, gray: 14, blue: 5, sage: 4, red: 2, taupe: 2}, panes: [[[3, 2], [3, 2]], [[3, 2], [3, 2]], [[4, 2], [4, 2]], [[3, 2], [1, 1]]],
    shutters: 0.72, group: "one", door: "center", entry: [0]},
  garrison: {name: "Garrison Colonial", period: "COLONIAL", walls: {boards: 88, shingle: 12}, paint: {white: 54, cream: 10, yellow: 6, gray: 17, blue: 6, red: 4, sage: 3},
    panes: [[[3, 2], [3, 2]], [[4, 2], [4, 2]]], shutters: 0.8, group: "one", door: "center", entry: [0], jetty: true},
  cape: {name: "Cape Cod", period: "CAPE", walls: {boards: 64, shingle: 30, brick: 6}, paint: {white: 50, gray: 18, cream: 9, weathered: 11, blue: 5, yellow: 4, red: 3},
    panes: [[[3, 2], [3, 2]], [[4, 2], [4, 2]]], shutters: 0.7, group: "one", door: "center", entry: [0]},
  early: {name: "Georgian, Federal or Greek Revival", period: "GREEK REVIVAL", walls: {boards: 94, shingle: 6}, paint: {white: 68, cream: 14, gray: 10, yellow: 4, red: 4},
    panes: [[[3, 2], [3, 2]]], shutters: 0.75, group: "one", door: "center", entry: [0, 0, 1]},
  victorian: {name: "Italianate, Second Empire or Gothic Revival", period: "ITALIANATE", walls: {boards: 90, shingle: 7, brick: 3},
    paint: {white: 32, yellow: 17, gray: 18, taupe: 13, cream: 10, sage: 5, blue: 5}, panes: [[[2, 1], [2, 1]]], shutters: 0.2, group: "one", door: "side", entry: [1, 1, 0]},
  queenanne: {name: "Queen Anne or Shingle Style", period: "QUEEN ANNE", walls: {boards: 60, shingle: 40}, paint: {white: 24, gray: 20, sage: 15, blue: 13, yellow: 11, taupe: 9, cream: 8},
    panes: [[[1, 1], [1, 1]], [[1, 1], [1, 1]], [[2, 1], [1, 1]], [[3, 2], [1, 1]]], shutters: 0.12, group: "one", door: "side", entry: [1]},
  craftsman: {name: "Craftsman or bungalow", period: "THREE-DECKER", walls: {shingle: 45, stucco: 30, boards: 25}, paint: {brown: 30, white: 20, cream: 12, gray: 14, sage: 10, yellow: 6, taupe: 8},
    panes: [[[3, 2], [1, 1]], [[4, 1], [1, 1]], [[3, 1], [1, 1]]], shutters: 0.06, group: "pair", door: "center", entry: [1], piers: true},
  twofamily: {name: "Two-family of the 1910s and 1920s", period: "TWO-FAMILY", walls: {shingle: 46, boards: 48, stucco: 6}, paint: {white: 32, gray: 19, brown: 15, cream: 13, sage: 6, yellow: 5, taupe: 6, blue: 4},
    panes: [[[3, 2], [1, 1]], [[1, 1], [1, 1]], [[2, 1], [1, 1]]], shutters: 0.05, group: "pair", door: "side", entry: [2, 2, 1]},
  english: {name: "English or Tudor Revival", period: "TUDOR", walls: {stucco: 46, brick: 38, shingle: 16}, paint: {brown: 60, weathered: 25, taupe: 15},
    panes: [[[2, 3], [2, 3]], [[3, 2], [3, 2]]], shutters: 0, group: "pair", door: "side", entry: [0], timber: true, slate: 0.45, dark: true},
  spanish: {name: "Spanish or Mission Revival", period: "TUDOR", walls: {stucco: 100}, paint: {white: 1}, panes: [[[3, 2], [3, 2]]], shutters: 0, group: "one", door: "center", entry: [0], tile: true},
  ranch: {name: "Ranch or split-level", period: "THREE-DECKER", walls: {boards: 66, shingle: 12, brick: 22}, paint: {white: 40, gray: 22, taupe: 10, cream: 9, sage: 6, blue: 5, brown: 5, red: 3},
    panes: [[[1, 1], [1, 1]], [[2, 2], [2, 2]]], shutters: 0.4, group: "pair", door: "center", entry: [0], plain: true},
  modern: {name: "Mid-century modern", period: "MODERN", walls: {boards: 72, shingle: 14, brick: 14}, paint: {brown: 34, gray: 26, white: 18, weathered: 16, red: 6}, panes: [[[1, 1], [1, 1]]],
    shutters: 0, group: "one", door: "side", entry: [0], plain: true, dark: true},
};

// The inventory's own words, most telling first.
const INVENTORY = [[/English|French Eclectic|Tudor/, "english"], [/Spanish|Mission/, "spanish"], [/Craftsman|Bungalow|Prairie|Four-square/, "craftsman"], [/Queen Anne|Shingle|Stick|Victorian Eclectic/, "queenanne"],
  [/Italianate|Second Empire|Gothic|Octagon/, "victorian"], [/Greek|Federal|Georgian|First Period/, "early"], [/^Cape/, "cape"], [/Colonial|Classical|Traditional/, "colonial"],
  [/International|Contemporary|Modern/, "modern"], [/Ranch|Suburban/, "ranch"], [/Triple/, "twofamily"]];

// ---------- roof colors, seen from the air ----------

const USUAL = {pitched: [0.45, 0.44, 0.44], flat: [0.73, 0.73, 0.73]}; // the paint of a roof of the usual color
const linear = hex => [1, 3, 5].map(k => parseInt(("#" + hex).slice(k, k + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));

/** A word for a color in the aerial pictures. The usual roof is gray there, so a tint is told against it. */
export function roofWord(hex) {
  const [r, g, b] = [0, 2, 4].map(k => parseInt(hex.slice(k, k + 2), 16)), light = 0.3 * r + 0.59 * g + 0.11 * b, tint = (Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(light, 1);
  const shade = light > 215 ? "white" : light > 165 ? "light gray" : light > 125 ? "gray" : "dark gray";
  if (tint < 0.16) return shade;
  if (g >= r && g >= b) return "green";
  if (b > r) return tint < 0.24 ? "blue-gray" : "blue";
  return r - g > 0.24 * light ? "red-brown" : light > 150 ? "tan" : "brown";
}

/**
 * Building -> {look, color}, from data/walk/roof-colors.json. A picture has its own light, so a color is taken against
 * the usual roof in the same pictures: a roof twice as light as that is drawn twice as light as the usual paint.
 */
export function roofPaint({usual, rows}) {
  const paint = (hex, k) => {
    const c = linear(hex), u = linear(usual[k]), of = k ? USUAL.flat : USUAL.pitched;
    return of.map((v, i) => Math.min(1.15, Math.max(0.1, v * c[i] / u[i])));
  };
  return new Map(rows.map(([row, pitched, flat]) => [row, {
    look: {...(pitched && {roofTint: paint(pitched, 0)}), ...(flat && {flatTint: paint(flat, 1)})},
    color: [...new Set([pitched, flat].filter(Boolean).map(roofWord))].join(" and "),
  }]));
}

/** A number from 0 to 1 out of bits of a seed. */
const share = (seed, shift) => ((Math.imul(seed ^ (shift * 0x9e3779b1), 0x85ebca6b) >>> 8) % 4096) / 4096;
function weigh(table, u) {
  const list = Object.entries(table);
  let left = u * list.reduce((a, [, w]) => a + w, 0);
  for (const [key, w] of list) if ((left -= w) < 0) return key;
  return list[list.length - 1][0];
}

/** The family of a home: {key, from: "inventory" | "assessor"}, or null when no record tells its age or style. */
export function familyOf(info, listed) {
  for (const word of listed || []) {
    const hit = INVENTORY.find(([re]) => re.test(word));
    if (hit) return {key: hit[1], from: "inventory", word};
  }
  if (!info) return null;
  const {style = "", year = 0, units = 0} = info, two = units >= 2 || info.front === "threedecker";
  const of = key => ({key, from: "assessor", word: style});
  if (/Garrison/.test(style)) return of("garrison");
  if (/Cape/.test(style)) return of("cape");
  if (/Ranch|Split/.test(style)) return of("ranch");
  if (/Contemporary/.test(style)) return of("modern");
  if (/Bungalow/.test(style)) return of("craftsman");
  if (!year) return style ? of("colonial") : null;
  if (year < 1850) return of("early");
  if (year < 1885) return of("victorian");
  if (two && year >= 1900 && year < 1946) return of("twofamily");
  if (/Colonial/.test(style)) return of(year < 1900 ? "queenanne" : "colonial");
  if (year < 1909) return of("queenanne");
  if (year < 1946) return of(/Condo|Conv/.test(style) ? "twofamily" : /Old/.test(style) ? "craftsman" : "colonial");
  return of("colonial");
}

/** The look of a home in its family. `big` is a house with a large footprint. A garage takes the look of its house. */
export function homeLook(seed, key, {year = 0, big = false, word = "", garage = false} = {}) {
  const F = FAMILIES[key];
  let finish = weigh(big && F.big || F.walls, share(seed, 1));
  if (/Shingle/.test(word)) finish = "shingle";
  const brown = finish === "boards" && !F.dark ? {brown: 0} : {}, weathered = finish === "shingle" && !F.dark ? {weathered: 12} : {};
  const hue = weigh({...F.paint, ...brown, ...weathered}, share(seed, 2)), tones = PAINT[hue];
  const masonry = finish === "brick", stucco = finish === "stucco", pick = (list, k) => list[Math.floor(share(seed, k) * list.length)];
  const wall = masonry ? pick(BRICK, 3) : stucco ? pick(STUCCO, 3) : pick(tones, 3);
  const light = /white|cream|yellow/.test(hue);
  // Trim is white or cream. English Revival and modern houses have dark sash and boards.
  const trim = F.dark && (stucco || masonry || key === "modern") ? pick(["#4a3428", "#3a2c24", "#2f3a33"], 4) : hue === "white" ? WHITE[1] : pick(["#f7f4ea", "#f7f4ea", "#efe8d2"], 4);
  const shutters = !stucco && share(seed, 5) < F.shutters;
  const slate = F.slate ?? (masonry ? 0.5 : 0.04);
  return {
    family: key, finish, wall, trim, hue, shutters,
    accent: light || masonry ? pick([BLACK, BLACK, GREEN], 6) : pick([BLACK, BLACK, "#2f3b44"], 6),
    door: pick(DOORS, 7), panes: pick(F.panes, 8), group: F.group, center: F.door === "center", entry: garage ? 0 : pick(F.entry, 9),
    piers: !!F.piers, jetty: !!F.jetty, plain: !!F.plain, timber: !!F.timber && stucco, period: F.period,
    roofTint: F.tile ? [0.72, 0.36, 0.24] : share(seed, 10) < slate ? pick(SLATE, 11) : pick(ASPHALT, 11),
    year: Math.min(year || 1930, key === "modern" ? 2100 : 1950),
  };
}

/**
 * Shops, offices, schools and churches. Belmont Center was rebuilt in red brick in the 1930s and 1940s, and its
 * squares have low blocks in red or buff brick with light stone trim.
 */
export function publicFinish(cls, listed, u) {
  const words = (listed || []).join(" ");
  if (/Romanesque|Gothic/.test(words) && cls === "civic") return "stone";
  if (cls === "industrial") return u < 0.45 ? "brick" : u < 0.8 ? "block" : "stucco";
  if (cls === "civic") return u < 0.88 ? "brick" : "tan";
  if (cls === "apartment") return u < 0.86 ? "brick" : "tan";
  return u < 0.9 ? "brick" : u < 0.96 ? "tan" : "stucco";
}
export const BRICK_TINTS = BRICK, STUCCO_TINTS = STUCCO, SLATES = SLATE, STONE_TRIM = ["#e2dccb", "#d8d0bd", "#ece7d9"];

/** The words on the card: how a building was given its style. */
export function styleNote(look) {
  if (!look.family) return "";
  if (look.given) return "Paint, shutters, windows and door follow a photograph given for this map. The rest is drawn.";
  const from = look.styleFrom === "inventory" ? "the style in the State's historic inventory" : "the assessor's style and year";
  return `Drawn as ${FAMILIES[look.family].name}, from ${from}.`;
}

/**
 * Homes whose owner gave a photograph for this map, by the assessor's address. Looked at and drawn by hand: the photograph
 * is not copied or published. The wall also covers the garage.
 */
export const GIVEN = {
  "34 Palfrey Rd": {finish: "boards", kind: "wood", wall: "#cfd2d6", trim: "#f4f3ef", stone: "#f4f3ef", accent: "#7a2f27", door: "#8e2b2f", group: "one", panes: [[1, 1], [1, 1]], roofTint: [0.33, 0.33, 0.35]},
};

/**
 * Landmarks, by their number in the State's inventory. Colors and materials follow photographs on Wikimedia Commons
 * and in the Town's survey reports (listed in SOURCES.md), looked at and drawn by hand. No photograph is copied. `bands` are courses of another slate
 * on the roof, as shares of its height.
 */
export const LANDMARKS = {
  // Town Hall, 1881: red brick, dark green sash, gray slate with bands of red.
  "BLM.178": {finish: "brick", kind: "brick", wall: "#fff0e8", trim: "#2c4a3f", stone: "#a5604c", accent: "#2c4a3f", door: "#7a4a24", shape: "single", group: "one", panes: [[3, 2], [1, 1]],
    roofTint: [0.4, 0.44, 0.47], bands: {tint: [0.56, 0.33, 0.3], at: [[0.2, 0.32], [0.46, 0.58], [0.72, 0.82]]}, cap: "#5f9a88"},
  // The old Belmont Center station, 1908: fieldstone, dark brown sash and boards, orange-red tile. Its walls are drawn in stations.mjs.
  "BLM.122": {finish: "stone", kind: "stone", wall: "#d9d2c4", trim: "#3a2a24", stone: "#3a2a24", accent: "#3a2a24", door: "#3a2a24", shape: "single", group: "one", panes: [[4, 3], [4, 3]], roofTint: [0.86, 0.42, 0.27]},
  // First Church, 1890: fieldstone under red slate, as the State's inventory form for it says.
  "BLM.223": {finish: "stone", kind: "stone", wall: "#c9bfae", trim: "#5a2f28", stone: "#8c4f42", accent: "#5a2f28", door: "#5a2f28", shape: "single", group: "one", roofTint: [0.56, 0.32, 0.28]},
  // The first Daniel Butler School, 1873, later a fire station and now homes: red brick, dark green trim, gray slate, red doors.
  "BLM.78": {finish: "brick", kind: "brick", wall: "#f6dcd2", trim: "#2b4038", stone: "#d3c6ae", accent: "#2b4038", door: "#8e2f28", shape: "single", group: "one", panes: [[2, 1], [2, 1]], roofTint: [0.4, 0.42, 0.44]},
  // Waverley Hall, 1853, and the building of 1885 beside it: red clapboards and white trim over shops.
  "BLM.86": {finish: "boards", kind: "wood", wall: "#a4473a", trim: "#f1ece0", stone: "#f1ece0", accent: "#22262a", door: "#23352f", shape: "shuttered", shutters: true, group: "one", panes: [[2, 1], [2, 1]], roofTint: [0.32, 0.33, 0.34]},
  "BLM.85": {finish: "boards", kind: "wood", wall: "#a4473a", trim: "#f1ece0", stone: "#f1ece0", accent: "#22262a", door: "#23352f", shape: "shuttered", shutters: true, group: "one", panes: [[2, 1], [2, 1]], roofTint: [0.32, 0.33, 0.34]},
};
