// The two bridges that carry Park Avenue and Pleasant Street over Route 2 (data/walk/road-bridges.json, build/road_bridges.py).
//
// Measured: where the sidewalks, the curbs and the strip in the middle run, and the height of each (USGS lidar, 2021).
// Illustration: the thickness of the deck, its sides, railings, end walls, pier and paint. Geometry mode draws the measured top only.
// The ground survey leaves bridges out, so Route 2 runs on below. Anything that moves or stands here has to say which level it is on.
//
// Interface:
//   deckIndex(doc, ground) -> {list, at(x, y, out), top(d, at, j, s), rings(open), under(line), streets(features)}   no browser needed (tools/floors.mjs)
//   cutLayer(features, decks, split) -> the features without the parts that lie on a deck
//   createDecks(ctx) -> {tile(t), base(x, y, dx, dy), apart(a, b), walk(x, y, height, dx, dy), may(from, to, height), clear(x, y, out),
//     level(x, y, height), way(x, y, dx, dy), stand(x, y, level, heading), reach(x, y, height)}, where level is "over", "under" or null, as in a link
import {TILE_FT, tileOf} from "./geo.mjs";
import {lines, offRoadSteps} from "./streets.mjs";

export const DECK_LABEL = "thickness, sides, railings, end walls, pier and paint of the bridges over Route 2 (the top of each is measured)";
const WALK = 0.39;      // ft a sidewalk is laid above the drawn ground (ground.mjs); a deck's own sidewalks keep their measured height
const EASE = 10;        // ft over which the measured top runs into the drawn ground at each end
const DEEP = 3.8;       // ft from the top of the road to the underside
const WALL = 18;        // ft at most from the end of a deck to the wall under it: the ground runs on below the deck this far
const LANES = 31;       // ft from the middle of one half of Route 2 to the edge of its pavement
const HEAD = 6.5;       // ft a walker needs to pass below
const DROP = 2.5;       // ft a walker steps up or down at most beside a deck
const RAIL = 3.5;       // ft
const POST = 2.2;       // ft, each side of a square column
const BODY = 1;         // ft a walker keeps off a column
const ALONG = 0.8;      // the cosine within which something is going the way of the street on top
const mix = (a, b, t) => a + (b - a) * t;

