// The guided walks: a few stops each, with a card of plain words and where every fact is from. The words, the
// spots and the sources are in data/walk/walks.json; the spots are camera choices, not records. Nothing moves
// until the visitor presses a button, and they can wander off and carry on.
//
// Interface: createWalks(ctx) -> {frame(dt), wire(), start(key), first(key), open(), close()}
import WALKS from "../../../data/walk/walks.json";

const $ = s => document.querySelector(s);
const GLIDE = 700; // ft along the streets: a longer way is jumped, as nobody wants to watch it
const SPEED = 80, LONGEST = 6; // ft a second, and seconds at most
const heading = (a, b) => Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI;
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// The way along the mapped streets and paths from a to b, as points, or null. Ways join where they share a point.
export function route(paths, a, b, margin = 300) {
  const x0 = Math.min(a[0], b[0]) - margin, x1 = Math.max(a[0], b[0]) + margin, y0 = Math.min(a[1], b[1]) - margin, y1 = Math.max(a[1], b[1]) + margin;
  const nodes = new Map(), segs = [];
  const node = (x, y) => {
    const k = Math.round(x) + "," + Math.round(y);
    if (!nodes.has(k)) nodes.set(k, {p: [x, y], to: [], d: Infinity, from: null});
    return nodes.get(k);
  };
  const join = (m, n) => {
    const d = Math.hypot(m.p[0] - n.p[0], m.p[1] - n.p[1]);
    m.to.push([n, d]);
    n.to.push([m, d]);
  };
  for (const [, c] of paths)
    for (let k = 2; k < c.length; k += 2) {
      const p = [c[k - 2] / 10, c[k - 1] / 10], q = [c[k] / 10, c[k + 1] / 10];
      if (Math.max(p[0], q[0]) < x0 || Math.min(p[0], q[0]) > x1 || Math.max(p[1], q[1]) < y0 || Math.min(p[1], q[1]) > y1) continue;
      const ends = [node(...p), node(...q)];
      join(...ends);
      segs.push(ends);
    }
  // Each end of the way steps onto the nearest street.
  const onto = at => {
    let best = null;
    for (const [m, n] of segs) {
      const dx = n.p[0] - m.p[0], dy = n.p[1] - m.p[1], t = Math.max(0, Math.min(1, ((at[0] - m.p[0]) * dx + (at[1] - m.p[1]) * dy) / (dx * dx + dy * dy || 1)));
      const p = [m.p[0] + t * dx, m.p[1] + t * dy], d = Math.hypot(p[0] - at[0], p[1] - at[1]);
      if (!best || d < best.d) best = {d, p, m, n};
    }
    return best;
  };
  const s = onto(a), e = onto(b);
  if (!s || !e) return null;
  const start = {p: s.p, to: [], d: 0, from: null}, end = {p: e.p, to: [], d: Infinity, from: null};
  join(start, s.m);
  join(start, s.n);
  join(end, e.m);
  join(end, e.n);
  if (s.m === e.m && s.n === e.n) join(start, end);
  const open = [start];
  while (open.length) {
    let k = 0;
    for (let i = 1; i < open.length; i++) if (open[i].d < open[k].d) k = i;
    const m = open.splice(k, 1)[0];
    if (m === end) break;
    for (const [n, d] of m.to)
      if (m.d + d < n.d) {
        n.d = m.d + d;
        n.from = m;
        open.push(n);
      }
  }
  if (!end.from) return null;
  const out = [];
  for (let n = end; n; n = n.from) out.unshift(n.p);
  return [a, ...out, b];
}

