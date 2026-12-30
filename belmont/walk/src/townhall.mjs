// Belmont Town Hall, 1881: the parts that make it itself, drawn by hand over the measured roof and the mapped outline.
//
// Where the round tower, the small round bay, the chimneys and the cupolas stand, how wide they are and how high, comes
// from the laser survey of 2021. The outline leaves the tower out. The arch, the windows, the bands and the colors
// follow public-domain photographs on Wikimedia Commons, by eye (SOURCES.md). No photograph is copied.
//
// Feet. The front faces the driveway: u along it from the corner of the small round bay to the east, d out from it, and
// z above sea level. AROUND is an azimuth in degrees.
export const TOWN_HALL = "BLM.178", FRONT = 1; // FRONT: the wall drawn here and not in shell.mjs
const O = [286.2, 704.8], T = [0.8187, -0.5742], OUT = [-0.5742, -0.8187];
const TOP = [[0, 91.4], [14, 104.7], [31.7, 87.9], [42.5, 87.9]]; // the edge of the measured roof along the front
const TOWER = {x: 359.8, y: 675.1, r: 7.2, foot: 52, eave: 90.5, tip: 124}, BAY = {x: 283.7, y: 712.1, r: 8.7, foot: 61, eave: 82.5, tip: 93};
const CUPOLAS = [[315.8, 721.4], [333.6, 744.9]], CHIMNEYS = [[366.2, 682, 78, 112.3], [339.4, 706.1, 92, 118.5], [357.9, 730.1, 92, 118.5]];
const FLOOR = 68, MID = 14; // the porch, and the middle of the entrance
const PAINT = {brick: "#fff0e8", dark: "#d9bfb2", terra: "#c0603f", deep: "#8a3f2a", sash: "#2c4a3f", slate: "#aab1b6", red: "#c59c95", copper: "#7fb8a4", bronze: "#5d4a40",
  granite: "#c9c4ba", band: "#d9a78c", wood: "#94602f", inside: "#3a2a20", board: "#5f6b74"};

const topAt = u => { let k = 1; while (k < TOP.length - 1 && u > TOP[k][0]) k++; const [a, p] = TOP[k - 1], [b, q] = TOP[k]; return p + (q - p) * (u - a) / (b - a); };

