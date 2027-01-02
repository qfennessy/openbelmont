// The Belmont Walk shell. Bundled into dist/walk/app.js by belmont/walk/bundle.mjs.
//
// The shell owns the renderer, scene, camera, view state and the frame loop, and wires the modules.
// It knows nothing about what a module draws. Each module is created with the shared context `ctx`
// and may return any of these hooks (README.md, "Modules"):
//   tile(t)   -> Object3D | null   what it draws for one 1,000 ft tile; the shell adds it and disposes it
//   frame(dt, now)                 work each frame (a block builder, the sky, the minimap)
//   mode()                         the drawing mode changed; tiles are rebuilt by the shell
//   streets()                      the layer set changed (City switch); data.streets is new
import * as THREE from "three";
import {frameStats, readState, readTarget, tileKey, writeState} from "./geo.mjs";
import {STYLES} from "./style.mjs";
import {illustrationsIn} from "./meshes.mjs";
import {createData} from "./data.mjs";
import {tilesNear} from "./geo.mjs";
import {createGround} from "./ground.mjs";
import {createDecks} from "./deck.mjs";
import {createBuildings} from "./buildings.mjs";
import {createLight} from "./light.mjs";
// --- light builder: pacing for sliced building (pace.mjs) ---
import {createPace} from "./pace.mjs";
import {createDistance} from "./distance.mjs";
// --- end light builder ---
import {createGreen} from "./green.mjs";
import {createMovement} from "./movement.mjs";
import {createLife} from "./life.mjs";
import {createTrains} from "./trains.mjs";
import {createUI} from "./ui.mjs";
import {createSound} from "./sound.mjs";
import {createTime} from "./time.mjs";
import {createGone} from "./gone.mjs";
import {createStations} from "./stations.mjs";
import {createStops} from "./stops.mjs";
import {createMapLayers} from "./maplayers.mjs";
import {createAccess} from "../../../screen/access.mjs";
import {WORDS} from "./menu.mjs";
import {createWalks} from "./walks.mjs";
import {createFlight} from "./flight.mjs";

const $ = s => document.querySelector(s);
const phone = () => Math.min(innerWidth, innerHeight) < 640 || matchMedia("(pointer: coarse)").matches;

const W = {state: null, workTimes: [], buildTimes: [], frameTimes: [], tiles: new Map(), ready: false, loading: -1};
window.belmontWalk = W;

const renderer = new THREE.WebGLRenderer({canvas: $("#scene"), antialias: !phone(), powerPreference: "high-performance"});
renderer.setPixelRatio(Math.min(devicePixelRatio, phone() ? 1.5 : 2));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, 1, 0.5, 4200);
camera.rotation.order = "YXZ";
const world = new THREE.Group();
world.name = "world";
scene.add(world);

// ---------- the shared context ----------

const listeners = new Map();
const modules = {};
let saveTimer = 0;
const ctx = {
  THREE, renderer, scene, camera, world, W, phone,
  state: null,
  style: () => STYLES[ctx.state.mode],
  ready: () => W.ready,
  on(event, fn) {
    if (!listeners.has(event)) listeners.set(event, []);
    listeners.get(event).push(fn);
  },
  emit(event, payload) {
    for (const fn of listeners.get(event) || []) fn(payload);
  },
  get: name => modules[name],
  link: () => writeState(ctx.state), // the address of this view, for a copied link
  save() {
    // [gauntlet feel] At most every 150 ms, and still while walking (a timer reset every frame never fired),
    // so a copied link puts you where you are.
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = 0;
      ctx.address = writeState(ctx.state); // the page address stays as it is: only a plain #name passes through the frame it runs in
    }, 150);
  },
  setMode, setCity,
};
const data = (ctx.data = createData(ctx));

// ---------- tiles ----------

function dispose(o) {
  o.traverse(x => {
    if (x.userData.dispose) x.userData.dispose();
    if (x.geometry) x.geometry.dispose();
    const mats = Array.isArray(x.material) ? x.material : x.material ? [x.material] : [];
    for (const m of mats) {
      if (m.userData.shared) continue;
      if (m.map) m.map.dispose();
      m.dispose();
    }
  });
}

function dropTile(key) {
  const t = W.tiles.get(key);
  if (!t) return;
  world.remove(t.group);
  dispose(t.group);
  W.tiles.delete(key);
  ctx.emit("untile", key);
}