export function deckIndex(doc, ground) {
  const list = doc.bridges.map(b => {
    const first = b.xy[0], last = b.xy[b.xy.length - 1], [w, e] = [first[0], first[5]], wide = Math.hypot(e[0] - w[0], e[1] - w[1]);
    const c = [(e[0] - w[0]) / wide, (e[1] - w[1]) / wide]; // across, to the east; every line across runs this way
    const from = b.xy.map(q => (q[0][1] - w[1]) * c[0] - (q[0][0] - w[0]) * c[1]); // how far each line across is from the first, square to them
    const u = [last[0][0] - w[0], last[0][1] - w[1]], long = Math.hypot(...u), all = b.xy.flatMap(q => [q[0], q[5]]);
    return {...b, c, from, marks: [], long: b.at[b.at.length - 1], u: [u[0] / long, u[1] / long],
      box: [Math.min(...all.map(p => p[0])), Math.min(...all.map(p => p[1])), Math.max(...all.map(p => p[0])), Math.max(...all.map(p => p[1]))]};
  });

  /** The place of the point a share s across span j (0 to 4, from the west) of the deck, `at` feet along it, and its heights. */
  function point(d, at, j, s) {
    let k = 1;
    while (k < d.at.length - 1 && d.at[k] < at) k++;
    const t = Math.max(0, Math.min(1, (at - d.at[k - 1]) / (d.at[k] - d.at[k - 1])));
    const [x, y] = [0, 1].map(i => mix(mix(d.xy[k - 1][j][i], d.xy[k][j][i], t), mix(d.xy[k - 1][j + 1][i], d.xy[k][j + 1][i], t), s));
    const z = mix(mix(d.z[k - 1][2 * j], d.z[k][2 * j], t), mix(d.z[k - 1][2 * j + 1], d.z[k][2 * j + 1], t), s);
    return [x, y, z];
  }
  const lift = j => (j % 2 ? 0 : WALK);
  /** Height of the drawn top there. At its two ends it runs into what is laid on the ground. */
  function top(d, at, j, s) {
    const p = point(d, at, j, s), near = Math.min(at, d.long - at);
    if (near < EASE) {
      const e = point(d, at < d.long / 2 ? 0 : d.long, j, s);
      p[2] += (ground(e[0], e[1]) + lift(j) - e[2]) * (1 - near / EASE);
    }
    return p;
  }
  /** What of a deck is over (x, y): {d, at, j, s, z, base}, or null. `out` widens its sides. `base` is z without the height a sidewalk is laid at. */
  function at(x, y, out = 0) {
    for (const d of list) {
      if (x < d.box[0] - out || x > d.box[2] + out || y < d.box[1] - out || y > d.box[3] + out) continue;
      const [w] = d.xy[0], f = (y - w[1]) * d.c[0] - (x - w[0]) * d.c[1];
      if (f < 0 || f > d.from[d.from.length - 1]) continue;
      let k = 1;
      while (k < d.from.length - 1 && d.from[k] < f) k++;
      const t = (f - d.from[k - 1]) / (d.from[k] - d.from[k - 1]), q = d.xy[k - 1].map((p, i) => [mix(p[0], d.xy[k][i][0], t), mix(p[1], d.xy[k][i][1], t)]);
      const go = p => (p[0] - q[0][0]) * d.c[0] + (p[1] - q[0][1]) * d.c[1], off = go([x, y]), edge = q.map(go);
      if (off < -out || off > edge[5] + out) continue;
      let j = 0;
      while (j < 4 && edge[j + 1] < off) j++;
      const s = Math.max(0, Math.min(1, (off - edge[j]) / (edge[j + 1] - edge[j]))), along = mix(d.at[k - 1], d.at[k], t), z = top(d, along, j, s)[2];
      return {d, at: along, j, s, z, base: z - lift(j), edge: Math.min(off, edge[5] - off)};
    }
    return null;
  }
  /** Each deck as convex rings in tenths of a foot, as the ground's own shapes are. With `open`, without the parts that Route 2 passes below. */
  const rings = open => list.flatMap(d => {
    const cuts = [0, ...(open ? d.below : []).flatMap(v => [v - LANES, v + LANES]), d.long], out = [];
    for (let i = 0; i < cuts.length; i += 2) for (let a = cuts[i]; a < cuts[i + 1] - 0.1;) {
      const b = Math.min(cuts[i + 1], a + 10), [p, q, r, s] = [point(d, a, 0, 0), point(d, a, 4, 1), point(d, b, 4, 1), point(d, b, 0, 0)];
      out.push([[p, q, r, s].flatMap(v => [Math.round(v[0] * 10), Math.round(v[1] * 10)])]);
      a = b;
    }
    return out;
  });
  /** The deck that a line runs along, or undefined. */
  const under = g => {
    for (const l of lines(g)) {
      let on = 0, len = 0, deck;
      for (let i = 2; i < l.length; i += 2) {
        const dx = (l[i] - l[i - 2]) / 10, dy = (l[i + 1] - l[i - 1]) / 10, n = Math.hypot(dx, dy), hit = at((l[i] + l[i - 2]) / 20, (l[i + 1] + l[i - 1]) / 20, 6);
        len += n;
        if (hit && Math.abs(dx * hit.d.u[0] + dy * hit.d.u[1]) > ALONG * n) on += n, (deck = hit.d);
      }
      if (on > len / 2) return deck;
    }
  };
  /** Notes what runs on each deck and what runs below it, from the mapped streets: the lanes of each side, and where the pier can stand. */
  function streets(features) {
    for (const d of list) Object.assign(d, {lanes: [], ways: [], below: []});
    for (const f of features) {
      if (f.kind !== "line") continue;
      if ((f.deck = f.tags.bridge ? under(f.g) : undefined)) {
        f.deck.ways.push(f);
        // The stretch of the deck that this piece of street covers, on which side of the strip, and how many lanes it has.
        const l = lines(f.g)[0], n = l.length, m = 2 * Math.floor(n / 4), hit = at((l[m - 2] + l[m]) / 20, (l[m - 1] + l[m + 1]) / 20, 6), d = f.deck;
        const ends = [[l[0], l[1]], [l[n - 2], l[n - 1]]].map(([x, y]) => ((x / 10 - d.xy[0][0][0]) * -d.c[1] + (y / 10 - d.xy[0][0][1]) * d.c[0]) / d.from[d.from.length - 1] * d.long).sort((a, b) => a - b);
        if (hit && f.tags.lanes) d.lanes.push({side: hit.j > 2 || (hit.j === 2 && hit.s > 0.5) ? 1 : 0, from: ends[0], to: ends[1], count: Number(f.tags.lanes)});
      } else if (f.tags.highway === "motorway")
        for (const d of list) {
          const [a, b] = [point(d, 0, 2, 0.5), point(d, d.long, 2, 0.5)];
          for (const l of lines(f.g))
            for (let i = 2; i < l.length; i += 2) {
              const [px, py, qx, qy] = [l[i - 2], l[i - 1], l[i], l[i + 1]].map(v => v / 10), side = (x, y) => (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]), s = side(px, py), e = side(qx, qy);
              if (s * e > 0 || s === e) continue;
              const x = mix(px, qx, s / (s - e)), y = mix(py, qy, s / (s - e)), t = ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2);
              if (t > 0 && t < 1 && !d.below.some(v => Math.abs(v - t * d.long) < 1)) d.below.push(t * d.long);
            }
        }
    }
    for (const d of list) {
      d.below.sort((a, b) => a - b);
      // The wall under each end stands clear of Route 2.
      d.walls = [Math.min(WALL, d.below[0] - LANES - 1), d.long - Math.min(WALL, d.long - d.below[d.below.length - 1] - LANES - 1)];
      // One row of columns between the two halves of Route 2, under a beam that follows the underside from side to side.
      d.beam = null;
      if (d.below.length < 2) continue;
      const v = (d.below[0] + d.below[d.below.length - 1]) / 2, w = top(d, v, 0, 0), e = top(d, v, 4, 1), wide = Math.hypot(e[0] - w[0], e[1] - w[1]);
      const p = t => [0, 1, 2].map(i => mix(w[i], e[i], t) - (i === 2 ? DEEP : 0)), a = p(3 / wide), b = p(1 - 3 / wide), n = Math.round((wide - 6) / 15);
      d.beam = {v, a, b, posts: Array.from({length: n + 1}, (_, c) => [0, 1, 2].map(i => mix(a[i], b[i], (c + 0.15) / (n + 0.3))))};
    }
  }
  return {list, at, top, rings, under, streets};
}

