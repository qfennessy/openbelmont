// The layers a visitor can lay over the town map (citymap.mjs), one at a time. build/map_layers.py writes them,
// and data/maplayers/index.json holds their names, colors, notes, sources and licences, so this file knows none
// of them by name. All of it is record: nothing here is drawn from a guess. A layer loads when it is chosen.
// Taken from Open Charlottesville, where some layers are also read again each day.
//
// Interface: createMapLayers(ctx) -> {show(name or ""), current(), loaded(), paint(o, {px, ...view}), at(x, y, reach, px)}
//   LAYERS is the index, built into the walk. paint draws in feet, y up, and px is the feet in one dot of the screen. at() is the record at a point, as a sentence, or "".
//   view is what a picture in squares needs (pyramid.mjs).
//   Emits "maplayer" when the layer on show changes or its records arrive, and "maplayer-more" when more of a picture has.
import {createPyramid} from "./pyramid.mjs";
import index from "../../../data/maplayers/index.json";

export const LAYERS = index.layers;
const ROOT = "data/maplayers/";
/** A row's line [x, y, dx, dy, ...] as points in feet. */
function points(line) {
  const out = [];
  let x = 0, y = 0;
  for (let k = 0; k < line.length; k += 2) out.push((x += line[k]), (y += line[k + 1]));
  return out;
}
function inside(rings, x, y) {
  let on = false;
  for (const r of rings)
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2)
      if (r[i + 1] > y !== r[j + 1] > y && x < ((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) on = !on;
  return on;
}
/** Feet from a point to a line. */
export function lineDistance(p, x, y) {
  let best = Infinity;
  for (let i = 2; i < p.length; i += 2) {
    const ux = p[i] - p[i - 2], uy = p[i + 1] - p[i - 1], l2 = ux * ux + uy * uy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - p[i - 2]) * ux + (y - p[i - 1]) * uy) / l2)) : 0;
    best = Math.min(best, Math.hypot(p[i - 2] + ux * t - x, p[i - 1] + uy * t - y));
  }
  return best;
}
/** Half the width of a dot on the screen. */
const dotSize = (about, key) => Math.max((Array.isArray(about.dot) ? about.dot[key] : about.dot) || 5, 2.6);
const sentence = (say, facts) => say.replace(/\{(\d)\}/g, (_, n) => facts[n] ?? "").trim();

let outlines = null;
/** The outlines of the buildings, by row: the town map's own file (bundle.mjs), so the browser has it already. */
const buildings = () => (outlines ||= fetch("data/walk/outlines.json").then(r => (r.ok ? r.json() : Promise.reject(new Error("outlines.json " + r.status)))).then(d => {
  const by = new Map();
  d.rows.forEach((row, n) => (by.get(row) || by.set(row, []).get(row)).push(d.rings[n]));
  return by;
}).catch(err => {
  outlines = null;
  throw err;
}));

/** The rows of a layer file, ready to draw: one path for each line of the key, and the shapes a tap looks through. */
function ready(about, doc, houses) {
  const paths = about.key.map(() => new Path2D()), shapes = [];
  for (const row of doc.rows) {
    const [key, a, b] = row, path = paths[key];
    if (about.kind === "dots") {
      shapes.push({key, x: a, y: b, facts: row.slice(3)});
      continue;
    }
    const lines = (houses ? houses.get(a) || [] : a).map(points);
    if (!lines.length) continue;
    for (const p of lines) {
      path.moveTo(p[0], p[1]);
      for (let k = 2; k < p.length; k += 2) path.lineTo(p[k], p[k + 1]);
      if (about.kind !== "lines") path.closePath();
    }
    const s = {key, lines, facts: row.slice(2)};
    if (about.marks) {
      const all = lines.flat(), xs = all.filter((_, k) => k % 2 === 0), ys = all.filter((_, k) => k % 2);
      s.x = (Math.min(...xs) + Math.max(...xs)) / 2;
      s.y = (Math.min(...ys) + Math.max(...ys)) / 2;
    }
    shapes.push(s);
  }
  return {paths, shapes};
}

/** The dots of one line of the key, each with a white edge. */
function spots(o, d, n, r, px) {
  const p = new Path2D();
  for (const s of d.shapes) if (s.key === n) p.moveTo(s.x + r, s.y), p.arc(s.x, s.y, r, 0, 2 * Math.PI);
  o.strokeStyle = "#fff";
  o.lineWidth = Math.min(3 * px, r);
  o.stroke(p);
  o.fill(p);
}

