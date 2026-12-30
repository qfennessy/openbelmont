// Belmont Public Library, opened January 2026: its walls and windows, drawn by hand.
//
// Where the walls, windows, porch and overhangs stand is measured from the elevations filed with the Planning Board
// (case 23-21, sheets A3.1 and A3.2, 2023). The colors, and the stone of the low wing, follow the architect's
// photographs of the finished building. No drawing or photograph is copied (SOURCES.md). The outline is
// OpenStreetMap's and the roof heights are in data/walk/levels.json, which Geometry mode draws alone.
//
// Feet: u from the west end of the Concord Avenue wall, along it to the east; v back from that wall; z over the floor.
// Sizes are the drawings' own, and SCALE fits them to the outline.
export const LIBRARY = "OpenStreetMap way 29907797";
const FLOOR = 21.4, CORNER = [1634.7, 82.7], ALONG = [1818.1, 9.2], SCALE = [197.6 / 194.9, 0.9765];
const LONG = 194.9, DEEP = 102.3, WING = 123.4, H = [21.3, 81]; // the ends of the high roof, from the street
const PAINT = {brick: "#bccad4", dark: "#a2adb8", rib: "#96a0aa", panel: "#cdae98", fin: "#b39580", stone: "#b9ae9f", frame: "#33302f", soffit: "#c49a6c",
  cap: "#4a4442", roof: "#c9c9c6", green: "#7f8a55", solar: "#1f2a3c", metal: "#a9a9a6", door: "#26282a", paving: "#a8a49c"};

/** The four sides, as a line from (u, v) in the direction of its elevation, with the way it faces. */
const north = v => ({at: a => [a, v], out: [0, -1]}), south = v => ({at: a => [a, v], out: [0, 1]});
const west = u => ({at: a => [u, a], out: [-1, 0]}), east = u => ({at: a => [u, a], out: [1, 0]});

/**
 * Draws one roof level's share of the building: 0 the low wing, 1 the brick block, 2 the high roof and the porch.
 * pen: quad(material, color, four corners [x, y, z] from the lower left, width and height in feet, panes [across, up] of glass).
 */