function clearTiles() {
  for (const key of [...W.tiles.keys()]) dropTile(key);
}

async function buildTile(want) {
  const mode = ctx.state.mode;
  const tileData = await data.walkTile(want.key);
  if (ctx.state.mode !== mode || !W.ready) return;
  const t0 = performance.now();
  const t = {...want, data: tileData, items: data.items.get(want.key) || []};
  const old = W.tiles.get(want.key);
  const group = old ? old.group : new THREE.Group();
  group.name = "tile " + want.key;
  const parts = old ? old.parts : {};
  // A detail change rebuilds only the ground; everything else is built once per tile.
  for (const [name, m] of Object.entries(modules)) {
    if (!m.tile || (old && name !== "ground")) continue;
    if (parts[name]) {
      group.remove(parts[name]);
      dispose(parts[name]);
    }
    parts[name] = m.tile(t) || null;
    if (parts[name]) group.add(parts[name]);
  }
  if (!old) world.add(group);
  W.tiles.set(want.key, {group, parts, level: want.level, data: tileData});
  W.buildTimes.push({key: want.key, level: want.level, ms: +(performance.now() - t0).toFixed(1)});
  ctx.emit("tile", want.key);
}

let building = false, planned = [NaN, NaN]; // planned: the place whose squares were last counted
const NEAR_FT = 600; // the first view shows when the squares this near are built; the rest follow
async function pump() {
  if (building || !W.ready) return;
  const x = camera.position.x, y = -camera.position.z;
  const {wanted, drop} = data.plan(x, y, ctx.state.mode, W.tiles.keys());
  for (const key of drop) dropTile(key);
  planned = [x, y];
  // Ask for the next few squares at once, so their fetches overlap the builds. Build the nearest whose file has come: one that is stuck on
  // the way must not hold up the others.
  const missing = wanted.filter(w => !W.tiles.has(w.key));
  for (const w of missing.slice(0, 8)) data.walkTile(w.key);
  const next = wanted.find(w => data.here.has(w.key) && (!W.tiles.has(w.key) || W.tiles.get(w.key).level !== w.level && (w.level > W.tiles.get(w.key).level || w.d > 500)));
  W.loading = missing.length;
  W.loadingNear = missing.filter(w => w.d < NEAR_FT).length;
  if (!next) return;
  building = true;
  try {
    await buildTile(next);
  } catch (e) {
    console.warn("A square of the map did not load", e); // asked for again (data.walkTile)
  } finally {
    building = false;
  }
}

// ---------- mode and City set ----------

function setMode(mode) {
  if (ctx.state.mode === mode) return;
  ctx.state.mode = mode;
  clearTiles();
  for (const m of Object.values(modules)) m.mode && m.mode();
  ctx.save();
}

async function setCity(on) {
  ctx.state.city = on && !!data.manifest.city;
  clearTiles();
  W.ready = false;
  W.loading = W.loadingNear = -1;
  await data.loadLayers(ctx.state.city);
  ctx.emit("layers");
  for (const m of Object.values(modules)) m.streets && m.streets();
  W.ready = true;
  modules.ui.credits();
  modules.ui.legend();
  ctx.save();
}

// ---------- frame loop ----------

