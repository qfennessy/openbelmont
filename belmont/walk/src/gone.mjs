// The buildings of 1922 that are gone today.
//
// Outline, material, floors and use are on the fire insurance map of March 1922 (build/gone_1922.py). Nobody
// knows here when each was built or torn down, so they stand only in the years round 1922 (time.mjs), and only in
// Illustrated mode, because their height is an estimate from the floors. Roofs, paint, windows and doors are drawn,
// with the same shell and relief as today's buildings. A greenhouse is glass over a low wall.
//
// Interface: createGone(ctx) -> {frame(), mode(), on(), count(), plans(x, y, r), near(x, y, r), stats()}; SPAN
import {boxOf} from "./meshes.mjs";
import {centerFront, frontWall, plan} from "./fronts.mjs";
import {shellMeshes} from "./shell.mjs";
import {setSteps} from "./steps.mjs";

export const SPAN = [1917, 1927];
const FILE = "data/walk/gone-1922.json", CELL = 800, REACH = 2200; // ft
const WORDS = {house: "House", greenhouse: "Greenhouse", stable: "Stable", garage: "Garage", other: "Shed or workshop", works: "Works",
  public: "Public building", church: "Church", station: "Station", shops: "Shops"};
const BARN = ["#8a4a3a", "#7d7264", "#96816a", "#6f6a60"];