/** Features without the parts that lie on a deck: outlines are cut, and a line is left out where it is on one unless it only passes below. `split` cuts a ring into triangles.
 *  With `layer`, the parts of lines that are left out are kept for the deck to draw (d.marks). */
export function cutLayer(features, decks, split, layer) {
  return features.flatMap(f => {
    const all = lines(f.g), xs = all.flatMap(l => l.filter((v, i) => i % 2 === 0)), ys = all.flatMap(l => l.filter((v, i) => i % 2));
    const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(v => v / 10);
    if (!decks.list.some(d => box[0] < d.box[2] && box[2] > d.box[0] && box[1] < d.box[3] && box[3] > d.box[1])) return [f];
    if (f.kind !== "line" && !f.route) {
      const steps = offRoadSteps([all], decks.rings(f.p?.part === "road"), 500, 400, split); // Route 2's own pavement stays
      let r = steps.next();
      while (!r.done) r = steps.next();
      const cut = r.value;
      return cut.length === 1 && cut[0].poly === all ? [f] : cut.map(c => ({...f, g: c.poly}));
    }
    const edge = f.p?.part === "edge", keep = [];
    for (const l of all) {
      let run = null;
      for (let i = 2; i < l.length; i += 2) {
        const dx = l[i] - l[i - 2], dy = l[i + 1] - l[i - 1], n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 10));
        for (let s = 0; s < n; s++) {
          const p = t => [Math.round(l[i - 2] + dx * t), Math.round(l[i - 1] + dy * t)];
          const on = decks.at(...p((s + 0.5) / n).map(v => v / 10)), cross = on && Math.abs(dx * on.d.u[0] + dy * on.d.u[1]) < 0.5 * Math.hypot(dx, dy);
          const below = cross && (!edge || on.at > on.d.walls[0] && on.at < on.d.walls[1]); // Route 2, and its curbs
          if (on && !below) {
            run = null;
            if (layer) on.d.marks.push({layer, l: [...p(s / n), ...p((s + 1) / n)]});
          }
          else if (!run) keep.push((run = [...p(s / n), ...p((s + 1) / n)]));
          else {
            if (s) run.length -= 2; // still on the same straight piece
            run.push(...p((s + 1) / n));
          }
        }
      }
    }
    return keep.map(l => ({...f, g: [l]}));
  });
}