let last = performance.now(), compiling = false; // [gauntlet feel r3] compiling: see frame()
// [integration r3] renderer.compileAsync, but a material disposed while it waits (a tile dropped under
// the cover) counts as done: three's own check throws on it from a timer and never resolves, which left
// `compiling` set and raised a page error.
function compileSafe() {
  const mats = renderer.compile(scene, camera);
  return new Promise(resolve => {
    const check = () => {
      for (const m of mats) {
        const program = renderer.properties.get(m).currentProgram;
        if (!program || program.isReady()) mats.delete(m);
      }
      if (mats.size) setTimeout(check, 10);
      else resolve();
    };
    check();
  });
}
// three.js throws a compiled shader away with the last material that used it, and after a jump every square of the old place
// goes at once. Each kind of wall and window was then compiled again, which holds the picture still: for a moment on a good
// computer, for over a minute on one without a graphics card. So each stays until the page is closed; there are about 130.
const kept = new WeakSet();
function keepPrograms() {
  for (const p of renderer.info.programs || []) if (!kept.has(p)) kept.add(p), p.usedTimes++;
}
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  if (W.ready) W.frameTimes.push(now - last);
  if (W.frameTimes.length > 2000) W.frameTimes.splice(0, 1000);
  last = now;
  // The walk behind the open city map (citymap.mjs) holds still, so the map gets the whole machine.
  if (modules.ui.cityMap()?.isOpen()) return void requestAnimationFrame(frame);
  // Street life plans its streets for a while, so it starts once the first view is on the screen.
  for (const m of Object.values(modules)) m.frame && (W.shown || m !== modules.life) && m.frame(dt, now);
  pump();
  // [gauntlet feel r3] Under the cover (and the held frame of a mode switch) nothing drawn is seen: compile
  // new materials in parallel (KHR_parallel_shader_compile) instead of stalling frames on them, and draw
  // again once it lifts. W.compiledFrom: when the last finished compile began.
  if (W.covered) {
    if (!compiling) {
      compiling = true;
      const from = performance.now();
      compileSafe().then(() => {
        compiling = false;
        W.compiledFrom = from;
      }, () => (compiling = false));
    }
  } else modules.light.render();
  keepPrograms();
  if (W.ready) W.workTimes.push(performance.now() - now);
  if (W.workTimes.length > 2000) W.workTimes.splice(0, 1000);
  requestAnimationFrame(frame);
}

