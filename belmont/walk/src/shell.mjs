// The Illustrated shell of a tile's structures: walls with their finish and painted windows, the
// foundation course, gables, pitched, hipped and flat roofs with eaves, and cornices. One mesh per
// material; each mesh carries kind "structures" with starts and records, so the inspector picks a
// structure from any of them. THREE is passed in, so Node tests can build it without a browser.
import {eaves, topAt} from "./roofs.mjs";
import {drawLibrary} from "./library.mjs";
import {drawTownHall, FRONT} from "./townhall.mjs";
import {drawTurret} from "./turrets.mjs";
import {drawOldStation} from "./stations.mjs";
import {atticSpot, wallRows, coveredBays, bays, doorBay, frontSegments, segBays, isMasonry, rollDoors, marqueeSegment, groundAlong, SEG_INSET, RECESS_FT, COMMERCIAL} from "./fronts.mjs";

const OVERHANG = 0.9;

/** The part of a sloping face between two heights. */
function between(ring, z0, z1) {
  for (const [z, sign] of [[z0, 1], [z1, -1]]) {
    const out = [];
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length], a = (p[2] - z) * sign, b = (q[2] - z) * sign;
      if (a >= 0) out.push(p);
      if (a >= 0 !== b >= 0) out.push(p.map((v, k) => v + (q[k] - v) * a / (a - b)));
    }
    ring = out;
  }
  return ring;
}

function bucket() {
  return {pos: [], uv: [], col: [], wb: [], wi: [], fp: [], site: [], starts: [], tris: 0};
}

/**
 * plans: from fronts.plan (with .record and .front set); mats: walls.mjs materials.
 * Returns a Group of meshes, each userData {kind: "structures", starts, records, illustration}.
 */
