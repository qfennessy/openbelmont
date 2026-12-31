// The guided walks: a few stops each, with a card of plain words and where every fact is from. The words, the
// spots and the sources are in data/walk/walks.json; the spots are camera choices, not records. Nothing moves
// until the visitor presses a button, and they can wander off and carry on.
//
// Interface: createWalks(ctx) -> {frame(dt), wire(), start(key), first(key), open(), close()}
import WALKS from "../../../data/walk/walks.json";

const $ = s => document.querySelector(s);
// Moving or swinging the view from stop to stop makes people dizzy. So the picture fades out, says how far and which
// way the next stop is, and fades in there.
const FADE = 0.5, HELD = 1.1, WAIT = 4; // seconds: the fade each way, how long its words stay, and the longest wait for the buildings
const WAYS = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
// "About 550 feet northwest", from one spot to another, as the crow flies.
export function away(a, b) {
  const d = Math.hypot(b[0] - a[0], b[1] - a[1]), way = WAYS[Math.round(((heading(a, b) + 360) % 360) / 45) % 8];
  if (d < 30) return "";
  return d < 1000 ? `About ${Math.round(d / 50) * 50 || 50} feet ${way}` : `About ${(d / 5280).toFixed(1)} miles ${way}`;
}
const heading = (a, b) => Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI;

export function createWalks(ctx) {
  const mv = () => ctx.get("movement");
  const walk = key => WALKS.walks.find(w => w.key === key);
  let on = null, at = 0, card = null, fade = null;

  const upright = () => innerWidth < 791 && innerHeight > innerWidth;
  // Where to stand at a stop. On a phone held upright the view looks lower, so that what it is about, and the ground
  // before it, sit in the middle of what the card and the search box leave free.
  function view(stop) {
    let lower = 0;
    if (upright()) {
      const top = $("#searchbox").getBoundingClientRect().bottom, end = card.hidden ? innerHeight * 0.7 : card.getBoundingClientRect().top;
      const far = innerHeight / 2 / Math.tan(ctx.camera.fov * Math.PI / 360);
      lower = Math.max(0, Math.min(16, Math.atan((innerHeight / 2 - (top + end) / 2) / far) * 180 / Math.PI));
    }
    return {x: stop.at[0], y: stop.at[1], h: heading(stop.at, stop.look), tilt: (stop.tilt ?? 4) - lower};
  }
  const first = key => walk(key) && view(walk(key).stops[0]);
  function stand(stop) {
    const v = view(stop);
    mv().setView(stop.view === "roof" ? "roof" : "street");
    mv().stand(v.x, v.y, v.h, v.tilt);
  }

  function go(stop) {
    const was = mv().position();
    fade = null;
    $("#info").hidden = true;
    ctx.W.selected = null;
    mv().setWalking(false);
    // The page has only just opened, and its cover still hides the picture.
    if (!$("#cover").hidden) return stand(stop);
    $("#walkFadeTitle").textContent = stop.title;
    $("#walkFadeWay").textContent = away([was.x, was.y], stop.at);
    veil(true);
    fade = {stop, t: 0, there: false};
  }
  const veil = on => $("#walkFade").classList.toggle("on", on);
  // The picture fades out, the move is made unseen, and it fades in once the buildings there are drawn.
  function frame(dt) {
    if (!fade) return;
    fade.t += Math.min(dt, 0.25);
    const {stop} = fade;
    if (!fade.there) {
      if (fade.t < FADE) return;
      stand(stop);
      fade.there = true;
      fade.t = 0;
      return;
    }
    const W = ctx.W, drawn = !W.loading && W.tiles.has(Math.floor(stop.at[0] / 1000) + "_" + Math.floor(stop.at[1] / 1000));
    if (fade.t < HELD || !drawn && fade.t < WAIT) return;
    fade = null;
    veil(false);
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
    // The train button is only in the way on a phone, but for the stop about the trains.
    document.body.classList.toggle("walkTrains", !!stop.trains);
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
    go(on.stops[at]);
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
    on = null;
    if (fade && !fade.there) stand(fade.stop);
    fade = null;
    veil(false);
    card.hidden = true;
    delete document.body.dataset.walk;
    ctx.renderer.domElement.focus({preventScroll: true});
  }

  function wire() {
    card = Object.assign(document.createElement("section"), {id: "walkCard", className: "card", hidden: true});
    card.setAttribute("aria-label", "Guided walk");
    card.innerHTML = `<div class="walkTop"><p><span id="walkName"></span> <span id="walkDot">·</span> <span id="walkCount"></span></p><button id="walkFold" type="button" aria-expanded="true" aria-controls="walkBody">Hide text</button><button id="walkClose" type="button" aria-label="End the walk">×</button></div>` +
      `<div id="walkBody" aria-live="polite"><h2 id="walkTitle"></h2><p id="walkText"></p><button id="walkMap" type="button">See the 1922 map</button><details id="walkMore"><summary>Sources</summary><p id="walkDrawn" class="small"></p><p id="walkSource" class="small"></p></details></div>` +
      `<div class="walkSteps"><button id="walkBack" type="button">Back</button><button id="walkNext" type="button" class="pine">Next</button></div>`;
    // Under the card and the buttons, over the picture.
    const cloth = Object.assign(document.createElement("div"), {id: "walkFade", innerHTML: `<p><b id="walkFadeTitle"></b><span id="walkFadeWay"></span></p>`});
    cloth.setAttribute("aria-hidden", "true");
    document.body.append(cloth, card);
    // On a phone the sources wait for a tap, and the text can be folded away to see more and to use the walk bar.
    const room = matchMedia("(max-width: 790px) and (orientation: portrait)"), fit = () => $("#walkMore").open = !room.matches;
    room.addEventListener("change", fit);
    fit();
    $("#walkFold").addEventListener("click", () => {
      const off = document.body.classList.toggle("walkFolded");
      $("#walkFold").textContent = off ? "Show text" : "Hide text";
      $("#walkFold").setAttribute("aria-expanded", String(!off));
      lift();
    });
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

  return {frame, wire, start, first, close, open: () => on && {key: on.key, stop: at, moving: !!fade}, mode: () => on && show()};
}
