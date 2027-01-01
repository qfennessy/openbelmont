// Buildings drawn after a photograph taken for this map, by the assessor's address. Each was looked at and drawn by hand: no
// photograph is copied or published. The outline, the height and the roof stay as measured. A garage takes the paint of its house.
//
// walls: the walls that were seen, as [compass direction they face, length in feet, lower storey, upper storey, {recess}], left to
// right from the street. They are matched to the outline by direction and length, so they hold when the outlines are read again.
//   1 2 3  a window, a pair, three together      s  with shutters       b  in a box standing out from the wall
//   D      the front door                        d  another door        G  a garage door         .  plain wall
//   @12    its middle, in feet from the left end; otherwise they are spread evenly
// recess: a porch under the roof of the house, this many storeys high.
// shops: walls with shopfronts that stand too far from the street for the map to guess, as [direction, length].
// portico: "gable", "flat" or "shed" roof on two posts, "hood" on brackets, or "none".
const WHITE = "#f4f5f4", BLACK = "#22262a", SASH = [[1, 1], [1, 1]], SIX = [[3, 2], [1, 1]], DARK = [0.27, 0.28, 0.3], GRAY = [0.47, 0.46, 0.44];
const boards = {finish: "boards", kind: "wood", wall: WHITE, trim: "#fbfbf8", accent: BLACK, panes: SIX, roofTint: DARK, entry: 0};
const shingle = {...boards, finish: "shingle"};