export function drawTownHall(ground, pen) {
  const P = (u, d, z) => [O[0] + T[0] * u + OUT[0] * d, O[1] + T[1] * u + OUT[1] * d, z];
  /** A flat piece of the front, d feet out from it. Its top may slope. */
  const face = (a, b, z0, z1, mat, color, d = 0, panes = null, z2 = z1) =>
    pen.quad(mat, color, [P(a, d, z0), P(b, d, z0), P(b, d, z2), P(a, d, z1)], b - a, Math.max(z1, z2) - z0, panes);
  /** A piece running back from the front, from d0 to d1. */
  const side = (u, d0, d1, z0, z1, mat, color, z2 = z1) => pen.quad(mat, color, [P(u, d0, z0), P(u, d1, z0), P(u, d1, z2), P(u, d0, z1)], Math.abs(d1 - d0), z1 - z0);
  const level = (a, b, d0, d1, z, mat, color) => pen.quad(mat, color, [P(a, d1, z), P(b, d1, z), P(b, d0, z), P(a, d0, z)], b - a, Math.abs(d1 - d0));
  /** A box on the front. */
  function box(a, b, z0, z1, d0, d1, color, mat = "trim") {
    face(a, b, z0, z1, mat, color, d1);
    level(a, b, d0, d1, z1, mat, color);
    level(a, b, d0, d1, z0, mat, color);
    side(a, d0, d1, z0, z1, mat, color);
    side(b, d0, d1, z0, z1, mat, color);
  }
  /** Brick up to the roof, from z0 (a number, or a height for each u). */
  function brick(a, b, z0, d = 0) {
    const cuts = [a, ...TOP.map(t => t[0]).filter(u => u > a && u < b), b];
    for (let k = 1; k < cuts.length; k++) face(cuts[k - 1], cuts[k], z0, topAt(cuts[k - 1]), "brick", PAINT.brick, d, null, topAt(cuts[k]));
  }
  /** The curve of an arch: its height over the spring at a share s, from -1 to 1, of its half width. */
  const curve = s => Math.sqrt(Math.max(0, 1 - s * s));
  const ARC = 16;
  /** The ring of an arch: rise and half width inside, and `wide` feet of ring. */
  function ring(mid, half, spring, rise, wide, d, color) {
    for (let k = 0; k < ARC; k++) {
      const at = (i, r) => { const a = Math.PI * (1 - i / ARC); return P(mid + Math.cos(a) * (half + r), d, spring + Math.sin(a) * (rise + r)); };
      pen.quad("brick", color, [at(k, 0), at(k + 1, 0), at(k + 1, wide), at(k, wide)], 1.5, wide);
    }
  }
  /** Glass with a round head, in a frame with bars. */
  function arched(mid, half, z0, spring, rise, d, bars) {
    face(mid - half, mid + half, z0, spring, "glass", PAINT.sash, d, [bars, 2]);
    for (let k = 0; k < ARC; k++) {
      const s0 = -1 + 2 * k / ARC, s1 = -1 + 2 * (k + 1) / ARC;
      face(mid + half * s0, mid + half * s1, spring, spring + rise * curve(s0), "trim", "#4a5a62", d, null, spring + rise * curve(s1));
    }
    for (let k = 0; k <= bars; k++) { const s = -1 + 2 * k / bars; box(mid + half * s - 0.16, mid + half * s + 0.16, z0, spring + rise * curve(s), d, d + 0.2, PAINT.sash); }
    for (const z of [z0, spring]) box(mid - half, mid + half, z - 0.16, z + 0.16, d, d + 0.2, PAINT.sash);
  }
  const lowest = (a, b) => Math.min(...[a, (a + b) / 2, b].map(u => { const [x, y] = P(u, 0.5, 0); return ground(x, y); })) - 1.5;

  // ---- the entrance: a brick gable standing a little out, with an arched porch ----
  const L = 3, R = 25, D = 0.8, half = 6.7, spring = 76.6, rise = 5.2, back = -7;
  const low = lowest(0, 42.5);
  brick(0, L, low);
  brick(L, MID - half, low, D);
  brick(MID + half, R, low, D);
  for (let k = 0; k < ARC; k++) {
    const s0 = -1 + 2 * k / ARC, s1 = -1 + 2 * (k + 1) / ARC, a = MID + half * s0, b = MID + half * s1;
    pen.quad("brick", PAINT.brick, [P(a, D, spring + rise * curve(s0)), P(b, D, spring + rise * curve(s1)), P(b, D, topAt(b)), P(a, D, topAt(a))], b - a, 14);
    // The underside of the arch, back to the doors.
    pen.quad("trim", PAINT.inside, [P(a, D, spring + rise * curve(s0)), P(b, D, spring + rise * curve(s1)), P(b, back, spring + rise * curve(s1)), P(a, back, spring + rise * curve(s0))], 1, 1);
  }
  side(L, 0, D, low, topAt(L), "brick", PAINT.brick);
  side(R, 0, D, low, topAt(R), "brick", PAINT.brick);
  ring(MID, half, spring, rise, 1.5, D + 0.12, PAINT.dark);
  for (const [a, b] of [[L, MID - half], [MID + half, R]]) {
    box(a - 0.1, b + 0.15, spring - 0.9, spring, D, D + 0.25, PAINT.terra);
    box(a - 0.1, b + 0.1, FLOOR - 1.8, FLOOR - 1.2, D, D + 0.2, PAINT.band);
  }
  // Inside the porch: brick sides, two pairs of oak doors, and the tablet between them.
  for (const u of [MID - half, MID + half]) side(u, back, D, low, spring, "brick", PAINT.dark);
  level(MID - half, MID + half, back, D + 0.6, FLOOR, "trim", PAINT.granite);
  face(MID - half, MID + half, FLOOR, spring + rise, "trim", PAINT.inside, back);
  for (const s of [-1, 1]) {
    const a = Math.min(MID + s * 2, MID + s * 6.2), b = a + 4.2;
    for (const u of [a, a + 2.15]) {
      box(u, u + 2.05, FLOOR, 75.4, back, back + 0.15, PAINT.wood);
      for (let k = 0; k < 4; k++) box(u + 0.35, u + 1.7, FLOOR + 0.6 + k * 1.7, FLOOR + 1.8 + k * 1.7, back + 0.15, back + 0.2, "#7a4c22");
    }
    face(a, b, 75.8, 78.4, "glass", PAINT.sash, back + 0.1, [2, 1]);
  }
  box(MID - 1.8, MID + 1.8, FLOOR, 77, back, back + 0.9, PAINT.terra);
  face(MID - 1.3, MID + 1.3, 72.2, 75.8, "trim", "#39423f", back + 0.95);
  face(MID - 1.3, MID + 1.3, FLOOR + 0.6, 71.2, "trim", "#5a5d57", back + 0.95);
  pen.quad("trim", PAINT.terra, [P(MID - 2, back + 0.95, 77), P(MID + 2, back + 0.95, 77), P(MID, back + 0.95, 79.6), P(MID, back + 0.95, 79.6)], 1, 1);
  // Granite steps down to the drive.
  const drive = Math.min(...[-5, 0, 5].map(u => { const [x, y] = P(MID + u, 9, 0); return ground(x, y); }));
  for (let k = 0, z = FLOOR; z > drive && k < 14; k++, z -= 0.55) {
    const w = half + 0.4 + (k > 2 ? 1 : 0), d = D + 0.6 + k * 1.15;
    face(MID - w, MID + w, z - 0.6, z, "trim", PAINT.granite, d);
    level(MID - w, MID + w, d, d + 1.15, z - 0.55, "trim", PAINT.granite);
    for (const u of [MID - w, MID + w]) side(u, 0, d, drive - 1, z, "trim", PAINT.granite);
  }
  // Over the arch: the name, the great window, tiles and copper.
  box(MID - 4.5, MID + 4.5, 83.95, 86.35, D, D + 0.35, PAINT.board);
  arched(MID, 3.6, 87, 93, 2.9, D + 0.05, 3);
  ring(MID, 3.7, 93, 3, 0.9, D + 0.2, PAINT.dark);
  for (const s of [-1, 1]) {
    for (let k = 0; k < 3; k++) box(MID + s * (4.9 + k * 0.5) - 0.13, MID + s * (4.9 + k * 0.5) + 0.13, 86.9, 91.2, D, D + 0.15, PAINT.deep);
    tile(MID + s * 8.6, 88.6, 2, D);
  }
  box(L - 0.2, 8.6, 93.4, 94, D, D + 0.5, PAINT.copper);
  box(19.4, R + 0.2, 93.4, 94, D, D + 0.5, PAINT.copper);
  box(8.2, 19.8, 98.2, 98.8, D, D + 0.5, PAINT.copper);
  pen.quad("trim", PAINT.terra, [P(MID - 4, D + 0.1, 99.1), P(MID + 4, D + 0.1, 99.1), P(MID, D + 0.1, 103), P(MID, D + 0.1, 103)], 1, 1);
  box(MID - 1.8, MID + 1.8, 99.2, 100.6, D + 0.1, D + 0.25, PAINT.deep);
  box(L, R, 86.6, 86.9, D, D + 0.1, PAINT.deep);
  /** A carved terracotta tile. */
  function tile(u, z, size, d) {
    const h = size / 2;
    box(u - h, u + h, z - h, z + h, d, d + 0.18, PAINT.terra);
    face(u - h * 0.72, u + h * 0.72, z - h * 0.72, z + h * 0.72, "trim", PAINT.deep, d + 0.2);
    box(u - h * 0.4, u + h * 0.4, z - h * 0.4, z + h * 0.4, d + 0.18, d + 0.3, PAINT.terra);
  }
  // The wall to the right of it: three tall windows under three tiles.
  brick(R, 42.5, low);
  box(R, 42.5, FLOOR - 1.8, FLOOR - 1.2, 0, 0.2, PAINT.band);
  box(R, 42.5, 79.2, 79.5, 0, 0.12, PAINT.deep);
  box(R + 6, 42.5, 87, 87.7, 0, 0.3, PAINT.deep);
  for (const u of [28.8, 32.4, 36]) {
    box(u - 1.45, u + 1.45, 68.6, 69, 0, 0.3, PAINT.band);
    face(u - 1.15, u + 1.15, 69, 76.4, "glass", PAINT.sash, 0.04, [1, 2]);
    for (const [a, b] of [[u - 1.3, u - 1.05], [u + 1.05, u + 1.3]]) box(a, b, 69, 76.5, 0, 0.18, PAINT.sash);
    for (const z of [69, 73.4, 76.3]) box(u - 1.2, u + 1.2, z, z + 0.24, 0, 0.18, PAINT.sash);
    tile(u, 81.6, 2.3, 0);
  }

  // The side porch in the corner, up a flight of steps in rough stone.
  const D2 = -4.65, m2 = 46, h2 = 2.3;
  face(m2 - h2, m2 + h2, FLOOR, 75.4, "trim", PAINT.inside, D2 + 0.04);
  for (let k = 0; k < ARC; k++) {
    const s0 = -1 + 2 * k / ARC, s1 = -1 + 2 * (k + 1) / ARC;
    face(m2 + h2 * s0, m2 + h2 * s1, 75.4, 75.4 + h2 * curve(s0), "trim", PAINT.inside, D2 + 0.04, null, 75.4 + h2 * curve(s1));
  }
  ring(m2, h2, 75.4, h2, 0.9, D2 + 0.15, PAINT.dark);
  box(m2 - 1.5, m2 + 1.5, FLOOR, 75.2, D2, D2 + 0.15, PAINT.wood);
  let z = FLOOR, d = D2;
  for (let k = 0; k < 20; k++, z -= 0.6, d += 1.05) {
    if (z < Math.max(ground(...P(m2 - 2.6, d, 0)), ground(...P(m2 + 2.6, d, 0)))) break;
    face(m2 - 2.6, m2 + 2.6, z - 0.6, z, "trim", PAINT.granite, d + 1.05);
    level(m2 - 2.6, m2 + 2.6, d, d + 1.05, z, "trim", PAINT.granite);
  }
  const foot = lowest(42.5, 50) - 1;
  for (const u of [m2 - 3.3, m2 - 2.6, m2 + 2.6, m2 + 3.3]) side(u, d, D2, foot, z + 1.4, "stone", "#e6e2da", FLOOR + 1.4);
  for (const u of [m2 - 3.4, m2 + 2.5]) pen.quad("trim", PAINT.granite, [P(u, d, z + 1.4), P(u + 0.9, d, z + 1.4), P(u + 0.9, D2, FLOOR + 1.4), P(u, D2, FLOOR + 1.4)], 1, 1);
  for (const u of [m2 - 3.3, m2 + 2.6]) face(u, u + 0.7, foot, z + 1.4, "stone", "#e6e2da", d);

  // ---- round walls and roofs ----
  /** A band of a round wall, from azimuth a0 to a1 (seen from outside, left to right, it runs a1 to a0). */
  function round(c, r0, z0, r1, z1, mat, color, a0 = 0, a1 = 360, n = 32, panes = null) {
    const at = (a, r, z) => [c.x + r * Math.sin(a * Math.PI / 180), c.y + r * Math.cos(a * Math.PI / 180), z];
    for (let k = 0; k < n; k++) {
      const p = a1 - (a1 - a0) * k / n, q = a1 - (a1 - a0) * (k + 1) / n;
      pen.quad(mat, color, [at(p, r0, z0), at(q, r0, z0), at(q, r1, z1), at(p, r1, z1)], Math.max(r0, r1) * (a1 - a0) / n * Math.PI / 180, Math.hypot(z1 - z0, r1 - r0), panes);
    }
  }
  const band = (c, z0, z1, out, color) => { round(c, c.r, z0, c.r + out, z0, "trim", color); round(c, c.r + out, z0, c.r + out, z1, "trim", color); round(c, c.r + out, z1, c.r, z1, "trim", color); };
  /** A sash window in a round wall, `wide` feet across, with an arched head where `rise` is given. */
  function sash(c, azimuth, wide, z0, z1, rise = 0) {
    const h = wide / 2 / c.r * 180 / Math.PI, bar = 0.2 / c.r * 180 / Math.PI, r = c.r + 0.06;
    round(c, r, z0, r, z1, "glass", PAINT.sash, azimuth - h, azimuth + h, 2, [1, 2]);
    if (rise) for (let k = 0; k < 24; k++) {
      const s0 = -1 + k / 12, s1 = -1 + (k + 1) / 12, m = (curve(s0) + curve(s1)) / 2;
      round(c, r, z1, r, z1 + rise * m, "trim", "#4a5a62", azimuth + h * s0, azimuth + h * s1, 1);
      round(c, r + 0.14, z1 + rise * m, r + 0.14, z1 + rise * m + 0.35, "trim", PAINT.sash, azimuth + h * s0, azimuth + h * s1, 1);
    }
    for (const s of [-1, 1]) round(c, r + 0.12, z0, r + 0.12, z1, "trim", PAINT.sash, azimuth + s * h - bar, azimuth + s * h + bar, 1);
    for (const z of [z0, (z0 + z1) / 2, z1]) round(c, r + 0.12, z - 0.14, r + 0.12, z + 0.14, "trim", PAINT.sash, azimuth - h, azimuth + h, 2);
    round(c, r + 0.25, z0 - 0.5, r + 0.25, z0 - 0.1, "trim", PAINT.band, azimuth - h - bar, azimuth + h + bar, 2);
  }
  /** A cone of slate with a band of red at its foot, a metal tip and a finial. */
  function cone(c, over, red, tip, finial, color) {
    const r = c.r + over, h = c.tip - c.eave, at = s => [r * (1 - s), c.eave + h * s];
    round(c, c.r, c.eave - 0.2, r, c.eave, "trim", PAINT.bronze);
    for (const [s0, s1, mat, paint] of [[0, red, "roof", PAINT.red], [red, tip, "roof", PAINT.slate], [tip, 1, "trim", color]]) round(c, ...at(s0), ...at(s1), mat, paint);
    const top = {...c, r: 0};
    round(top, 0.45, c.tip - 0.9, 0.45, c.tip - 0.3, "trim", color, 0, 360, 8);
    round(top, 0.3, c.tip - 0.3, 0.02, c.tip + finial, "trim", color, 0, 360, 6);
  }
  round(TOWER, TOWER.r + 0.25, TOWER.foot - 3, TOWER.r + 0.25, 55.4, "trim", PAINT.granite);
  round(TOWER, TOWER.r, 55.4, TOWER.r, TOWER.eave, "brick", PAINT.brick);
  band(TOWER, 63.6, 64.1, 0.12, PAINT.deep);
  band(TOWER, 66.2, 67, 0.12, PAINT.band);
  band(TOWER, 80.2, 80.5, 0.1, PAINT.deep);
  // The wide band of terracotta: raised squares on a darker ground.
  round(TOWER, TOWER.r + 0.1, 82, TOWER.r + 0.1, 87.6, "trim", PAINT.deep);
  for (let k = 0; k < 36; k++) for (let j = 0; j < 5; j++) round(TOWER, TOWER.r + 0.24, 82.2 + j * 1.08, TOWER.r + 0.24, 82.95 + j * 1.08, "trim", PAINT.terra, k * 10 + 1.5, k * 10 + 8.5, 1);
  band(TOWER, 81.7, 82, 0.3, PAINT.terra);
  band(TOWER, 87.6, 88, 0.3, PAINT.terra);
  band(TOWER, 89.2, 90.4, 0.45, PAINT.deep);
  for (const a of [215, 125]) sash(TOWER, a, 3.6, 71.4, 77.6, 1.6);
  sash(TOWER, 125, 2.3, 56.4, 61.2);
  cone(TOWER, 0.8, 0.27, 0.82, 5, PAINT.bronze);
  // The small round bay at the west corner.
  round(BAY, BAY.r + 0.2, BAY.foot - 2, BAY.r + 0.2, 65.4, "trim", PAINT.granite);
  round(BAY, BAY.r, 65.4, BAY.r, BAY.eave, "brick", PAINT.brick);
  band(BAY, 66.2, 66.8, 0.12, PAINT.band);
  band(BAY, 80.6, 80.9, 0.1, PAINT.deep);
  band(BAY, 81.5, 82.4, 0.35, PAINT.deep);
  for (const a of [168, 220, 273]) sash(BAY, a, 3.4, 71.2, 79);
  cone(BAY, 0.8, 0.25, 0.9, 3.2, PAINT.copper);

  // ---- on the roof ----
  /** A post square with the building: half sizes along (h) and across (w) at its foot and its top. */
  function post(x, y, z0, z1, h0, w0, h1, w1, mat, color) {
    const at = (s, t, h, w, z) => [x + OUT[0] * h * s + T[0] * w * t, y + OUT[1] * h * s + T[1] * w * t, z];
    const c = [[1, -1], [1, 1], [-1, 1], [-1, -1]];
    c.forEach(([s, t], k) => { const [q, r] = c[(k + 1) % 4]; pen.quad(mat, color, [at(s, t, h0, w0, z0), at(q, r, h0, w0, z0), at(q, r, h1, w1, z1), at(s, t, h1, w1, z1)], 2 * (k % 2 ? h0 : w0), z1 - z0); });
    pen.quad(mat, color, c.map(([s, t]) => at(s, t, h1, w1, z1)), 2 * w1, 2 * h1);
  }
  for (const [x, y, z0, z1] of CHIMNEYS) {
    post(x, y, z0, z1 - 1, 2.4, 1.3, 2.4, 1.3, "brick", PAINT.brick);
    for (const [z, o] of [[z1 - 7, 0.15], [z1 - 2.2, 0.2], [z1 - 1, 0.35]]) post(x, y, z, z + (o > 0.3 ? 1 : 0.5), 2.4 + o, 1.3 + o, 2.4 + o, 1.3 + o, "brick", PAINT.dark);
    for (let k = 0; k < 4; k++) for (const s of [-1, 1]) post(x + OUT[0] * s * 1.05, y + OUT[1] * s * 1.05, z1 - 6 + k * 0.95, z1 - 5.4 + k * 0.95, 0.4, 1.42, 0.4, 1.42, "trim", PAINT.deep);
  }
  for (const [x, y] of CUPOLAS) {
    post(x, y, 112, 118, 4.6, 4.6, 2.3, 2.3, "roof", PAINT.slate);
    post(x, y, 118, 121, 2.1, 2.1, 2.1, 2.1, "trim", PAINT.bronze);
    for (let k = 0; k < 4; k++) post(x, y, 118.3 + k * 0.65, 118.6 + k * 0.65, 2.35, 2.35, 2.2, 2.2, "trim", "#3e322c");
    post(x, y, 121, 122.4, 3.1, 3.1, 2.1, 2.1, "roof", PAINT.slate);
    post(x, y, 122.4, 130, 2.1, 2.1, 0.12, 0.12, "roof", PAINT.slate);
    post(x, y, 129.6, 131.4, 0.25, 0.25, 0.08, 0.08, "trim", PAINT.bronze);
  }
  // The green copper crests along the ridges.
  function crest(x0, y0, x1, y1, z) {
    const len = Math.hypot(x1 - x0, y1 - y0), n = Math.round(len / 0.9), at = s => [x0 + (x1 - x0) * s, y0 + (y1 - y0) * s];
    const piece = (s0, s1, a, b) => pen.quad("trim", PAINT.copper, [[...at(s0), a], [...at(s1), a], [...at(s1), b], [...at(s0), b]], 1, 1);
    piece(0, 1, z - 0.3, z + 0.35);
    for (let k = 0; k < n; k += 2) piece(k / n, (k + 1) / n, z + 0.35, z + 0.9);
  }
  crest(CUPOLAS[0][0] + 1.6, CUPOLAS[0][1] + 2.2, CUPOLAS[1][0] - 1.6, CUPOLAS[1][1] - 2.2, 117.9);
  crest(...P(MID, 0.8, 0).slice(0, 2), ...P(MID, -18, 0).slice(0, 2), 104.8);
  crest(344.5, 721.6, 354.5, 714.4, 110.1);
}

/** The name over the arch, for relief.mjs. */
export function townHallLetters() {
  return [{X: O[0] + T[0] * MID + OUT[0] * 1.25, Y: O[1] + T[1] * MID + OUT[1] * 1.25, H: 85.15, nx: OUT[0], ny: OUT[1], w: 8.6, h: 1.7, text: "BELMONT TOWN HALL", fg: "#d8b56a", face: 1}];
}