function resize() {
  const css = document.documentElement.style;
  css.setProperty("--foot", $(".foot").offsetHeight + "px");
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener("resize", resize);
if (window.ResizeObserver) new ResizeObserver(() => resize()).observe(document.querySelector(".foot"));

// ---------- test hooks and the frame time report ----------

// The street section, the trees and the buildings close by are there. Right after a jump the squares of the new place are not
// counted yet, and "none to come" is still said of the old one: on a slow machine for a second or more.
const counted = () => Math.hypot(camera.position.x - planned[0], -camera.position.z - planned[1]) < 1;
const nearReady = () => W.ready && counted() && W.loadingNear === 0 && modules.ground.settled() && (!modules.green.settled || modules.green.settled());
W.stats = () => ({mode: ctx.state.mode, city: ctx.state.city, tiles: W.tiles.size, loading: W.loading,
  structures: modules.buildings.count(), settled: W.loading === 0 && nearReady(), near: nearReady(),
  green: modules.green.stats ? modules.green.stats() : null,
  // --- end green.mjs ---
  block: modules.ground.stats().block, light: modules.light.stats(),
  illustrations: illustrationsIn(scene), frame: frameStats(W.frameTimes.slice(-300)), work: frameStats(W.workTimes.slice(-300)),
  calls: renderer.info.render.calls, triangles: renderer.info.render.triangles});
Object.assign(W, {setMode, setCity, camera, scene, ctx, modules,
  goTo: (x, y, h, on) => modules.movement.goTo(x, y, h, on),
  pick: (x, y) => modules.ui.pick(x, y),
  inside: (x, y) => modules.movement.inside(x, y),
  nearbyStructures: (x, y) => modules.buildings.near(x, y, 60)});

async function start() {
  resize();
  await data.load();
  const m = data.manifest;
  W.manifest = m;
  W.ground = data.terrain;
  ctx.state = W.state = readState(location.search, location.hash, m.places, m.start, data.terrain.bounds);
  if (!m.city) ctx.state.city = false;
  // Order matters only for frame(): movement first, the light last before render.
  modules.movement = createMovement(ctx);
  modules.flight = createFlight(ctx);
  // --- light builder: pace runs before the builders that ask it for a slice ---
  modules.pace = createPace(ctx);
  // --- end light builder ---
  modules.ground = createGround(ctx);
  modules.buildings = createBuildings(ctx);
  modules.decks = createDecks(ctx); // the two bridges over Route 2 (deck.mjs)
  modules.green = createGreen(ctx);
  modules.life = createLife(ctx);
  modules.trains = createTrains(ctx); // after life: they are hidden with it
  modules.stations = createStations(ctx); // platforms and stairs (stations.mjs)
  modules.maplayers = createMapLayers(ctx); // the layers of the town map (maplayers.mjs)
  modules.stops = createStops(ctx); // the cards of the stations and bus stops (stops.mjs)
  // Street sound effects follow the moved camera and street life; silent until a gesture (sound.mjs).
  modules.sound = W.sound = createSound(ctx);
  modules.access = createAccess(ctx, WORDS); // before ui, whose words it says (screen/access.mjs)
  modules.ui = createUI(ctx);
  modules.time = createTime(ctx);
  modules.gone = createGone(ctx); // the buildings of 1922 that are gone (gone.mjs)
  // --- light builder: the distance beyond the loaded range (distance.mjs) ---
  modules.distance = createDistance(ctx);
  // --- end light builder ---
  modules.light = createLight(ctx);
  modules.ui.wire();
  modules.walks = createWalks(ctx); // guided walks (walks.mjs)
  modules.walks.wire();
  modules.sound.wire();
  modules.time.wire();
  // "Open in the Walk" from the parcel map or the atlas: stand on the nearest street, facing the spot, as
  // an address search does. The streets come with the layers, so a link that arrives first waits for them.
  let layersIn = false, target = readTarget(location.hash);
  const faceTarget = () => {
    if (!target || !layersIn) return;
    modules.movement.goAddress(target.x, target.y);
    target = null;
  };
  // Back, Forward and a link within the page: the light, the year and the spot follow the address. A browser says "popstate"
  // for each of them. "hashchange" comes only when nothing before the # differs, and after a choice of light or year it does.
  let arrived = null;
  const arrive = e => {
    if (e.type === "hashchange" && arrived === location.href) return;
    arrived = location.href;
    modules.light.follow(location.search);
    modules.time.follow(location.search);
    if ((target = readTarget(location.hash))) return faceTarget();
    const s = readState(location.search, location.hash, m.places, m.start, data.terrain.bounds);
    if (Math.hypot(s.x - ctx.state.x, s.y - ctx.state.y) > 1 || Math.abs(s.heading - ctx.state.heading) > 1 || s.level && s.level !== ctx.state.level) modules.movement.goTo(s.x, s.y, s.heading, s.level);
  };
  addEventListener("popstate", arrive);
  addEventListener("hashchange", arrive);
  // A link to a guided walk (?walk=name) opens at its first stop.
  const walkLink = new URLSearchParams(location.search).get("walk"), stop = modules.walks.first(walkLink);
  if (stop) Object.assign(ctx.state, {x: stop.x, y: stop.y, heading: stop.h, place: null, level: null});
  modules.movement.goTo(ctx.state.x, ctx.state.y, ctx.state.heading, ctx.state.level);
  for (const mod of Object.values(modules)) mod.mode && mod.mode();
  modules.ui.credits();
  requestAnimationFrame(frame);
  // The buildings close by are asked for now, and come while the streets are made ready.
  for (const w of tilesNear(ctx.state.x, ctx.state.y, NEAR_FT)) data.walkTile(w.key).catch(() => {});
  await data.loadLayers(ctx.state.city);
  ctx.emit("layers");
  layersIn = true;
  faceTarget();
  // Car detail: Auto, Detailed or Simple (life.mjs setCarDetail). The choice is kept in this browser only.
  const carSelect = $("#carDetail"), carNote = $("#cars-note");
  const showCars = st => {
    carNote.hidden = !(st.mode === "auto" && st.drawing === "lighter");
    carNote.textContent = "Lighter cars: the pictures came slowly with the detailed ones. Choose Detailed to keep them anyway.";
  };
  let carPref = "auto";
  try {
    carPref = localStorage.getItem("belmontWalk.cars") || "auto";
  } catch {}
  carSelect.value = ["auto", "detailed", "simple"].includes(carPref) ? carPref : "auto";
  showCars(modules.life.setCarDetail(carSelect.value));
  carSelect.addEventListener("change", () => {
    try {
      localStorage.setItem("belmontWalk.cars", carSelect.value);
    } catch {}
    showCars(modules.life.setCarDetail(carSelect.value));
  });
  ctx.on("cars", showCars);
  W.ready = true;
  modules.ui.credits();
  modules.ui.legend();
  resize();
  modules.walks.start(walkLink);
  $("#loading").hidden = true;
}

start().catch(err => {
  // The cover stays, and says what to do.
  W.failed = true;
  const again = Object.assign(document.createElement("button"), {type: "button", className: "pine", textContent: "Try again", onclick: () => location.reload()});
  $("#loading").replaceChildren("The walk could not load. Check your connection. ", again);
  $("#coverPlace").hidden = true;
  console.error(err);
});
