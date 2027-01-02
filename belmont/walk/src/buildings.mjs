// Buildings and fronts.
//
// Geometry mode: one merged mesh of MassGIS structures a tile, raised to the City height where one is
// recorded; a structure with no height is a low marker with an outline (meshes.mjs buildingMeshes).
// Nothing illustrated is built.
//
// Illustrated mode: each structure is planned from its records (fronts.mjs): the outline, the City
// height, and the assessor style, storeys, year and use of its rank 1 parcel
// (data/medford/walk/fronts/fronts.json.gz, built by medford_walk/fronts.py). The tile shell
// (shell.mjs) draws wall finishes with painted windows, foundations, gables, pitched, hipped and flat
// roofs with eaves and cornices. Near the walker relief.mjs replaces the painted windows with real
// bays, glass that opens onto rooms, doors with stoops and, where the assessor use is retail or mixed,
// shopfronts. A roof measured in the laser survey (roofs.mjs) is a record, and both modes draw its faces. Other
// roof forms, finishes, paint, bays, doors and shopfronts are illustration; such a roof is fitted
// inside the recorded height. A structure with no recorded height stays a marker, except the largest
// structure on a parcel with assessor storeys, which is raised from them as labelled illustration
// (record.drawnFrom); the inspector says so.
//
// Interface: createBuildings(ctx) -> {tile(t), frame(), mode(), streets(), near(x, y, r), count(), stats()}
//   tile(t)        a Group for the tile, with userData.records for picking and collisions
//   near(x, y, r)  structure records of loaded tiles within r ft of a point (bbox in feet, rings in tenths)
import {drawnFaces} from "./roofs.mjs";
import {eraMaterial} from "./time.mjs";
import {inRings, tilesNear, tileKey, tileOf} from "./geo.mjs";
import {boxOf, buildingMeshes, roofParts} from "./meshes.mjs";
import {classOf, frontsTable, lookOf, plan, streetIndex, frontWall, centerFront, garageDoors, shopWallsOf, matchSigns, tradeSegment} from "./fronts.mjs";
import {roofPaint, styleNote} from "./styles.mjs";
import {LIBRARY} from "./library.mjs";
import {FRONT, TOWN_HALL} from "./townhall.mjs";
import {TURRETS} from "./turrets.mjs";
import {OLD_STATION} from "./stations.mjs";
import {shellMeshes} from "./shell.mjs";
import {createWallMaterials} from "./walls.mjs";
import {reliefSteps} from "./relief.mjs";
import {pavingTest, polygonTest} from "./green-plan.mjs";
import {setSteps} from "./steps.mjs";
import {art} from "../../../viewer/architecture.js";

const FRONTS = "data/walk/fronts.json";
// Business names recorded in OpenStreetMap (medford_walk/signs.py), lettered on the nearest sign board.
const SIGNS = "data/walk/signs.json";
// The styles in the State's historic inventory, by building (bundle.mjs makes it from card-facts.json).
const LISTED = "data/walk/listed.json";
// The color of each roof in the State's aerial pictures of 2025 (build/roof_colors.py).
const ROOF_COLORS = "data/walk/roof-colors.json";

