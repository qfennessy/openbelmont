// The small towers on the roofs of three old buildings in Waverley Square, by their number in the State's inventory.
//
// Where each stands, how wide it is and how high, comes from the laser survey of 2021. Its colors, posts and clock follow
// the Town's Historic Resources Survey, by eye (SOURCES.md). No picture is copied.
//
// Feet: x, y the middle; turn the way its sides run, in degrees; half half its width; foot under the roof; eave and tip.
export const TURRETS = {
  "BLM.86": {x: -3286.1, y: -2825.5, turn: 30.7, half: 2.5, foot: 107, eave: 115.6, tip: 118.6, vane: 3, wall: "#a4473a", trim: "#f1ece0", roof: "#6f8f8a", clock: true},
  "BLM.85": {x: -3330.1, y: -2842.6, turn: 30.7, half: 0.9, foot: 104.5, eave: 107.3, tip: 109, vane: 2, wall: "#f1ece0", trim: "#f1ece0", roof: "#6f7f8a"},
  "BLM.78": {x: -2465.1, y: -2739.4, turn: 80.8, half: 2.9, foot: 114, eave: 123.8, tip: 132.4, vane: 3, wall: "#8f9496", trim: "#2b4038", roof: "#8f9496", open: true},
};

export function drawTurret(t, pen) {
  const a = t.turn * Math.PI / 180, ux = Math.cos(a), uy = Math.sin(a);
  const P = (u, v, z) => [t.x + ux * u - uy * v, t.y + uy * u + ux * v, z];
  // A square piece round (u, v), from half width h0 at z0 to h1 at z1.
  const piece = (u, v, z0, z1, h0, h1, mat, color) => {
    const at = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let k = 0; k < 4; k++) {
      const [p, q] = at[k], [r, s] = at[(k + 1) % 4];
      pen.quad(mat, color, [P(u + p * h0, v + q * h0, z0), P(u + r * h0, v + s * h0, z0), P(u + r * h1, v + s * h1, z1), P(u + p * h1, v + q * h1, z1)], h0 + h1, z1 - z0);
    }
  };
  const {half: h, foot, eave, tip} = t;
  if (t.open) { // a belfry: a shingled foot, a post at each corner with a rail, and a tall roof
    const rail = eave - 5;
    piece(0, 0, foot, rail, h + 1.2, h, "roof", t.wall);
    for (const u of [-1, 1]) for (const v of [-1, 1]) piece(u * (h - 0.35), v * (h - 0.35), rail, eave, 0.35, 0.35, "trim", t.trim);
    piece(0, 0, rail, rail + 0.9, h - 0.1, h - 0.1, "trim", t.trim);
    piece(0, 0, eave - 0.9, eave, h, h, "trim", t.trim);
  } else {
    piece(0, 0, foot, eave, h, h, "trim", t.wall);
    for (const u of [-1, 1]) for (const v of [-1, 1]) piece(u * h, v * h, foot, eave, h * 0.12, h * 0.12, "trim", t.trim);
    piece(0, 0, eave - 0.5, eave, h * 1.08, h * 1.2, "trim", t.trim);
  }
  piece(0, 0, eave - 0.05, eave, 0, h * 1.3, "trim", t.trim); // the underside
  piece(0, 0, eave, tip, h * 1.3, 0.1, "roof", t.roof);
  piece(0, 0, tip - 0.2, tip + t.vane, 0.07, 0.05, "trim", "#3a3a3a");
  if (!t.clock) return;
  // A clock on each side, with its hands drawn at five past one.
  const r = h * 0.62, z = (eave + 110.5) / 2 + 0.2, N = 20;
  for (let side = 0; side < 4; side++) {
    const c = Math.cos(side * Math.PI / 2), s = Math.sin(side * Math.PI / 2);
    const Q = (u, d, y) => P(c * u + s * (h + d), s * u - c * (h + d), z + y);
    const disc = (rr, d, color) => { for (let k = 0; k < N; k++) { const at = i => [Math.cos(i / N * 2 * Math.PI) * rr, Math.sin(i / N * 2 * Math.PI) * rr], [p, q] = at(k), [e, f] = at(k + 1); pen.quad("trim", color, [Q(0, d, 0), Q(p, d, q), Q(e, d, f), Q(0, d, 0)], 1, 1); } };
    disc(r, 0.06, "#23282c");
    disc(r * 0.86, 0.09, "#f7f4ea");
    for (const [turn, long, wide] of [[32, 0.5, 0.09], [30, 0.75, 0.06]]) {
      const b = turn * Math.PI / 180, dx = Math.sin(b), dy = Math.cos(b);
      pen.quad("trim", "#23282c", [Q(-dy * wide, 0.12, dx * wide), Q(dy * wide, 0.12, -dx * wide), Q(dx * r * long + dy * wide, 0.12, dy * r * long - dx * wide), Q(dx * r * long - dy * wide, 0.12, dy * r * long + dx * wide)], 1, 1);
    }
  }
}
