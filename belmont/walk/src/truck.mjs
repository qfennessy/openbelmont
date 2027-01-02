// A delivery truck with a cab over its engine and a 17 ft box, for the street life. Illustration only: no maker, and no
// name on the box. It is drawn here from scratch (MIT, as the rest), in the paint, glass and chrome of the cars (cars.mjs).
// Feet, x to the right, y up from the road, -z ahead, the middle of the truck at 0. Belmont and Charlottesville have the same file.
//
// Interface: truckParts(THREE, light) -> {body: {group: geometry}, wheels: [{x, y, z, parts: {group: geometry}}], whole: {group: geometry}}
//            plainTruck(THREE) -> {paint, rest}, for where the good cars are switched off
// `light` leaves out the round edges and the smallest parts, for farther off.
// Groups: paint (the cab), glass, chrome, far (smooth painted parts, colored by corner), rest (dull parts, colored by corner).
import {RoundedBoxGeometry} from "../../../viewer/node_modules/three/examples/jsm/geometries/RoundedBoxGeometry.js";
import {mergeGeometries, toCreasedNormals} from "../../../viewer/node_modules/three/examples/jsm/utils/BufferGeometryUtils.js";

export const TRUCK = {lengthFt: 24, widthFt: 8, wheelFt: 1.34};
/** The colors of the cabs: most delivery trucks are white. */
export const CABS = [0xf1f1ec, 0xf1f1ec, 0xe4e7e4, 0xf1f1ec, 0x27466f, 0xf1f1ec, 0xc22420, 0xe4e7e4, 0x2f6b4c];

const BLACK = 0x17191c, DARK = 0x24272b, GRAY = 0x6d7377, STEEL = 0xaeb4b8, WHITE = 0xeceeea, SEAM = 0xc4c9c8, RED = 0xa81511, AMBER = 0xe07a12, CLEAR = 0xdfe7ec, BEHIND = 0x10171c;
const CAB = {front: 11.85, back: 6.25, wide: 6.7, low: 1.95, high: 7.95}, BOX = {front: 5.75, back: -11.8, wide: 8, low: 3.05, high: 10.75}, AXLES = [8.75, -5.4];