export function createWalks(ctx) {
  const mv = () => ctx.get("movement");
  const walk = key => WALKS.walks.find(w => w.key === key);
  let on = null, at = 0, card = null, glide = null;

  // Where to stand at a stop. A phone held upright looks a little lower, so the subject clears the card.
  function view(stop) {
    const tall = innerWidth < 791 && innerHeight > innerWidth;
    return {x: stop.at[0], y: stop.at[1], h: heading(stop.at, stop.look), tilt: (stop.tilt ?? 4) - (tall ? 11 : 0)};
  }
  const first = key => walk(key) && view(walk(key).stops[0]);

  function go(stop, along) {
    const v = view(stop), m = mv();
    glide = null;
    $("#info").hidden = true;
    ctx.W.selected = null;
    m.setWalking(false);
    const was = m.position();
    const roof = stop.view === "roof";
    if (along && !roof && m.view() === "street" && !reduced() && ctx.data.streets) {
      const way = route(ctx.data.streets.paths, [was.x, was.y], stop.at);
      const legs = way && way.slice(1).map((p, k) => Math.hypot(p[0] - way[k][0], p[1] - way[k][1]));
      const len = legs ? legs.reduce((a, b) => a + b, 0) : Infinity;
      if (len > 1 && len <= GLIDE && clear(way)) {
        glide = {way, legs, len, v, t: 0, time: Math.min(LONGEST, Math.max(1, len / SPEED)), yaw: was.yaw * 180 / Math.PI, mine: null};
        return;
      }
    }
    m.setView(roof ? "roof" : "street");
    m.stand(v.x, v.y, v.h, v.tilt);
  }
  // No step of the way may pass through a building.
  function clear(way) {
    for (let k = 1; k < way.length; k++) {
      const [a, b] = [way[k - 1], way[k]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 6);
      for (let i = 1; i <= n; i++) if (mv().inside(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n)) return false;
    }
    return true;
  }
  function frame(dt) {
    if (!glide) return;
    const m = mv(), p = m.position();
    // Any move or look of the visitor's own ends the glide where it is.
    if (glide.mine && (Math.hypot(p.x - glide.mine[0], p.y - glide.mine[1]) > 1.5 || Math.abs(p.yaw - glide.mine[2]) > 0.02 || m.walking())) return void (glide = null);
    glide.t = Math.min(1, glide.t + dt / glide.time);
    const {way, legs, len, v, t} = glide, ease = t * t * (3 - 2 * t);
    let s = ease * len, k = 0;
    while (k < legs.length - 1 && s > legs[k]) s -= legs[k++];
    const f = legs[k] ? Math.min(1, s / legs[k]) : 1, x = way[k][0] + (way[k + 1][0] - way[k][0]) * f, y = way[k][1] + (way[k + 1][1] - way[k][1]) * f;
    // Face the way of travel, turning to the subject over the last stretch.
    const to = len - ease * len < 60 || t > 0.75 ? v.h : heading(way[k], way[k + 1]);
    glide.yaw += ((to - glide.yaw + 540) % 360 - 180) * Math.min(1, dt * 4);
    if (t >= 1) {
      glide = null;
      return void m.stand(v.x, v.y, v.h, v.tilt);
    }
    m.stand(x, y, glide.yaw, v.tilt);
    const q = m.position();
    glide.mine = [q.x, q.y, q.yaw];
  }

  // The train button stands above the card on a phone (walk.css). Set as the words change too: the observer
  // waits for a frame, and on a busy computer the button would lie on the card until then.
  const lift = () => document.body.style.setProperty("--walk-h", card.offsetHeight + "px");
  function show() {
    const stop = on.stops[at], last = at === on.stops.length - 1;
    $("#walkName").textContent = on.title;
    $("#walkCount").textContent = `Stop ${at + 1} of ${on.stops.length}`;
    $("#walkTitle").textContent = stop.title;
    $("#walkText").textContent = stop.text;
    $("#walkDrawn").hidden = !stop.drawn || ctx.state.mode === "geometry";
    $("#walkDrawn").innerHTML = stop.drawn ? `<b>Drawn:</b> ${stop.drawn}.` : "";
    $("#walkSource").replaceChildren("Source: ", ...stop.sources.flatMap((s, k) => {
      const a = Object.assign(document.createElement("a"), {href: s.url, target: "_blank", rel: "noopener", textContent: s.name});
      return k ? [" · ", a] : [a];
    }));
    $("#walkMap").hidden = !stop.map1922;
    $("#walkBack").disabled = !at;
    $("#walkNext").textContent = last ? "Finish" : "Next";
    $("#walkBody").scrollTop = 0;
    lift();
  }
  function step(d) {
    if (!on) return;
    if (at + d >= on.stops.length) return close();
    if (at + d < 0) return;
    at += d;
    show();
    // Back, at the first stop, turns itself off: keep the keyboard on the card.
    if (document.activeElement === document.body) $("#walkNext").focus({preventScroll: true});
    go(on.stops[at], true);
  }
  function start(key) {
    const w = walk(key);
    if (!w) return;
    on = w;
    at = 0;
    for (const id of ["#views", "#display"]) $(id).open = false;
    card.hidden = false;
    document.body.dataset.walk = key;
    show();
    go(w.stops[0]);
    $("#walkNext").focus({preventScroll: true});
  }
  function close() {
    on = glide = null;
    card.hidden = true;
    delete document.body.dataset.walk;
    ctx.renderer.domElement.focus({preventScroll: true});
  }

  function wire() {
    card = Object.assign(document.createElement("section"), {id: "walkCard", className: "card", hidden: true});
    card.setAttribute("aria-label", "Guided walk");
    card.innerHTML = `<div class="walkTop"><p><span id="walkName"></span> · <span id="walkCount"></span></p><button id="walkClose" type="button" aria-label="End the walk">×</button></div>` +
      `<div id="walkBody" aria-live="polite"><h2 id="walkTitle"></h2><p id="walkText"></p><button id="walkMap" type="button">See the 1922 map</button><p id="walkDrawn" class="small"></p><p id="walkSource" class="small"></p></div>` +
      `<div class="walkSteps"><button id="walkBack" type="button">Back</button><button id="walkNext" type="button" class="pine">Next</button></div>`;
    document.body.append(card);
    new ResizeObserver(lift).observe(card);
    $("#walkClose").addEventListener("click", close);
    $("#walkBack").addEventListener("click", () => step(-1));
    $("#walkNext").addEventListener("click", () => step(1));
    $("#walkMap").addEventListener("click", () => {
      $("#openMap").click();
      if ($("#cityOld").getAttribute("aria-pressed") !== "true") $("#cityOld").click();
    });
    card.addEventListener("keydown", e => {
      if (e.code !== "Escape") return;
      e.stopPropagation();
      close();
    });
    // The walks, in the Places menu above the places.
    const list = Object.assign(document.createElement("div"), {id: "walkList"});
    list.innerHTML = `<h2>Guided walks</h2>`;
    for (const w of WALKS.walks) {
      const b = Object.assign(document.createElement("button"), {type: "button", textContent: w.title});
      b.dataset.walk = w.key;
      b.addEventListener("click", () => start(w.key));
      list.append(b);
    }
    $("#placeList").before(list);
  }

  return {frame, wire, start, first, close, open: () => on && {key: on.key, stop: at, gliding: !!glide}, mode: () => on && show()};
}