export function createMapLayers(ctx) {
  let current = null;
  const held = new Map(); // name -> what is drawn, once it is here

  let told = 0;
  const more = () => (told ||= setTimeout(() => ((told = 0), ctx.emit("maplayer-more")), 60));
  async function load(about) {
    if (about.kind === "squares") {
      const map = createPyramid(ROOT + about.folder, more);
      await map.load();
      return {map};
    }
    if (about.kind !== "picture") {
      const [r, houses] = await Promise.all([fetch(ROOT + about.file), about.kind === "buildings" ? buildings() : null]);
      if (!r.ok) throw new Error(about.file + " " + r.status);
      return ready(about, await r.json(), houses);
    }
    const im = new Image();
    im.src = ROOT + about.picture.file;
    await im.decode();
    return {im};
  }

  async function show(name) {
    const about = name ? LAYERS.find(l => l.name === name) : null;
    if (name && !about) throw new Error("no map layer " + name);
    current = about;
    ctx.emit("maplayer");
    if (!about || held.has(name)) return;
    held.set(name, await load(about));
    if (current === about) ctx.emit("maplayer");
  }

  const here = () => current && held.get(current.name);

  function paint(o, {px, ...view}) {
    const d = here();
    if (!d) return;
    if (d.map) return d.map.paint(o, view);
    o.save();
    if (d.im) {
      const {west, north, cell, width, height} = current.picture;
      o.globalAlpha = 0.72;
      o.imageSmoothingEnabled = px > 1 / 4;
      o.translate(west, north);
      o.scale(1, -1);
      o.drawImage(d.im, 0, 0, width * cell, height * cell);
    } else for (let n = current.key.length - 1; n >= 0; n--) { // the first line of the key on top
      const color = current.key[n][0];
      o.fillStyle = o.strokeStyle = color;
      o.lineWidth = 1.4 * px;
      if (current.kind === "areas") {
        o.globalAlpha = 0.5;
        o.fill(d.paths[n], "evenodd");
        o.globalAlpha = 1;
        o.stroke(d.paths[n]); // so a small one still shows from far off
        if (current.marks) spots(o, d, n, current.marks * px, px);
      } else if (current.kind === "buildings") {
        o.globalAlpha = 1;
        o.fill(d.paths[n], "evenodd");
        o.lineWidth = 1.1 * px;
        if (px > 7) o.stroke(d.paths[n]); // seen from far off, a house is smaller than a dot of the screen
      } else if (current.kind === "lines") {
        o.lineWidth = Math.max((current.wide?.[n] || 3) * px, 7);
        o.stroke(d.paths[n]);
      } else {
        spots(o, d, n, dotSize(current, n) * px, px);
      }
    }
    o.restore();
  }

  /** A picture with "say" answers for the square under the point, by its color in the key. */
  function square(d, x, y) {
    const {west, north, cell, width, height} = current.picture, i = Math.floor((x - west) / cell), j = Math.floor((north - y) / cell);
    if (i < 0 || j < 0 || i >= width || j >= height) return "";
    const o = new OffscreenCanvas(1, 1).getContext("2d");
    o.drawImage(d.im, i, j, 1, 1, 0, 0, 1, 1);
    const [r, g, b, a] = o.getImageData(0, 0, 1, 1).data;
    const off = ([c]) => Math.abs(parseInt(c.slice(1, 3), 16) - r) + Math.abs(parseInt(c.slice(3, 5), 16) - g) + Math.abs(parseInt(c.slice(5), 16) - b);
    return a < 128 ? "" : sentence(current.say, [[...current.key].sort((p, q) => off(p) - off(q))[0][1]]);
  }

  function at(x, y, reach, px = 0) {
    const d = here();
    if (d?.im && current.say) return square(d, x, y);
    if (!d?.shapes) return "";
    let best = null, near = Infinity;
    for (const s of d.shapes) {
      const far = s.lines ? (current.kind !== "lines" ? (inside(s.lines, x, y) ? 0 : current.marks ? Math.hypot(s.x - x, s.y - y) : Infinity) : Math.min(...s.lines.map(p => lineDistance(p, x, y)))) : Math.hypot(s.x - x, s.y - y);
      // A dot answers over all of itself, with its white edge, however large it is.
      if (far < near && far < (current.kind === "dots" ? Math.max(reach, (dotSize(current, s.key) + 1.5) * px) : reach)) [best, near] = [s, far];
    }
    return best ? sentence(current.say || "{0}", best.facts) : current.none || "";
  }

  return {show, paint, at, current: () => current, loaded: () => !!current && held.has(current.name)};
}
