// Commuter trains on the Fitchburg Line, and the arms at the Brighton Street crossing (data/walk/trains.json).
// Records: when the MBTA's schedule puts a train at Belmont and Waverley, where it is bound (timetable.mjs), and
// where the two tracks and platforms are (OpenStreetMap). Drawn: the locomotive and coaches, how a train runs
// between stations, and the timing of the lights and arms. None of it is live.
//
// Interface: createTrains(ctx) -> {frame(), stopFor(), covers()}; test hooks: setClock(wallText), state(), bring().
import {along, measure} from "./life-streets.mjs";
import {railBed} from "./bridge.mjs";
import {TRACK, vertexLambert} from "./life-props.mjs";
import {CAR_FT, GAP_FT, TRAIN_FT, WARN, course, crossingAt, crossingTimes, dayOf, ended, nextRun, runsOn, wallTime, when} from "./timetable.mjs";

const $ = s => document.querySelector(s);
export const TRAIN_LABEL = "commuter trains: the locomotive, the coaches, how fast they run and the crossing's timing (times are the MBTA's schedule, not live)";
const DOWN = 0.03, UP = 1.45; // the arm's turn on its post
const DARK = 0x3a0e0b, LIT = 0xff3b25;
const SHOWN_FT = 3200; // a train farther than this is not drawn

export const clockText = wall => new Date(wall * 1000).toLocaleTimeString("en-US", {timeZone: "UTC", hour: "numeric", minute: "2-digit"});
/** "8:42 AM", with the day when it is not today. */
export const whenText = (wall, now) => clockText(wall) + (dayOf(wall) === dayOf(now) ? "" : dayOf(wall) === dayOf(now) + 1 ? " tomorrow"
  : " " + new Date(wall * 1000).toLocaleDateString("en-US", {timeZone: "UTC", weekday: "long"}));
export const dateText = d => new Date(Date.UTC(+d.slice(0, 4), d.slice(4, 6) - 1, +d.slice(6))).toLocaleDateString("en-US", {timeZone: "UTC", month: "long", day: "numeric", year: "numeric"});
const esc = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);

// ---------- the cars, in plain shapes ----------