const COLOR = {concrete: 0xb9b5ab, under: 0x77746d, steel: 0x6f7a78, plain: 0xc9c6bd, edge: 0x0e5652, white: 0xeee9d9, yellow: 0xf2c23e};

export function createDecks(ctx) {
  const {THREE, data} = ctx, tint = Object.fromEntries(Object.entries(COLOR).map(([k, c]) => [k, new THREE.Color(c)]));
  const ground = (x, y) => data.terrain.surface(x, y);
  const plain = new THREE.MeshLambertMaterial({vertexColors: true, side: THREE.DoubleSide});
  plain.userData.shared = true;
  const at = (x, y, out) => (data.decks ? data.decks.at(x, y, out) : null);
  const along = (d, dx, dy) => Math.abs(dx * d.u[0] + dy * d.u[1]) > ALONG * Math.hypot(dx, dy);

  /** The ground under something at (x, y) that is going the way (dx, dy): the street on top if it goes that way, else what lies below. With no way given, the top. */
  function base(x, y, dx = null, dy = 0) {
    const hit = at(x, y);
    return hit && (dx === null || along(hit.d, dx, dy)) ? hit.base : ground(x, y);
  }
  /** Whether one of two places is on a bridge and the other is below it. Each is {x, y, z} with its own height. */
  const apart = (a, b) => Math.abs(a.z - b.z) > 7 && !!(at(a.x, a.y) || at(b.x, b.y));
  /** The same for a walker whose feet were at `height`: the nearer of the two levels. With no height yet (null), by the way the street runs. */
  function walk(x, y, height, dx = 0, dy = 0) {
    const hit = at(x, y), g = ground(x, y);
    if (!hit) return g;
    return (height === null ? along(hit.d, dx, dy) : Math.abs(hit.base - height) < Math.abs(g - height)) ? hit.base : g;
  }
  /** The level something at `height` is on, as a link keeps it: "over" or "under" a bridge, or null where there is only one level. */
  function level(x, y, height) {
    const hit = at(x, y), g = ground(x, y);
    return !hit || Math.abs(hit.base - g) < DROP ? null : Math.abs(hit.base - height) < Math.abs(g - height) ? "over" : "under";
  }
  /** The level of the road at (x, y) that runs the way (dx, dy). Where that does not decide it, the road on top. */
  function way(x, y, dx, dy) {
    const hit = at(x, y);
    return !hit ? null : Math.abs(dx * hit.d.c[0] + dy * hit.d.c[1]) > ALONG * Math.hypot(dx, dy) ? "under" : "over";
  }
  /** The height of someone who arrives at (x, y) on that level. Where a link does not say which, the road that runs the way they look. Null while the bridges are not in yet. */
  function stand(x, y, on, heading = 0) {
    const a = heading * Math.PI / 180, hit = at(x, y);
    return !data.decks ? null : hit && (on || way(x, y, Math.sin(a), Math.cos(a))) === "over" ? hit.base : ground(x, y);
  }
  /** For the navigator's nearest(): turns down the streets on the other level from someone at (x, y) and `height`. */
  const reach = (x, y, height) => (px, py, dx, dy) => !apart({x, y, z: height}, {x: px, y: py, z: base(px, py, dx, dy)});
  /** Whether a step from one point to the next ends in a column, or goes through one. */
  function post(d, from, to) {
    const dx = to[0] - from[0], dy = to[1] - from[1], l2 = dx * dx + dy * dy || 1;
    return !!d.beam?.posts.some(([x, y]) => {
      const t = Math.max(0, Math.min(1, ((x - from[0]) * dx + (y - from[1]) * dy) / l2)), near = Math.hypot(from[0] + dx * t - x, from[1] + dy * t - y);
      return near < POST * Math.SQRT1_2 + BODY && near < Math.hypot(from[0] - x, from[1] - y) - 1e-6; // one who is that near may step away
    });
  }
  /** Whether a walker whose feet are at `height` can step from one point to the next: not over the railing, nor into a column or the wall at the end. */
  function may(from, to, height) {
    const a = at(...from), b = at(...to);
    if (!a && !b) return true;
    const next = walk(...to, height);
    if (Math.abs(next - height) > DROP) return false;
    if (!b) return true;
    if (next !== b.base) return b.base - DEEP - next > HEAD && b.at > b.d.walls[0] + 2 && b.at < b.d.walls[1] - 2 && !post(b.d, from, to); // room below, and not into the end wall or a column
    return b.edge > 1.5 || next - ground(...to) < DROP || (!!a && b.edge >= a.edge); // the railing
  }
  /** False where a post, a parked car or a tree would stand on a deck, or come up through one. */
  const clear = (x, y, out = 0) => !at(x, y, out);

  // ---------- drawing ----------

  /** Quads for one material. Points are [east, north, height]. */
  class Sheet {
    constructor(f = null) {
      Object.assign(this, {f, pos: [], uv: [], rgb: [], ix: []});
    }
    quad(a, b, c, d, color, axis = [1, 0]) {
      const j = this.pos.length / 3;
      for (const [x, y, z] of [a, b, c, d]) {
        this.pos.push(x, z, -y);
        this.rgb.push(color.r, color.g, color.b);
        if (this.f) this.uv.push((x * axis[0] + y * axis[1]) / this.f.w, (y * axis[0] - x * axis[1]) / this.f.h);
      }
      this.ix.push(j, j + 1, j + 2, j, j + 2, j + 3);
    }
    /** A square bar from a to b (its top middle), `w` wide and `h` deep. With `ends`, closed at both. */
    bar(a, b, w, h, color, ends = false) {
      const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, nx = -dy / l * w / 2, ny = dx / l * w / 2;
      const c = (p, s, z) => [p[0] + nx * s, p[1] + ny * s, p[2] - z];
      for (const [s, e, z, v] of [[1, -1, 0, 0], [1, 1, h, 0], [-1, -1, 0, h], [-1, 1, h, h]]) this.quad(c(a, s, z), c(a, e, v), c(b, e, v), c(b, s, z), color);
      if (ends) for (const p of [a, b]) this.quad(c(p, 1, 0), c(p, -1, 0), c(p, -1, h), c(p, 1, h), color);
    }
    /** An upright post with a square foot `w` wide, or `deep` along the direction [ux, uy]. */
    post([x, y, z], bottom, w, color, [ux, uy], deep = w) {
      const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]], p = ([s, t], h) => [x + ux * s * deep / 2 - uy * t * w / 2, y + uy * s * deep / 2 + ux * t * w / 2, h];
      ring.forEach((q, i) => this.quad(p(q, bottom), p(ring[(i + 1) % 4], bottom), p(ring[(i + 1) % 4], z), p(q, z), color));
      this.quad(...ring.map(q => p(q, z)), color);
    }
    mesh(material, name, illustration, kind = 0) {
      if (!this.ix.length) return null;
      const g = new THREE.BufferGeometry(), n = this.pos.length / 3;
      g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(this.rgb, 3));
      if (this.f) {
        g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
        g.setAttribute("uv1", new THREE.Float32BufferAttribute(new Float32Array(2 * n), 2)); // the corner of the shade field (surfaces.mjs), which is plain white
        if (kind) g.setAttribute("pavingType", new THREE.Float32BufferAttribute(new Float32Array(n).fill(kind), 1));
      }
      g.setIndex(this.ix);
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, material);
      m.name = name;
      m.receiveShadow = true;
      m.castShadow = !this.f && !!illustration;
      if (illustration) m.userData.illustration = illustration;
      return m;
    }
  }
  const up = (p, h) => [p[0], p[1], p[2] + h];

  /** The places along a deck where its top is worked out: each line measured across it, and closer together where an end runs into the ground. */
  const stations = d => [...new Set([...d.at, ...d.walls, ...[2.5, 5, 7.5].flatMap(v => [v, d.long - v])])].sort((a, b) => a - b).filter((v, k, all) => !k || v - all[k - 1] > 0.3 || v === d.long);

  function draw(d) {
    const geometry = ctx.state.mode === "geometry", mats = geometry ? null : ctx.get("ground").surfaces().mats, {top} = data.decks;
    const road = new Sheet(mats?.pave), walk = new Sheet(mats?.walk), body = new Sheet(), sides = new Sheet(), white = new THREE.Color(0xffffff);
    const rows = stations(d), edge = [[0, 0], [4, 1]];
    for (let r = 1; r < rows.length; r++) {
      const a = rows[r - 1], b = rows[r], z = geometry ? 0.06 : 0;
      for (let j = 0; j < 5; j++) {
        // In narrow pieces at the ends, so that the top lies on the ground from side to side.
        const wide = Math.hypot(...[0, 1].map(i => d.xy[0][j + 1][i] - d.xy[0][j][i])), n = Math.min(a, d.long - b) < EASE ? Math.ceil(wide / 2.5) : j % 2 ? 4 : 1;
        for (let i = 0; i < n; i++) {
          const q = [top(d, a, j, i / n), top(d, a, j, (i + 1) / n), top(d, b, j, (i + 1) / n), top(d, b, j, i / n)].map(p => up(p, z));
          if (geometry) body.quad(...q, tint.plain);
          else (j % 2 ? road : walk).quad(...q, white, d.u);
        }
        // The curb between a sidewalk or the strip and the road.
        if (j < 4) body.quad(up(top(d, a, j, 1), z), up(top(d, a, j + 1, 0), z), up(top(d, b, j + 1, 0), z), up(top(d, b, j, 1), z), geometry ? tint.plain : tint.concrete);
      }
      if (geometry) {
        for (const [j, s] of edge) body.quad(...[[a, s], [a, mix(s, 0.5, 0.2)], [b, mix(s, 0.5, 0.2)], [b, s]].map(([v, t]) => up(top(d, v, j, t), 0.1)), tint.edge);
        continue;
      }
      // The sides: as deep as the deck, and down to the ground between its end and the wall below. Then the railing.
      const end = a < d.walls[0] - 0.1 || b > d.walls[1] + 0.1;
      for (const [j, s] of edge) {
        const p = top(d, a, j, s), q = top(d, b, j, s), foot = v => [v[0], v[1], end ? Math.min(v[2] - DEEP, ground(v[0], v[1]) - 1) : v[2] - DEEP];
        sides.quad(foot(p), up(p, 0.02), up(q, 0.02), foot(q), tint.concrete);
        const inner = v => up(top(d, v, j, mix(s, 0.5, 0.12)), 0), [g, h] = [inner(a), inner(b)];
        sides.bar(up(g, 0.8), up(h, 0.8), 0.9, 0.9, tint.concrete);
        for (const t of [1, 0.72, 0.46]) body.bar(up(g, RAIL * t), up(h, RAIL * t), 0.25, 0.22, tint.steel);
      }
      const under = end ? null : [[a, 0, 0], [a, 4, 1], [b, 4, 1], [b, 0, 0]].map(([v, j, s]) => up(top(d, v, j, s), -DEEP));
      if (under) body.quad(...under, tint.under);
    }
    if (!geometry) {
      for (let v = 0; v <= d.long + 0.1; v += d.long / Math.round(d.long / 8)) for (const [j, s] of edge) {
        const p = top(d, Math.min(v, d.long), j, mix(s, 0.5, 0.12));
        body.post(up(p, RAIL), p[2], 0.32, tint.steel, d.u);
      }
      // The wall under each end, from the underside down into the ground.
      for (const v of d.walls) for (let j = 0; j < 5; j++) for (let i = 0; i < 4; i++) {
        const [p, q] = [i / 4, (i + 1) / 4].map(s => top(d, v, j, s));
        sides.quad([p[0], p[1], ground(p[0], p[1]) - 1], up(p, -0.2), up(q, -0.2), [q[0], q[1], ground(q[0], q[1]) - 1], tint.under);
      }
      if (d.beam) {
        body.bar(up(d.beam.a, 0.5), up(d.beam.b, 0.5), 2.6, 2.8, tint.concrete, true);
        for (const [x, y, z] of d.beam.posts) body.post([x, y, z - 1], ground(x, y) - 1, POST, tint.concrete, d.c);
      }
      // White dashes between the lanes of each side: how many lanes is OpenStreetMap's, where they run is drawn.
      for (const {side: i, from, to, count} of d.lanes)
        for (let l = 1; l < count; l++) for (let v = 6; v < d.long - 10; v += 40) for (const t of v + 5 > from && v + 5 <= to ? [0, 5] : []) {
          const wide = Math.hypot(...[0, 1].map(k => d.xy[0][2 * i + 2][k] - d.xy[0][2 * i + 1][k])), s = l / count, e = 0.17 / wide;
          body.quad(...[[v + t, s - e], [v + t, s + e], [v + t + 5, s + e], [v + t + 5, s - e]].map(([g, h]) => up(top(d, g, 2 * i + 1, h), 0.05)), tint.white);
        }
    } else for (const {layer, l} of [...d.ways.flatMap(f => lines(f.g).map(l => ({layer: "osm:streets", l}))), ...d.marks]) for (let i = 2; i < l.length; i += 2) {
      // The mapped lines on the deck, as the ground has them elsewhere.
      const pass = ctx.style().passes.find(p => p.layer === layer), color = new THREE.Color(pass.color);
      const [ax, ay, bx, by] = [l[i - 2], l[i - 1], l[i], l[i + 1]].map(v => v / 10), n = Math.hypot(bx - ax, by - ay) || 1, parts = Math.ceil(n / 10), nx = -(by - ay) / n * pass.width / 2, ny = (bx - ax) / n * pass.width / 2;
      for (let s = 0; s < parts; s++) {
        const q = [[s, 1], [s, -1], [s + 1, -1], [s + 1, 1]].map(([t, k]) => [mix(ax, bx, t / parts) + nx * k, mix(ay, by, t / parts) + ny * k]), z = q.map(p => at(...p)?.z ?? ground(...p));
        body.quad(...q.map(p => [...p, Math.max(...z) + 0.12]), color);
      }
    }
    const group = new THREE.Group();
    for (const m of [road.mesh(mats?.pave.mat, "Bridge roadway", "asphalt texture"), walk.mesh(mats?.walk.mat, "Bridge sidewalk", "paving texture", 1),
      body.mesh(plain, geometry ? "Bridge deck" : "Bridge body", geometry ? null : DECK_LABEL), sides.mesh(plain, "Bridge sides", DECK_LABEL)]) if (m) group.add(m);
    // The sun strikes a long side at a low angle, where the deck's own shadow would show as stripes.
    for (const m of group.children) if (m.name === "Bridge sides") m.receiveShadow = false;
    group.name = "bridge " + d.name;
    group.userData = {kind: "bridge", source: "USGS", record: {bridge: d.outline}, describe: () => card(d)};
    return group;
  }

  function card(d) {
    const mid = data.decks.top(d, d.long / 2, 1, 0.5), feet = Math.round(mid[2] - ground(mid[0], mid[1]));
    const wide = Math.round(Math.hypot(...[0, 1].map(i => d.xy[0][5][i] - d.xy[0][0][i])));
    return `<h2>${d.name} over Route 2, bridge</h2><dl><dt>Height</dt><dd>about ${feet} ft from Route 2 up to the street, by the USGS laser survey of 2021</dd>` +
      `<dt>Size</dt><dd>${Math.round(d.long)} ft long and ${wide} ft wide at its end, from the same survey and OpenStreetMap</dd></dl>` +
      (ctx.state.mode === "geometry" ? "" : `<p class="small illus">The thickness, sides, railings, end walls, pier and paint are drawn.</p>`);
  }

  function tile(t) {
    const group = new THREE.Group();
    for (const d of data.decks?.list || []) {
      const [i, j] = tileOf((d.box[0] + d.box[2]) / 2, (d.box[1] + d.box[3]) / 2);
      if (i === t.i && j === t.j) group.add(draw(d));
    }
    return group.children.length ? group : null;
  }

  return {tile, at, base, apart, walk, may, clear, level, way, stand, reach};
}