export function createGone(ctx) {
  const {THREE, data} = ctx, group = new THREE.Group(), all = [];
  group.name = "buildings of 1922";
  group.visible = false;
  let asked = false, doc = null, queue = null;

  const on = () => {
    const time = ctx.get("time");
    return ctx.state.mode === "illustrated" && time.past() && time.year() >= SPAN[0] && time.year() <= SPAN[1];
  };

  // ---------- greenhouses ----------
  const glass = (() => {
    const c = document.createElement("canvas"), x = Object.assign(c, {width: 64, height: 64}).getContext("2d");
    x.fillStyle = "#a9c3c2";
    x.fillRect(0, 0, 64, 64);
    x.fillStyle = "#c2d6d3";
    x.fillRect(4, 4, 26, 30);
    x.fillStyle = "#eef0ea";
    for (const k of [0, 32]) x.fillRect(k, 0, 4, 64), x.fillRect(0, k, 64, 3);
    const map = new THREE.CanvasTexture(c);
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = ctx.renderer.capabilities.getMaxAnisotropy();
    return new THREE.MeshLambertMaterial({map, side: THREE.DoubleSide});
  })();
  const LOW = 2.2, EAVE = 5.5;
  /** One greenhouse on its box: a low wall, glass sides, and a glass roof that falls to all four sides, as the map draws it. */
  function greenhouse(out, pts, base) {
    const [a, b, c, d] = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]) >= Math.hypot(pts[2][0] - pts[1][0], pts[2][1] - pts[1][1]) ? pts : [...pts.slice(1), pts[0]];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]), wide = Math.hypot(c[0] - b[0], c[1] - b[1]), top = base + EAVE + Math.min(13, wide * 0.3);
    const inset = Math.min(wide / 2, long / 2) / long, mid = (p, q, k = 0.5) => [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
    const near = mid(a, d), far = mid(b, c), r0 = mid(near, far, inset), r1 = mid(far, near, inset);
    const put = (p, z, u, v) => (out.pos.push(p[0], z, -p[1]), out.uv.push(u / 5, v / 5));
    const quad = (p, q, zp, r, s, zr, rise) => { // p to q at the foot, s over p and r over q
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]), along = t => ((t[0] - p[0]) * (q[0] - p[0]) + (t[1] - p[1]) * (q[1] - p[1])) / L;
      for (const [t, z, v] of [[p, zp, 0], [q, zp, 0], [r, zr, rise], [p, zp, 0], [r, zr, rise], [s, zr, rise]]) put(t, z, along(t), v);
    };
    for (const [p, q] of [[a, b], [b, c], [c, d], [d, a]]) quad(p, q, base + LOW, q, p, base + EAVE, EAVE - LOW);
    const slope = Math.hypot(wide / 2, top - base - EAVE);
    quad(a, b, base + EAVE, r1, r0, top, slope);
    quad(c, d, base + EAVE, r0, r1, top, slope);
    quad(b, c, base + EAVE, r1, r1, top, slope);
    quad(d, a, base + EAVE, r0, r0, top, slope);
    for (const [p, q] of [[a, b], [b, c], [c, d], [d, a]])
      for (const [t, z] of [[p, base - 4], [q, base - 4], [q, base + LOW], [p, base - 4], [q, base + LOW], [p, base + LOW]]) out.wall.push(t[0], z, -t[1]);
    return top;
  }

  // ---------- planning ----------
  function planned(n, [kind, floors, material, name, parts]) {
    const surface = data.terrain.surface;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [, r] of parts) for (let k = 0; k < r.length; k += 2) {
      x0 = Math.min(x0, r[k] / 10); x1 = Math.max(x1, r[k] / 10);
      y0 = Math.min(y0, r[k + 1] / 10); y1 = Math.max(y1, r[k + 1] / 10);
    }
    const rings = parts.map(([, r]) => [[...r, r[0], r[1]]]);
    const rec = {row: "1922-" + n, bbox: [x0, y0, x1, y1], rings, base: surface((x0 + x1) / 2, (y0 + y1) / 2),
      gone: {kind, floors, material, name, word: WORDS[kind]}};
    const b = {rec, plans: [], glass: null, x: (x0 + x1) / 2, y: (y0 + y1) / 2};
    if (kind === "greenhouse") b.glass = parts.filter(([, r]) => r.length === 8);
    parts.forEach(([f, r], k) => {
      if (b.glass?.includes(parts[k])) return;
      const shape = [rec.row + "-" + k, "", "", "", "", [[[...r, r[0], r[1]]]]], barn = ["stable", "garage", "other", "works"].includes(kind) || kind === "greenhouse";
      const front = material === "wood" || barn ? "house" : "civic";
      const info = {main: true, stories: f, year: 1905, style: kind === "church" ? "Church" : "Conventional", front, use: "", useDesc: "", address: "", walls: material === "wood" ? "" : "Brick", roof: "", name: "", listed: null, houseListed: null, house: rec.row};
      const seed = n * 7 + k + 20000; // a number for the made-up choices: paint, roof color
      shape[0] = seed;
      const p = plan(shape, boxOf(shape, null, surface), info, surface, ctx.get("buildings").streetIndex());
      if (!p) return;
      if (barn) {
        for (const w of p.walls) w.body = w.body && kind === "works";
        if (p.look.kind === "wood") p.look.wall = BARN[seed % BARN.length];
      }
      if (material !== "wood" && p.look.kind === "wood") Object.assign(p.look, material === "brick" ? {finish: "brick", kind: "brick", wall: "#a8624f"} : {finish: "block", kind: "stucco", wall: "#b9b6ae"});
      p.front = k || barn ? -1 : frontWall(p, ctx.get("buildings").streetIndex());
      if (p.front >= 0) centerFront(p);
      p.shopWalls = [];
      p.signs = new Map();
      p.trade = null;
      p.record = rec;
      b.plans.push(p);
      rec.top = Math.max(rec.top || 0, p.top);
    });
    return b;
  }

  // ---------- building, a cell at a time ----------
  async function load() {
    asked = true;
    try {
      await ctx.get("buildings").ready();
      const res = await fetch(FILE);
      if (!res.ok) throw new Error("HTTP " + res.status);
      doc = await res.json();
    } catch (err) {
      setTimeout(() => (asked = false), 15000);
      return console.warn("The buildings of 1922 could not load: " + err.message);
    }
    const cells = new Map();
    doc.buildings.forEach((b, n) => {
      const r = b[4][0]?.[1];
      if (!r) return;
      const key = Math.floor(r[0] / 10 / CELL) + "," + Math.floor(r[1] / 10 / CELL);
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push([n, b]);
    });
    queue = [...cells].map(([k, list]) => ({at: k.split(",").map(v => (+v + 0.5) * CELL), list}));
    ctx.emit("lost"); // the years panel gives their number
  }
  function build(list) {
    const made = list.map(([n, b]) => planned(n, b)), plans = made.flatMap(b => b.plans);
    for (const p of plans) setSteps(p, data.terrain.surface);
    if (plans.length) {
      const shell = shellMeshes(THREE, plans, ctx.get("buildings").walls(), "1922");
      group.add(shell);
    }
    const out = {pos: [], uv: [], wall: []}, records = [], starts = [], wallStarts = [];
    for (const b of made) if (b.glass?.length) {
      records.push(b.rec);
      starts.push(out.pos.length / 9);
      wallStarts.push(out.wall.length / 9);
      for (const [, r] of b.glass) {
        const pts = [0, 2, 4, 6].map(k => [r[k] / 10, r[k + 1] / 10]);
        b.rec.top = greenhouse(out, pts, Math.max(...pts.map(p => data.terrain.surface(...p))));
      }
    }
    for (const [pos, uv, mat, at] of [[out.pos, out.uv, glass, starts], [out.wall, null, lowWall, wallStarts]]) if (pos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      if (uv) g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, mat);
      m.castShadow = m.receiveShadow = true;
      m.userData = {kind: "structures", records, starts: at};
      group.add(m);
    }
    all.push(...made);
  }
  const lowWall = new THREE.MeshLambertMaterial({color: "#cfc8b8", side: THREE.DoubleSide});

  /** The cells in reach that are not built yet, nearest first. */
  function waiting() {
    if (!queue?.length) return [];
    const {x, y} = ctx.get("movement").position(), far = c => Math.hypot(c.at[0] - x, c.at[1] - y);
    return queue.filter(c => far(c) < REACH).sort((a, b) => far(a) - far(b));
  }
  function frame() {
    const show = on();
    if (show && !asked) load();
    if (show && ctx.get("buildings").walls()) {
      const next = waiting()[0];
      if (next) {
        queue.splice(queue.indexOf(next), 1);
        build(next.list);
        if (!waiting().length) ctx.emit("near"); // the near relief takes them in
        ctx.emit("shade");
      }
    }
    if (group.visible !== show) {
      group.visible = show;
      ctx.emit("shade");
    }
    if (!group.parent) ctx.world.add(group);
  }

  return {
    frame, on,
    count: () => doc?.buildings.length || 0,
    plans: (x, y, r) => !on() ? [] : all.flatMap(b => b.plans).filter(p => Math.hypot(p.roof.box.cx - x, p.roof.box.cy - y) < r),
    near: (x, y, r) => !on() ? [] : all.filter(b => Math.hypot(b.x - x, b.y - y) < r).map(b => b.rec),
    stats: () => ({shown: group.visible, built: all.length, of: doc?.buildings.length || 0, left: queue ? waiting().length : -1}),
  };
}