export function shellMeshes(THREE, plans, mats, name = "") {
  const buckets = new Map();
  const c = new THREE.Color(), t = new THREE.Color(), q = new THREE.Color();
  const records = plans.map(p => p.record);
  let k = -1;
  const get = key => {
    if (!buckets.has(key)) buckets.set(key, bucket());
    const b = buckets.get(key);
    while (b.starts.length <= k) b.starts.push(b.tris);
    return b;
  };
  let cur = null; // per plan: paint, frame, site, base, info
  function tri(b, pts, uvs) {
    for (let i = 0; i < 3; i++) {
      const [x, y, z] = pts[i];
      b.pos.push(x, z, -y);
      b.uv.push(uvs[i][0], uvs[i][1]);
      b.col.push(cur.col.r, cur.col.g, cur.col.b);
      b.wb.push(cur.base);
      b.wi.push(cur.eaveRel, cur.interior);
      b.fp.push(cur.frame.r, cur.frame.g, cur.frame.b);
      b.site.push(cur.cx, cur.cy);
    }
    b.tris++;
  }
  // A vertical quad on a wall: along a from u0 to u1 (feet from the wall start), z from za to zb at each end.
  function wallQuad(b, w, u0, u1, za0, za1, zb0, zb1, uv) {
    const ex = (w.x1 - w.x0) / w.len, ey = (w.y1 - w.y0) / w.len;
    const P = (u, z) => [w.x0 + ex * u, w.y0 + ey * u, z];
    const a = P(u0, za0), bq = P(u1, za1), cq = P(u1, zb1), d = P(u0, zb0);
    const A = uv(u0, za0), B = uv(u1, za1), C = uv(u1, zb1), D = uv(u0, zb0);
    tri(b, [a, bq, cq], [A, B, C]);
    tri(b, [a, cq, d], [A, C, D]);
  }
  // A board standing out of a wall: from u0 to u1 along it, z0 to z1, d out from the face.
  // faces: f front, t top, b bottom, s start end, e far end (each two triangles; leave out the hidden ones).
  function prism(b, w, u0, u1, z0, z1, d, faces = "ftbse") {
    const ex = (w.x1 - w.x0) / w.len, ey = (w.y1 - w.y0) / w.len;
    const P = (u, o, z) => [w.x0 + ex * u + w.nx * o, w.y0 + ey * u + w.ny * o, z];
    const quads = {
      f: [P(u0, d, z0), P(u1, d, z0), P(u1, d, z1), P(u0, d, z1)],
      t: [P(u0, d, z1), P(u1, d, z1), P(u1, 0, z1), P(u0, 0, z1)],
      b: [P(u0, 0, z0), P(u1, 0, z0), P(u1, d, z0), P(u0, d, z0)],
      s: [P(u0, 0, z0), P(u0, d, z0), P(u0, d, z1), P(u0, 0, z1)],
      e: [P(u1, d, z0), P(u1, 0, z0), P(u1, 0, z1), P(u1, d, z1)],
    };
    for (const f of faces) {
      const Q = quads[f];
      tri(b, [Q[0], Q[1], Q[2]], [[0, 0], [1, 0], [1, 1]]);
      tri(b, [Q[0], Q[2], Q[3]], [[0, 0], [1, 1], [0, 1]]);
    }
  }
  function poly2(b, pts2, z, uv) {
    const v = pts2.map(([x, y]) => new THREE.Vector2(x, y));
    for (const f of THREE.ShapeUtils.triangulateShape(v, [])) {
      const P = f.map(i => [pts2[i][0], pts2[i][1], z(pts2[i])]);
      tri(b, P, P.map(uv));
    }
  }

  // A shop or office street wall as a row of storefront buildings (fronts.mjs frontSegments): each
  // with its own finish and tone, shop colour, upper windows, cornice profile and parapet step, a
  // storefront cornice over the shops and a pier between buildings.
  function shopRow(p, w, wi, zBody, footing) {
    const segs = frontSegments(p, w, wi);
    const paint = cur.col, frame = cur.frame, marquee = marqueeSegment(p);
    const tb = get("trim");
    const tops = segs.map(sg => (w.low ?? p.top) + sg.parapet);
    segs.forEach((sg, i) => {
      const len = sg.u1 - sg.u0, masonry = isMasonry(sg.finish);
      cur.col = footing; // down to its own pavement
      if (sg.floor > p.base) wallQuad(get("plain:stucco"), w, sg.u0, sg.u1, p.base, p.base, sg.floor, sg.floor, (u, z) => [u / 8, (z - p.base) / 8]);
      const {line, shopTop} = sg, wallCol = new THREE.Color(sg.wall), stone = new THREE.Color(masonry ? "#d8cfbf" : sg.trim);
      cur.col = wallCol;
      // Shopfronts seen from afar, in this building's shop colour.
      const m = Math.max(1, Math.round(len / 13)), s13 = len / m;
      cur.frame = new THREE.Color(sg.accent);
      if (sg.shut) wallQuad(get("plain:" + sg.finish), w, sg.u0, sg.u1, p.floor, p.floor, line, line, (u, z) => [u / 8.1, (z - p.floor) / p.storey]);
      else if (sg.doors) wallQuad(get("plain:" + sg.finish), w, sg.u0, sg.u1, sg.floor, sg.floor, shopTop, shopTop, (u, z) => [u / 8.1, (z - sg.floor) / p.storey]);
      else if (!sg.windows) wallQuad(get("mask:" + sg.finish + ":shop"), w, sg.u0, sg.u1, sg.floor, sg.floor, shopTop, shopTop, (u, z) => [(u - sg.u0) / s13, (z - sg.floor) / (shopTop - sg.floor)]);
      // Roll-up doors, in a frame of trim, from every distance.
      if (sg.doors && !sg.shut) {
        const d = rollDoors(sg, sg.doors);
        for (const u of d.at) {
          cur.col = new THREE.Color(sg.trim);
          prism(tb, w, u - d.w / 2 - 0.4, u + d.w / 2 + 0.4, sg.floor, sg.floor + d.h + 0.4, 0.12, "ftse");
          cur.col = new THREE.Color(sg.doors[3]);
          prism(tb, w, u - d.w / 2, u + d.w / 2, sg.floor + 0.05, sg.floor + d.h, 0.18, "ftse");
        }
        cur.col = wallCol;
      }
      if (marquee === wi + ":" + i) {
        cur.col = new THREE.Color("#8a2b25");
        prism(tb, w, sg.u0 + 1, sg.u1 - 1, shopTop - 3.4, shopTop - 0.2, 5, "ftbse");
        cur.col = new THREE.Color("#f6efda");
        prism(tb, w, sg.u0 + 1.5, sg.u1 - 1.5, shopTop - 3.0, shopTop - 0.6, 5.08, "f");
        cur.col = wallCol;
      }
      cur.frame = new THREE.Color(sg.trim);
      const shape = sg.shape;
      const {n, slot} = segBays(sg);
      const upper = "mask:" + sg.finish + ":" + shape, over = zBody - line > 0.5;
      for (const r of sg.mids) // storeys between the shop and the building's own, where the street is far below its floor
        wallQuad(get(upper), w, sg.u0, sg.u1, r.z, r.z, r.z + r.h, r.z + r.h, (u, z) => [(u - sg.u0 - SEG_INSET) / slot, (z - r.z) / r.h]);
      if (over)
        wallQuad(get(upper), w, sg.u0, sg.u1, line, line, zBody, zBody, (u, z) => [(u - sg.u0 - SEG_INSET) / slot, (z - line) / p.storey]);
      const top = tops[i];
      if (top > zBody + 0.02)
        wallQuad(get("plain:" + sg.finish), w, sg.u0, sg.u1, zBody, zBody, top, top, (u, z) => [u / 8.1, (z - line) / p.storey]);
      // Storefront cornice between the shops and the storeys over them.
      cur.col = stone;
      if (zBody - shopTop > 0.5 && !sg.windows) prism(tb, w, sg.u0, sg.u1, shopTop - 0.55, shopTop + 0.2, 0.85, "ftb");
      // The top: a heavy cornice with a frieze, a plain coping, or corbelled brick courses.
      if (sg.cornice === 0) {
        prism(tb, w, sg.u0, sg.u1, top - 1.0, top + 0.35, 1.5, "ftb");
        prism(tb, w, sg.u0, sg.u1, top - 1.35, top - 1.0, 0.8, "fb");
        cur.col = q.copy(wallCol).multiplyScalar(masonry ? 0.8 : 0.9);
        prism(tb, w, sg.u0, sg.u1, top - 2.3, top - 1.35, 0.15, "fb");
      } else if (sg.cornice === 1) {
        prism(tb, w, sg.u0, sg.u1, top - 0.3, top + 0.25, 0.5, "ftb");
      } else {
        cur.col = q.copy(wallCol).multiplyScalar(0.88);
        prism(tb, w, sg.u0, sg.u1, top - 1.7, top - 1.25, 0.22, "fb");
        prism(tb, w, sg.u0, sg.u1, top - 1.25, top - 0.7, 0.45, "fb");
        cur.col = stone;
        prism(tb, w, sg.u0, sg.u1, top - 0.7, top + 0.2, 0.7, "ftb");
      }
      // A crown over the cornice: a raised centre panel in the wall finish with its own cap, or a block
      // at each end.
      const ctop = top + (sg.cornice === 0 ? 0.35 : sg.cornice === 1 ? 0.25 : 0.2);
      if (sg.crown === 1) {
        const c0 = sg.u0 + len * 0.3, c1 = sg.u1 - len * 0.3, ch = 1.6 + (sg.seed % 3) * 0.5;
        cur.col = wallCol;
        prism(tb, w, c0, c1, ctop - 0.05, ctop + ch, 0.6, "ftse");
        cur.col = stone;
        prism(tb, w, c0 - 0.3, c1 + 0.3, ctop + ch, ctop + ch + 0.35, 0.9, "ftbse");
      } else if (sg.crown === 2) {
        cur.col = stone;
        for (const [a, b] of [[sg.u0 + 0.2, sg.u0 + 1.8], [sg.u1 - 1.8, sg.u1 - 0.2]])
          prism(tb, w, a, b, ctop - 0.05, ctop + 1.3, 0.8, "ftse");
      }
      // A pier between this building and the next, up past the higher of their tops.
      if (i > 0 && !sg.one) {
        cur.col = masonry ? q.set("#cbbfae") : q.copy(wallCol).multiplyScalar(0.85);
        prism(tb, w, sg.u0 - 0.7, sg.u0 + 0.7, Math.min(sg.floor, segs[i - 1].floor) - 0.2, Math.max(top, tops[i - 1]) + 0.45, 0.45, "ftse");
      }
    });
    cur.col = paint;
    cur.frame = frame;
  }

  // Plain wall from a height (or a function of the feet along the wall) up to the top of a wall under a measured roof,
  // with a window or two in a gable that is high enough for an attic.
  function wallOver(w, foot, L, tops = w.tops) {
    const b = get("plain:" + L.finish), uv = (u, z) => [u / 8.1, z / 10.5];
    for (let i = 0; i + 1 < tops.length; i++) {
      const [u0, z0] = tops[i], [u1, z1] = tops[i + 1];
      if (u1 - u0 < 0.02) continue;
      const f0 = foot(u0), f1 = foot(u1);
      if (z0 > f0 + 0.02 || z1 > f1 + 0.02) wallQuad(b, w, u0, u1, f0, f1, Math.max(f0, z0), Math.max(f1, z1), uv);
    }
  }
  /** Painted windows, a little out from the wall, that stay when the walker is near. */
  function smallWindows(w, L, u0, u1, z0, z1, n) {
    const out = {...w, x0: w.x0 + w.nx * 0.07, y0: w.y0 + w.ny * 0.07, x1: w.x1 + w.nx * 0.07, y1: w.y1 + w.ny * 0.07}, at = [cur.cx, cur.cy];
    [cur.cx, cur.cy] = [1e7, 1e7];
    wallQuad(get("mask:" + L.finish + ":single"), out, u0, u1, z0, z0, z1, z1, (u, z) => [(u - u0) / (u1 - u0) * n, (z - z0) / (z1 - z0)]);
    [cur.cx, cur.cy] = at;
  }
  function atticWindows(w, L, zBody) {
    const at = atticSpot(w, zBody);
    if (!at) return null;
    smallWindows(w, L, at.mid - at.half, at.mid + at.half, zBody + 0.5, at.z, at.count);
    return [at.mid - at.half, at.mid + at.half, at.z];
  }
  /** How high the wall is where a garage door stands: up to its own edge of the roof, which is over the lowest edge of the building on some sides. */
  function doorRoom(w, u0, u1, z) {
    if (!w.tops) return z;
    let own = Infinity;
    for (let k = 0; k <= 8; k++) own = Math.min(own, topAt(w.tops, Math.max(0, Math.min(w.len, u0 + (u1 - u0) * k / 8))));
    return Number.isFinite(own) ? Math.max(z, own) : z;
  }
  /** The storeys of a wall seen in a photograph (given.mjs): plain wall with each window where it stands, and a porch set into the house. */
  function drawLayout(p, w, L, levels, zG, zBody) {
    const ex = (w.x1 - w.x0) / w.len, ey = (w.y1 - w.y0) / w.len, was = cur.col, near = [cur.cx, cur.cy];
    for (let l = 0; l < levels; l++) {
      const z0 = l ? zG + (l - 1) * p.storey : p.floor, z1 = Math.min(zBody, l ? z0 + p.storey : zG), look = l && L.upper ? L.upper : L;
      if (z1 - z0 < 1) continue;
      const D = l < w.recess ? RECESS_FT : 0, back = {...w, x0: w.x0 - w.nx * D, y0: w.y0 - w.ny * D, x1: w.x1 - w.nx * D, y1: w.y1 - w.ny * D};
      const plain = get("plain:" + look.finish), uv = (u, z) => [u / 8.1, (z - z0) / 10.5];
      cur.col = l && L.upper ? new THREE.Color(L.upper.wall) : was;
      wallQuad(plain, back, 0, w.len, z0, z0, z1, z1, uv);
      if (D) {
        // Its two ends, floor and ceiling.
        for (const [x0, y0, x1, y1] of [[w.x0, w.y0, back.x0, back.y0], [back.x1, back.y1, w.x1, w.y1]]) wallQuad(plain, {x0, y0, x1, y1, len: D}, 0, D, z0, z0, z1, z1, uv);
        for (const [z, color] of [[z0 + 0.02, "#8d867c"], [z1 - 0.02, L.trim]]) {
          const c = [[w.x0, w.y0, z], [w.x1, w.y1, z], [back.x1, back.y1, z], [back.x0, back.y0, z]];
          cur.col = new THREE.Color(color);
          tri(get("trim"), [c[0], c[1], c[2]], [[0, 0], [1, 0], [1, 1]]);
          tri(get("trim"), [c[0], c[2], c[3]], [[0, 0], [1, 1], [0, 1]]);
        }
        cur.col = was;
      }
      // Painted windows for the distance, a little out from the wall. The relief draws them close up.
      const out = {...back, x0: back.x0 + w.nx * 0.04, y0: back.y0 + w.ny * 0.04, x1: back.x1 + w.nx * 0.04, y1: back.y1 + w.ny * 0.04};
      for (const t of w.layout[l] || []) {
        if (t.kind !== "window") continue;
        const wide = t.count === 3 ? 12.15 : 8.1, half = Math.min(wide / 2, t.count * 1.7 + (t.shut && t.count === 1 ? 1.7 : 0.4));
        wallQuad(get("mask:" + look.finish + ":" + (t.count === 3 ? "triple" : t.count === 2 ? "paired" : t.shut ? "shuttered" : "single")), out, Math.max(0, t.u - half), Math.min(w.len, t.u + half), z0, z0, z1, z1, (u, z) => [(u - t.u) / wide + 0.5, (z - z0) / (z1 - z0)]);
      }
      for (const t of w.layout[l] || []) if (t.kind === "G") {
        const half = (t.wide || 8.8) / 2, g = groundAlong(p.surface, w, t.u - half, t.u + half) + 0.1, over = doorRoom(w, t.u - half, t.u + half, zBody) - g, trim = over < 6.5 ? 0.3 : 0.6, tall = Math.min(7.3, over - trim - 0.3);
        if (tall < 4) continue;
        cur.col = cur.frame;
        prism(get("trim"), w, t.u - half - 0.5, t.u + half + 0.5, g, g + tall + trim, 0.25, "ftse");
        cur.col = new THREE.Color("#dcdbd5");
        prism(get("trim"), w, t.u - half, t.u + half, g, g + tall, 0.3, "ftse");
        cur.col = new THREE.Color("#b9b8b1"); // the joints between its panels
        for (const k of [1, 2, 3]) prism(get("trim"), w, t.u - half, t.u + half, g + tall * k / 4 - 0.05, g + tall * k / 4 + 0.05, 0.32, "f");
        cur.col = was;
      }
    }
    cur.col = was;
    [cur.cx, cur.cy] = near;
  }
  /** Dark boards over stucco on the upper storey and in the gable of an English Revival house. */
  function halfTimber(p, w, levels, zG, zBody, attic) {
    const tb = get("trim"), {n, slot, inset} = bays(w), from = levels > 1 ? zG : zBody, was = cur.col;
    cur.col = cur.frame;
    if (levels > 1) {
      prism(tb, w, 0, w.len, zG - 0.35, zG + 0.35, 0.1, "ftb");
      // Between the windows, or along their casings where a photograph shows where they stand.
      const studs = w.layout ? [0.3, ...w.layout[1].flatMap(t => [-1, 1].map(s => t.u + s * (t.count * 1.65 + 0.55))), w.len - 0.3].filter(u => u >= 0.3 && u <= w.len - 0.3)
        : Array.from({length: n + 1}, (_, i) => Math.max(0.3, Math.min(w.len - 0.3, inset + slot * i)));
      for (const u of studs) {
        prism(tb, w, u - 0.28, u + 0.28, zG + 0.35, zBody, 0.09, "fse");
      }
    }
    if (w.tops && Math.max(...w.tops.map(t => t[1])) > zBody + 3) {
      prism(tb, w, 0, w.len, zBody - 0.3, zBody + 0.3, 0.1, "ftb");
      for (let u = 1.6; u < w.len - 1; u += 2.7) {
        const top = Math.min(topAt(w.tops, u - 0.25), topAt(w.tops, u + 0.25)) - 0.2, over = attic && u > attic[0] - 0.4 && u < attic[1] + 0.4;
        const z0 = over ? attic[2] : zBody + 0.3;
        if (top > z0 + 0.6) prism(tb, w, u - 0.24, u + 0.24, z0, top, 0.09, "fse");
      }
    }
    cur.col = was;
    return from;
  }

  // The faces of a measured roof (roofs.mjs) with their eaves, a board along each edge, and the walls between faces:
  // the front and cheeks of a dormer, or the storeys of a house over a porch. The form is a record. The cover, the
  // boards and the windows are illustration.
  function measuredRoof(p, L, trimCol) {
    const shape = p.roof.shape, paint = cur.wall, {rings, edge} = eaves(shape, p.cls === "outbuilding" ? 0.5 : OVERHANG);
    const tint = cur.col.clone();
    shape.faces.forEach((f, n) => {
      const s = Math.hypot(f.a, f.b), flat = s < 0.1, b = get(flat ? "flat" : "roof");
      if (flat) cur.col = q.setRGB(...L.flatTint).clone();
      else cur.col = tint;
      // Courses run level across the face, and up its slope.
      const ux = flat ? 1 : f.a / s, uy = flat ? 0 : f.b / s, long = Math.hypot(1, s);
      const at = new Map(rings[n].map(([x, y, z]) => [x + "," + y, z]));
      poly2(b, rings[n].map(r => [r[0], r[1]]), pt => at.get(pt[0] + "," + pt[1]),
        flat ? P => [P[0] / 12, P[1] / 12] : P => [(-P[0] * uy + P[1] * ux) / 10, (P[0] * ux + P[1] * uy) * long / 8]);
      // Courses of another slate, a little over the face (styles.mjs LANDMARKS).
      if (!flat && L.bands && s > 0.4) {
        cur.col = new THREE.Color().setRGB(...L.bands.tint);
        const top = shape.top, low = p.eave;
        for (const [k0, k1] of L.bands.at) {
          const strip = between(rings[n], low + (top - low) * k0, low + (top - low) * k1);
          if (strip.length < 3) continue;
          const zs = new Map(strip.map(([x, y, z]) => [x + "," + y, z + 0.06]));
          poly2(b, strip.map(r => [r[0], r[1]]), pt => zs.get(pt[0] + "," + pt[1]), P => [(-P[0] * uy + P[1] * ux) / 10, (P[0] * ux + P[1] * uy) * long / 8]);
        }
      }
    });
    cur.col = trimCol;
    const fb = get("trim");
    for (const [A, B] of edge) {
      const A2 = [A[0], A[1], A[2] - 0.55], B2 = [B[0], B[1], B[2] - 0.55];
      tri(fb, [A2, B2, B], [[0, 0], [1, 0], [1, 1]]);
      tri(fb, [A2, B, A], [[0, 0], [1, 1], [0, 1]]);
    }
    cur.col = paint;
    for (const w of p.steps) {
      const low = u => topAt(w.lo, u);
      if (p.oldStation) { // plain stucco between its two roofs
        const was = cur.col;
        cur.col = new THREE.Color("#ddd2b4");
        wallOver(w, low, {finish: "stucco"}, w.hi);
        cur.col = was;
        continue;
      }
      if (L.upper) cur.col = new THREE.Color(L.upper.wall);
      wallOver(w, low, L.upper || L, w.hi);
      cur.col = paint;
      const lo = Math.max(...w.lo.map(t => t[1])), n = Math.max(1, Math.round((w.len - 1.6) / 8.1));
      if (w.dormer) smallWindows(w, L.upper || L, w.len * 0.12, w.len * 0.88, w.dormer[0] + 0.2, w.dormer[1], Math.max(1, Math.round(w.len / 5)));
      else for (let l = w.from; l < w.levels; l++) {
        const z = p.floor + (l ? p.ground + (l - 1) * p.storey : 0);
        smallWindows(w, L, 0.8, w.len - 0.8, Math.max(z, lo), Math.min(z + (l ? p.storey : p.ground), ...w.hi.map(t => t[1])), n);
      }
    }
  }

  // A building drawn by hand (library.mjs). Its glass stays when the walker is near, as the relief leaves it alone.
  const pen = {quad(mat, color, c, wide, high, panes) {
    const key = {glass: "mask:stucco:curtain", brick: "plain:brick", stone: "plain:stone", plain: "plain:stucco"}[mat] || mat, b = get(key);
    const [U, V] = panes || (mat === "stone" ? [wide / 9, high / 9] : mat === "flat" ? [wide / 12, high / 12] : [wide / 8, high / 8]);
    (panes ? cur.frame : cur.col).set(color);
    if (panes) cur.col.set("#ffffff");
    [cur.cx, cur.cy] = [1e7, 1e7];
    tri(b, [c[0], c[1], c[2]], [[0, 0], [U, 0], [U, V]]);
    tri(b, [c[0], c[2], c[3]], [[0, 0], [U, V], [0, V]]);
  }};

  for (const p of plans) {
    k++;
    const L = p.look;
    const masonry = isMasonry(L.finish);
    c.set(L.wall);
    t.set(L.trim);
    cur = {wall: c.clone(), col: c.clone(), frame: t.clone(), base: p.base, eaveRel: p.eave - p.base,
      interior: (p.cls === "house" || p.cls === "threedecker" || p.cls === "apartment" ? 0 : 2) + ((p.row * 0.618) % 1) * 0.4,
      cx: p.roof.box.cx, cy: p.roof.box.cy};
    if (p.library !== undefined) {
      drawLibrary(p.library, p.base, p.surface, pen);
      continue;
    }
    const paint = cur.col, trimCol = cur.frame;
    const footing = new THREE.Color(masonry ? "#b9a99a" : L.finish === "block" ? "#a8a39a" : "#9d978d");
    const zG = p.floor + p.ground;
    const shopWalls = new Set(p.shopWalls || []);
    // A tall block: a lighter stone base storey, a belt over it and piers (its shop street walls are
    // drawn as a shop row instead).
    const big = (p.cls === "apartment" || p.cls === "office" || p.cls === "civic" || p.cls === "shop") && p.levels >= 4;
    const wood = L.kind === "wood";
    const accent = new THREE.Color(L.accent);
    const site = [cur.cx, cur.cy];
    if (p.oldStation) {
      drawOldStation(p, pen);
      [cur.cx, cur.cy] = site;
    }
    p.walls.forEach((w, wi) => {
      if (p.oldStation || p.townHall && wi === FRONT) return;
      const feet = (u, z) => [u / 8, (z - p.base) / 8];
      // Each wall comes down to its own ground (fronts.mjs wallRows).
      const shop = shopWalls.has(wi), {foot, rows} = wallRows(p, w);
      // Foundation: below the lowest storey, rough and darker.
      cur.col = footing;
      if (!shop) wallQuad(get("plain:stucco"), w, 0, w.len, p.base, p.base, foot, foot, feet);
      cur.col = paint;
      const top0 = w.z0, top1 = w.z1;
      // The top of the storeys of this wall, clipped to the eaves of a measured roof.
      const levels = w.levels ?? p.levels, zBody = Math.min(zG + (levels - 1) * p.storey, w.low ?? Infinity);
      const B = w.body ? bays(w) : null;
      if (w.body && (B.n > 0 || shop)) {
        const {slot, inset} = B;
        const off = w.run ? w.run[0] : 0;
        const bu = u => (u - inset + off) / slot;
        // A facet of a curved run keeps its painted windows close up too: the relief draws no bays there.
        if (w.facet) [cur.cx, cur.cy] = [1e7, 1e7];
        const mask = "mask:" + L.finish + ":" + L.shape;
        // The storeys up to the floor over the first one, with plain wall in place of each window that the slope outside would cover.
        const covered = rows.flatMap(r => coveredBays(p, w, r.z)), stepped = rows.length > 1 || foot < p.floor - 0.01;
        const firstStorey = (finish, windows) => rows.forEach(({z: z0, h}) => {
          const covered = coveredBays(p, w, z0), z1 = z0 + h;
          for (let i = 0, j; i < B.n; i = j) {
            for (j = i + 1; j < B.n && covered[j] === covered[i]; j++);
            const u0 = i ? inset + slot * i : 0, u1 = j < B.n ? inset + slot * j : w.len;
            if (covered[i]) wallQuad(get("plain:" + finish), w, u0, u1, z0, z0, z1, z1, (u, z) => [u / 8.1, (z - z0) / h]);
            else wallQuad(get(windows), w, u0, u1, z0, z0, z1, z1, (u, z) => [bu(u), (z - z0) / h]);
          }
        });
        let attic = null;
        if (shop) {
          shopRow(p, w, wi, zBody, footing);
          // The gable over a shop, under a measured roof: without it the walker looks in under the roof.
          if (w.tops) {
            cur.col = paint;
            wallOver(w, () => w.low, L);
            if (wood && w.low >= zBody - 0.5) attic = atticWindows(w, L, w.low);
          }
        } else {
          if (w.layout) cur.col = paint;
          else if (big) {
            // A base storey in a lighter stone under a tall block.
            cur.col = q.set("#d6cdbd");
            firstStorey("stucco", "mask:stucco:" + L.shape);
            cur.col = paint;
          } else if (!stepped && Math.abs(p.ground - p.storey) < 1e-6 && !covered.includes(true)) {
            // Even storeys: one quad for the whole body.
            wallQuad(get(mask), w, 0, w.len, p.floor, p.floor, zBody, zBody, (u, z) => [bu(u), (z - p.floor) / p.storey]);
          } else firstStorey(L.finish, mask);
          if (w.layout) {
            if (foot < p.floor - 0.01) wallQuad(get("plain:" + L.finish), w, 0, w.len, foot, foot, p.floor, p.floor, (u, z) => [u / 8.1, (z - p.floor) / 10.5]);
            drawLayout(p, w, L, levels, zG, zBody);
          }
          else if (levels > 1 && (big || stepped || covered.includes(true) || Math.abs(p.ground - p.storey) >= 1e-6))
            wallQuad(get(mask), w, 0, w.len, zG, zG, zBody, zBody, (u, z) => [bu(u), (z - zG) / p.storey]);
          // Above the window storeys: the parapet strip of a flat roof or the gable of a pitched one.
          if (w.tops) {
            const was = cur.col;
            if (L.upper && levels > 1) cur.col = new THREE.Color(L.upper.wall);
            wallOver(w, () => zBody, L.upper && levels > 1 ? L.upper : L);
            cur.col = was;
            attic = wood || p.cls === "house" ? atticWindows(w, L, zBody) : null;
          }
          else if (top0 > zBody + 0.02 || top1 > zBody + 0.02)
            wallQuad(get("plain:" + L.finish), w, 0, w.len, zBody, zBody, top0, top1, (u, z) => [u / 8.1, (z - zG) / p.storey]);
        }
        [cur.cx, cur.cy] = site;
        if (L.timber && !shop && !w.facet) halfTimber(p, w, levels, zG, zBody, attic);
        // Trim that reads from down the street: corner boards on wood, a stone belt over a tall block's
        // base and piers up its face.
        const tb = get("trim");
        if (wood && !w.facet && w.len >= 6) {
          // One board at the start of each wall; its end face shows on the wall before it.
          cur.col = trimCol;
          prism(tb, w, 0, 0.5, p.floor - 0.2, zBody, 0.12, "fs");
        }
        if (big && !shop && !w.facet) {
          cur.col = q.set("#d6cdbd");
          prism(tb, w, -0.2, w.len + 0.2, zG - 0.5, zG + 0.15, 0.6, "ftb");
          if (w.len >= 20) {
            cur.col = q.copy(paint).multiplyScalar(0.86);
            const step = 2 * slot;
            for (let u = inset + step; u < w.len - slot * 0.9; u += step) prism(tb, w, u - 0.6, u + 0.6, zG + 0.15, zBody, 0.3, "fse");
          }
        }
        cur.col = paint;
      } else {
        if (w.tops && L.upper && p.levels > 1 && w.low > zG + 2) { // brick below, another wall above
          wallQuad(get("plain:" + L.finish), w, 0, w.len, foot, foot, zG, zG, (u, z) => [u / 8.1, z / 10.5]);
          cur.col = new THREE.Color(L.upper.wall);
          wallOver(w, () => zG, L.upper);
          cur.col = paint;
        } else if (w.tops) wallOver(w, () => Math.min(foot, w.low), L);
        else wallQuad(get("plain:" + L.finish), w, 0, w.len, foot, foot, top0, top1, (u, z) => [u / 8.1, (z - p.floor) / 10.5]);
        if (wood && w.len >= 6) {
          cur.col = trimCol;
          prism(get("trim"), w, 0, 0.5, p.floor - 0.2, Math.min(top0, top1, w.low ?? zBody), 0.12, "fs");
          cur.col = paint;
        }
      }
    });
    if (p.turret) {
      drawTurret(p.turret, pen);
      [cur.cx, cur.cy] = site;
    }
    if (p.townHall) {
      cur.base -= 4; // the shade at the foot of a wall: the tower stands lower down the slope
      drawTownHall(p.surface, pen);
      cur.base += 4;
      [cur.cx, cur.cy] = site;
    }
    // ---- roofs ----
    const R = p.roof, box = R.box;
    const {ax, ay, cx, cy, L: hl, W: hw} = box;
    const toWorld = (a, s) => [cx + ax * a - ay * s, cy + ay * a + ax * s];
    cur.col = q.setRGB(...L.roofTint);
    if (R.form === "measured") measuredRoof(p, L, trimCol);
    else if (R.form === "gable" || R.form === "hip") {
      // An outline with a corner set in gets the roof of its own shape: a plain rectangle would hang over the corner, open from below.
      const inside = ([x, y]) => Math.min(hl - Math.abs((x - cx) * ax + (y - cy) * ay), hw - Math.abs(-(x - cx) * ay + (y - cy) * ax));
      const rect = box.fill > 0.86 && !p.rings.find(r => r.main).pts.some(pt => inside(pt) > 1);
      const rb = get("roof");
      if (rect || R.form === "hip") {
        // A rectangle with eaves: the roof planes run past the walls and drop below the eave line.
        const o = OVERHANG, ea = R.form === "hip" ? o : 0.8;
        const zAt = s => p.eave + R.rise * (1 - Math.abs(s) / hw);
        const ridge = R.form === "hip" ? Math.max(0, hl - hw) : hl + ea;
        const slopeLen = Math.hypot(hw, R.rise);
        const uvp = (a, s) => [a / 10, ((hw - Math.abs(s)) / hw) * slopeLen / 8];
        for (const side of [1, -1]) {
          const s0 = side * (hw + o), z0 = zAt(hw + o);
          const quad = [[-(hl + ea), s0], [hl + ea, s0], [ridge, 0], [-ridge, 0]];
          const P = quad.map(([a, s]) => [...toWorld(a, s), s === 0 ? p.eave + R.rise : z0]);
          const U = quad.map(([a, s]) => uvp(a, s));
          tri(rb, [P[0], P[1], P[2]], [U[0], U[1], U[2]]);
          tri(rb, [P[0], P[2], P[3]], [U[0], U[2], U[3]]);
          if (R.form === "hip") {
            // Hip ends: a triangle from the two eave corners to the ridge end.
            const e = side * (hl + o);
            const zE = p.eave - R.rise * o / hw;
            const H = [[e, -(hw + o)], [e, hw + o], [side * ridge, 0]];
            const PH = H.map(([a, s], i) => [...toWorld(a, s), i === 2 ? p.eave + R.rise : zE]);
            const UH = H.map(([a, s]) => [s / 10, ((hl + o - Math.abs(a)) / hw) * slopeLen / 8]);
            tri(rb, PH, UH);
          }
        }
        // Fascia and rake boards in the trim colour.
        cur.col = trimCol;
        const fb = get("trim");
        const zE = zAt(hw + o);
        for (const side of [1, -1]) {
          const s0 = side * (hw + o);
          const A = [...toWorld(-(hl + ea), s0), zE], B = [...toWorld(hl + ea, s0), zE];
          const A2 = [A[0], A[1], zE - 0.55], B2 = [B[0], B[1], zE - 0.55];
          tri(fb, [A2, B2, B], [[0, 0], [1, 0], [1, 1]]);
          tri(fb, [A2, B, A], [[0, 0], [1, 1], [0, 1]]);
          if (R.form === "gable")
            for (const end of [1, -1]) {
              const a = end * (hl + ea);
              const E = [...toWorld(a, s0), zE], F = [...toWorld(a, 0), p.eave + R.rise];
              tri(fb, [[E[0], E[1], E[2] - 0.5], [F[0], F[1], F[2] - 0.5], F], [[0, 0], [1, 0], [1, 1]]);
              tri(fb, [[E[0], E[1], E[2] - 0.5], F, E], [[0, 0], [1, 1], [0, 1]]);
            }
        }
        cur.col = paint;
      } else {
        // An irregular outline: two planes over the outline pushed out by the eave overhang (each point
        // where the outline crosses the ridge slides along the ridge), with a fascia or rake board on
        // every roof edge.
        const ring = p.rings.find(r => r.main);
        const side = ([x, y]) => -(x - cx) * ay + (y - cy) * ax;
        const zOf = pt => p.eave + R.rise * (1 - Math.abs(side(pt)) / hw);
        const pts = ring.pts, n = pts.length, o = OVERHANG;
        const out = pts.map((P, i) => {
          const A = pts[(i + n - 1) % n], B = pts[(i + 1) % n];
          const l1 = Math.hypot(P[0] - A[0], P[1] - A[1]) || 1, l2 = Math.hypot(B[0] - P[0], B[1] - P[1]) || 1;
          const n1 = [(P[1] - A[1]) / l1, -(P[0] - A[0]) / l1], n2 = [(B[1] - P[1]) / l2, -(B[0] - P[0]) / l2];
          const k = o / Math.max(0.35, 1 + n1[0] * n2[0] + n1[1] * n2[1]);
          let Q = [P[0] + (n1[0] + n2[0]) * k, P[1] + (n1[1] + n2[1]) * k];
          if (Math.abs(side(P)) < 0.06) {
            // Back onto the ridge line, along the ridge.
            const d = side(Q);
            Q = [Q[0] + ay * d, Q[1] - ax * d];
          }
          return Q;
        });
        for (const sgn of [1, -1]) {
          const half = out.filter((Q, i) => sgn * side(pts[i]) >= -0.06);
          if (half.length < 3) continue;
          poly2(rb, half, pt => zOf(pt), P => [(P[0] - cx) * ax / 10 + (P[1] - cy) * ay / 10, side(P) / 8]);
        }
        cur.col = trimCol;
        const fb = get("trim");
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          if (Math.abs(side(pts[i])) < 0.06 && Math.abs(side(pts[j])) < 0.06) continue;
          if (side(pts[i]) * side(pts[j]) < -0.01) continue;
          const A = [...out[i], zOf(out[i])], B = [...out[j], zOf(out[j])];
          const A2 = [A[0], A[1], A[2] - 0.55], B2 = [B[0], B[1], B[2] - 0.55];
          tri(fb, [A2, B2, B], [[0, 0], [1, 0], [1, 1]]);
          tri(fb, [A2, B, A], [[0, 0], [1, 1], [0, 1]]);
        }
        cur.col = paint;
      }
    } else {
      // Flat roof: a membrane on every outline at the top of the walls.
      const fb = get("flat");
      cur.col = q.setRGB(...L.flatTint);
      for (const r of p.rings) poly2(fb, r.pts, () => p.top - 0.05, P => [P[0] / 12, P[1] / 12]);
      cur.col = paint;
      // Cornice: a projecting band around the main outline for flat-roofed blocks and three-deckers; a
      // deeper one with a frieze under it on shops, offices and tall blocks.
      if (p.cls !== "outbuilding" && p.cls !== "industrial" && p.top - p.floor > 12) {
        const cb = get("trim");
        const ring = p.rings.find(r => r.main);
        const heavy = COMMERCIAL.has(p.cls) || p.cls === "apartment" || p.cls === "civic" || big;
        const deep = heavy ? 1.5 : p.cls === "threedecker" ? 1.3 : 0.85;
        const z0 = p.top - (heavy ? 1.0 : p.cls === "threedecker" ? 1.5 : 1.1), z1 = p.top + 0.35;
        const capCol = masonry ? new THREE.Color("#d8cfbf") : trimCol.clone();
        for (const [wi, w] of p.walls.entries()) {
          if (!w.body && w.len < 2) continue;
          if (w.ring !== p.rings.indexOf(ring) || shopWalls.has(wi)) continue;
          const ext = w.facet ? 0.05 : deep;
          cur.col = capCol;
          prism(cb, w, -ext, w.len + ext, z0, z1, deep, w.facet || !heavy ? "ftb" : "ftbse");
          if (heavy) {
            // Frieze and a moulding under the cap.
            prism(cb, w, -0.3, w.len + 0.3, z0 - 0.35, z0, deep * 0.55, "fb");
            cur.col = q.copy(paint).multiplyScalar(masonry ? 0.8 : 0.92);
            prism(cb, w, 0, w.len, z0 - 1.15, z0 - 0.35, 0.18, "fb");
          }
        }
        cur.col = paint;
      }
    }
  }
  k = plans.length;
  const group = new THREE.Group();
  group.name = "fronts " + name;
  for (const [key, b] of buckets) {
    if (!b.tris) continue;
    while (b.starts.length < plans.length) b.starts.push(b.tris);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(b.pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(b.uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(b.col, 3));
    g.setAttribute("wallBase", new THREE.Float32BufferAttribute(b.wb, 1));
    g.setAttribute("wallInfo", new THREE.Float32BufferAttribute(b.wi, 2));
    if (key.startsWith("mask:")) {
      g.setAttribute("framePaint", new THREE.Float32BufferAttribute(b.fp, 3));
      g.setAttribute("site", new THREE.Float32BufferAttribute(b.site, 2));
    }
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const [kind, finish, shape] = key.split(":");
    const material = kind === "mask" ? mats.masked(finish, shape) : kind === "plain" ? mats.plain(finish) :
      kind === "roof" ? mats.roof : kind === "flat" ? mats.flat : mats.trim;
    const mesh = new THREE.Mesh(g, material);
    mesh.name = "fronts " + key + " " + name;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData = {kind: "structures", source: "MassGIS", starts: b.starts, records,
      illustration: kind === "roof" || kind === "flat" ? "roof form and cover" :
        kind === "trim" ? "eaves, rakes and cornices" : "wall finish, paint and painted windows"};
    group.add(mesh);
  }
  return group;
}

export {doorBay};
