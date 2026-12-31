// The small map on which a person confirms what is in the picture. The way the phone faced is up.
// createMap(canvas, tapped) -> {show({town, x, y, heading, choices, done}), choose(building or null, pin), zoom(by)}
import {houseNumber, labelSpot} from "./place.mjs";

const SCALE = 1.5, MIN = 0.3, MAX = 6; // pixels to a foot

export function createMap(canvas, tapped) {
  let s = null, k = SCALE, cx = 0, cy = 0, turn = 0, chosen = null, pin = null, numbers = [];
  const size = () => [canvas.clientWidth, canvas.clientHeight];
  const foot = () => size()[1] * 0.62; // the phone's own spot is below the middle: what it faces matters more
  const to = (x, y) => {
    const dx = x - cx, dy = y - cy, c = Math.cos(turn), n = Math.sin(turn);
    return [size()[0] / 2 + k * (dx * c - dy * n), foot() - k * (dx * n + dy * c)];
  };
  const from = (sx, sy) => {
    const a = (sx - size()[0] / 2) / k, b = (foot() - sy) / k, c = Math.cos(turn), n = Math.sin(turn);
    return [cx + a * c + b * n, cy - a * n + b * c];
  };

  function draw() {
    if (!s || !canvas.clientWidth) return;
    const [w, h] = size(), dpr = devicePixelRatio || 1, o = canvas.getContext("2d");
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    o.scale(dpr, dpr);
    o.fillStyle = "#e9eeec";
    o.fillRect(0, 0, w, h);
    const reach = Math.hypot(w, h) / k, near = g => {
      for (let i = 0; i < g.length; i += 2) if (Math.abs(g[i] - cx) < reach && Math.abs(g[i + 1] - cy) < reach) return true;
    };
    const path = g => {
      for (let i = 0; i < g.length; i += 2) o[i ? "lineTo" : "moveTo"](...to(g[i], g[i + 1]));
    };
    for (const p of s.town.parks) if (near(p.line)) o.beginPath(), path(p.line), o.fillStyle = "#cfe3c4", o.fill();
    o.lineCap = o.lineJoin = "round";
    o.strokeStyle = "#fff";
    o.lineWidth = Math.max(3, 26 * k);
    const streets = s.town.streets.filter(t => near(t.line));
    for (const t of streets) o.beginPath(), path(t.line), o.stroke();
    const shown = [];
    for (const b of s.town.buildings) {
      if (b.box[0] > cx + reach || b.box[2] < cx - reach || b.box[1] > cy + reach || b.box[3] < cy - reach) continue;
      shown.push(b);
      o.beginPath();
      b.rings.forEach(path);
      o.fillStyle = b === chosen ? "#97402b" : s.done.has(b.row) ? "#7fb0a4" : "#bcc6cc";
      o.fill();
      o.strokeStyle = b === chosen ? "#5f2415" : s.choices.includes(b) ? "#97402b" : "#8a97a0";
      o.lineWidth = b === chosen || s.choices.includes(b) ? 2.5 : 1;
      o.stroke();
    }
    // Each street's name once, along the part of it nearest the middle.
    const named = new Map();
    for (const t of streets) if (t.name) for (let i = 0; i + 3 < t.line.length; i += 2) {
      const a = to(t.line[i], t.line[i + 1]), b = to(t.line[i + 2], t.line[i + 3]), x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2, d = Math.hypot(x - w / 2, y - h / 2);
      if (x > 50 && x < w - 50 && y > 20 && y < h - 20 && d < (named.get(t.name)?.d ?? Infinity)) named.set(t.name, {d, x, y, a: Math.atan2(b[1] - a[1], b[0] - a[0])});
    }
    o.textAlign = "center";
    o.textBaseline = "middle";
    const label = (text, x, y, a = 0, font = "600 13px -apple-system,sans-serif") => {
      o.save();
      o.translate(x, y);
      o.rotate(Math.abs(a) > Math.PI / 2 ? a + Math.PI : a);
      o.font = font;
      o.lineWidth = 4;
      o.strokeStyle = "#fff";
      o.strokeText(text, 0, 0);
      o.fillStyle = "#1f2d45";
      o.fillText(text, 0, 0);
      o.restore();
    };
    for (const [name, p] of named) label(name, p.x, p.y, p.a);
    if (s.here) {
      const [x, y] = to(s.x, s.y);
      if (s.heading !== null) {
        o.beginPath();
        o.moveTo(x, y);
        o.arc(x, y, 90, -Math.PI / 2 - 0.45, -Math.PI / 2 + 0.45);
        o.fillStyle = "#125f6b3d";
        o.fill();
      }
      o.beginPath();
      o.arc(x, y, 8, 0, 7);
      o.fillStyle = "#125f6b";
      o.fill();
      o.strokeStyle = "#fff";
      o.lineWidth = 3;
      o.stroke();
    }
    // Street numbers, the likeliest buildings first. One is left out where it would not fit or would cover another
    // label, the phone's dot, the north arrow or the zoom buttons. Zooming in brings it back.
    const box = (x, y, across, high) => [x - across / 2, y - high / 2, x + across / 2, y + high / 2];
    const taken = [box(26, 28, 52, 56), [w - 64, 0, w, 126]];
    if (s.here) taken.push(box(...to(s.x, s.y), 22, 22));
    o.font = "600 13px -apple-system,sans-serif";
    for (const [name, p] of named) {
      const long = o.measureText(name).width, c = Math.abs(Math.cos(p.a)), n = Math.abs(Math.sin(p.a));
      taken.push(box(p.x, p.y, long * c + 14 * n, long * n + 14 * c));
    }
    numbers = [];
    const rank = b => b === chosen ? -1 : (s.choices.indexOf(b) + 99) % 99;
    for (const b of shown.sort((p, q) => rank(p) - rank(q))) {
      const text = houseNumber(b), likely = b === chosen || s.choices.includes(b);
      if (!text) continue;
      const font = `${likely ? "800 16px" : "600 13px"} -apple-system,sans-serif`;
      o.font = font;
      const mine = (x, y) => box(x, y, o.measureText(text).width + 6, likely ? 20 : 16);
      const free = (x, y) => {
        const m = mine(x, y);
        return m[0] >= 0 && m[2] <= w && !taken.some(t => m[0] < t[2] && m[2] > t[0] && m[1] < t[3] && m[3] > t[1]);
      };
      const spot = labelSpot(b.rings.map(g => g.flatMap((_, i) => i % 2 ? [] : to(g[i], g[i + 1]))), [0, 0, w, h], free);
      if (!spot || spot[2] < (likely ? 5 : 8)) continue;
      taken.push(mine(...spot));
      numbers.push({text, row: b.row, x: spot[0], y: spot[1]});
      label(text, spot[0], spot[1], 0, font);
    }
    if (pin) {
      const [x, y] = to(...pin);
      o.beginPath();
      o.moveTo(x, y);
      o.arc(x, y - 22, 12, Math.PI * 0.8, Math.PI * 2.2);
      o.closePath();
      o.fillStyle = "#97402b";
      o.fill();
      o.strokeStyle = "#fff";
      o.lineWidth = 2;
      o.stroke();
    }
    const north = [-Math.sin(turn), -Math.cos(turn)];
    label("N", 26 + north[0] * 13, 28 + north[1] * 13, 0, "800 15px -apple-system,sans-serif");
    o.beginPath();
    o.moveTo(26 - north[0] * 13, 28 - north[1] * 13);
    o.lineTo(26 + north[0] * 2, 28 + north[1] * 2);
    o.strokeStyle = "#1f2d45";
    o.lineWidth = 2.5;
    o.stroke();
  }

  // One finger or the mouse moves the map, two fingers zoom, and a press that does not move chooses.
  const down = new Map();
  let moved = 0, spread = 0;
  const zoom = by => {
    k = Math.max(MIN, Math.min(MAX, k * by));
    draw();
  };
  canvas.addEventListener("pointerdown", e => {
    canvas.setPointerCapture(e.pointerId);
    if (!down.size) moved = 0;
    down.set(e.pointerId, [e.offsetX, e.offsetY]);
    spread = 0;
  });
  canvas.addEventListener("pointermove", e => {
    const was = down.get(e.pointerId);
    if (!was) return;
    moved += Math.hypot(e.offsetX - was[0], e.offsetY - was[1]);
    if (down.size === 1 && moved > 8) {
      const a = from(...was), b = from(e.offsetX, e.offsetY);
      cx += a[0] - b[0];
      cy += a[1] - b[1];
      draw();
    }
    down.set(e.pointerId, [e.offsetX, e.offsetY]);
    if (down.size === 2) {
      const [p, q] = [...down.values()], d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (spread) zoom(d / spread);
      spread = d;
      moved = 99;
    }
  });
  const up = e => {
    if (down.delete(e.pointerId) && !down.size && e.type === "pointerup" && moved <= 8) tapped(...from(e.offsetX, e.offsetY));
  };
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  addEventListener("resize", draw);

  return {
    show(state) {
      s = state;
      [cx, cy, k, turn, chosen, pin] = [s.x, s.y, SCALE, (s.heading ?? 0) * Math.PI / 180, null, null];
      draw();
    },
    choose(building, at = null) {
      [chosen, pin] = [building, at];
      draw();
    },
    zoom,
    toScreen: to,
    numbers: () => numbers, // for tools/snap.mjs
  };
}