/** A rail car `length` ft long, standing on the rail at y = 0, its front toward +z. `kind`: loco, coach or cab (a coach with a driver's end). */
function carGeometry(THREE, length, kind) {
  const pos = [], nor = [], col = [], c = new THREE.Color();
  const box = (w, h, l, x, y, z, hex) => {
    const g = new THREE.BoxGeometry(w, h, l).translate(x, y, z).toNonIndexed();
    pos.push(...g.attributes.position.array);
    nor.push(...g.attributes.normal.array);
    c.set(hex);
    for (let i = 0; i < g.attributes.position.count; i++) col.push(c.r, c.g, c.b);
    g.dispose();
  };
  const half = length / 2, SILVER = 0xc3c8cc, BAND = 0x80276c, GLASS = 0x1d2830, BLACK = 0x22252a, ROOF = 0x7d8388;
  // Two trucks of two axles each, and what hangs between them.
  for (const end of [-1, 1]) {
    const z = end * (half - 12);
    box(7.4, 2.2, 10, 0, 2.6, z, BLACK);
    for (const axle of [-3, 3]) for (const side of [-1, 1]) box(0.5, 2.9, 2.9, (side * TRACK.gauge) / 2, 1.45, z + axle, 0x34383d);
  }
  box(8.6, 1.7, length * 0.36, 0, 2.6, 0, BLACK);
  if (kind === "loco") {
    box(10, 0.9, length, 0, 3.7, 0, BLACK);
    box(9, 9, length - 16, 0, 8.6, -5, BAND);
    box(9.2, 0.9, length - 16, 0, 6.4, -5, SILVER);
    box(10, 10.4, 11, 0, 9.3, half - 8, BAND); // the driver's cab
    box(10.1, 0.9, 11.1, 0, 6.4, half - 8, SILVER);
    box(8.4, 2.6, 0.2, 0, 12, half - 2.4, GLASS);
    for (const side of [-1, 1]) box(0.2, 2.4, 4, side * 5, 12, half - 7, GLASS);
    for (let z = -half + 9; z < half - 20; z += 9) for (const side of [-1, 1]) box(0.15, 3.6, 6.4, side * 4.55, 10, z, 0x3c2a39);
    for (let z = -half + 12; z < half - 20; z += 14) box(6.4, 0.9, 8, 0, 13.5, z, ROOF);
    for (const side of [-1, 1]) box(1.1, 0.8, 0.2, side * 3, 6, half - 2.4, 0xfff2c8);
  } else {
    box(10, 10.4, length - 0.6, 0, 8.8, 0, SILVER);
    box(10.1, 1.1, length - 0.5, 0, 6.3, 0, BAND);
    box(8.8, 1, length - 2, 0, 14.5, 0, ROOF);
    for (let z = -half + 10; z <= half - 10; z += 5.2) for (const side of [-1, 1]) box(0.14, 2.6, 3.6, side * 5, 10.2, z, GLASS);
    for (const end of [-1, 1]) {
      for (const side of [-1, 1]) box(0.16, 7.6, 3.4, side * 5, 7.6, end * (half - 4.4), 0x565d63); // doors
      box(3.2, 7.6, 0.2, 0, 7.6, end * (half - 0.25), BLACK);
    }
    if (kind === "cab") {
      for (const side of [-1, 1]) {
        box(2.6, 2.4, 0.2, side * 3.3, 11, half - 0.2, GLASS);
        box(0.9, 0.7, 0.2, side * 3.6, 5.2, half - 0.2, 0xfff2c8);
      }
      box(9.6, 1.6, 0.2, 0, 13.2, half - 0.22, 0xd9b23c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeBoundingSphere();
  return g;
}

// ---------- the module ----------

export function createTrains(ctx) {
  const {THREE, data} = ctx;
  const ground = (x, y) => data.terrain.surface(x, y);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const group = new THREE.Group();
  group.name = "trains";
  let table = null, tracks = null, marks = null, crossing = null;
  // The clock: Belmont's wall time is the visitor's own clock, moved into Belmont's zone. Tests set it.
  let offset = null, offsetAt = -1e9, fixed = null;
  const wallNow = () => {
    if (fixed) return fixed.wall + ((performance.now() - fixed.at) / 1000) * fixed.rate;
    const now = Date.now();
    if (Math.abs(now - offsetAt) > 60000) (offset = wallTime(now) - now / 1000), (offsetAt = now);
    return now / 1000 + offset;
  };

  /** Read the file once it is in: the tracks, and where on each the stations and the crossing are. */
  function ready() {
    if (table) return true;
    const t = data.trains, life = ctx.world.getObjectByName("street life");
    if (!t || !life || !data.levelCrossings.length) return false;
    table = t;
    tracks = t.tracks.map(line => measure(Float64Array.from(line.flat())));
    const c = data.levelCrossings[0];
    marks = tracks.map(l => ({length: l.len, belmont: nearest(l, t.stops.Belmont).s, waverley: nearest(l, t.stops.Waverley).s}));
    const mid = nearest(tracks[1], c.at), q = along(tracks[1], mid.s);
    crossing = {...c, u: [q.dx, q.dy], v: [-q.dy, q.dx], p: tracks.map((l, dir) => (dir ? nearest(l, c.at).s : l.len - nearest(l, c.at).s))};
    life.add(group); // "Street life" off hides it with the people and cars
    return true;
  }
  function nearest(m, [x, y]) {
    let best = null;
    for (let k = 1; k < m.cum.length; k++) {
      const ax = m.pts[2 * k - 2], ay = m.pts[2 * k - 1], dx = m.pts[2 * k] - ax, dy = m.pts[2 * k + 1] - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))), d = Math.hypot(ax + t * dx - x, ay + t * dy - y);
      if (!best || d < best.d) best = {d, s: m.cum[k - 1] + t * Math.hypot(dx, dy)};
    }
    return best;
  }
  /** Whether moving things are drawn: Illustrated, with Street life on, in this year. */
  const moving = () => ctx.state?.mode === "illustrated" && !!group.parent?.visible;

  // ---------- which trains are about ----------

  const courses = new Map(); // run id -> {run, course, times}
  let brought = null, active = [], checked = -1e18, days = new Map();
  function made(run) {
    const c = course(run, marks[run.dir]);
    return {run, course: c, times: crossingTimes(c, crossing.p[run.dir])};
  }
  function day(d) {
    if (!days.has(d)) {
      if (days.size > 6) days.clear();
      days.set(d, runsOn(table, d));
    }
    return days.get(d);
  }
  function entry(run) {
    if (!courses.has(run.id)) courses.set(run.id, made(run));
    return courses.get(run.id);
  }
  const about = (e, wall) => wall > Math.min(e.course.from, e.times.from) - 40 && wall < Math.max(e.course.until, e.times.to + 10) + 5;
  function refresh(wall) {
    if (Math.abs(wall - checked) < 1) return;
    checked = wall;
    active = [];
    const today = dayOf(wall);
    for (const d of [today - 1, today, today + 1])
      for (const run of day(d)) if (Math.abs(run.belmont - wall) < 900 && about(entry(run), wall)) active.push(entry(run));
    if (courses.size > 40) for (const [id, e] of courses) if (!active.includes(e)) courses.delete(id);
    if (brought && brought.course.until + 10 < wall) brought = null;
    if (brought) active.push(brought);
  }

  /**
   * Bring a train now, to where (x, y) is, or say why not. Its time is made up: it runs as the next scheduled
   * one would, and the card and the button say so.
   */
  function bring(x = ctx.camera.position.x, y = -ctx.camera.position.z) {
    if (!ready() || !moving()) return "";
    const wall = wallNow(), next = ended(table, wall) ? null : nextRun(table, wall);
    if (brought && brought.course.until > wall) return "One is already on its way.";
    for (const dir of next ? [next.dir, 1 - next.dir] : [0, 1]) {
      const m = marks[dir], p = s => (dir ? s : m.length - s), here = nearest(tracks[dir], [x, y]);
      const stop = [m.belmont, m.waverley].find(s => Math.abs(s - here.s) < 900);
      const to = next && next.dir === dir ? next : null;
      const run = {id: "brought", dir, number: to?.number, to: to?.to ?? (dir ? "North Station" : "Wachusett"), belmont: wall, waverley: wall + (dir ? -120 : 120), stops: 3, speed: 0, brought: true, of: to?.belmont};
      const c = course(run, m), times = crossingTimes(c, crossing.p[dir]);
      // At the spot, or stopping at the station by it, in 25 s; never so soon that the arms have to jump.
      const there = when(c, p(stop ?? Math.max(300, Math.min(m.length - 300, here.s))), c.from, c.until);
      const later = Math.max(wall + 25 - there, wall + WARN + 1 - times.from - WARN);
      run.belmont += later;
      run.waverley += later;
      const e = made(run);
      // Two trains must not share a track.
      const d = dayOf(wall), busy = [d - 1, d, d + 1].some(n => day(n).some(r => r.dir === dir && Math.abs(r.belmont - run.belmont) < 900
        && entry(r).course.from < e.course.until + 30 && entry(r).course.until > e.course.from - 30));
      if (busy) continue;
      brought = e;
      checked = -1e18;
      return "Coming now, not by the timetable.";
    }
    return "A train by the timetable is already coming.";
  }

  // ---------- drawing ----------

  const shapes = new Map(), drawn = new Map(); // run id -> meshes
  const shape = (k, kind) => {
    if (!shapes.has(k + kind)) shapes.set(k + kind, carGeometry(THREE, CAR_FT[k], kind));
    return shapes.get(k + kind);
  };
  function meshes(e) {
    let list = drawn.get(e);
    if (list) return list;
    // The locomotive is at the end away from Boston: it pulls outbound and pushes inbound, where a coach with a driver's end leads.
    list = CAR_FT.map((length, k) => {
      const loco = k === (e.run.dir ? CAR_FT.length - 1 : 0), cab = e.run.dir && k === 0;
      const slot = loco ? 0 : e.run.dir ? k + 1 : k; // CAR_FT lists the locomotive first
      const m = new THREE.Mesh(shape(slot, loco ? "loco" : cab ? "cab" : "coach"), vertexLambert(THREE));
      m.name = "commuter train (illustration)";
      m.userData = {keep: true, illustration: TRAIN_LABEL, train: () => card(e)};
      m.rotation.order = "YXZ";
      m.castShadow = !ctx.phone();
      // Its length on the track, and the middle of it behind the train's own middle.
      const before = (e.run.dir ? [...CAR_FT.slice(1), CAR_FT[0]] : CAR_FT).slice(0, k).reduce((a, b) => a + b + GAP_FT, 0);
      m.userData.length = CAR_FT[slot];
      m.userData.back = before + CAR_FT[slot] / 2 - TRAIN_FT / 2;
      if (e.run.dir && loco) m.userData.turned = true;
      group.add(m);
      return m;
    });
    drawn.set(e, list);
    return list;
  }
  function drop(e) {
    for (const m of drawn.get(e)) group.remove(m);
    drawn.delete(e);
  }
  function pose(e, wall) {
    const track = tracks[e.run.dir], p = e.course.at(wall), bed = railBed(data, ground), cam = ctx.camera.position;
    for (const m of meshes(e)) {
      const {length, back, turned} = m.userData, centre = p - back, s = e.run.dir ? centre : track.len - centre, f = e.run.dir ? 1 : -1;
      m.visible = false;
      if (centre < 0 || centre > track.len) continue; // past the edge of the map
      const a = along(track, s - (f * length) / 2.6), b = along(track, s + (f * length) / 2.6);
      const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2, far = Math.hypot(x - cam.x, y + cam.z);
      if (far > SHOWN_FT) continue;
      const za = bed(a.x, a.y), zb = bed(b.x, b.y), z = (za + zb) / 2 + TRACK.railTop, run = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      // A car the walker stands inside is not drawn: a train passes through nobody.
      const hx = (b.x - a.x) / run, hy = (b.y - a.y) / run, dx = cam.x - x, dy = -cam.z - y;
      if (Math.abs(dx * hx + dy * hy) < length / 2 + 2 && Math.abs(dx * hy - dy * hx) < 7 && cam.y < z + 19) continue;
      m.visible = true;
      m.position.set(x, z, -y);
      m.rotation.set(-Math.atan2(zb - za, run), Math.PI - Math.atan2(hx, hy), 0);
      if (turned) m.rotateY(Math.PI);
    }
  }

  // ---------- the crossing ----------

  let state = {closed: false, lights: false, down: 0, train: false}, gates, shown = ""; // gates: not yet looked for
  ctx.on("tile", () => (gates = undefined));
  ctx.on("untile", () => (gates = undefined));
  function setGates() {
    if (gates === undefined) {
      // Looked for once after the tiles change: it is a walk over the whole scene.
      const g = ctx.world.getObjectByName("level crossing");
      gates = null;
      if (!g) return;
      gates = {arms: [], lamps: []};
      g.traverse(o => (o.name === "crossing arm" ? gates.arms.push(o) : o.userData.lamp !== undefined && gates.lamps.push(o)));
      shown = "";
    }
    if (!gates) return;
    // The two lamps take turns, softly; held steady for a visitor who asks for less motion.
    const beat = !state.lights ? -1 : reduced.matches ? 2 : Math.round(performance.now() / 60);
    const key = state.down.toFixed(3) + " " + beat;
    if (key === shown) return;
    shown = key;
    for (const arm of gates.arms) arm.rotation.z = UP + (DOWN - UP) * state.down;
    const swing = 0.5 + 0.5 * Math.sin((performance.now() / 1000) * Math.PI * 1.8);
    for (const lamp of gates.lamps) {
      const on = !state.lights ? 0 : reduced.matches ? 1 : lamp.userData.lamp > 0 ? swing : 1 - swing;
      lamp.material.color.set(DARK).lerp(lit.set(LIT), on);
    }
  }
  const lit = new THREE.Color();

  /** Feet from the middle of the street along the track (u) and along the street (v). */
  const local = (x, y) => {
    const dx = x - crossing.at[0], dy = y - crossing.at[1];
    return [dx * crossing.u[0] + dy * crossing.u[1], dx * crossing.v[0] + dy * crossing.v[1]];
  };
  /**
   * How far a vehicle may drive before its stop line at the crossing, or Infinity. `gap` is the clear road ahead
   * of it: with no room to get across, it waits before the tracks.
   */
  function stopFor(x, y, heading, length, gap = Infinity, speed = 0) {
    if (!crossing || !moving()) return Infinity;
    const [u, v] = local(x, y), toward = Math.sin(heading) * crossing.v[0] + Math.cos(heading) * crossing.v[1];
    if (Math.abs(u) > crossing.road / 2 + 1 || Math.abs(v) > 260 || v * toward >= 0 || Math.abs(toward) < 0.6) return Infinity;
    const edge = crossing.stop + 5, room = Math.abs(v) - edge - length / 2;
    if (room < -3) return Infinity; // already over the line: it goes on
    if (!state.closed) return gap < 2 * edge + length + 8 ? room : Infinity;
    return room < (speed * speed) / 80 ? Infinity : room; // too close to stop: it has time to cross
  }
  /** Whether a train is at the street and a body `half` ft long either way at (x, y) is on its tracks, and so is not drawn. */
  function covers(x, y, half = 0) {
    if (!crossing || !state.train || !moving()) return false;
    const [u, v] = local(x, y);
    return Math.abs(u) < crossing.half + 4 && Math.abs(v) - half < 13;
  }
  /** Whether someone at (x, y) stepping (dx, dy) would walk in past a lowered arm. */
  function holds(x, y, dx, dy) {
    if (!crossing || !state.closed || !moving()) return false;
    const [u, v] = local(x, y), [, next] = local(x + dx, y + dy);
    return Math.abs(u) < crossing.half + 6 && Math.abs(v) >= crossing.stop && Math.abs(next) < crossing.stop + 1.5;
  }

  // ---------- the card, and the next train ----------

  function card(e) {
    const r = e.run;
    const what = r.brought ? (r.of ? `The ${esc(clockText(r.of))} to ${esc(r.to)}, brought early when you asked. <b>Not by the timetable.</b>`
      : "A train brought when you asked. <b>Not by the timetable.</b>")
      : `${r.number ? "Train " + esc(r.number) + " to " : "To "}${esc(r.to)}. By the timetable it ${r.stops & 1 ? "leaves" : "passes"} Belmont at ${clockText(r.belmont)}${r.stops ? "" : " (estimated: it does not stop here)"}.`;
    return `<h2>Commuter train, Fitchburg Line</h2><p>${what}</p>` +
      `<p><b>From records:</b> the times and where it is bound, from the MBTA’s schedule. The tracks and platforms, from OpenStreetMap.</p>` +
      `<p><b>Drawn:</b> the locomotive and coaches, how fast it runs between stations, and the lights and arms at Brighton Street.</p>` +
      `<p class="small">Not live. A real train may be early, late or canceled.</p>`;
  }

  // Where a visitor stands to watch: a spot on a street beside the line, and the way to face.
  const SPOTS = {belmont: {x: 872, y: 372, heading: 318}, brighton: {x: 5340, y: 405, heading: 2}};
  let chip = null, chipText = "", note = "";
  function makeChip() {
    chip = document.createElement("div");
    chip.id = "trains";
    chip.hidden = true;
    chip.innerHTML = `<div class="card" id="trainPanel" hidden><p id="trainWhen"></p>` +
      `<button type="button" data-go="belmont">Watch at Belmont station</button><button type="button" data-go="brighton">Watch at Brighton Street</button>` +
      `<button type="button" id="trainBring">Bring one now</button><p class="small" id="trainNote" role="status"></p></div>` +
      `<button type="button" class="card" id="trainNext" aria-expanded="false" aria-controls="trainPanel"></button>`;
    document.body.append(chip);
    const open = on => {
      if (!on && $("#trainPanel").contains(document.activeElement)) $("#trainNext").focus({preventScroll: true});
      $("#trainPanel").hidden = !on;
      $("#trainNext").setAttribute("aria-expanded", String(on));
      note = "";
      say();
    };
    chip.addEventListener("keydown", e => {
      e.stopPropagation(); // the walk listens for its keys on the window
      if (e.key === "Escape") (open(false), $("#trainNext").focus());
    });
    addEventListener("pointerdown", e => !chip.contains(e.target) && !$("#trainPanel").hidden && open(false));
    $("#trainNext").addEventListener("click", () => open($("#trainPanel").hidden));
    for (const b of chip.querySelectorAll("[data-go]"))
      b.addEventListener("click", () => {
        const s = SPOTS[b.dataset.go];
        open(false);
        ctx.get("movement").goTo(s.x, s.y, s.heading);
      });
    $("#trainBring").addEventListener("click", () => {
      note = bring();
      say();
    });
  }
  function say() {
    const wall = wallNow(), coming = brought && brought.course.until > wall ? brought.run : null;
    const next = ended(table, wall) ? null : nextRun(table, wall);
    let short, long;
    if (coming) {
      short = (coming.of ? "Train brought early, to " : "Not by the timetable, to ") + coming.to;
      long = "This train is not by the timetable.";
    } else if (!next) {
      short = "No train timetable";
      long = ended(table, wall) ? `The schedule in this map ended on ${dateText(table.end)}, so no train runs by it now.` : "The schedule in this map has no train in the coming week.";
    } else {
      short = `${entry(next).course.from < wall ? "Train in town:" : "Next train"} ${whenText(next.belmont, wall)}, to ${next.to}`;
      long = `${next.stops & 1 ? "Leaves" : "Passes"} Belmont station. By the MBTA’s schedule of ${dateText(table.start)} to ${dateText(table.end)}, not live.`;
    }
    const text = short + "|" + long + "|" + note;
    if (text === chipText) return;
    chipText = text;
    $("#trainNext").textContent = short;
    $("#trainWhen").textContent = long;
    $("#trainNote").textContent = note;
  }

  // ---------- each frame ----------

  let saidAt = -1e9;
  function frame() {
    if (!ready()) return;
    if (!chip) makeChip();
    const on = moving();
    chip.hidden = !on;
    const wall = wallNow();
    if (on) {
      refresh(wall);
      if (performance.now() - saidAt > 500) (saidAt = performance.now()), say();
    } else if (active.length) (active = []), (checked = -1e18);
    for (const e of drawn.keys()) if (!active.includes(e)) drop(e);
    for (const e of active) pose(e, wall);
    state = crossingAt(active.map(e => e.times), wall);
    setGates();
  }

  return {
    frame,
    stopFor,
    covers,
    holds,
    bring,
    /** Belmont's clock, for the cards of the stops (stops.mjs). */
    now: wallNow,
    /** For tools/check.mjs: hold Belmont's clock at "2026-12-30T08:40:00" (or a wall time), running `rate` times as fast; null frees it. */
    setClock(value, rate = 0) {
      fixed = value === null ? null : {wall: typeof value === "number" ? value : Date.parse(value + "Z") / 1000, at: performance.now(), rate};
      checked = -1e18;
      saidAt = -1e9;
    },
    /** For tools/check.mjs: the trains about and the crossing as drawn. */
    state: () => ({wall: ready() ? wallNow() : null, crossing: state, on: table ? moving() : false, marks, at: crossing?.p, length: TRAIN_FT,
      trains: active.map(e => ({number: e.run.number, dir: e.run.dir, to: e.run.to, stops: e.run.stops, brought: !!e.run.brought, belmont: e.run.belmont, waverley: e.run.waverley,
        p: +e.course.at(wallNow()).toFixed(1), times: e.times,
        cars: (drawn.get(e) || []).filter(m => m.visible).map(m => [+m.position.x.toFixed(1), +(-m.position.z).toFixed(1), +m.position.y.toFixed(1)])}))}),
    runs: date => (ready() ? runsOn(table, dayOf(Date.parse(date + "T00:00:00Z") / 1000)) : []),
    spots: SPOTS,
  };
}