export function truckParts(THREE, light = false) {
  const V = (x, y) => new THREE.Vector2(x, y), M = new THREE.Matrix4();
  /** A list of parts by group; each geometry ends with the same fields, so that all of one group can be joined. */
  const list = () => {
    const groups = {};
    return {
      add(group, g, color, x = 0, y = 0, z = 0) {
        g = g.index ? g.toNonIndexed() : g;
        g.translate(x, y, z);
        const n = g.getAttribute("position").count, tone = new THREE.Color(color), c = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) tone.toArray(c, i * 3);
        g.setAttribute("color", new THREE.BufferAttribute(c, 3));
        (groups[group] ||= []).push(g);
      },
      join: () => Object.fromEntries(Object.entries(groups).map(([k, l]) => [k, mergeGeometries(l, false)])),
    };
  };
  const box = (w, h, d, r = 0) => r && !light ? new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.01, h / 2.01, d / 2.01)) : new THREE.BoxGeometry(w, h, d);
  /** A flat shape with round corners; points go round it. */
  const round = (points, r) => {
    const s = new THREE.Shape(), n = points.length;
    points.forEach(([x, y], i) => {
      const p = V(x, y), toward = ([a, b]) => p.clone().add(V(a, b).sub(p).setLength(r)), a = toward(points[(i + n - 1) % n]), b = toward(points[(i + 1) % n]);
      i ? s.lineTo(a.x, a.y) : s.moveTo(a.x, a.y);
      s.quadraticCurveTo(x, y, b.x, b.y);
    });
    s.closePath();
    return s;
  };
  const rect = (w, h, r) => round([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]], r);
  /** A panel on the front of the truck: a shape seen from ahead, leaning back by `lean`. */
  const ahead = (shape, lean = 0) => new THREE.ShapeGeometry(shape, 5).rotateY(Math.PI).rotateX(lean);
  /** A panel on a side; the shape's x is how far ahead it lies. */
  const beside = (shape, s) => {
    const g = new THREE.ShapeGeometry(shape, 5).rotateY(Math.PI / 2);
    return s > 0 ? g : flip(g);
  };
  const flip = g => {
    const ix = g.index.array;
    for (let i = 0; i < ix.length; i += 3) [ix[i], ix[i + 1]] = [ix[i + 1], ix[i]];
    g.computeVertexNormals();
    return g;
  };
  const sides = [-1, 1], {add, join} = list();

  // ---------- the cab: one side view, pulled across, with round edges ----------
  const edge = 0.24, arch = 1.78, hub = AXLES[0], view = new THREE.Shape();
  view.moveTo(CAB.front - 0.1, CAB.low);
  view.lineTo(CAB.front, 4.4);
  view.lineTo(10.98, 7.35);
  view.quadraticCurveTo(10.8, CAB.high, 10.2, CAB.high);
  view.lineTo(CAB.back + 0.35, CAB.high);
  view.quadraticCurveTo(CAB.back, CAB.high, CAB.back, CAB.high - 0.4);
  view.lineTo(CAB.back, CAB.low);
  const reach = Math.sqrt(arch * arch - (CAB.low - TRUCK.wheelFt) ** 2), from = Math.asin((CAB.low - TRUCK.wheelFt) / arch);
  view.lineTo(hub - reach, CAB.low);
  view.absarc(hub, TRUCK.wheelFt, arch, Math.PI - from, from, true);
  view.closePath();
  const cab = new THREE.ExtrudeGeometry(view, {depth: CAB.wide - 2 * edge, bevelEnabled: true, bevelThickness: edge, bevelSize: edge, bevelOffset: -edge, bevelSegments: light ? 1 : 4, curveSegments: light ? 6 : 14});
  add("paint", toCreasedNormals(cab.translate(0, 0, -CAB.wide / 2 + edge).rotateY(Math.PI / 2), 0.75), WHITE);
  for (const s of sides) add("rest", box(1.5, 1.9, 3.3), BLACK, s * 2.3, 1.95, -hub); // the dark of the wheel well

  // The windshield and its black edge lie on the slope of the front.
  const lean = Math.atan2(CAB.front - 10.98, 7.35 - 4.4), up = t => [4.4 + 2.95 * t, -(CAB.front + (10.98 - CAB.front) * t)];
  const [wy, wz] = up(0.53);
  add("rest", ahead(rect(6.1, 2.72, 0.22), lean), BEHIND, 0, wy, wz - 0.03);
  add("glass", ahead(rect(5.86, 2.46, 0.2), lean), CLEAR, 0, wy, wz - 0.05);
  for (const x of [-1.35, 1.45]) add("rest", box(2.3, 0.05, 0.05).rotateZ(0.16).rotateX(lean), BLACK, x, up(0.14)[0], up(0.14)[1] - 0.09);
  // Grille, lamps and bumper.
  const nose = -CAB.front - 0.02;
  add("rest", ahead(rect(4.3, 0.82, 0.16)), BLACK, 0, 3.52, nose);
  for (const k of [-1, 0, 1]) add("chrome", box(4.05, 0.07, 0.06, 0.03), STEEL, 0, 3.52 + k * 0.24, nose - 0.02);
  add("rest", box(5.9, 0.03, 0.02), BLACK, 0, 4.22, nose + 0.01);
  for (const s of sides) {
    add("chrome", box(1.02, 0.84, 0.16, 0.08), STEEL, s * 2.66, 3.5, nose + 0.05);
    add("rest", ahead(rect(0.8, 0.62, 0.14)), BEHIND, s * 2.66, 3.5, nose - 0.045);
    add("far", new THREE.SphereGeometry(0.25, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.4, 1).rotateX(-Math.PI / 2), CLEAR, s * 2.58, 3.5, nose - 0.05);
    add("far", box(0.16, 0.56, 0.06, 0.03), AMBER, s * 2.99, 3.5, nose - 0.05);
    add("far", box(0.62, 0.2, 0.06, 0.03), CLEAR, s * 2.5, 1.86, nose - 0.16);
  }
  add("far", box(6.86, 0.92, 0.62, 0.17), 0xd9dbd8, 0, 1.86, -CAB.front + 0.14);
  add("rest", box(3.1, 0.34, 0.06, 0.03), BLACK, 0, 1.78, nose - 0.14);
  add("far", box(1, 0.5, 0.03), 0xf3f1e6, 0, 1.9, nose - 0.19);
  for (let k = -2; k <= 2; k++) add("far", box(0.3, 0.13, 0.2, 0.05), AMBER, k * (Math.abs(k) === 2 ? 1.4 : 0.55), CAB.high + 0.04, -10.25);

  for (const s of sides) {
    const x = s * (CAB.wide / 2 + 0.012), line = (ahead0, y0, ahead1, y1) => {
      const d = Math.hypot(ahead1 - ahead0, y1 - y0);
      add("rest", box(0.012, 0.035, d).rotateX(Math.atan2(y1 - y0, ahead1 - ahead0)), DARK, x, (y0 + y1) / 2, -(ahead0 + ahead1) / 2);
    };
    // Door, its window, handle and step.
    add("rest", beside(round([[7.25, 4.72], [11.25, 4.72], [10.62, 7.28], [7.25, 7.28]], 0.2), s), BEHIND, x, 0, 0);
    add("glass", beside(round([[7.37, 4.84], [11.08, 4.84], [10.52, 7.16], [7.37, 7.16]], 0.17), s), CLEAR, x + s * 0.02, 0, 0);
    add("rest", box(0.02, 2.4, 0.07), BLACK, x + s * 0.025, 6, -10.1);
    line(7.02, 3.25, 7.02, 7.5), line(7.02, 7.5, 10.66, 7.5), line(10.66, 7.5, 11.42, 4.5), line(11.42, 4.5, 11.42, 3.1), line(7.02, 3.25, 7.35, 2.6);
    add("rest", box(0.1, 0.13, 0.55, 0.05), BLACK, x + s * 0.03, 4.3, -7.55);
    add("rest", box(0.5, 0.14, 1.2, 0.05), DARK, s * 3.1, 1.42, -10.95);
    add("far", box(0.05, 0.16, 0.34, 0.02), AMBER, x, 3.9, -11.5);
    // Mirror on two arms.
    for (const y of [6.75, 5.35]) add("rest", box(0.85, 0.06, 0.06), BLACK, s * 3.72, y, -11.05);
    add("rest", box(0.52, 1.5, 0.2, 0.09), BLACK, s * 4.12, 6.05, -11.08);
    add("chrome", box(0.42, 1.3, 0.02), STEEL, s * 4.12, 6.05, -10.965);
  }

  // ---------- the frame under the box ----------
  for (const s of sides) add("rest", box(0.28, 0.62, 21), DARK, s * 1.35, 2.3, 1.1);
  for (let z = -4; z < 12; z += 2.6) add("rest", box(7.6, 0.24, 0.24), DARK, 0, 2.86, z);
  add("rest", box(5, 0.42, 0.42), DARK, 0, TRUCK.wheelFt, -AXLES[0]);
  add("rest", box(5, 0.5, 0.5, 0.2), DARK, 0, TRUCK.wheelFt, -AXLES[1]);
  add("rest", new THREE.SphereGeometry(0.62, 12, 8), DARK, 0, TRUCK.wheelFt, -AXLES[1]);
  add("chrome", box(1.5, 1.25, 3.4, 0.3), STEEL, -2.85, 2.05, -3.2);
  for (const z of [-4.2, -2.2]) add("rest", box(1.54, 1.29, 0.14, 0.06), DARK, -2.85, 2.05, z);
  add("rest", box(1.4, 1.05, 1.9, 0.08), DARK, 2.85, 2.15, -3.9);

  // ---------- the box ----------
  const long = BOX.front - BOX.back, mid = -(BOX.front + BOX.back) / 2, tall = BOX.high - BOX.low, level = (BOX.high + BOX.low) / 2, out = BOX.wide / 2;
  add("far", box(BOX.wide, tall, long, 0.16), WHITE, 0, level, mid);
  for (const s of sides) {
    for (const [y, h] of [[BOX.low + 0.17, 0.42], [BOX.high - 0.16, 0.34]]) add("far", box(0.09, h, long - 0.02, 0.03), STEEL, s * out, y, mid);
    for (const z of [-BOX.front + 0.2, -BOX.back - 0.2]) add("far", box(0.09, tall - 0.1, 0.36, 0.03), STEEL, s * out, level, z);
    for (let k = 1; k < 8; k++) add("far", box(0.03, tall - 0.8, 0.07), SEAM, s * out, level, -BOX.front + 0.2 + k * (long - 0.4) / 8);
    // The red and white tape that trucks carry along the foot of the box.
    for (let k = 0; k < 9; k++) add("far", box(0.02, 0.17, 0.92), k % 2 ? 0xf2f2ee : RED, s * (out + 0.045), BOX.low + 0.17, -BOX.front + 0.95 + k * 1.95);
    add("far", box(0.06, 0.16, 0.3, 0.03), AMBER, s * (out + 0.04), BOX.high - 0.16, -BOX.front + 0.5);
    add("far", box(0.06, 0.16, 0.3, 0.03), RED, s * (out + 0.04), BOX.high - 0.16, -BOX.back - 0.5);
  }
  for (const [y, h] of [[BOX.high - 0.16, 0.34], [BOX.low + 0.14, 0.3]]) add("far", box(BOX.wide - 0.1, h, 0.09, 0.03), STEEL, 0, y, -BOX.front);

  // The back: a door that rolls up, its frame, the lamps, a step and a bar.
  const back = -BOX.back;
  add("far", box(7.5, tall - 0.3, 0.06), STEEL, 0, level, back + 0.02);
  for (let k = 0; k < 7; k++) add("far", box(6.72, 0.93, 0.08, 0.035), 0xe2e5e2, 0, BOX.low + 0.82 + k * 0.955, back + 0.05);
  for (const s of sides) add("chrome", box(0.07, tall - 0.9, 0.05), STEEL, s * 3.42, level, back + 0.07);
  add("chrome", box(0.5, 0.34, 0.1, 0.04), STEEL, 0.5, BOX.low + 0.62, back + 0.12);
  add("rest", box(0.9, 0.1, 0.12, 0.04), BLACK, -0.7, BOX.low + 0.62, back + 0.11);
  for (const x of [-3.7, -0.5, 0, 0.5, 3.7]) add("far", box(0.3, 0.13, 0.08, 0.03), RED, x, BOX.high - 0.17, back + 0.06);
  add("rest", box(7.7, 0.5, 0.3, 0.06), DARK, 0, BOX.low - 0.27, back - 0.12);
  for (const s of sides) {
    for (const [x, color] of [[3.45, RED], [2.95, RED], [2.45, 0xe9e7e0]]) add("far", new THREE.CylinderGeometry(0.18, 0.2, 0.08, 14).rotateX(Math.PI / 2), color, s * x, BOX.low - 0.27, back + 0.06);
    add("rest", box(0.24, 1.15, 0.24), DARK, s * 2.3, 2.1, back - 0.2);
    add("rest", box(1.75, 1.5, 0.05), BLACK, s * 3, 1.45, -AXLES[1] + 2);
  }
  add("rest", box(7.3, 0.34, 0.34, 0.06), GRAY, 0, 1.55, back - 0.15);
  for (let k = 0; k < 6; k++) add("far", box(1.1, 0.14, 0.02), k % 2 ? 0xf2f2ee : RED, -2.9 + k * 1.16, 1.55, back + 0.03);
  add("far", box(1, 0.5, 0.03), 0xf3f1e6, -1.2, BOX.low - 0.27, back + 0.05);

  // ---------- wheels: a round tire, a steel rim with holes, nuts and a hub ----------
  const R = TRUCK.wheelFt, wheel = (s, dual) => {
    const w = list(), W = 0.78, turn = (points, n = light ? 12 : 26) => toCreasedNormals(new THREE.LatheGeometry(points.map(([r, y]) => V(r, y)), n), 0.6).rotateZ(-s * Math.PI / 2);
    const tire = [[0.84, -W / 2], [R - 0.14, -W / 2], [R - 0.03, -W / 2 + 0.1], [R, -W / 2 + 0.2], [R, W / 2 - 0.2], [R - 0.03, W / 2 - 0.1], [R - 0.14, W / 2], [0.84, W / 2]];
    for (const at of dual ? [0, -s * 0.94] : [0]) w.add("rest", turn(tire), BLACK, at);
    if (!light) for (const y of [-0.13, 0, 0.13]) w.add("rest", turn([[R + 0.004, y - 0.02], [R + 0.004, y + 0.02]]), 0x0c0d0e);
    const deep = dual ? -0.2 : 0.16; // the front rim stands out, the back one lies deep
    w.add("chrome", turn([[0.88, W / 2 - 0.02], [0.84, W / 2 + 0.03], [0.78, W / 2 - 0.02], [0.74, dual ? 0.05 : W / 2 - 0.14], [0.5, W / 2 + deep - 0.06], [0.36, W / 2 + deep]]), WHITE);
    w.add("far", turn([[0.38, W / 2 + deep - 0.01], [0.001, W / 2 + deep - 0.005]]), STEEL);
    w.add("rest", turn([[0.2, W / 2 + deep], [0.18, W / 2 + deep + 0.16], [0.001, W / 2 + deep + 0.19]], 14), dual ? GRAY : DARK);
    for (let k = 0; k < (light ? 0 : 6); k++) {
      const a = k * Math.PI / 3, at = r => [r * Math.sin(a), r * Math.cos(a)], [hy, hz] = at(0.62), [ny, nz] = at(0.285);
      w.add("rest", new THREE.CylinderGeometry(0.095, 0.095, 0.05, 10).rotateZ(Math.PI / 2), BLACK, s * (W / 2 + deep * 0.5 - (dual ? 0.02 : 0.07)), hy, hz);
      w.add("chrome", new THREE.CylinderGeometry(0.035, 0.04, 0.09, 6).rotateZ(Math.PI / 2), STEEL, s * (W / 2 + deep + 0.03), ny, nz);
    }
    return w.join();
  };
  const wheels = sides.flatMap(s => AXLES.map((z, k) => ({x: s * (k ? 3.52 : 2.93), y: R, z: -z, parts: wheel(s, k === 1)})));
  const body = join(), whole = {};
  for (const group of Object.keys(body))
    whole[group] = mergeGeometries([body[group], ...wheels.filter(w => w.parts[group]).map(w => w.parts[group].clone().applyMatrix4(M.makeTranslation(w.x, w.y, w.z)))], false);
  return {body, wheels, whole};
}

/** The same truck without its small parts, for the simple cars (plain-cars.mjs): {paint, rest}, the paint in white to be tinted. */
export function plainTruck(THREE) {
  const {whole} = truckParts(THREE, true), steel = new THREE.Color(0x9aa1a5), white = new THREE.Color(0xffffff);
  const tint = (g, tone) => {
    const c = g.getAttribute("color");
    for (let i = 0; i < c.count; i++) tone.toArray(c.array, i * 3);
    return g;
  };
  for (const g of Object.values(whole)) g.deleteAttribute("uv");
  return {paint: tint(whole.paint, white), rest: mergeGeometries([tint(whole.chrome, steel), whole.far, whole.rest], false)};
}