export function createBuildings(ctx) {
  const {THREE, data} = ctx;
  const windowTexture = (() => {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const x = c.getContext("2d");
    x.fillStyle = "#2f3a48";
    x.fillRect(18, 12, 28, 34);
    x.fillStyle = "#56657a";
    x.fillRect(20, 14, 24, 13);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = ctx.renderer.capabilities.getMaxAnisotropy();
    return t;
  })();
  const materials = {
    material: new THREE.MeshLambertMaterial({vertexColors: true, side: THREE.DoubleSide}),
    edgeMaterial: new THREE.LineBasicMaterial({color: 0x4b4336}),
    windowMaterial: new THREE.MeshBasicMaterial({map: windowTexture, alphaTest: 0.5, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2}),
  };
  for (const m of Object.values(materials)) eraMaterial(m).userData.shared = true;
  let walls = null;
  const byTile = new Map(), plansByTile = new Map();
  const shopRows = new Set(); // buildings with a shopfront or roll-up doors: no shrubs in front of them (green.mjs)
  let fronts = null, index = null, onPaving = null, pavedFor = null;
  // Whether a point is on a sidewalk or a street, for the steps in front of a house.
  function paved() {
    const s = data.streets;
    if (!s) return null;
    if (pavedFor !== s) {
      pavedFor = s;
      onPaving = pavingTest(s);
    }
    return onPaving;
  }
  let onDrive = null, drivesFor = null;
  const drives = () => {
    if (drivesFor !== data.streets) [drivesFor, onDrive] = [data.streets, polygonTest(data.streets?.drives)];
    return onDrive || (() => false);
  };
  let signs = [], roofColors = null;
  const gunzip = async res => {
    if (!res.ok) throw new Error(res.url + " " + res.status);
    return res.json();
  };
  const frontsReady = Promise.all([
    Promise.all([fetch(FRONTS).then(gunzip), fetch(LISTED).then(gunzip)]).then(([doc, listed]) => (fronts = frontsTable(doc, listed)))
      .catch(err => console.warn("Fronts not loaded; drawing plain structures.", err)),
    fetch(SIGNS).then(gunzip).then(doc => (signs = doc.signs || []))
      .catch(err => console.warn("Sign names not loaded; sign boards stay plain.", err)),
    fetch(ROOF_COLORS).then(gunzip).then(doc => (roofColors = roofPaint(doc)))
      .catch(err => console.warn("Roof colors not loaded; roofs take a made-up one.", err)),
  ]);

  // ---------- relief near the walker ----------
  const relief = {group: null, at: [Infinity, Infinity], job: null, dirty: true, ms: 0, counts: null};
  const range = () => (ctx.phone() ? 150 : 260);
  const fine = () => (ctx.phone() ? 70 : 115);
  let sky = null;
  const windowSky = () => {
    if (sky) return sky;
    // [integration r1] One sky for glass: the light piece's dome uniforms when it offers them.
    const light = ctx.get("light");
    if (light && light.sky && light.sky()) return (sky = light.sky());
    ctx.scene.traverse(o => {
      const u = o.material && o.material.uniforms;
      if (!sky && u && u.towardSun && u.high && u.low) sky = u;
    });
    return sky;
  };
  function dropRelief() {
    if (relief.group) {
      ctx.world.remove(relief.group);
      relief.group.traverse(o => (o.geometry && o.geometry.dispose(), o.onDispose && o.onDispose()));
      relief.group = null;
    }
    relief.job = null;
    if (walls) walls.near.value.set(0, 0, -1);
  }
  function startRelief(x, y) {
    const r = range();
    const plans = [], time = ctx.get("time"); // of the chosen year; a building with no year stays plain (time.mjs)
    for (const w of tilesNear(x, y, r + 60))
      for (const p of plansByTile.get(w.key) || [])
        if (Math.hypot(p.roof.box.cx - x, p.roof.box.cy - y) < r && !(time.on() && (!time.built(p.row) || time.gone(p.row)))) plans.push(p);
    plans.push(...ctx.get("gone").plans(x, y, r)); // the buildings of 1922 (gone.mjs)
    plans.sort((a, b) => Math.hypot(a.roof.box.cx - x, a.roof.box.cy - y) - Math.hypot(b.roof.box.cx - x, b.roof.box.cy - y));
    relief.job = {gen: reliefSteps(THREE, plans, {eye: [x, y], fine: fine(), mats: walls, sky: windowSky(),
      ground: data.terrain.surface, mobile: ctx.phone()}), x, y, r, t0: performance.now(), work: 0};
    relief.at = [x, y];
    relief.dirty = false;
  }
  ctx.on("near", () => (relief.dirty = true)); // gone.mjs
  ctx.on("year", () => { // time.mjs
    dropRelief();
    relief.dirty = true;
  });
  // ---------- the picked structure ----------
  // A tapped structure is ringed at its foot in a bright band (its MassGIS outline, a
  // record), until the card closes. Both modes.
  let picked = null, pickedRec = null;
  // [gauntlet feel r3] One clean band on the ground round the foot of the walls, hidden where the walls
  // hide it, in place of three lines drawn through everything at a guessed height.
  const pickMat = new THREE.MeshBasicMaterial({color: 0xffb21a, transparent: true, opacity: 0.92, side: THREE.DoubleSide,
    depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4});
  pickMat.userData.shared = true;
  const BAND = 1.6; // ft out from the outline
  function showPicked() {
    const rec = ctx.W && ctx.W.selected;
    const want = rec && rec.rings && rec.bbox ? rec : null;
    if (want === pickedRec) return;
    if (picked) {
      ctx.world.remove(picked);
      picked.geometry.dispose();
      picked = null;
    }
    pickedRec = want;
    if (!want) return;
    const pos = [], z = (x, y) => data.terrain.surface(x, y) + 0.6;
    for (const poly of want.rings)
      for (const r of poly.slice(0, 1)) {
        const pts = [];
        for (let k = 0; k + 1 < r.length; k += 2) pts.push([r[k] / 10, r[k + 1] / 10]);
        if (pts.length > 2 && Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]) < 0.01) pts.pop();
        let area = 0;
        pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; area += p[0] * q[1] - q[0] * p[1]; });
        const out = area > 0 ? 1 : -1; // counter-clockwise rings face out to the right of each edge
        pts.forEach((a, i) => {
          const b = pts[(i + 1) % pts.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (L < 0.05) return;
          const nx = out * (b[1] - a[1]) / L * BAND, ny = -out * (b[0] - a[0]) / L * BAND;
          const A = [a[0], a[1]], B = [b[0], b[1]], C = [b[0] + nx, b[1] + ny], D = [a[0] + nx, a[1] + ny];
          for (const [x, y] of [A, B, C, A, C, D]) pos.push(x, z(x, y), -y);
        });
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    picked = new THREE.Mesh(g, pickMat);
    picked.name = "picked structure";
    picked.userData = {marker: "the structure whose card is open (its mapped outline)"};
    picked.raycast = () => {};
    ctx.world.add(picked);
  }

  function frame() {
    showPicked();
    if (ctx.style().name !== "illustrated" || !walls) return;
    // While the year moves (time.mjs), or buildings are coloured by age, the painted windows stand in for the relief.
    const time = ctx.get("time");
    if (time.moving() || time.on() && time.ages()) {
      if (relief.group || relief.job) dropRelief();
      relief.dirty = true;
      return;
    }
    const x = ctx.camera.position.x, y = -ctx.camera.position.z;
    if (!relief.job && (relief.dirty || Math.hypot(x - relief.at[0], y - relief.at[1]) > (ctx.phone() ? 45 : 70)))
      startRelief(x, y);
    const job = relief.job;
    if (!job) return;
    const t0 = performance.now();
    // [integration r1] The relief shares the frame's building slice with the ground and the trees (pace.mjs).
    const pace = ctx.get("pace");
    let res;
    if (pace) res = pace.run(job.gen);
    else {
      do res = job.gen.next();
      while (!res.done && performance.now() - t0 < 3);
    }
    job.work += performance.now() - t0;
    if (!res.done) return;
    relief.job = null;
    if (relief.group) {
      ctx.world.remove(relief.group);
      relief.group.traverse(o => (o.geometry && o.geometry.dispose(), o.onDispose && o.onDispose()));
    }
    relief.group = res.value;
    ctx.world.add(relief.group);
    relief.ms = +job.work.toFixed(1);
    relief.counts = relief.group.userData.counts;
    walls.near.value.set(job.x, job.y, job.r);
    ctx.emit("block", {relief: true});
  }

  // ---------- tiles ----------
  /** Where a drawn height comes from, for the card: the roof levels measured, and a City height it replaces. */
  function heightRecord(b) {
    const h = data.heights?.get(b[0]);
    if (b.levels) return {heightSource: b.levels.source, levels: b.levels.parts.length, surveyed: /lidar/.test(b.levels.source), opened: fronts?.opened(b[0]), was: h ? h.was || h.ft : 0, wasSource: h ? h.wasSource || h.source : ""};
    const r = data.roofs.get(b[0]);
    return {roofFaces: r?.count || (r?.flat ? 1 : 0), roofHigh: r?.high || 0, roofSurvey: r?.survey || 2021, roofEdge: !!r?.raw && !!drawnFaces(r).thin, heightSource: h?.source || "", was: h?.was || 0, wasSource: h?.wasSource || ""};
  }

  function tile(t) {
    if (!t.data.b.length) return null;
    const rows = t.data.b.flatMap(b => roofParts(b, data.levels));
    const style = ctx.style();
    const ground = data.terrain.surface;
    const group = new THREE.Group();
    let planned = [];
    let rest = rows;
    if (style.name === "illustrated" && fronts) {
      walls ??= createWallMaterials(THREE, ctx.renderer);
      index ??= data.streets ? streetIndex(data.streets.paths) : null;
      rest = [];
      for (const b of rows) {
        const box = boxOf(b, data.heights, ground);
        const p = plan(b, box, fronts.get(b[0]), ground, index, data.roofs.get(b[0]));
        if (!p) {
          rest.push(b);
          continue;
        }
        // The color seen from the air, except where the roof is drawn by hand after a photograph.
        const seen = p.look.landmark || p.look.given || b[1] === LIBRARY ? null : roofColors?.get(b[0]);
        if (seen) Object.assign(p.look, seen.look);
        if (b[1] === LIBRARY && b.whole) p.library = b.part;
        p.front = frontWall(p, index);
        centerFront(p);
        if (p.roof.form === "measured") p.turret = TURRETS[p.info?.listed?.id];
        if (p.info?.listed?.id === TOWN_HALL) { // its front is drawn by hand (townhall.mjs), so no door or window is put there
          p.townHall = true;
          p.front = -1;
          for (const i of [FRONT - 1, FRONT, FRONT + 1, FRONT + 2]) p.walls[i].body = false;
        }
        if (p.info?.listed?.id === OLD_STATION && p.roof.form === "measured") { // every wall is drawn by hand (stations.mjs)
          p.oldStation = true;
          p.front = -1;
          for (const w of p.walls) w.body = false;
        }
        p.shopWalls = p.library === undefined && !p.oldStation ? shopWallsOf(p, index) : [];
        if (p.shopWalls.length) shopRows.add(p.row);
        garageDoors(p, drives());
        p.stepsTurn = data.stepTurns.get(p.row);
        setSteps(p, ground, paved());
        let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
        for (const poly of b[5])
          for (let k = 0; k < poly[0].length; k += 2) {
            bx0 = Math.min(bx0, poly[0][k] / 10); bx1 = Math.max(bx1, poly[0][k] / 10);
            by0 = Math.min(by0, poly[0][k + 1] / 10); by1 = Math.max(by1, poly[0][k + 1] / 10);
          }
        const info = p.info;
        p.record = {row: b[0], struct: b[1], imageryDate: b[2], imagery: b[3], type: b[4], ...box,
          bbox: [bx0, by0, bx1, by1], rings: b[5], whole: b.whole, address: info && info.address || "",
          ...heightRecord(b), name: info && info.name || "", walls: info?.walls || "", roofCover: info?.roof || "", roofColor: seen?.color || "", frontPath: data.frontPaths.has(b[0]), driveway: data.driveways.has(b[0]), drawnFrom: p.drawnFrom || 0, drawnTop: p.top, drawnAs: p.shed ? "a one-story garage or shed" : "",
          front: info ? {loc: info.loc, style: info.style, stories: info.stories, year: info.year,
            use: info.useDesc, useCode: info.use, main: info.main, cls: p.cls} : null,
          illustration: `${data.roofs.has(b[0]) || b.whole ? (seen ? "Roof texture" : "Roof cover") : `Roof form (${p.roof.form})`}, ${info?.walls ? "wall colors" : "wall finish"}, paint, windows, doors` +
            (p.shopWalls.length ? ", shopfronts, awnings and sign boards" : "") + " are drawn, not recorded."};
        if (p.library !== undefined) p.record.illustration = "Walls, windows, porch and overhangs stand where the drawings filed with the Planning Board in 2023 show them. " +
          "Colors, stone and brick follow photographs of the finished building. All are drawn.";
        else if (p.turret) p.record.illustration = "The small tower on the roof stands where the laser survey of 2021 shows it, at the height it measured. The materials and colors are drawn after the Town's Historic Resources Survey.";
        else if (p.townHall) p.record.illustration = "The towers, cupolas and chimneys stand where the laser survey of 2021 shows them, at the height it measured. " +
          "The arch, windows, carved tiles and colors follow photographs. All are drawn.";
        else if (p.oldStation) p.record.illustration = "Stone below, stucco and timber above, the arches and the colonnade follow the words of its National Register form of 1998. " +
          "Their sizes, the windows and the colors are drawn.";
        else if (p.cls !== "outbuilding" && styleNote(p.look)) p.record.illustration += " " + styleNote(p.look);
        // The storefront kind drawn from the parcel's use on record (fronts.mjs TRADES).
        if (p.trade && p.shopWalls.length) {
          p.tradeSeg = tradeSegment(p);
          p.record.front.trade = p.trade.trade;
          p.record.illustration += ` The front is drawn as ${/^[aeiou]/.test(p.trade.trade) ? "an" : "a"} ${p.trade.trade}, from the use in the Town assessors' record` +
            (p.tradeSeg && p.trade.word ? `; where OpenStreetMap records no business name its board reads "${p.trade.word}", the kind of business, not its name.` : ".");
        }
        // What the card's line says of it (real.mjs): the roof from the survey or the drawing, and what was made up.
        p.record.shown = {special: p.library !== undefined ? "library" : p.townHall ? "townHall" : p.oldStation ? "oldStation" : "",
          roof: p.roof.form === "measured" || b.whole || data.roofs.get(b[0])?.flat && p.roof.form === "flat" ? "measured" : "drawn",
          windows: p.walls.some(w => w.body), shops: p.shopWalls.length > 0,
          doors: p.front >= 0 && !p.shopWalls.length && !["outbuilding", "industrial", "shop", "other"].includes(p.cls)};
        planned.push(p);
      }
      // Names recorded in OpenStreetMap whose point lies in this tile go on the nearest sign board.
      if (signs.length) {
        matchSigns(planned, signs, (x, y) => tileKey(...tileOf(x, y)) === t.key);
        for (const p of planned)
          if (p.signs.size) {
            const names = [...new Set([...p.signs.values()].map(v => v.name))];
            p.record.signs = names;
            p.record.illustration += ` Sign lettering (${names.join(", ")}) shows business names recorded in ` +
              "OpenStreetMap (Map data (c) OpenStreetMap contributors, ODbL) on the shop front nearest each " +
              "point; typeface and colors are drawn.";
          }
      }
      if (planned.length) {
        const shell = shellMeshes(THREE, planned, walls, t.key);
        group.add(shell);
      }
      plansByTile.set(t.key, planned);
      relief.dirty = true;
    }
    let recs = planned.map(p => p.record);
    if (rest.length) {
      const b = buildingMeshes(THREE, {...t.data, b: rest}, data.heights, ground, style, {...materials, roofs: data.roofs});
      b.mesh.castShadow = b.mesh.receiveShadow = true;
      group.add(...[b.mesh, b.windows, b.outlines].filter(Boolean));
      // The assessor site address of a structure's rank 1 parcel titles its card (a record, both modes).
      if (fronts) b.records.forEach((r, i) => Object.assign(r, {address: fronts.get(r.row)?.address || "", name: fronts.get(r.row)?.name || "", whole: rest[i].whole, ...heightRecord(rest[i])}));
      // The plain box: a measured roof where meshes.mjs draws one, and in Illustrated the painted window rows.
      b.records.forEach((r, i) => {
        const roof = data.roofs.get(r.row), one = !rest[i].whole && rest[i][5].length === 1;
        r.shown = {roof: rest[i].whole || roof?.flat || roof?.raw && one ? "measured" : "drawn", windows: r.height >= 8};
      });
      recs = recs.concat(b.records);
    }
    group.userData.records = recs;
    byTile.set(t.key, recs);
    group.userData.dispose = () => {
      byTile.delete(t.key);
      plansByTile.delete(t.key);
    };
    return group;
  }

  function mode() {
    const illustrated = ctx.style().name === "illustrated";
    art.on.value = illustrated ? 1 : 0;
    dropRelief();
    relief.dirty = true;
  }

  return {
    /** The porches, steps and window frames drawn near the camera, for what flies (air.mjs). */
    near3d: () => relief.group,
    tile, frame, mode,
    streets() {
      index = null;
      dropRelief();
    },
    ready: () => frontsReady,
    walls: () => walls,
    streetIndex: () => (index ??= data.streets ? streetIndex(data.streets.paths) : null),
    built: row => fronts ? fronts.built(row) : 0,
    years: () => fronts ? fronts.years() : [],
    plans: () => [...plansByTile.values()].flat(),
    // [integration r1] A tap on near relief (bays, doors, stoops, porches, shopfronts) reads the structure it
    // stands on or against: the record whose outline holds the point, else the nearest outline within 8 ft.
    structureAt(x, y) {
      let best = null, bd = 8;
      for (const rec of this.near(x, y, 40)) {
        if (!rec.rings || !rec.bbox) continue;
        const [x0, y0, x1, y1] = rec.bbox;
        const d = Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));
        if (d > bd) continue;
        if (rec.rings.some(poly => inRings(x * 10, y * 10, poly))) return rec;
        if (d < bd) best = rec, bd = d;
      }
      return best;
    },
    // [integration r2] The wall tone a structure is painted near the walker (fronts.mjs lookOf), for the
    // distant skyline beyond the loaded tiles, so far blocks keep their brick, clapboard and paint instead
    // of one pale stucco. Masonry is tinted brick or tan; null until the fronts file is in.
    wallTone(row, area) {
      if (!fronts) return null;
      const info = fronts.get(row), look = lookOf(row, classOf(info, area), info, area);
      return look.finish === "brick" ? "#93503d" : look.finish === "tan" ? "#b89a74" : look.finish === "stone" ? "#8b857a" : look.wall;
    },
    near(x, y, r = 60) {
      const out = [];
      for (const w of tilesNear(x, y, r)) if (byTile.has(w.key)) out.push(...byTile.get(w.key));
      return out;
    },
    flights: key => (plansByTile.get(key) || []).flatMap(p => p.walls.flatMap(w => w.flights || [])), // of outside steps (steps.mjs)
    hasShopfront: row => shopRows.has(row),
    count: () => [...byTile.values()].reduce((a, r) => a + new Set(r.map(v => v.row)).size, 0),
    stats: () => ({relief: relief.group ? {ms: relief.ms, ...relief.counts} : null,
      planned: [...plansByTile.values()].reduce((a, p) => a + p.length, 0)}),
  };
}