export const GIVEN = {
  "34 Palfrey Rd": {...boards, wall: "#cfd2d6", trim: "#f4f3ef", accent: "#7a2f27", door: "#8e2b2f", panes: SASH, roofTint: [0.33, 0.33, 0.35], shutters: true, portico: "gable",
    walls: [[20, 35.1, "3s D 3s", "1s 2s 1s"]]},
  "32 Palfrey Rd": {...boards, accent: "#33383c", door: "#4a4d52", portico: "gable", walls: [[22, 37.7, "2s D 2s", "1s 2s 1s"]]},
  "20 Palfrey Rd": {...boards, door: "#eceae4", portico: "shed", walls: [[20, 33.5, "b3s@10.5 D@26.5", "2s@11 1s@26"]]},
  "16 Palfrey Rd": {...boards, accent: "#8ba3ba", door: "#dfe4e8", portico: "gable", walls: [[20, 29.7, "b3s@8.5 D@23.5", "1s@5 1s@13 2s@22.5"]]},
  "12 Palfrey Rd": {...boards, door: "#eceae4", portico: "gable", walls: [[13, 31.3, "b2@10 D@24.5", "1s@10 1s@23"]]},
  "10 Palfrey Rd": {...boards, wall: "#e9ebed", door: "#e4e6e6", portico: "gable", roofTint: [0.33, 0.35, 0.35], walls: [[11, 38, "3s@7 D@17.5 3s@29.5", "1s@7 1s@17.5 1s@29.5"]]},
  // Brick below, half-timbered stucco above. Its front is drawn in two, as a dormer stands over one half.
  "4 Palfrey Rd": {finish: "brick", kind: "brick", wall: "#f3e2da", trim: "#3d2e2b", stone: "#7d4638", accent: "#3d2e2b", door: "#6d99a0", panes: SIX, roofTint: [0.35, 0.33, 0.33], entry: 0, portico: "flat",
    timber: true, upper: {finish: "stucco", wall: "#efe9da"}, walls: [[1, 16.2, "3@6.5 D@18.9", "2@6.5 1@18.9"], [1, 17.5, "3@11.2", "2@11.2"], [0, 10.8, "2"]]},
  "33 Palfrey Rd": {...boards, door: "#e8e6d8", portico: "none", roofTint: [0.36, 0.37, 0.39], walls: [[205, 15.9, "2"], [205, 17.3, "1 D 1", "", {recess: 1}], [206, 12.3, "2"]]},
  "73-75 Palfrey Rd": {...boards, wall: "#e3e5e4", door: "#eceae4", portico: "flat", panes: SASH, roofTint: [0.55, 0.55, 0.53],
    walls: [[204, 12, "1", "1"], [204, 12.7, "D", "b3"], [204, 26.6, "1@8 1@19", "1@8 2@20"]]},
  "86 Palfrey Rd, Unit 86": {...boards, wall: "#f0ecdf", door: "#99403a", portico: "hood", roofTint: GRAY, walls: [[296, 17.8, "b2@5 D@13.5", "2@5 1@13.5"], [296, 7.2, "d", "1"], [296, 28, "G@8 G@19"]]},
  "1 Winslow Rd, Unit 1": {...shingle, wall: "#a3a99b", door: "#a83a36", portico: "gable", roofTint: [0.5, 0.45, 0.38], walls: [[260, 11.4, "D", "2"], [260, 12.5, "3", "3"]]},
  "7 Winslow Rd": {...boards, wall: "#dccba6", roofTint: [0.47, 0.36, 0.3], entry: 2},
  // Seen from Palfrey Road: brown shingles, and a sun porch of one storey on its south end.
  "8 Hammond Rd": {...shingle, wall: "#77604e", trim: "#f3f1ea", roofTint: [0.4, 0.37, 0.34], walls: [[166, 18.3, "2@5 2@13.3"]]},
  "430 Common St": {...boards, wall: "#a9c6d4", door: "#3a3d40", portico: "none", panes: SASH, roofTint: [0.45, 0.43, 0.38], walls: [[265, 31.1, "3s@10 D@24", "2@5.5 3@15.5 2@25.5", {recess: 1}]]},
  "226 Trapelo Rd, Unit 1": {...shingle, wall: "#bab5aa", accent: "#2b3036", door: "#3d4144", portico: "hood", roofTint: [0.38, 0.36, 0.34], walls: [[29, 10.7, "D", "1"], [29, 13.1, "3s", "3s"]]},
  "229-231 Trapelo Rd": {...boards, accent: "#74777a", door: "#d9b878", portico: "hood", panes: SASH, roofTint: [0.55, 0.55, 0.52],
    walls: [[227, 16.8, "1@4 d@11", "1@4 d@11", {recess: 2}], [227, 9.2, "1s", "1s"], [227, 10, "1s@2.8 D@7.6", "1s"]]},
  "232 Trapelo Rd": {...boards, wall: "#eadfbd", door: "#6f4a2c", portico: "none", panes: SASH, roofTint: [0.42, 0.34, 0.37], walls: [[33, 13.9, "1"], [33, 14.3, "D", "", {recess: 1}], [33, 12.8, "1 1"]]},
  "9 Slade St": {...boards, wall: "#f1eee4", accent: "#93302d", door: "#f1eee4", portico: "none", roofTint: GRAY, walls: [[265, 18.9, "1s D 1s"], [265, 9.3, "1s"]]},

  // The church at Common Street and Palfrey Road: yellow brick, with sandstone toward the street. Both are drawn as brick.
  "425 Common St": {finish: "tan", kind: "brick", wall: "#fff8e2", trim: "#e9dfc8", stone: "#dcc89c", accent: "#3c4043", door: "#5b4632", roofTint: [0.42, 0.46, 0.44]},
  // One storey of olive stucco on a corner.
  "234-240 Trapelo Rd": {finish: "stucco", kind: "stucco", wall: "#9d9274", trim: "#3a3733", stone: "#8f8468", accent: "#2b2a29", shape: "single", row: {wall: "#9d9274", accent: "#2b2a29", trim: "#57513f", cornice: 1, crown: 0, parapet: 1.5, awning: false}},
  "264-274 Trapelo Rd": {finish: "stucco", kind: "stucco", wall: "#d3cfca", trim: "#eeece8", stone: "#e0ddd8", accent: "#26443c", shape: "single", shops: [[94, 22.2]], row: {wall: "#d3cfca", accent: "#26443c", trim: "#eeece8", cornice: 1, crown: 0, parapet: 1.5, awning: false}},
  // Two storeys of red brick over black shopfronts, beside a low brick row.
  "432-444 Common St": {finish: "brick", kind: "brick", wall: "#fff0e6", trim: "#26282a", stone: "#c9b49c", accent: "#232527", shape: "single", levels: 2, shops: [[264, 68.1], [259, 23.7]], row: {wall: "#fff0e6", accent: "#232527", trim: "#26282a", cornice: 1, crown: 0, awning: false}},
};

/** The parts of one storey of a wall: [{kind, count, shut, box, u}], u in feet from its left end. */
export function parts(words, len) {
  const list = words.split(" ").filter(Boolean);
  return list.map((word, i) => {
    const [, box, kind, shut, at] = /^(b?)([123DdG.])(s?)(?:@([\d.]+))?$/.exec(word);
    return {kind: +kind ? "window" : kind, count: +kind || 0, shut: !!shut, box: !!box, u: at ? +at : len * (i + 0.5) / list.length};
  });
}

/** Puts the storeys of the photograph on the walls of a plan. */
export function setWalls(p) {
  const off = (w, face) => Math.abs(((Math.atan2(w.nx, w.ny) * 180 / Math.PI - face + 540) % 360) - 180);
  const find = (face, len) => p.walls.find(w => !w.layout && Math.abs(w.len - len) < 1 && off(w, face) < 6);
  for (const [face, len] of p.look.shops || []) {
    const w = find(face, len);
    if (w) [w.shops, w.inner] = [true, false];
  }
  for (const [face, len, down, up = "", more = {}] of p.look.walls || []) {
    const w = find(face, len);
    if (!w) continue;
    w.layout = [parts(down, w.len), parts(up, w.len)];
    w.recess = more.recess || 0;
    w.levels = Math.max(w.levels ?? p.levels, w.recess);
    w.body = true;
    w.facet = false;
  }
}
