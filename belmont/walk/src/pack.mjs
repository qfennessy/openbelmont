// The walk's largest files of figures, written smaller: each number as the step from the one before it, which
// compresses to much less on the way to the visitor and gives back the same numbers, exactly. bundle.mjs writes them
// into dist/walk/pack/ and checks every one comes back as it was; the published files in data/ are not changed.

// A line or ring is x, y, x, y...: each point is the step from the last. A single point stays as it is.
function points(g, sign) {
  if (typeof g[0] !== "number") return void g.forEach(part => points(part, sign));
  if (sign < 0) for (let i = g.length - 1; i >= 2; i--) g[i] -= g[i - 2];
  else for (let i = 2; i < g.length; i++) g[i] += g[i - 2];
}
const KINDS = {
  features: (d, sign) => d.features.forEach(f => points(f.g, sign)), // OpenStreetMap and Town layers
  // A file of walk tiles: building outlines and parcel parts.
  tiles: (d, sign) => Object.values(d).forEach(t => (t.b.forEach(b => points(b[5], sign)), t.p.forEach(p => points(p[3], sign)))),
  // The ground: each height is the step from the one west of it.
  terrain: (d, sign) => [...d.values, ...(d.fine?.squares || []).map(s => s[2])].forEach(row => {
    if (sign < 0) for (let i = row.length - 1; i >= 1; i--) row[i] -= row[i - 1];
    else for (let i = 1; i < row.length; i++) row[i] += row[i - 1];
  }),
  // Driveways: an outline and a mouth each.
  drives: (d, sign) => d.rows.forEach(r => points([r[1], r[2]], sign)),
  // Front paths: column by column. The building and the start are steps from the path before, and the end is a step from the start.
  paths: (d, sign) => {
    const turned = a => a[0].map((_, i) => a.map(r => r[i]));
    if (!d.rows.length) return;
    if (sign > 0) d.rows = turned(d.rows);
    const r = d.rows, ends = o => { o[3] += sign * o[1]; o[4] += sign * o[2]; };
    if (sign < 0) r.forEach(ends);
    for (let k = 0; k < 3; k++)
      if (sign < 0) for (let i = r.length - 1; i >= 1; i--) r[i][k] -= r[i - 1][k];
      else for (let i = 1; i < r.length; i++) r[i][k] += r[i - 1][k];
    if (sign > 0) r.forEach(ends);
    else d.rows = turned(r);
  },
};
/** Both change the document they are given, and return it. */
export const pack = (kind, doc) => (KINDS[kind](doc, -1), doc);
export const unpack = (kind, doc) => (KINDS[kind](doc, 1), doc);
/** Where the walk finds the packed copy of a data file. */
export const packed = path => path.replace(/^data\//, "pack/");