export function drawLibrary(part, base, ground, pen) {
  const len = Math.hypot(ALONG[0] - CORNER[0], ALONG[1] - CORNER[1]), ex = (ALONG[0] - CORNER[0]) / len, ey = (ALONG[1] - CORNER[1]) / len;
  const P = (u, v, z) => [CORNER[0] + ex * u * SCALE[0] + ey * v * SCALE[1], CORNER[1] + ey * u * SCALE[0] - ex * v * SCALE[1], FLOOR + z];
  const low = base - FLOOR;
  /** A flat piece of a side: from a to b along it and z0 to z1, `d` feet out from it. */
  function wall(s, a, b, z0, z1, mat, color, d = 0, panes = null) {
    const Q = (t, z) => { const [u, v] = s.at(t); return P(u + s.out[0] * d, v + s.out[1] * d, z); };
    pen.quad(mat, color, [Q(a, z0), Q(b, z0), Q(b, z1), Q(a, z1)], b - a, z1 - z0, panes);
  }
  /** A box standing out of a side, from d0 to d1 feet. */
  function box(s, a, b, z0, z1, d0, d1, color) {
    const Q = (t, d, z) => { const [u, v] = s.at(t); return P(u + s.out[0] * d, v + s.out[1] * d, z); };
    const q = (...c) => pen.quad("trim", color, c, 1, 1);
    q(Q(a, d1, z0), Q(b, d1, z0), Q(b, d1, z1), Q(a, d1, z1));
    q(Q(a, d0, z1), Q(b, d0, z1), Q(b, d1, z1), Q(a, d1, z1));
    q(Q(a, d0, z0), Q(b, d0, z0), Q(b, d1, z0), Q(a, d1, z0));
    q(Q(a, d0, z0), Q(a, d1, z0), Q(a, d1, z1), Q(a, d0, z1));
    q(Q(b, d0, z0), Q(b, d1, z0), Q(b, d1, z1), Q(b, d0, z1));
  }
  const level = (u0, u1, v0, v1, z, mat, color) => pen.quad(mat, color, [P(u0, v1, z), P(u1, v1, z), P(u1, v0, z), P(u0, v0, z)], u1 - u0, v1 - v0);
  /** Glass in a dark frame, in panes, with bars standing out of it. A band of darker panels at `band`. */
  function glass(s, a, b, z0, z1, across = 1, up = 1, d = 0.05, band = null) {
    wall(s, a, b, z0, z1, "glass", PAINT.frame, d, [across, up]);
    if (band) wall(s, a, b, band[0], band[1], "trim", "#46545a", d + 0.04);
    for (let i = 0; i <= across; i++) {
      const at = a + (b - a) * i / across;
      box(s, at - 0.12, at + 0.12, z0, z1, d, d + 0.28, PAINT.frame);
    }
    for (const z of [z0, ...(band || []), z1]) box(s, a, b, z - 0.12, z + 0.12, d, d + 0.25, PAINT.frame);
  }
  /** Ribbed brick: every other few courses stand back, as on the ground floor. */
  function ribbed(s, a, b, z0, z1, gaps = []) {
    wall(s, a, b, z0, z1, "brick", PAINT.rib);
    const edges = [a, ...gaps.flat().sort((p, q) => p - q), b];
    for (let i = 0; i < edges.length; i += 2)
      if (edges[i + 1] - edges[i] > 0.3) for (let z = Math.max(0, z0) + 0.35; z < z1 - 0.3; z += 0.9) wall(s, edges[i], edges[i + 1], z, z + 0.5, "brick", PAINT.brick, 0.12);
  }
  /** The tall upper windows: glass at the back of a recess whose one side and foot slope out to the wall. */
  function recess(s, list, z0, z1) {
    for (const [a, b, g0, g1, sill = 15.1, head = z1 - 1.6] of list) {
      wall(s, a, b, z0, z1, "brick", PAINT.dark, 0.03);
      glass(s, g0, g1, sill, head, g1 - g0 > 5 ? 2 : 1, 1, 0.08);
      box(s, a, a + 0.15, z0, z1, 0, 0.3, PAINT.cap);
      box(s, b - 0.15, b, z0, z1, 0, 0.3, PAINT.cap);
    }
  }
  /** Panels with thin fins. */
  function panels(s, a, b, z0, z1, step = 4) {
    wall(s, a, b, z0, z1, "plain", PAINT.panel);
    const n = Math.max(1, Math.round((b - a) / step));
    for (let i = 0; i <= n; i++) { const at = a + (b - a) * i / n; box(s, at - 0.09, at + 0.09, z0, z1, 0, 0.55, PAINT.fin); }
  }
  const foot = (s, a, b) => wall(s, a, b, low, 0, "plain", "#8f8a84");
  const cap = (s, a, b, z) => box(s, a, b, z - 0.35, z + 0.4, -0.6, 0.25, PAINT.cap);

  if (part === 0) { // the low wing at the back, in stone, with a planted roof
    const S = south(WING), W = west(0), E = east(125);
    for (const [s, a, b] of [[S, 0, 125], [W, DEEP, WING], [E, DEEP, WING]]) {
      foot(s, a, b);
      wall(s, a, b, 0, 15.4, "stone", PAINT.stone);
      cap(s, a, b, 15.4);
    }
    glass(S, 8.3, 20.3, 0.9, 11, 2);
    glass(S, 49.9, 114.8, 0, 11, 12);
    glass(E, 112, 118.3, 0, 11, 2);
    level(0, 125, DEEP, WING, 15.05, "flat", PAINT.green);
  } else if (part === 1) { // two storeys of burgundy brick
    const N = north(0), W = west(0), S = south(DEEP), E = east(LONG), back = north(H[0]), side = west(49.7);
    // Concord Avenue. The entrance corner stands back under the upper floor.
    foot(N, 49.7, LONG);
    foot(back, 0, 49.7);
    ribbed(back, 0.6, 49.7, 0, 11);
    foot(side, 0, H[0]);
    glass(side, 0, H[0], 0, 11, 5);
    box(side, 8.3, 14.3, 0, 8.6, 0.3, 0.45, PAINT.door);
    level(0, 49.7, 0, H[0], 11, "trim", PAINT.soffit);
    // The paved terrace there lies on the ground as surveyed in 2021, before it was leveled.
    const lie = (u, v) => { const p = P(u, v, 0); return [p[0], p[1], ground(p[0], p[1]) + 0.6]; }, du = 49.7 / 20, dv = H[0] / 9;
    for (let i = 0; i < 20; i++) for (let j = 0; j < 9; j++)
      pen.quad("trim", PAINT.paving, [lie(i * du, (j + 1) * dv), lie((i + 1) * du, (j + 1) * dv), lie((i + 1) * du, j * dv), lie(i * du, j * dv)], 1, 1);
    glass(N, 0, 21.7, 11, 27.6, 4, 1, 0.05, [11, 14.8]);
    wall(N, 21.7, 49.7, 11, 28, "brick", PAINT.brick);
    glass(N, 49.7, 114.4, 0, 27.6, 12, 2, 0.05, [11, 14.8]);
    wall(N, 114.4, 126.2, 0, 28, "brick", PAINT.brick);
    wall(N, 126.2, LONG, 11, 28, "brick", PAINT.brick);
    recess(N, [[126.2, 134.2, 126.2, 132.1], [149.8, 157.5, 149.8, 155.4], [169.3, 175.2, 169.3, 173.2], [186.2, 194.6, 186.2, 191.9]], 11, 28);
    const lowN = [[134.3, 140.1], [146.7, 152.5], [159, 164.9], [171.4, 177.1], [183.8, 193]];
    ribbed(N, 126.2, LONG, 0, 11, lowN);
    for (const [a, b] of lowN) glass(N, a, b, 1, 10.9, b - a > 7 ? 2 : 1);
    // The parking lot side.
    foot(W, H[0], DEEP);
    glass(W, 0, 14.5, 11, 27.6, 3, 1, 0.05, [11, 14.8]);
    wall(W, 14.5, DEEP, 11, 28, "brick", PAINT.brick);
    recess(W, [[34.4, 40.3, 36.5, 40.3], [46.4, 54.4, 48.6, 54.4], [60.6, 66.5, 62.5, 66.5], [72.5, 78.4, 74.6, 78.4], [93.9, 102, 93.9, 99.7]], 11, 28);
    const lowW = [[42.4, 46.4], [51.4, 57.3], [64.1, 70], [80.7, 88.5]];
    ribbed(W, H[0], 88.5, 0, 11, lowW);
    for (const [a, b] of lowW) glass(W, a, b, b > 80 ? 0 : 1, 10.9, b > 80 ? 2 : 1);
    box(W, 84.8, 87.6, 0, 8.6, 0.3, 0.4, PAINT.door);
    wall(W, 88.5, DEEP, 0, 11, "brick", PAINT.brick);
    // The brook side, over the low wing.
    foot(S, 125, LONG);
    wall(S, 0, LONG, 11, 28, "brick", PAINT.brick);
    wall(S, 48.4, 114.6, 17.5, 28, "brick", PAINT.dark, 0.03);
    for (const [a, b] of [[49.9, 58.6], [61.7, 67.6], [72.5, 76.5], [79.3, 85.4], [88.2, 92], [97, 103], [105.9, 114.6]]) glass(S, a, b, 17.7, 26.4, b - a > 5 ? 2 : 1);
    recess(S, [[134.3, 140.1, 136.2, 140.1], [149.3, 157.2, 151.3, 157.2], [166.3, 174.1, 168.3, 174.1]], 11, 28);
    glass(S, 188.9, LONG, 11, 27.6, 1, 1, 0.05, [11, 14.8]);
    wall(S, 125, 134.3, 0, 11, "brick", PAINT.brick);
    const lowS = [[157.4, 163.2], [168.3, 183.3]];
    ribbed(S, 134.3, LONG, 0, 11, lowS);
    glass(S, 157.4, 163.2, 0, 10.9, 2);
    glass(S, 168.3, 183.3, 0.9, 10.9, 3);
    for (const [a, b] of [[121 + 6, 129.5], [130, 133.6]]) box(S, a, b, 0, 8, 0.05, 0.2, PAINT.door);
    // The lawn side, under and beside the porch.
    foot(E, 0, DEEP);
    const lowE = [[1.5, 13.4], [30.7, 36.5], [48.6, 54.5], [66.6, 72.5]];
    ribbed(E, 0, H[1], 0, 11, lowE);
    for (const [a, b] of lowE) glass(E, a, b, 1, 10.9, b - a > 7 ? 2 : 1);
    wall(E, 0, H[1], 11, 28, "brick", PAINT.brick);
    wall(E, H[1], 93.2, 0, 28, "brick", PAINT.brick);
    ribbed(E, 93.2, DEEP, 0, 11);
    glass(E, 93.2, DEEP, 11, 27.6, 2, 1, 0.05, [11, 14.8]);
    for (const [s, a, b] of [[N, 0, LONG], [W, 0, DEEP], [S, 0, LONG], [E, 0, DEEP]]) cap(s, a, b, 28);
    level(0, LONG, 0, H[0], 27.95, "flat", PAINT.roof);
    level(0, LONG, H[1], DEEP, 27.95, "flat", PAINT.roof);
    level(0, 12.3, H[0], H[1], 27.95, "flat", PAINT.roof);
  } else { // the high roof, with a band of windows, and the porch at its east end
    const end = 206.4, N = north(H[0]), S = south(H[1]), W = west(12.3), E = east(end);
    for (const s of [N, S]) {
      panels(s, 12.3, LONG, 28, 39);
      panels(s, LONG, end, 12, 39);
      glass(s, 50.6, 164.6, 28.8, 34, 29, 1, 0.1);
      cap(s, 12.3, end, 39);
    }
    panels(W, H[0], H[1], 28, 39, 3);
    cap(W, H[0], H[1], 39);
    // The porch: a frame of panels, open to the lawn, with a glass wall at the back.
    const deep = east(LONG + 0.3), f = [H[0] + 2.5, H[1] - 2.5, 14.6, 37];
    wall(E, H[0], f[0], 12, 39, "plain", PAINT.panel);
    wall(E, f[1], H[1], 12, 39, "plain", PAINT.panel);
    wall(E, f[0], f[1], 12, f[2], "plain", PAINT.panel);
    wall(E, f[0], f[1], f[3], 39, "plain", PAINT.panel);
    cap(E, H[0], H[1], 39);
    glass(deep, f[0], f[1], f[2], f[3], 13, 2);
    level(LONG, end, H[0], H[1], 12, "trim", PAINT.fin);
    level(LONG, end, f[0], f[1], f[2], "trim", "#8f8a84");
    level(LONG, end, f[0], f[1], f[3], "trim", PAINT.soffit);
    wall(south(f[0]), LONG, end, f[2], f[3], "trim", PAINT.soffit);
    wall(north(f[1]), LONG, end, f[2], f[3], "trim", PAINT.soffit);
    wall(east(end - 0.3), f[0], f[0] + 34, f[2], f[2] + 3.5, "glass", PAINT.frame, 0, [9, 1]);
    // The flat top, the solar panels on it, and the head of the elevator.
    level(12.3, end, H[0], H[1], 38.95, "flat", PAINT.roof);
    for (let u = 53; u < 190; u += 7.2) for (const [a, b] of [[27, 49], [53, 75]]) {
      pen.quad("trim", PAINT.solar, [P(u, b, 39.4), P(u + 5.6, b, 40.1), P(u + 5.6, a, 40.1), P(u, a, 39.4)], 1, 1);
    }
    const lift = [39, 49.5, 68.5, 80.5];
    for (const [s, a, b] of [[north(lift[2]), lift[0], lift[1]], [south(lift[3]), lift[0], lift[1]], [west(lift[0]), lift[2], lift[3]], [east(lift[1]), lift[2], lift[3]]])
      wall(s, a, b, 39, 43.9, "trim", PAINT.metal);
    level(lift[0], lift[1], lift[2], lift[3], 43.9, "trim", PAINT.metal);
  }
}

/** The name on the wall beside the entrance, in three lines, for relief.mjs. */
export function libraryLetters() {
  const len = Math.hypot(ALONG[0] - CORNER[0], ALONG[1] - CORNER[1]), ex = (ALONG[0] - CORNER[0]) / len, ey = (ALONG[1] - CORNER[1]) / len;
  const u = 8.2 * SCALE[0], v = (H[0] - 0.35) * SCALE[1];
  return ["BELMONT", "PUBLIC", "LIBRARY"].map((text, i) => ({X: CORNER[0] + ex * u + ey * v, Y: CORNER[1] + ey * u - ex * v, H: FLOOR + 8.4 - i * 2,
    nx: -ey, ny: ex, w: 14, h: 2.6, text, fg: "#e9e6e0", face: 1}));
}
