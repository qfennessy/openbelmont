// Browser check: node tools/check.mjs [place ...] [--size 390x844] [--mode geometry] [--out shots]
// Checks the landing page: it must not load the walk's code or data, scroll sideways or break old walk links.
// Checks that nothing scrolls sideways or lies off the screen at 320 wide.
// Checks the place pages and the files for search engines and agents.
// Checks that the walk asks again for a lost file, and says so when it stays lost.
// Then opens each place in the walk, waits for the scene to settle, taps a building, saves a screenshot and
// fails on a page error, a missing file, or a request to another site.
// The place `walks` checks the three guided walks, stop by stop, and `walks:waverley-square` only that one.
// The place `screens` checks the first screen with a mouse and by touch, at six sizes of its own, and then a phone held
// sideways: no title, close button, street name or control lies under another. `screens-390x844` checks one size only,
// and `screens-sideways` the last part. The place `keyboard` uses the walk without a mouse. The place `walk` presses
// Walk at every place in the list and at every stop of the guided walks.
// The place `bridges` walks over and under both bridges over Route 2, in both directions.
// The place `drone` flies over Belmont Center, under the railway bridge on Concord Avenue and over Route 2, and makes random flights
// that may go through nothing. The place `jetpack` also lands on roofs, Town Hall's among them, and finds no footing on Clay Pit Pond.
// `drone-390x844` and `jetpack-390x844` do that at the size of a phone, whatever --size says.
// Needs `npm ci --prefix tools` and Google Chrome (or CHROME=/path/to/chrome). Software rendering takes
// about 20 seconds a place. GPU=metal uses the graphics card of a Mac, which is far quicker.
import {mkdir, readFile} from "node:fs/promises";
import {join} from "node:path";
import {chromium} from "playwright-core";
import {flights} from "./flights.mjs";
import {serve} from "./serve.mjs";
import {writeAt} from "../belmont/walk/src/geo.mjs";

const args = process.argv.slice(2), options = {size: "1280x720", mode: "illustrated", out: "shots"}, places = [];
const SLOW = Number(process.env.SLOW) || 1; // SLOW=4 waits four times as long, for a busy or a slow computer
for (let i = 0; i < args.length; i++) args[i].startsWith("--") ? (options[args[i].slice(2)] = args[++i]) : places.push(args[i]);
if (!places.length) places.push("belmont-center", "cushing-square");
const [width, height] = options.size.split("x").map(Number);

const FAR = [790, -5000]; // near Cushing Square, across town from Belmont Center
const {server, origin} = await serve();
const browser = await chromium.launch({...(process.env.CHROME ? {executablePath: process.env.CHROME} : {channel: "chrome"}),
  args: [...(process.env.GPU ? ["--use-angle=" + process.env.GPU] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]), "--ignore-gpu-blocklist"]});
await mkdir(options.out, {recursive: true});
let failed = 0;
// What the walk is busy with, for a wait that ran out: a slow machine gives few long frames, and something that never ends gives many short ones.
const busy = page => Promise.race([page.evaluate(() => {
  const W = window.belmontWalk, m = W?.modules, last = W?.frameTimes?.slice(-10) || [];
  if (!W?.ready) return "the walk is not ready";
  const waits = {"the cover": !document.querySelector("#cover").hidden, "the whole walk": !W.ctx.data.whole, tiles: W.loading > 0, ground: !m.ground.settled(), trees: !m.green.settled(), "the buildings": !W.stats().settled};
  return `${W.frameTimes.length} frames so far, the last of ${Math.round(last.reduce((a, b) => a + b, 0) / (last.length || 1))} ms; still to come: ${Object.keys(waits).filter(k => waits[k]).join(", ") || "nothing"}`;
}).catch(e => e.message.split("\n")[0]), new Promise(done => setTimeout(done, 20000, "the page does not answer"))]);
async function open(touch = width < 600, size = {width, height}) {
  const page = await browser.newPage({viewport: size, hasTouch: touch}), problems = [];
  page.setDefaultTimeout(30000 * SLOW);
  // Each problem is printed as it comes, so a job that GitHub stops at its limit still says what was wrong.
  const from = Date.now(), add = problems.push.bind(problems), wait = page.waitForFunction.bind(page);
  problems.push = (...all) => (all.forEach(p => console.log(`  after ${Math.round((Date.now() - from) / 1000)} s: ${p}`)), add(...all));
  page.waitForFunction = (...all) => wait(...all).catch(async e => {
    if (/Timeout/.test(e.message)) e.message = e.message.split("\n")[0] + ` (${await busy(page)})`;
    throw e;
  });
  page.on("pageerror", e => problems.push("page error: " + e.message));
  page.on("response", r => r.status() > 399 && problems.push(r.status() + " " + r.url()));
  page.on("request", r => !r.url().startsWith(origin) && !/^(data|blob):/.test(r.url()) && problems.push("outside request: " + r.url()));
  return {page, problems};
}
// For the checks of buttons, panels and cards. A machine without a graphics card needs seconds to draw the town once, and each press waits for a few
// frames. So once the first view is there, the city itself is drawn only for a picture. All the rest of the walk runs as it always does.
const sparing = page => page.addInitScript(() => {
  let draw = true, asked = 0;
  window.drawCity = () => new Promise(done => { asked = 2; requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))); });
  const frame = () => {
    draw = asked-- > 0 || !window.belmontWalk?.ready || !document.querySelector("#cover").hidden;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  const gl = WebGL2RenderingContext.prototype, {viewport} = gl;
  // The picture from which the drone reads the heights of the roofs (air.mjs) is always drawn. It is 512 wide and high, or 1024 for the jet pack.
  let roofs = false;
  gl.viewport = function (x, y, w, h) { roofs = w === h && (w === 512 || w === 1024); viewport.call(this, x, y, w, h); };
  for (const name of ["clear", "drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced"]) {
    const was = gl[name];
    gl[name] = function (...all) { if (draw || roofs) was.apply(this, all); };
  }
});
// A line of the Menu, by its id or the panel it opens.
async function menu(page, line) {
  await page.evaluate(() => document.querySelector(".panel:not([hidden]) [data-close]")?.click());
  await page.locator("#menuButton").click();
  await page.locator(`#menuList [data-panel="${line}"], #menuList #${line}`).click();
}
const shut = page => page.evaluate(() => document.querySelector(".panel:not([hidden]) [data-close]")?.click());
const settled = page => page.waitForFunction(() => window.belmontWalk?.ready && belmontWalk.stats().settled && document.querySelector("#cover").hidden, null, {timeout: 90000 * SLOW, polling: 300});
// What went wrong, and at which line of this file.
const said = e => e.message.split("\n").slice(0, 3).join(" ") + (/check\.mjs:\d+/.exec(e.stack || "") ? ` (${/check\.mjs:\d+/.exec(e.stack)[0]})` : "");
// An old map is loaded only when asked for, and its property lines lie under today's at one crossing.
const OLD = {1898: "12,13,14,15,16,17,23", 1905: "1,2,3,4,5,6,7", 1910: "1,2,3,4,5,6,7,8,9,10", 1915: "2,3,4,5,6,7,8,9,10,11,12,13", 1922: "2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25", 1931: "1 to 67"};
const CORNER = [[4857,-5724],[4861,-5674],[4866,-5725],[4873,-5725],[4881,-5676],[4890,-5677],[4894,-5727],[4902,-5728],[4909,-5765],[4909,-5757],[4910,-5679],[4911,-5740],[4917,-5679],[4925,-5680],[4933,-5681],[4943,-5681],[4948,-5779],[4949,-5770],[4950,-5754],[4951,-5744],[4953,-5682],[4959,-5731],[4963,-5683],[4969,-5732],[4975,-5684],[4980,-5733],[4988,-5734],[4990,-5686],[4998,-5686],[5005,-5687]];
// The middles of old streets round School Street, where the atlas of 1898 is painted pink.
const PINK = [[2159,-781],[2203,-680],[2247,-579],[2292,-479],[2336,-378],[2393,-1260],[2398,-1150],[2403,-1040],[2379,-900],[2425,-800],[2471,-700],[2516,-599],[2560,-499],[2605,-398],[2668,-924],[2712,-823],[2756,-722],[2800,-621],[2845,-521],[1914,-613],[1954,-511],[1994,-408],[2854,-1268],[2786,-1181],[2700,-1114],[2604,-1059],[2506,-1010],[2214,-856],[2117,-804],[2019,-753],[2684,-315],[2787,-355],[2760,-317],[2044,-1115],[2146,-1154],[2249,-1193],[2353,-1229]];
// The middles of houses there from before 1905 that still stand: painted on the maps of 1905, 1910 and 1915.
const HOUSES = [[1983,-618],[1825,-626],[1955,-668],[2721,-1304],[2463,-1187],[2653,-1274],[2796,-1306],[2610,-1142],[2542,-1113],[2595,-1248],[2339,-1161],[2341,-1095],[2339,-1002],[2677,-1176],[2473,-1073],[2768,-533],[2169,-599],[2645,-479],[2825,-712],[2923,-480],[2447,-600],[2679,-733],[2302,-316],[2528,-725],[2143,-658],[2448,-894],[2395,-425],[2238,-458],[2658,-791],[2861,-648],[2538,-398],[2254,-195],[2742,-910],[2502,-473],[2092,-310],[2885,-580],[2204,-532],[2176,-920],[2564,-659],[2900,-531],[2779,-838],[2339,-558],[2366,-486],[2057,-669],[2626,-861],[2028,-529],[2431,-350],[2241,-789],[2418,-653],[2746,-597],[2121,-894],[2517,-942],[2323,-605],[2117,-260],[2799,-773],[2337,-842],[2496,-802],[2267,-390]];
const PART = ["1905", "1910", "1915"]; // maps of parts of town
async function oldMap(page, problems) {
  const asked = [];
  const note = r => r.url().includes("/data/oldmap/") && asked.push(r.url());
  page.on("request", note);
  await page.locator("#map").click();
  if (asked.length || await page.locator("#citySplit").isVisible()) problems.push("an old map loaded before it was asked for");
  for (const year in OLD) {
    await page.locator("#cityOld").selectOption(year);
    await page.waitForFunction(() => belmontWalk.modules.ui.cityMap().old().sheets.length, null, {timeout: 15000 * SLOW}).catch(() => problems.push(`the map of ${year} did not load`));
    await page.waitForTimeout(1500);
    const has = await page.evaluate(() => {
      const old = belmontWalk.modules.ui.cityMap().old();
      return {sheets: old.sheets.map(s => s.sheet).join(), cushing: old.covers(1550, -4700), center: old.covers(560, 960)};
    });
    if (has.sheets !== OLD[year] || has.cushing === (year === "1905" || year === "1910") || !has.center) problems.push(`the map of ${year} does not have its sheets: ` + JSON.stringify(has));
    await page.screenshot({path: join(options.out, `map${year}-${options.size}-${options.mode}.jpg`), type: "jpeg", quality: 80});
    if (!await page.locator("#cityOldKey").isVisible()) problems.push(`the map of ${year} does not say what it is`);
    // Ink under today's lines, against ink 15 ft off them: a sheet in the wrong place scores no better on than off.
    const painted = PART.includes(year), streets = year === "1898" || painted, ink = () => page.evaluate(({points, streets, painted}) => {
      const old = belmontWalk.modules.ui.cityMap().old(), c = document.createElement("canvas"), o = c.getContext("2d", {willReadFrequently: true});
      const [cx, cy] = streets ? [2390, -790] : [4930, -5720], k = streets ? 0.5 : 2, w = streets ? 640 : 320, h = streets ? 640 : 320;
      c.width = w;
      c.height = h;
      old.paint(o, {cx, cy, k, w, h, dpr: 1});
      const data = o.getImageData(0, 0, w, h).data;
      const pink = (x, y) => {
        const red = []; // of the paper, not of ink or a yellow house
        for (let dx = -4; dx <= 4; dx++) for (let dy = -4; dy <= 4; dy++) {
          const i = 4 * (Math.round(w / 2 + (x - cx) * k + dx) + w * Math.round(h / 2 - (y - cy) * k + dy));
          if (data[i + 3] > 200 && data[i + 1] > 190 && data[i + 1] - data[i + 2] < 50) red.push(data[i] - data[i + 1]);
        }
        return red.sort((a, b) => a - b)[red.length >> 1] > 11 ? 1 : 0;
      };
      const dark = (x, y) => {
        if (painted) { // yellow, for wood
          const yellow = [];
          for (let dx = -4; dx <= 4; dx++) for (let dy = -4; dy <= 4; dy++) {
            const i = 4 * (Math.round(w / 2 + (x - cx) * k + dx) + w * Math.round(h / 2 - (y - cy) * k + dy));
            yellow.push(data[i] - data[i + 2]);
          }
          return yellow.sort((a, b) => a - b)[40] > 40 ? 1 : 0;
        }
        if (streets) return pink(x, y);
        for (let dx = -4; dx <= 4; dx++) for (let dy = -4; dy <= 4; dy++) {
          const i = 4 * (Math.round(w / 2 + (x - cx) * k + dx) + w * Math.round(h / 2 - (y - cy) * k + dy));
          if (data[i + 3] > 200 && data[i] + data[i + 1] + data[i + 2] < 400) return 1;
        }
        return 0;
      };
      const share = (dx, dy) => points.reduce((n, [x, y]) => n + dark(x + dx, y + dy), 0) / points.length;
      const far = streets ? 45 : 15;
      return {on: share(0, 0), off: Math.max(share(far, far), share(-far, -far), share(far, -far), share(-far, far)), covered: old.covers(cx, cy)};
    }, {points: painted ? HOUSES : streets ? PINK : CORNER, streets, painted});
    await ink();
    await page.waitForTimeout(1500);
    const got = await ink();
    if (!got.covered || got.on < (painted ? 0.5 : 0.7) || got.on - got.off < 0.3) problems.push(`the map of ${year} is not lined up with today: ` + JSON.stringify(got));
  }
  await page.locator("#cityOld").selectOption("");
  if (await page.locator("#citySplit").isVisible()) problems.push("the old map did not close");
  await page.locator("#cityClose").click();
  page.off("request", note);
}
// The narrowest phones: nothing scrolls sideways at 320 wide, and nothing to press lies off the screen.
async function narrow(page, problems, what) {
  const size = page.viewportSize();
  await page.setViewportSize({width: 320, height: 640});
  await page.waitForTimeout(300);
  const wide = await page.evaluate(() => {
    const out = [...document.querySelectorAll("a, button, input, select, summary")].filter(e => {
      const r = e.getBoundingClientRect();
      return e.checkVisibility({visibilityProperty: true}) && !e.closest(".scroll, .skip") && r.width && (r.right > innerWidth + 0.5 || r.left < -0.5);
    }).map(e => e.id || e.textContent.trim());
    return document.documentElement.scrollWidth > innerWidth ? "scrolls sideways" : out.length ? "off the screen: " + out.join(", ") : "";
  });
  if (wide) problems.push(`${what} at 320 wide ${wide}`);
  await page.setViewportSize(size);
}
// Every control a screen reader meets has a name, by Chrome's own accessibility tree.
async function named(page, problems, what) {
  const cdp = await page.context().newCDPSession(page);
  const {nodes} = await cdp.send("Accessibility.getFullAXTree");
  const bare = nodes.filter(n => !n.ignored && /^(button|link|textbox|searchbox|checkbox|combobox|slider|switch|menuitem|option|application|dialog|DisclosureTriangle)$/.test(n.role?.value) && !String(n.name?.value || "").trim());
  for (const n of bare) {
    const {node} = await cdp.send("DOM.describeNode", {backendNodeId: n.backendDOMNodeId});
    problems.push(`${what}: a ${n.role.value} has no name: <${node.localName} ${(node.attributes || []).join(" ").slice(0, 80)}>`);
  }
  await cdp.detach();
}

// By keyboard: cards and dialogs give the focus back, the walk says where you are, and letter keys can be turned off.
async function keyboardChecks(page, problems, visit) {
  await visit("#belmont-center");
  const focused = () => page.evaluate(() => document.activeElement.id || document.activeElement.tagName);
  const press = async (selector, key = "Enter") => {
    await page.locator(selector).focus();
    await page.keyboard.press(key);
    await page.waitForTimeout(200);
  };
  const back = async (what, want) => {
    const got = await focused();
    if (got !== want) problems.push(`after ${what}, the keyboard is on ${got}, not ${want}`);
  };
  // The first Tab lands on the view, which shows it: a line all round, with nothing over it.
  await page.keyboard.press("Tab");
  const ring = await page.evaluate(() => { const s = getComputedStyle(document.body, "::after"); return [document.activeElement.id, s.content, s.borderTopWidth, s.position].join(); });
  if (ring !== 'scene,"",4px,fixed') problems.push("the first Tab shows no focus on the view: " + ring);
  await page.evaluate(() => drawCity());
  await page.screenshot({path: join(options.out, "keyboard-first.jpg"), type: "jpeg", quality: 80});
  const scene = await page.evaluate(() => belmontWalk.ctx.renderer.domElement.id || "CANVAS"), view = scene === "CANVAS" ? "canvas:not(#overview)" : "#" + scene;
  await press("#map");
  await named(page, problems, "the city map");
  await page.keyboard.press("Escape");
  await back("the city map", "map");
  for (const id of ["reportOpen"]) {
    await press("#menuButton");
    await named(page, problems, "the Menu");
    await press("#" + id);
    await named(page, problems, id);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    await back(id, "menuButton");
  }
  for (const id of ["where", "settings", "weather", "trains", "share", "real"]) {
    await press(id === "where" ? "#whereButton" : "#menuButton");
    if (id !== "where") await press(`#menuList [data-panel=${id}]`);
    await named(page, problems, id);
    await page.keyboard.press("Escape");
  }
  // Enter on the view reads the building ahead. Its card takes the keyboard, and closing it gives it back.
  await press(view);
  await back("Enter on the view", "info");
  await named(page, problems, "a building's card");
  // A key counts only when a frame is drawn while it is down, and a machine without a graphics card may draw one a second.
  const frames = n => page.evaluate(n => new Promise(done => { const next = () => (n-- ? requestAnimationFrame(next) : done()); next(); }), n);
  const spot = () => page.evaluate(() => JSON.stringify(belmontWalk.modules.movement.position())), stood = await spot(), down = () => page.evaluate(() => document.querySelector("#info .cardBody")?.scrollTop);
  await page.keyboard.down("ArrowDown");
  await frames(5);
  await page.keyboard.up("ArrowDown");
  await frames(2);
  if (!await page.locator("#info").isVisible() || await spot() !== stood) problems.push("an arrow key in the card walked or closed it");
  else if (!(await down() > 0)) problems.push("an arrow key does not scroll the card");
  await page.keyboard.press("Home");
  if (await down()) problems.push("Home does not go to the top of the card");
  await press("#info .close");
  await back("closing the card", scene);
  await press("#whereButton");
  await page.locator("#search").fill("Town Hall");
  await page.waitForFunction(() => document.querySelector("#search").getAttribute("aria-activedescendant") && /result/.test(document.querySelector("#announce").textContent), null, {timeout: 15000 * SLOW}).catch(() => problems.push("the answers are not told to a screen reader"));
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.evaluate(() => belmontWalk.modules.movement.goPlace(-2544.4, -2738.5, 0));
  await page.waitForFunction(() => /Waverley Square/.test(document.querySelector("#announce").textContent), null, {timeout: 30000 * SLOW}).catch(() => problems.push("a move to Waverley Square is not announced"));
  // Letter keys off: M opens no map and W walks nowhere.
  await page.evaluate(() => document.querySelector("#letters").click());
  await page.locator(view).focus();
  const at = () => page.evaluate(() => JSON.stringify(belmontWalk.modules.movement.position())), from = await at();
  await page.keyboard.press("m");
  await page.keyboard.down("w");
  await frames(5);
  await page.keyboard.up("w");
  if (await page.locator("#cityMap").isVisible() || await at() !== from) problems.push("letter keys still act when turned off");
  await page.evaluate(() => document.querySelector("#letters").click());
  await page.keyboard.down("w");
  await page.waitForFunction(from => JSON.stringify(belmontWalk.modules.movement.position()) !== from, from, {timeout: 15000 * SLOW}).catch(() => problems.push("W does not walk"));
  await page.keyboard.up("w");
  // The extra walking buttons, and the end of a street: its note goes with a jump.
  await page.evaluate(() => document.querySelector("#extrasSwitch").click());
  const over = await overlaps(page);
  if (over.length || !await page.locator("#extras").isVisible()) problems.push("the extra walking buttons: " + (over.join(", ") || "not there"));
  await page.evaluate(() => document.querySelector("#extrasSwitch").click());
  await page.evaluate(() => { belmontWalk.ctx.emit("notice", "End of this street. Press Turn around."); });
  await page.evaluate(() => belmontWalk.modules.movement.goPlace(590, -4878, 0));
  await page.waitForTimeout(300);
  if (await page.locator("#notice").isVisible() && /End of this street/.test(await page.locator("#notice").innerText())) problems.push("End of this street stays after a jump");
  // The years close with Escape too, and give the keyboard back.
  await press("#menuButton");
  await press("#past");
  await back("Go back in time", "yearRange");
  await named(page, problems, "the years");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  await back("the years", "menuButton");
  // Page Down and minus look more steeply down and go further off when the view is from above.
  await page.evaluate(() => belmontWalk.modules.movement.setView("roof"));
  await page.locator("#scene").focus();
  await frames(5);
  for (const [key, what] of [["PageDown", "looks down"], ["-", "goes further off"]]) {
    const was = await page.evaluate(() => belmontWalk.camera.position.y);
    await page.keyboard.down(key);
    await page.waitForFunction(z => belmontWalk.camera.position.y > z + 10, was, {timeout: 15000 * SLOW}).catch(() => problems.push(`from above, ${key} no longer ${what}`));
    await page.keyboard.up(key);
  }
}
async function report(name, page, problems) {
  failed += problems.length;
  console.log(problems.length ? "FAIL" : "ok  ", name, [...new Set(problems)].join("; "));
  await page.close();
}

{
  const {page, problems} = await open(), asked = [];
  page.on("request", r => asked.push(new URL(r.url()).pathname));
  await page.goto(origin + "/");
  for (const img of await page.locator("img").all()) await img.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth), null, {timeout: 10000 * SLOW}).catch(() => problems.push("a picture did not load"));
  if (asked.some(p => p.startsWith("/walk/"))) problems.push("the landing page loaded part of the walk");
  if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) problems.push("the landing page scrolls sideways");
  // The four words of "What is real?", each with a list, and no count left unfilled.
  const real = await page.locator("#real ~ .split h3").allInnerTexts();
  if (real.join() !== "Recorded,Estimated,Drawn,Missing" || /\{|undefined|NaN/.test(await page.locator("#real ~ .split").innerText())) problems.push("the landing page's lists of what is real are wrong");
  await page.evaluate(() => scrollTo({top: 0, behavior: "instant"}));
  await page.screenshot({path: join(options.out, `landing-${options.size}.jpg`), type: "jpeg", quality: 80, fullPage: true});
  await narrow(page, problems, "the landing page");
  await named(page, problems, "the landing page");
  // The walk is not needed to check where a link goes, so it is not loaded.
  await page.route(/\/walk\/app\.js/, r => r.fulfill({contentType: "text/javascript", body: ""}));
  if (await page.locator('#walks a[href^="walk/?walk="]').count() !== 3) problems.push("the landing page does not offer the three walks");
  const keys = await page.evaluate(() => [...document.querySelectorAll(".places a:not(.about)")].map(a => a.hash));
  for (const old of ["#-300.0,900.0,20", "#to=-300,900", "#at=42.3958,-71.1765,90", "?mode=geometry#belmont-center", "?walk=trees-and-water", ...keys]) {
    await page.goto("about:blank");
    await page.goto(origin + "/" + old);
    await page.waitForURL(origin + "/walk/" + old, {timeout: 5000 * SLOW}).catch(() => problems.push("old link not sent on: " + old));
  }
  for (const own of ["#places", "#records"]) {
    await page.goto("about:blank");
    await page.goto(origin + "/" + own);
    if (page.url() !== origin + "/" + own || !(await page.locator(own).count())) problems.push("section link broken: " + own);
  }
  await report("landing page", page, problems);
}

{
  // The pages and files for search engines and agents: each answers with the right type, and pages read well with no JavaScript.
  const {problems} = await open(), get = async path => {
    const r = await fetch(origin + path);
    return {ok: r.ok, type: r.headers.get("content-type"), text: await r.text()};
  };
  for (const [path, type] of [["/robots.txt", "text/plain"], ["/llms.txt", "text/plain"], ["/.well-known/security.txt", "text/plain"], ["/sitemap.xml", "application/xml"], ["/data/index.json", "application/json"],
    ["/manifest.webmanifest", "application/manifest+json"], ["/favicon.ico", "image/x-icon"], ["/apple-touch-icon.png", "image/png"], ["/icon-192.png", "image/png"], ["/icon-512.png", "image/png"], ["/404.html", "text/html"]]) {
    const r = await get(path);
    if (!r.ok || r.type !== type || !r.text) problems.push(path + " is missing or has the wrong type");
  }
  const listed = [...(await get("/sitemap.xml")).text.matchAll(/<loc>(https?:\/\/[^/]+)(.*?)<\/loc>/g)], site = listed[0][1], plain = await browser.newContext({javaScriptEnabled: false, viewport: {width, height}}), page = await plain.newPage();
  if (listed.length < 12) problems.push("the site map lists only " + listed.length + " pages");
  for (const [, , path] of listed) {
    const {ok, text} = await get(path);
    if (!ok || !text.includes(`<link rel="canonical" href="${site}${path}">`)) problems.push(path + " does not answer, or does not name itself as its main address");
    for (const [, json] of text.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)) if (JSON.parse(json)["@context"] !== "https://schema.org") problems.push(path + " has bad structured data");
    if (/\{\{|undefined|NaN/.test(text.replace(/<script>.*?<\/script>/gs, ""))) problems.push(path + " has a gap in its text");
    if (!path.startsWith("/places/")) continue;
    await page.goto(origin + path);
    if (!/Buildings drawn/.test(await page.locator("main").innerText())) problems.push(path + " has no facts");
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) problems.push(path + " scrolls sideways");
    await narrow(page, problems, path);
  }
  await page.goto(origin + "/places/belmont-center/");
  await page.screenshot({path: join(options.out, `place-page-${options.size}.jpg`), type: "jpeg", quality: 80, fullPage: true});
  for (const f of JSON.parse((await get("/data/index.json")).text).files) if (!f.units || !(await get(f.url.replace(site, ""))).ok) problems.push("no data file or no units for " + f.url);
  await plain.close();
  failed += problems.length;
  console.log(problems.length ? "FAIL" : "ok  ", "pages and files for search engines", [...new Set(problems)].join("; "));
}

{
  // A file lost on the way is asked for again. When it stays lost, the first screen says so and has a button to try again.
  const {page, problems} = await open(), asked = {cars: 0, pavement: 0};
  page.on("request", r => r.url().includes("/cars/") && asked.cars++);
  await page.route("**/pack/city/pavement.json", r => (asked.pavement++, r.abort("connectionreset")));
  await page.goto(origin + "/walk/", {waitUntil: "commit"});
  await page.locator("#loading button").waitFor({timeout: 40000 * SLOW}).catch(() => problems.push("no button to try again after a file was lost"));
  if (asked.pavement < 3) problems.push("a lost file was asked for only " + asked.pavement + " times");
  if (await page.locator("#cover").isHidden()) problems.push("the walk opened without its streets");
  if (asked.cars) problems.push("the car models loaded before the first view");
  await report("a lost file", page, problems);
}

{
  // The network goes away after the first view and comes back 10 seconds later: the detailed cars still come.
  const {page, problems} = await open();
  let down = true, lost = 0;
  await page.route("**/cars/*.glb", r => down ? (lost++, r.abort("connectionreset")) : r.continue());
  await page.goto(origin + "/walk/", {waitUntil: "commit"});
  await page.waitForFunction(() => window.belmontWalk?.covered === 0, null, {timeout: 40000 * SLOW}).catch(() => problems.push("the walk did not open"));
  await page.waitForTimeout(10000);
  const early = await page.evaluate(() => belmontWalk.modules.life.carState());
  down = false;
  if (!lost || early.loaded) problems.push("the car models were not held back, so this check shows nothing");
  await page.waitForFunction(() => belmontWalk.modules.life.carState().loaded, null, {timeout: 20000 * SLOW}).catch(() => problems.push("the detailed cars never came after the network did"));
  await report("cars after a lost network", page, problems);
}

{
  // The file of the squares round Belmont Center hangs: no answer and no error. The other squares come all the same, and then those too, when it is asked for again.
  const {page, problems} = await open();
  let hung = 0;
  await page.goto(origin + "/walk/#cushing-square");
  await settled(page);
  await page.route("**/tiles/0_0.json", r => hung++ ? r.continue() : null);
  await page.evaluate(() => belmontWalk.goTo(640, 980, 30));
  await page.waitForFunction(() => belmontWalk.loading > 0 && belmontWalk.loading < 12, null, {timeout: 15000 * SLOW}).catch(() => problems.push("one square that hangs holds up all the others"));
  if (await page.evaluate(() => belmontWalk.tiles.has("0_0")) || !hung) problems.push("the square was not held back, so this check shows nothing");
  await page.waitForFunction(() => belmontWalk.tiles.has("0_0"), null, {timeout: 40000 * SLOW}).catch(() => problems.push("a square that hangs is never asked for again"));
  await report("a square that hangs", page, problems);
}

{
  // The tree crowns and the shop fronts hang the first time they are asked for, while the walk opens. They come all the same.
  const {page, problems} = await open(), hung = {canopy: 0, fronts: 0};
  for (const name in hung) await page.route(`**/${name}.json`, r => hung[name]++ ? r.continue() : null);
  await page.goto(origin + "/walk/", {waitUntil: "commit"});
  await page.waitForFunction(() => window.belmontWalk?.modules?.green?.stats().canopyLoaded && belmontWalk.stats().settled, null, {timeout: 60000 * SLOW}).catch(() => problems.push("tree crowns or shop fronts that hang never come"));
  for (const name in hung) if (hung[name] < 2) problems.push(`${name}.json was asked for ${hung[name]} times, so this check shows nothing`);
  await report("tree crowns and shop fronts that hang", page, problems);
}

// Where the walker stands and faces, and the same spot as latitude and longitude. The figures are not the walk's own
// formula: they are a straight-line fit to three points that pyproj converted from EPSG:2249, good to a few feet here.
const lonLat = ([x, y]) => [-71.17854376 + 3.701959e-6 * x + 1.3949e-8 * y, 42.39463863 - 1.00437e-8 * x + 2.744017e-6 * y];
const standing = page => page.evaluate(() => {
  const mv = belmontWalk.modules.movement, s = mv.position(), nav = belmontWalk.ctx.data.nav, road = nav.sample(nav.nearest(s.x, s.y));
  return {x: s.x, y: s.y, street: [road.x, road.y], heading: ((s.yaw * 180 / Math.PI) % 360 + 360) % 360};
});
const turn = (a, b) => Math.abs((((a - b) % 360) + 540) % 360 - 180);
const feet = (lat, lon, [x, y]) => {
  const [wantLon, wantLat] = lonLat([x, y]);
  return Math.hypot((lat - wantLat) / 2.744017e-6, (lon - wantLon) / 3.701959e-6);
};
function photoProblem(href, at) {
  const m = /^https:\/\/www\.google\.com\/maps\/@\?api=1&map_action=pano&viewpoint=(-?[\d.]+),(-?[\d.]+)&heading=(\d+)$/.exec(href || "");
  if (!m) return "the street photo address is wrong: " + href;
  if (feet(+m[1], +m[2], at.street) > 10 || turn(+m[3], at.heading) > 1) return `the street photo is not at this spot, facing this way: ${href} against ${JSON.stringify(at)}`;
}
const photo = "#sharePhoto a[data-here=photo]", links = [];
async function share(page, problems) {
  await menu(page, "share");
  const href = await page.locator(photo).getAttribute("href"), wrong = photoProblem(href, await standing(page));
  if (wrong) problems.push(wrong);
  const box = await page.locator("#share").boundingBox(), {width: w, height: h} = page.viewportSize();
  if (box.x < 0 || box.y < 0 || box.x + box.width > w || box.y + box.height > h) problems.push("the panel Share this spot does not fit at " + w + " wide");
  if (!/Look only/.test(await page.locator("#share").innerText())) problems.push("Share this spot does not say to copy nothing");
  return href;
}
// The report: what its dialog says, and the issue it would open. It is never opened.
async function reported(page, problems, open) {
  await open();
  const text = await page.locator("#report").innerText();
  if (!/public/.test(text) || !/account/.test(text) || !/faces, car plates and private spaces/.test(text)) problems.push("the report does not warn: " + text);
  const url = new URL(await page.locator("#reportGo").getAttribute("href"));
  if (url.origin + url.pathname !== "https://github.com/qfennessy/openbelmont/issues/new" || url.searchParams.get("template") !== "mistake.yml" || !/^Mistake near ./.test(url.searchParams.get("title"))) problems.push("the report address is wrong: " + url);
  const form = await readFile(new URL("../.github/ISSUE_TEMPLATE/mistake.yml", import.meta.url), "utf8");
  for (const k of url.searchParams.keys()) if (k !== "template" && k !== "title" && !form.includes("id: " + k + "\n")) problems.push("the issue form has no field " + k);
  await page.keyboard.press("Escape");
  if (await page.locator("#report").isVisible()) problems.push("Escape does not close the report");
  return url.searchParams;
}
async function spotChecks(page, problems) {
  await page.evaluate(() => belmontWalk.modules.movement.setView("roof"));
  await menu(page, "share");
  const gray = page.locator(photo);
  if (await gray.getAttribute("href") !== null || await gray.getAttribute("aria-disabled") !== "true" || !/street level/.test(await page.locator("#share").innerText())) problems.push("the street photo is not grayed out from above");
  await shut(page);
  await page.evaluate(() => belmontWalk.modules.movement.setView("street"));
  // Turned a quarter, so the links are checked facing somewhere other than the opening view.
  await page.evaluate(() => (({x, y}) => belmontWalk.goTo(x, y, 110))(belmontWalk.modules.movement.position()));
  await page.waitForTimeout(500);
  await share(page, problems);
  await page.screenshot({path: join(options.out, `share-${options.size}.jpg`), type: "jpeg", quality: 80});
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.locator("#spotLink").click();
  await page.waitForFunction(() => /copied/.test(document.querySelector("#spotSaid").textContent), null, {timeout: 10000 * SLOW}).catch(() => problems.push("nothing says that the link is copied"));
  const copied = await page.evaluate(() => navigator.clipboard.readText()), there = await standing(page);
  const fields = await reported(page, problems, async () => {
    await menu(page, "reportOpen");
    await page.screenshot({path: join(options.out, `report-${options.size}.jpg`), type: "jpeg", quality: 80});
  });
  if (fields.get("spot") !== copied || fields.has("building")) problems.push("the report has the wrong fields: " + fields);
  const at = /#at=(-?[\d.]+),(-?[\d.]+),110$/.exec(copied);
  if (!at || feet(+at[1], +at[2], [there.x, there.y]) > 10) problems.push("the copied link is wrong: " + copied);
  const old = copied.split("#")[0] + await page.evaluate(() => "#" + belmontWalk.ctx.link().split("#")[1]);
  links.push({link: copied, there}, {link: old, there});
  if (width < 600) {
    await page.setViewportSize({width: 340, height: 640});
    await page.waitForTimeout(500);
    await share(page, problems);
    await page.screenshot({path: join(options.out, "share-340x640.jpg"), type: "jpeg", quality: 80});
    await page.keyboard.press("Escape");
    await page.setViewportSize({width, height});
    await page.waitForTimeout(500);
  }
}
// A copied link, opened afresh, puts the visitor at the same spot facing the same way, as an old
// #east,north,heading link does. Run once the page that made them is closed: two walks at once are too slow to draw.
async function linkChecks() {
  for (const {link, there} of links.splice(0)) {
    const {page, problems} = await open();
    try {
      await page.goto(link);
      // The streets are in, so the walker stands where the link says; the drawing itself is checked place by place.
      await page.waitForFunction(() => window.belmontWalk?.ready, null, {timeout: 90000 * SLOW, polling: 500});
      const back = await standing(page);
      if (Math.hypot(back.x - there.x, back.y - there.y) > 3 || turn(back.heading, there.heading) > 1) problems.push(`opens at ${JSON.stringify(back)}, not ${JSON.stringify(there)}`);
      // A spot in another town, as another city's map could send, opens at the start instead.
      await page.evaluate(() => (location.hash = "#at=38.0293,-78.4767,0"));
      await page.waitForTimeout(500);
      const home = await standing(page), b = await page.evaluate(() => belmontWalk.ground.bounds);
      if (home.x < b.west || home.x > b.east || home.y < b.south || home.y > b.north) problems.push("a link from another town left the walker off the map");
    } catch (e) {
      problems.push(said(e));
    }
    await report("link " + link.replace(origin, ""), page, problems);
  }
}
// The foot of the open building's card.
async function cardChecks(page, problems) {
  const link = page.locator("#info a[data-here=photo]");
  await link.focus();
  const wrong = photoProblem(await link.getAttribute("href"), await standing(page));
  if (wrong) problems.push(wrong);
  const struct = await page.evaluate(() => belmontWalk.ctx.W.selected.struct);
  const fields = await reported(page, problems, () => page.locator("#info [data-here=report]").click());
  if (!fields.get("building")?.endsWith("record " + struct)) problems.push("the report does not name the building: " + fields);
}

// The commuter trains, by a clock held at chosen times on a Wednesday of the schedule.
async function trainChecks(page, problems) {
  const trains = () => page.evaluate(() => belmontWalk.modules.trains.state());
  const clock = wall => page.evaluate(w => belmontWalk.modules.trains.setClock(w), wall);
  // Each wait is for what is asked about, not for a set time: a busy machine may draw no frame for seconds.
  const wait = (test, what) => page.waitForFunction(test, null, {timeout: 120000 * SLOW, polling: 200}).catch(() => problems.push(what));
  const frames = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const stand = async name => {
    await page.evaluate(n => {
      const s = belmontWalk.modules.trains.spots[n];
      belmontWalk.goTo(s.x, s.y, s.heading);
    }, name);
    await frames();
    await page.waitForFunction(() => belmontWalk.stats().settled, null, {timeout: 240000 * SLOW, polling: 1000});
  };
  const shot = name => page.screenshot({path: join(options.out, `${name}-${options.size}.jpg`), type: "jpeg", quality: 80});
  const run = await page.evaluate(() => belmontWalk.modules.trains.runs("2026-12-30").find(r => r.dir === 0 && r.stops === 3 && r.belmont % 86400 > 9 * 3600));
  if (!run) return problems.push("no train by the timetable on December 30, 2026");
  const tracks = await page.evaluate(() => belmontWalk.ctx.data.trains.tracks);
  await clock(run.belmont - 8);
  if (options.mode === "geometry") {
    await frames();
    if ((await trains()).on) problems.push("Geometry mode draws a train");
    return;
  }
  await stand("belmont");
  await wait(() => belmontWalk.modules.trains.state().trains.some(t => t.cars.length), "no train is drawn at Belmont station at its time");
  let now = await trains();
  const mine = s => s.trains.find(t => t.number === run.number);
  const atStop = now.marks[0].length - now.marks[0].belmont;
  if (!mine(now) || Math.abs(mine(now).p - atStop) > 1) problems.push("the train is not standing at Belmont's platform at its time: " + JSON.stringify(mine(now)));
  // Each car is on a track.
  const off = mine(now)?.cars.filter(([x, y]) => Math.min(...tracks.map(t => Math.min(...t.slice(1).map((b, k) => {
    const a = t[k], dx = b[0] - a[0], dy = b[1] - a[1], u = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(a[0] + u * dx - x, a[1] + u * dy - y);
  })))) > 2);
  if (off?.length) problems.push("cars of the train are off the track: " + JSON.stringify(off));
  await shot("train-belmont");
  await menu(page, "trains");
  await wait(() => /^Train in town/.test(document.querySelector("#trainNext").textContent), "the panel Trains does not say that one is in town");
  const chip = await page.locator("#trainNext").innerText();
  await shut(page);
  if (!/^Train in town: 9|^Train in town: 1/.test(chip)) problems.push("the panel Trains does not name the train in town: " + chip);
  // A tap on a car of the train says what it is.
  const card = await page.evaluate(() => {
    const {scene, camera, ctx, pick} = belmontWalk, cars = [];
    scene.updateMatrixWorld();
    ctx.world.getObjectByName("trains").children.forEach(m => m.visible && cars.push(m));
    for (const m of cars) {
      const at = m.position.clone();
      at.y += 9;
      at.project(camera);
      if (Math.abs(at.x) > 0.9 || Math.abs(at.y) > 0.9 || at.z > 1) continue;
      pick((at.x + 1) / 2 * innerWidth, (1 - at.y) / 2 * innerHeight);
      const text = document.querySelector("#info").hidden ? "" : document.querySelector("#info").innerText;
      if (/Commuter train/.test(text)) return text;
    }
    return "";
  });
  if (!card.includes("Train " + run.number + " to " + run.to) || !/Drawn:/.test(card) || !/Not live/.test(card)) problems.push("a tap on the train does not say what it is: " + card);
  await page.evaluate(() => (document.querySelector("#info").hidden = true));

  // Brighton Street: warned before it, down as it crosses, up after.
  const {from, to, reach} = mine(now).times;
  const arms = () => page.evaluate(() => {
    const turns = [], lamps = [];
    belmontWalk.ctx.world.getObjectByName("level crossing")?.traverse(o => (o.name === "crossing arm" ? turns.push(o.rotation.z) : o.userData.lamp !== undefined && lamps.push(o.material.color.r)));
    return {turns, lit: Math.max(...lamps)};
  });
  await clock(from - 5);
  await stand("brighton");
  await wait(() => !!belmontWalk.ctx.world.getObjectByName("level crossing"), "the level crossing is not drawn");
  await frames();
  let a = await arms();
  if (a.turns.length !== 2 || a.turns.some(t => t < 1.4) || a.lit > 0.2) problems.push("the arms are not up before the train: " + JSON.stringify(a));
  await clock(reach + 2);
  await wait(() => belmontWalk.modules.trains.state().crossing.down === 1, "the arms do not come down");
  await frames();
  now = await trains();
  a = await arms();
  const front = mine(now).p + now.length / 2;
  if (!now.crossing.closed || !now.crossing.train || a.turns.some(t => t > 0.1) || a.lit < 0.2) problems.push("the arms are not down as the train crosses: " + JSON.stringify([now.crossing, a]));
  if (front < now.at[0] - 25 || mine(now).p - now.length / 2 > now.at[0]) problems.push("the train is not at Brighton Street when the arms say so");
  // Nothing drawn stands on the tracks while it crosses, and no parked car is ever on them.
  // People are hidden within 13 ft along the tracks, which lie a quarter of a degree off this box: 12.5 ft allows for it.
  const onTrack = await page.evaluate(() => {
    const {ctx, modules} = belmontWalk, at = ctx.data.levelCrossings[0].at, seen = [];
    const near = (x, y) => Math.min(...ctx.data.trains.tracks.map(t => Math.min(...t.map(p => Math.hypot(p[0] - x, p[1] - y)))));
    for (const o of ctx.world.getObjectByName("street life").children)
      if (o.visible && o.name !== "trains" && !o.isInstancedMesh && Math.abs(o.position.x - at[0]) < 30 && Math.abs(-o.position.z - at[1]) < 12.5) seen.push(o.name);
    for (const p of modules.life.near(...at, 400).parked) if (near(p.x, p.y) < 8) seen.push("parked car");
    return seen;
  });
  if (onTrack.length) problems.push("on the tracks as the train crosses: " + onTrack.join(", "));
  const stops = await page.evaluate(() => {
    const c = belmontWalk.ctx.data.levelCrossings[0], t = belmontWalk.modules.trains;
    return [t.stopFor(c.at[0], c.at[1] - 80, 0, 15), t.stopFor(c.at[0], c.at[1] + 80, Math.PI, 15), t.stopFor(c.at[0], c.at[1] - 80, Math.PI, 15)];
  });
  if (!(stops[0] > 0 && stops[0] < 70 && stops[1] > 0 && stops[1] < 70) || stops[2] !== null && stops[2] < 1e9) problems.push("cars are not held at the arms: " + stops);
  await shot("train-brighton");
  await clock(to + 15);
  await wait(() => belmontWalk.modules.trains.state().crossing.down === 0, "the arms do not go up");
  await frames();
  now = await trains();
  a = await arms();
  if (now.crossing.closed || a.turns.some(t => t < 1.4) || a.lit > 0.2) problems.push("the arms are not up after the train: " + JSON.stringify([now.crossing, a]));

  // "Street life" off takes the trains with it, and the panel says why none comes.
  await clock(run.belmont - 8);
  await page.evaluate(() => document.querySelector("#life").click());
  await frames();
  now = await trains();
  await menu(page, "trains");
  await wait(() => !document.querySelector("#trainStill").hidden && document.querySelector("#trainBring").hidden, "the panel Trains does not say that no train is drawn");
  await shut(page);
  if (now.on || now.trains.length) problems.push("trains stay with Street life off");
  await page.evaluate(() => document.querySelector("#life").click());
  // Brought early, and said so.
  await clock((run.belmont - run.belmont % 86400) + 10 * 3600);
  await frames();
  await wait(() => /Next train|Train in town/.test(document.querySelector("#trainNext").textContent), "the next train is not named");
  await menu(page, "trains");
  const words = await page.locator("#trains").innerText();
  if (!/schedule of December 21, 2026 to April 3, 2027, not live/.test(words)) problems.push("the panel Trains does not say where the time is from: " + words);
  await shot("train-panel");
  await page.locator("#trainBring").click();
  await wait(() => belmontWalk.modules.trains.state().trains.some(t => t.brought), "no train comes when asked");
  const said = await page.locator("#trains").innerText();
  now = await trains();
  if (!/not by the timetable/i.test(said) || now.trains.find(t => t.brought)?.times.from < now.wall) problems.push("a brought train is not labelled, or gives no warning: " + said);
  await page.keyboard.press("Escape");
  // After the schedule's last day no train is claimed.
  await clock((run.belmont - run.belmont % 86400) + 140 * 86400);
  await wait(() => /No train timetable|Not by the timetable/.test(document.querySelector("#trainNext").textContent), "the panel Trains does not say the timetable has ended");
  await frames();
  now = await trains();
  const ended = await page.locator("#trains").textContent();
  if (now.trains.some(t => !t.brought) || !/schedule in this map ended on April 3, 2027/.test(ended)) problems.push("an ended schedule still runs trains: " + ended);
  await clock(null);
}

// Square feet of lawn drawn over the open part of a railway cutting, 5 ft and more inside its edges and clear of its bridges.
const lawnOverCut = () => {
  const {scene, ctx} = belmontWalk, m = scene.getObjectByName("Lawns and parks");
  if (!m) return 0;
  const at = m.geometry.attributes.position, ix = m.geometry.index, n = ix ? ix.count : at.count, v = new ctx.THREE.Vector3();
  const under = (x, y, {sides: [[a, b], [c, d]]}) => {
    const s = (p, q) => ((q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])) / Math.hypot(q[0] - p[0], q[1] - p[1]);
    return s(a, b) * s(c, d) < 0 || Math.min(Math.abs(s(a, b)), Math.abs(s(c, d))) < 5;
  };
  let area = 0;
  for (let i = 0; i < n; i += 3) {
    const [a, b, c] = [0, 1, 2].map(k => (v.fromBufferAttribute(at, ix ? ix.getX(i + k) : i + k), m.localToWorld(v), [v.x, -v.z]));
    const x = (a[0] + b[0] + c[0]) / 3, y = (a[1] + b[1] + c[1]) / 3;
    const open = ctx.data.cuts.some(cut => !cut.over.some(o => under(x, y, o)) && cut.rows.some(([X, Y, nx, ny, , l, r], k, rows) => {
      if (!k || k === rows.length - 1) return false;
      const off = (x - X) * nx + (y - Y) * ny, near = rows.slice(Math.max(0, k - 1), k + 2); // the narrower of its neighbours
      return Math.abs((x - X) * ny - (y - Y) * nx) < 5 && off < Math.min(...near.map(q => q[5])) - 5 && off > 5 - Math.min(...near.map(q => q[6]));
    }));
    if (open) area += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
  }
  return area;
};
// The station's platforms are drawn, with the old station at Belmont Center, and nothing of either stands in a train's
// way: within 5.5 ft of the middle of either track, at any height.
async function stationChecks(page, problems, name, illustrated) {
  const seen = await page.evaluate(name => {
    const {scene, ctx, modules} = belmontWalk, tracks = ctx.data.trains.tracks;
    const off = (x, y) => Math.min(...tracks.flatMap(line => line.slice(1).map(([bx, by], k) => {
      const [ax, ay] = line[k], dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(x - ax - t * dx, y - ay - t * dy);
    })));
    let platforms = 0, nearest = Infinity;
    scene.traverse(o => {
      const u = o.userData;
      if (!o.isMesh || !(u.kind === "platforms" && u.station === name || u.kind === "station")) return;
      if (u.kind === "platforms") platforms++;
      o.updateWorldMatrix(true, false);
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry, at = g.attributes.position, v = [0, 1, 2].map(() => new (o.position.constructor)());
      for (let i = 0; i < at.count; i += 3) {
        v.forEach((p, k) => p.fromBufferAttribute(at, i + k).applyMatrix4(o.matrixWorld));
        // Points all over each face, a foot or so apart: a long face could cross the track between its corners.
        const [a, b, c] = v, n = Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a))) || 1;
        if (off((a.x + b.x + c.x) / 3, -(a.z + b.z + c.z) / 3) > n + 8) continue;
        for (let p = 0; p <= n; p++) for (let q = 0; p + q <= n; q++) {
          const s = p / n, t = q / n, r = 1 - s - t, x = a.x * r + b.x * s + c.x * t, y = -(a.z * r + b.z * s + c.z * t);
          nearest = Math.min(nearest, off(x, y));
        }
      }
    });
    const here = modules.movement.position();
    return {platforms, nearest, old: modules.buildings.near(here.x, here.y, 900).some(r => r.shown?.special === "oldStation")};
  }, name);
  if (!seen.platforms) problems.push("the platforms of " + name + " station are not drawn");
  if (seen.nearest < 5.5) problems.push(`something of ${name} station stands ${seen.nearest.toFixed(1)} ft from the middle of the track`);
  if (name === "Belmont" && illustrated && !seen.old) problems.push("the old Belmont Center station is not drawn by hand");
  const lawn = illustrated ? await page.evaluate(lawnOverCut) : 0;
  if (lawn > 60) problems.push(`${Math.round(lawn)} square feet of lawn hang over the railway cutting`);
}

// The guided walks (walks.mjs): each opens from its link, every stop stands on the map, outside every building, with a
// card that shows its source and covers nothing else, and Next, Back and close work.
async function walkChecks(only) {
  const {walks} = JSON.parse(await readFile(new URL("../data/walk/walks.json", import.meta.url), "utf8"));
  if (walks.length !== 3 || walks.some(w => w.stops.length < 5 || w.stops.length > 8)) failed++, console.log("FAIL walks: there should be three, of 5 to 8 stops");
  if (only && !walks.some(w => w.key === only)) failed++, console.log("FAIL walks: there is no walk " + only);
  for (const walk of walks.filter(w => !only || w.key === only)) {
    const {page, problems} = await open();
    try {
      await page.goto(`${origin}/walk/?walk=${walk.key}${options.mode === "geometry" ? "&mode=geometry" : ""}`);
      await page.waitForFunction(() => window.belmontWalk?.ready && document.querySelector("#cover").hidden, null, {timeout: 240000 * SLOW, polling: 500});
      const there = async k => {
        const stop = walk.stops[k], name = `stop ${k + 1}`;
        // There, and the tile under it is in, so that its walls are known.
        await page.waitForFunction(([x, y]) => {
          const W = belmontWalk, s = W.modules.movement.position();
          return !W.modules.walks.open()?.moving && Math.hypot(s.x - x, s.y - y) < 1 && W.tiles.has(Math.floor(x / 1000) + "_" + Math.floor(y / 1000));
        }, stop.at, {timeout: 120000 * SLOW, polling: 300});
        const seen = await page.evaluate(([x, y]) => {
          const W = belmontWalk, b = W.ground.bounds, card = document.querySelector("#walkCard"), r = card.getBoundingClientRect();
          const covered = ["#whereButton", "#menuButton", "#map", "#go", "#info", ".banner", ".foot"].filter(q => {
            const e = document.querySelector(q)?.getBoundingClientRect();
            return e && e.width && r.left < e.right - 1 && r.right > e.left + 1 && r.top < e.bottom - 1 && r.bottom > e.top + 1;
          });
          const next = document.querySelector("#walkNext").getBoundingClientRect();
          return {inside: W.inside(x, y), off: x < b.west || x > b.east || y < b.south || y > b.north, covered,
            out: !r.width || r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight || document.elementFromPoint(next.x + next.width / 2, next.y + next.height / 2)?.id !== "walkNext",
            text: card.innerText, links: [...card.querySelectorAll("#walkSource a")].map(a => a.href)};
        }, stop.at);
        if (seen.inside) problems.push(name + " is inside a building");
        if (seen.off) problems.push(name + " is off the map");
        if (seen.covered.length) problems.push(`${name}'s card covers ${seen.covered}`);
        if (seen.out) problems.push(name + "'s card is out of view or its Next is covered");
        if (!stop.sources?.length || stop.sources.some(s => !s.name || !/^https:\/\//.test(s.url)) || seen.links.length !== stop.sources.length) problems.push(name + " does not show a source");
        // A phone held upright keeps over half of its screen for the picture, and folding the text away frees more.
        if (width < 791 && height > width) {
          const room = () => page.evaluate(() => (document.querySelector("#walkCard").getBoundingClientRect().top - document.querySelector("#whereButton").getBoundingClientRect().bottom) / innerHeight);
          const free = await room();
          if (free < 0.5) problems.push(`${name}'s card leaves ${Math.round(free * 100)}% of the screen for the picture`);
          if (!k) {
            await page.locator("#walkFold").click();
            if (await page.locator("#walkText").isVisible() || !await page.locator("#walk").isVisible()) problems.push("the walk's text does not fold away for Walk");
            await page.locator("#walkFold").click();
          }
        }
        if (!seen.text.includes(stop.text) || !seen.text.includes(`Stop ${k + 1} of ${walk.stops.length}`)) problems.push(name + "'s card has the wrong words");
      };
      for (let k = 0; k < walk.stops.length; k++) {
        if (k) {
          // The view never swings or rushes on the way: what is seen between two frames, as a speed. The move is made unseen.
          await page.evaluate(() => {
            const W = belmontWalk, m = W.modules.movement, fade = document.querySelector("#walkFade");
            let was = m.position(), t = performance.now();
            window.swing = window.rush = 0;
            const look = now => {
              const p = m.position(), dt = Math.max(0.016, Math.min(0.1, (now - t) / 1000));
              // Under the faded picture a move is not seen.
              if (!fade.classList.contains("on") && getComputedStyle(fade).opacity < 0.05) {
                window.swing = Math.max(window.swing, Math.abs(Math.atan2(Math.sin(p.yaw - was.yaw), Math.cos(p.yaw - was.yaw))) * 180 / Math.PI / dt);
                window.rush = Math.max(window.rush, Math.hypot(p.x - was.x, p.y - was.y) / dt);
              }
              [was, t] = [p, now];
              window.looking = requestAnimationFrame(look);
            };
            requestAnimationFrame(look);
          });
          await page.locator("#walkNext").click();
        }
        await there(k);
        if (k) {
          const [swing, rush] = await page.evaluate(() => (cancelAnimationFrame(window.looking), [window.swing, window.rush]));
          if (swing > 1 || rush > 1) problems.push(`the way to stop ${k + 1} swings ${Math.round(swing)} degrees or moves ${Math.round(rush)} ft a second`);
        }
        await page.screenshot({path: join(options.out, `walk-${walk.key}-${k + 1}-${options.size}.jpg`), type: "jpeg", quality: 70});
      }
      // Back goes a stop back, by keyboard too, and the close button and Escape end the walk.
      await page.locator("#walkBack").focus();
      await page.keyboard.press("Enter");
      await there(walk.stops.length - 2);
      if (walk.stops.some(s => s.map1922)) {
        await page.locator("#walkNext").click();
        await page.locator("#walkMap").click();
        if (await page.locator("#cityOld").inputValue() !== "1922") problems.push("the walk's button does not open the map of 1922");
        await page.locator("#cityClose").click();
      }
      await page.locator("#walkClose").click();
      if (await page.locator("#walkCard").isVisible()) problems.push("close does not end the walk");
      // And it starts again from Where to?
      await page.locator("#whereButton").click();
      await page.locator(`#walkList [data-walk=${walk.key}]`).click();
      if (!await page.locator("#walkCard").isVisible()) problems.push("Where to? does not start the walk");
      await there(0);
      await page.keyboard.press("Escape");
      if (await page.locator("#walkCard").isVisible()) problems.push("Escape does not end the walk");
    } catch (e) {
      problems.push(said(e));
    }
    await report("walk " + walk.key, page, problems);
  }
}

// ---------- the first screen (screen/screen.mjs), with a mouse and by touch ----------

const PARTS = "#whereButton,#menuButton,.panel,#map,#go,#extras,#hint,#years,#walkCard,#info,.banner,#backTo,#corner button,.foot";
/** Parts of the screen that lie on one another or go past its edge, and on a phone the buttons under 44 px. */
const overlaps = (page, touch) => page.evaluate(([parts, touch]) => {
  const drawn = e => e.checkVisibility({visibilityProperty: true}) && e.getBoundingClientRect().width > 0, name = e => e.id || e.className || e.textContent.slice(0, 20);
  const all = [...document.querySelectorAll(parts)].filter(drawn).map(e => [name(e), e.getBoundingClientRect()]), bad = [];
  all.forEach(([n, a], k) => {
    if (a.left < -1 || a.top < -1 || a.right > innerWidth + 1 || a.bottom > innerHeight + 1) bad.push(n + " goes past the edge");
    for (const [m, b] of all.slice(k + 1)) if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) bad.push(`${n} and ${m} lie on each other`);
  });
  if (touch) for (const e of document.querySelectorAll("button,summary,select,input:not([type=checkbox])")) {
    const r = e.getBoundingClientRect();
    if (drawn(e) && Math.min(r.width, r.height) < 43.5) bad.push(`${name(e)} is ${Math.round(r.width)} by ${Math.round(r.height)} px`);
  }
  for (const e of document.querySelectorAll(".panel,.cardBody,#years")) if (drawn(e) && e.scrollWidth > e.clientWidth + 1) bad.push(name(e) + " scrolls sideways");
  return bad;
}, [PARTS, touch]);

const aCard = page => page.evaluate(() => {
  const {modules, ctx} = belmontWalk, at = modules.movement.position();
  modules.ui.card(ctx.W.selected = modules.buildings.near(at.x, at.y, 300)[0]);
});

const YARD = [-3792, 2748]; // near Lone Tree Hill, shut in by buildings on every side
async function screenChecks(only) {
  for (const [w, h, touch] of [[1440, 900], [1280, 800], [390, 844, true], [844, 390, true], [360, 740, true], [667, 375, true]].filter(([w, h]) => !only || only === `${w}x${h}`)) {
    const size = `${w}x${h}`, {page, problems} = await open(touch);
    await sparing(page);
    const press = selector => { const e = page.locator(selector).first(); return touch ? e.tap() : e.click(); };
    const visit = async link => {
      await page.goto("about:blank");
      await page.goto(`${origin}/walk/${link}`);
      await settled(page);
      await page.waitForTimeout(400);
    };
    const clear = async what => problems.push(...(await overlaps(page, touch)).map(b => `${what}: ${b}`));
    const line = async name => { await press("#menuButton"); await press(`#menuList [data-panel="${name}"], #menuList #${name}`); await page.waitForTimeout(300); };
    const wait = (fn, arg) => page.waitForFunction(fn, arg, {timeout: 30000 * SLOW, polling: 100});
    const need = async (what, test) => { if (!await test.catch(() => false)) problems.push(what); };
    const is = (fn, arg) => page.evaluate(fn, arg);
    const shot = async name => (await is(() => drawCity()), await page.screenshot({path: join(options.out, `screen-${name}-${size}.jpg`), type: "jpeg", quality: 80}));
    await page.setViewportSize({width: w, height: h});
    try {
      // At rest: five controls and the credits. The hint shows on a first visit, goes at the first touch and stays away.
      await visit("#belmont-center");
      const shown = await is(() => [...document.querySelectorAll("button,a,input,select,summary")].filter(e => e.checkVisibility({visibilityProperty: true}) && e.getBoundingClientRect().width).map(e => e.id || e.textContent));
      if (shown.sort().join() !== "bike,map,menuButton,walk,whereButton,© OpenStreetMap contributors") problems.push("at rest the screen shows " + shown);
      if (!/Drag to look around/.test(await page.locator("#hint").innerText())) problems.push("no hint on a first visit");
      await clear("at rest, with the hint");
      await shot("rest");
      await (touch ? page.touchscreen.tap(w / 2, 90) : page.mouse.click(w / 2, 90));
      await shut(page);
      if (await page.locator("#hint").isVisible()) problems.push("the hint stays after the first touch");

      // Every panel: it has a name, takes the keyboard, closes with Escape, and gives the keyboard back. Nothing lies on it.
      for (const [opener, panel] of [["whereButton", "where"], ["menuButton", "menu"], ...["weather", "trains", "real", "share", "settings"].map(p => ["menuButton", p])]) {
        if (panel === opener.replace("Button", "")) await press("#" + opener);
        else await line(panel);
        await page.waitForTimeout(200);
        await clear("the panel " + panel);
        const got = await is(id => { const p = document.getElementById(id); return {in: p.contains(document.activeElement), name: p.getAttribute("aria-label") || document.getElementById(p.getAttribute("aria-labelledby"))?.textContent, role: p.getAttribute("role")}; }, panel);
        if (!got.in || !got.name || got.role !== "dialog") problems.push(`the panel ${panel} has no name or does not take the keyboard: ${JSON.stringify(got)}`);
        await page.keyboard.press("Escape");
        if (await page.locator("#" + panel).isVisible() || await is(() => document.activeElement.id) !== opener) problems.push(`Escape does not close ${panel} and give the keyboard back to ${opener}`);
      }
      await line("real");
      await press('#real [data-panel="sources-panel"]');
      if (!await page.locator("#sources-panel").isVisible()) problems.push("the sources are not one tap inside What is real?");
      await shut(page);

      // The eight things most visitors come to do. 1: go to a place by its name.
      const at = () => is(() => ({...belmontWalk.ctx.state}));
      await press("#whereButton");
      await press('#placeList [data-key="cushing-square"]');
      await settled(page);
      await need("the list of places does not lead to Cushing Square", at().then(a => Math.hypot(a.x - 590, a.y + 4878) < 700));
      // 2: find an address, with one answer and with many. The tap lands on the first answer.
      for (const words of ["Concord", "455 Concord Ave"]) {
        const was = await at();
        await press("#whereButton");
        await page.locator("#search").fill(words);
        await wait(() => document.querySelector("#results button"));
        await page.waitForTimeout(500);
        if (await page.locator("#whereList").isVisible()) problems.push("the list of places stays under the answers");
        await clear(`the answers to "${words}"`);
        await press("#results button");
        await need(`a tap on the first answer to "${words}" does not open it`, wait(a => Math.hypot(belmontWalk.ctx.state.x - a.x, belmontWalk.ctx.state.y - a.y) > 500, was).then(() => is(() => !document.querySelector(".panel:not([hidden])"))));
      }
      // 3: read about a building. The card's close button stays while the card scrolls, and the card has both ways out.
      await visit("#belmont-center");
      await need("a tap on a building opens no card", (async () => {
        for (const [u, v] of [[0.85, 0.44], [0.1, 0.46], [0.2, 0.46], [0.85, 0.35], [0.8, 0.3], [0.7, 0.42], [0.1, 0.4], [0.6, 0.4], [0.5, 0.38], [0.65, 0.35], [0.75, 0.25], [0.9, 0.25], [0.55, 0.42]]) {
          await (touch ? page.touchscreen.tap(w * u, h * v) : page.mouse.click(w * u, h * v));
          await page.waitForTimeout(500);
          if (await is(() => !document.querySelector("#info").hidden && belmontWalk.ctx.W.selected?.row !== undefined)) return true;
        }
      })());
      await aCard(page);
      await page.waitForTimeout(500);
      await clear("a building's card");
      await shot("card");
      await is(() => { const b = document.querySelector(".cardBody"); b.scrollTop = b.scrollHeight; });
      const foot = await is(() => ["#info .close", "#info [data-here=report]", "#info [data-here=photo]"].filter(q => { const e = document.querySelector(q), r = e.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !e.contains(hit); }));
      if (foot.length) problems.push("at the end of a card, out of sight: " + foot);
      // 8 (with the card open): report a mistake. The report carries the building's record.
      await press("#info [data-here=report]");
      if (!/record \S/.test(await is(() => new URL(document.querySelector("#reportGo").href).searchParams.get("building")))) problems.push("a report from a card does not name the building's record");
      await press("#reportNo");
      await press("#info .close");
      // 4: walk, run, stop, and turn at a corner.
      await press("#walk");
      await wait(() => belmontWalk.modules.movement.walking());
      await clear("while walking");
      await press("#paceRun");
      if (await is(() => belmontWalk.modules.movement.pace()) !== 2) problems.push("Run does not run");
      const from = await is(() => belmontWalk.modules.movement.position());
      await wait(a => { const p = belmontWalk.modules.movement.position(); return Math.hypot(p.x - a.x, p.y - a.y) > 2; }, from);
      // A frame walks a tenth of a second at most, so a computer that needs seconds for one takes minutes to the corner. Steps go most of the way.
      await is(() => { const mv = belmontWalk.modules.movement; for (let k = 0; k < 200 && !mv.corner(70).length; k++) mv.stepBy(8); });
      await press("#walk");
      await wait(() => document.querySelectorAll("#corner button").length > 1);
      await clear("at a corner");
      await shot("corner");
      await press("#walk");
      await need("no Turn around at a corner", wait(() => !document.querySelector("#turnBack").hidden).then(() => true));
      await clear("standing at a corner");
      const side = page.locator("#corner .right button, #corner .side:first-child button").first(), name = (await side.getAttribute("aria-label")).replace(/^\w+: |, toward.*/g, "");
      await (touch ? side.tap() : side.click());
      await need(`a tap on ${name} at the corner does not turn into it`, wait(n => belmontWalk.modules.movement.street() === n, name).then(() => is(() => !belmontWalk.modules.movement.walking())));
      await page.waitForTimeout(500);
      const way = await is(() => belmontWalk.modules.movement.position().yaw);
      if (await page.locator("#turnBack").isVisible()) {
        await press("#turnBack");
        await need("Turn around does not turn", wait(y => Math.cos(belmontWalk.modules.movement.position().yaw - y) < -0.9, way).then(() => true));
      }
      // In a closed yard Walk has to stop, and says how to go on.
      await is(([x, y]) => belmontWalk.modules.movement.goTo(x, y, 90), YARD);
      await settled(page);
      await press("#walk");
      await need("a wall stops Walk without a way on", wait(() => /in the way/.test(document.querySelector("#notice").textContent) && !document.querySelector("#turnBack").hidden).then(() => true));
      const way2 = await page.locator("#notice").innerText();
      if (touch && /W A S D|key/i.test(way2)) problems.push("a message on a touch screen names a key: " + way2);
      await press("#turnBack");
      await need("Turn around does not lead out of a closed yard", wait(([x, y]) => Math.hypot(belmontWalk.ctx.state.x - x, belmontWalk.ctx.state.y - y) > 40, YARD).then(() => true));
      await visit("#belmont-center");
      // 5: see it from above, and come back.
      await line("above");
      await need("See it from above does not show the way back", wait(() => belmontWalk.ctx.state.view === "roof" && [...document.querySelectorAll(".banner")].some(b => !b.hidden && b.textContent === "Back to the street")).then(() => true));
      await clear("from above");
      await press(".banner:not([hidden])");
      if ((await at()).view !== "street") problems.push("Back to the street does not come back");
      // 6: another year, with a card open too, and back to today.
      await visit("#belmont-center");
      await line("past");
      await wait(() => document.querySelectorAll("#yearMaps button").length === 6 && /buildings/.test(document.querySelector("#yearCount").textContent));
      await clear("Go back in time");
      await shot("past");
      await press("#yearGone");
      await wait(() => belmontWalk.modules.time.year() === 1922 && belmontWalk.stats().settled);
      await clear("Go back in time, in 1922");
      await aCard(page);
      await page.waitForTimeout(600);
      await clear("a card in 1922");
      await need("a card covers the way back to today", wait(() => { const on = e => e?.checkVisibility() && (r => e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)))(e.getBoundingClientRect()); return on(document.querySelector("#yearsClose")) || [...document.querySelectorAll(".banner")].some(b => /Back to today/.test(b.textContent) && on(b)); }).then(() => true));
      await press("#info .close");
      // An old town map, three taps from the first screen.
      await press('#yearMaps button:text-is("1931")');
      await need("the map of 1931 does not open from Go back in time", wait(() => document.querySelector("#cityMap").open && document.querySelector("#cityOld").value === "1931").then(() => true));
      await press("#cityClose");
      await press("#yearsClose");
      if (await page.locator("#years").isVisible() || await is(() => belmontWalk.modules.time.year() < 2000)) problems.push("closing Go back in time does not go back to today");
      // 7: share this spot, and only what is on record.
      await line("share");
      if (!await page.locator("#share [data-here=photo]").isVisible()) problems.push("Share this spot has no Street photo");
      await shut(page);
      await line("real");
      await press("#records");
      if ((await at()).mode !== "geometry") problems.push("the switch in What is real? does not show only records");
      await press("#records");
      await shut(page);

      // The next trains: the time in the Menu, and the card of a station.
      await line("trains");
      await press('#trains [data-station="Belmont"]');
      await need("the panel Trains opens no station card", wait(() => /Belmont station/.test(document.querySelector("#info").innerText)).then(() => true));
      await page.waitForTimeout(300);
      await clear("a station's card");
      await press("#info .close");
      // A guided walk, from Where to?. Its card covers nothing, also with the text folded away, at a corner, and with a panel over it.
      await press("#whereButton");
      await press("#walkList [data-walk=trees-and-water]");
      await wait(() => document.querySelector("#walkCard")?.checkVisibility() && !document.querySelector("#walkFade.on") && !belmontWalk.modules.walks.open()?.moving);
      await page.waitForTimeout(700);
      await clear("a guided walk");
      await shot("walk");
      if (await page.locator("#walkFold").isVisible()) await press("#walkFold"), await page.waitForTimeout(200), await clear("a guided walk, folded");
      if (!await page.locator("#walk").isVisible()) problems.push("a guided walk hides Walk for good");
      await is(() => belmontWalk.ctx.emit("end"));
      await page.waitForTimeout(300);
      await clear("a guided walk, with Turn around");
      await line("settings");
      await clear("a guided walk, with Settings open");
      await shut(page);
      await press("#walkClose");
      // Old links open what they always did.
      if (!process.env.CI) for (const [link, what, test] of [["?view=roof#belmont-center", "from above", () => belmontWalk.ctx.state.view === "roof"], ["?year=1922#cushing-square", "in 1922", () => belmontWalk.modules.time.year() === 1922],
        ["?mode=geometry#belmont-center", "with records only", () => belmontWalk.ctx.state.mode === "geometry"], ["?walk=waverley-square", "on a guided walk", () => document.querySelector("#walkCard")?.checkVisibility()]]) {
        await visit(link);
        await wait(test).catch(() => problems.push(`the link ${link} does not open ${what}`));
        await clear("the link " + link);
      }
    } catch (e) {
      problems.push(said(e));
      await shot("failed");
    }
    await report("the first screen at " + size, page, problems);
  }
}

// ---------- a phone held sideways ----------

/** What lies over each of these, or is cut off by the screen: {"#yearsClose": "toolbar"}; "not there" when it is not drawn. */
const hidden = (page, list) => page.evaluate(list => Object.fromEntries(list.flatMap(q => {
  const e = document.querySelector(q), r = e?.getBoundingClientRect(), by = new Set();
  if (!r?.width || getComputedStyle(e).visibility === "hidden") return [[q, "not there"]];
  // Round corners show what is behind, so the points keep to a diamond. What an element stands on does not cover it.
  for (let u = 0.1; u < 1; u += 0.1) for (let v = 0.1; v < 1; v += 0.1) if (Math.abs(u - 0.5) + Math.abs(v - 0.5) < 0.46) {
    const t = document.elementFromPoint(r.left + r.width * u, r.top + r.height * v);
    if (!t) by.add("the edge of the screen");
    else if (!e.contains(t) && (!t.contains(e) || t.matches("body,html"))) by.add(t.closest("[id]")?.id || t.className);
  }
  return by.size ? [[q, [...by].join(" and ")]] : [];
})), list);
async function sidewaysChecks() {
  const {page, problems} = await open();
  const visit = async (link, [w, h]) => {
    await page.goto("about:blank");
    await page.setViewportSize({width: w, height: h});
    await page.goto(`${origin}/walk/${link}`);
    await page.waitForFunction(() => window.belmontWalk?.ready && belmontWalk.stats().settled && document.querySelector("#cover").hidden, null, {timeout: 90000 * SLOW, polling: 500});
    await page.waitForTimeout(500);
  };
  const clear = async (what, ...list) => {
    const got = await hidden(page, list);
    if (Object.keys(got).length) problems.push(`${what}, covered: ${JSON.stringify(got)}`);
  };
  const shot = name => page.screenshot({path: join(options.out, `sideways-${name}.jpg`), type: "jpeg", quality: 80});
  const SIDEWAYS = [844, 390], OTHERS = [[932, 430], [740, 360], [667, 375]], TOP = ["#whereButton", "#menuButton"];
  const onSizes = async test => {
    for (const size of [SIDEWAYS, ...OTHERS]) {
      await page.setViewportSize({width: size[0], height: size[1]});
      await page.waitForTimeout(400);
      await test(size.join("x"));
    }
    await page.setViewportSize({width: SIDEWAYS[0], height: SIDEWAYS[1]});
    await page.waitForTimeout(400);
  };
  try {
    // The years, with their colors: the year, its close button and the street stay in view.
    await visit("?year=1900#1909.2,-2375.9,64", SIDEWAYS);
    await page.locator("#yearAges").check();
    await onSizes(size => clear(`the years at ${size}`, "#yearsClose", "#yearPlay", "#yearNow", "#yearRange", "#go", ...TOP));
    await shot("years");
    // The town map with an old map, a layer and the age colors: every key can be reached.
    await page.evaluate(() => document.querySelector("#map").click());
    await page.locator("#cityOld").selectOption("1905");
    await page.locator("#cityLayer").selectOption("zoning");
    await page.waitForFunction(() => document.querySelectorAll("#cityLayerKey li").length, null, {timeout: 15000 * SLOW});
    await onSizes(size => clear(`the town map at ${size}`, "#cityLayerKey summary", "#cityOld", "#cityLayer", "#cityClose", "#cityPick"));
    const was = await page.evaluate(() => document.querySelector("#cityLayerKey").open);
    await page.locator("#cityLayerKey summary").click();
    if (await page.evaluate(() => document.querySelector("#cityLayerKey").open) === was) problems.push("the zoning key does not answer a tap");
    await page.evaluate(() => (document.querySelector("#cityLayerKey").open = true));
    await shot("map");
    const last = await page.evaluate(() => {
      const box = document.querySelector(".cityNotes"), key = document.querySelector("#cityOldKey");
      box.scrollTop = box.scrollHeight;
      return key.getBoundingClientRect().bottom <= document.querySelector(".cityTools").getBoundingClientRect().top;
    });
    if (!last) problems.push("the end of the old map's key stays under the lists");
    // A building's card.
    await visit("?view=roof#789,925,30", SIDEWAYS);
    await page.evaluate(() => {
      const {modules, ctx} = belmontWalk, at = modules.movement.position();
      modules.ui.card(ctx.W.selected = modules.buildings.near(at.x, at.y, 300)[0]);
    });
    await onSizes(async size => {
      await clear(`a building's card at ${size}`, "#info .close", "#go", "#whereButton");
      const under = await page.evaluate(() => { // the words of the title, without the room kept free for the close button
        const words = document.createRange(), x = document.querySelector("#info .close").getBoundingClientRect();
        words.selectNodeContents(document.querySelector("#info h2"));
        return [...words.getClientRects()].some(r => r.right > x.left && r.left < x.right && r.bottom > x.top && r.top < x.bottom);
      });
      if (under) problems.push(`the title of a card lies under its close button at ${size}`);
    });
    await shot("card");
    await page.locator("#info .close").click();
    await clear("with the card closed", "#go", "#map", ".banner:not([hidden])", ...TOP);
    // Between two stops of a guided walk the words lie clear of the card and the bars.
    await visit("?walk=belmont-center", SIDEWAYS);
    for (let k = 0; k < 4; k++) {
      await page.waitForFunction(() => !document.querySelector("#walkFade.on"), null, {timeout: 20000 * SLOW});
      await page.locator("#walkNext").click();
      const under = await page.evaluate(() => {
        const t = document.querySelector("#walkFade p").getBoundingClientRect();
        return ["#walkCard", "#whereButton", "#menuButton", "#go", "#map", ".banner"].filter(q => {
          const e = document.querySelector(q), r = e.getBoundingClientRect();
          return r.width && getComputedStyle(e).visibility !== "hidden" && r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top;
        }).concat(t.left < 0 || t.top < 0 ? ["the edge of the screen"] : []);
      });
      if (under.length) problems.push(`the title of stop ${k + 2} lies under ${under}`);
      if (k === 1) await page.waitForTimeout(600), await shot("walk");
    }
    // Upright: a long street name in full, and a name where a link with none meets a named street.
    for (const [link, name] of [["#-8766.2,4187.6,343", "Metropolitan Pkwy North"], ["#-3396.4,-2697.8,351", "Lexington St"]]) {
      await visit(link, [390, 844]);
      const got = await page.evaluate(() => (e => ({text: e.textContent, cut: e.scrollWidth > e.clientWidth}))(document.querySelector("#vicinity b")));
      if (got.text !== name || got.cut) problems.push(`the name under the round map says ${JSON.stringify(got)}, not all of ${name}`);
    }
  } catch (e) {
    problems.push(said(e));
  }
  await report("a phone held sideways", page, problems);
}

// ---------- over and under the two bridges over Route 2 ----------

// Links with no level: both east sidewalks, Route 2 below both bridges each way, and one that looks neither way.
const OPEN = [["#-814.6,5853.3,352", "Park Avenue", "over"], ["#3976.2,4011.5,45", "Pleasant Street", "over"], ["#-847.5,5858.2,103", "Concord Turnpike", "under"],
  ["#-847.5,5858.2,283", "Concord Turnpike", "under"], ["#3935.0,4010.0,111", "Concord Turnpike", "under"], ["#3935.0,4010.0,291", "Concord Turnpike", "under"], ["#-847.5,5858.2,45", "Park Avenue", "over"]];

async function bridgeChecks() {
  const {page, problems} = await open(), geometry = options.mode === "geometry";
  const visit = async ([x, y, h]) => {
    await page.goto("about:blank");
    await page.goto(`${origin}/walk/${geometry ? "?mode=geometry" : ""}#${x.toFixed(1)},${y.toFixed(1)},${h.toFixed(0)}`);
    await page.waitForFunction(() => window.belmontWalk?.ready && belmontWalk.stats().settled && document.querySelector("#cover").hidden, null, {timeout: 90000 * SLOW, polling: 500});
    await page.waitForTimeout(1000);
  };
  try {
    const links = [];
    // For each bridge: where to open, and two places off the street, on the east sidewalk and over an outer lane of Route 2.
    for (const [n, near, spots] of [[0, [-959, 5917, 104], [[-814.6, 5853.3, 352], [-847.5, 5858.2, 103]]], [1, [3814, 4082, 111], [[3976.2, 4011.5, 45], [3935, 4010, 111]]]]) {
      await visit(near);
      const got = await page.evaluate(([n, spots]) => {
        const {ctx, modules} = belmontWalk, {THREE, data} = ctx, d = data.decks.list[n], mv = modules.movement, ground = data.terrain.surface, out = {name: d.name, wrong: [], walks: []};
        const eye = 5.5, mid = at => data.decks.top(d, at, 2, 0.5), turn = (dx, dy) => (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360, r = v => Math.round(v * 10) / 10;
        // Stand on the street at (x, y) that runs the way (dx, dy), as after a click on it.
        const start = (x, y, dx, dy, on) => {
          mv.goTo(x, y, turn(dx, dy), on);
          if (!on) mv.goStreet(x, y);
          mv.frame(0);
        };
        // Along a street from before the bridge to past it, 5 ft at a time.
        const walk = (what, from, dx, dy, far, over) => {
          start(...from, dx, dy);
          let last = null, on = 0, most = 0, least = Infinity;
          for (let s = 0; s < far; s += 5) {
            const {x, y} = mv.position(), z = ctx.camera.position.y - eye, hit = data.decks.at(x, y), want = hit && over ? hit.base : ground(x, y);
            if (Math.abs(z - want) > 0.1) out.wrong.push(`${what}: ${r(z - want)} ft off the ${over ? "bridge" : "road"} at ${r(x)},${r(y)}`);
            if (last !== null) most = Math.max(most, Math.abs(z - last));
            if (hit) on++, least = Math.min(least, hit.base - 3.8 - z);
            last = z;
            mv.stepBy(5);
            mv.frame(0);
          }
          const end = mv.position(), gone = (end.x - from[0]) * dx + (end.y - from[1]) * dy;
          if (on < (over ? d.long / 5 - 4 : 12) || gone < far * 0.8) out.wrong.push(`${what}: the walk did not cross (${on} steps on or under it, ${r(gone)} ft of ${far})`);
          if (most > 1) out.wrong.push(`${what}: a jump of ${r(most)} ft between two steps`);
          if (!over && least < 13) out.wrong.push(`${what}: only ${r(least)} ft of room`);
          out.walks.push(what);
        };
        const [ux, uy] = d.u, [cx, cy] = d.c, a = mid(0), b = mid(d.long);
        for (const side of [-20, 20]) { // the two halves of the street on top
          walk(`over, ${side < 0 ? "west" : "east"} half, north`, [a[0] - ux * 30 + cx * side, a[1] - uy * 30 + cy * side], ux, uy, d.long + 60, true);
          walk(`over, ${side < 0 ? "west" : "east"} half, south`, [b[0] + ux * 30 + cx * side, b[1] + uy * 30 + cy * side], -ux, -uy, d.long + 60, true);
        }
        d.below.forEach((v, i) => { // and the two halves of Route 2
          const m = mid(v);
          walk(`under, ${i ? "north" : "south"} half, east`, [m[0] - cx * 150, m[1] - cy * 150], cx, cy, 300, false);
          walk(`under, ${i ? "north" : "south"} half, west`, [m[0] + cx * 150, m[1] + cy * 150], -cx, -cy, 300, false);
        });
        // Off the street, sideways with A and D: the railing holds a walker on the bridge, and the end wall holds one below it.
        const press = (type, key) => document.body.dispatchEvent(new KeyboardEvent(type, {key, code: "Key" + key.toUpperCase(), bubbles: true}));
        const sideways = (what, key, x, y, dx, dy, over) => {
          start(x, y, dx, dy, over ? "over" : "under");
          const from = mv.position(), z0 = ctx.camera.position.y;
          press("keydown", key);
          for (let i = 0; i < 300; i++) mv.frame(0.1);
          press("keyup", key);
          const to = mv.position(), hit = data.decks.at(to.x, to.y), moved = Math.hypot(to.x - from.x, to.y - from.y), fell = ctx.camera.position.y - z0;
          if (moved < 8 || !hit || over && Math.abs(fell) > 1.5 || !over && fell > 8) out.wrong.push(`${what}: after ${r(moved)} ft the walker is ${hit ? "" : "no longer "}at the bridge, ${r(fell)} ft higher`);
          out.walks.push(what);
        };
        const m = mid(d.long / 2);
        sideways("the west railing", "a", m[0] - cx * 20, m[1] - cy * 20, ux, uy, true);
        sideways("the east railing", "d", m[0] + cx * 20, m[1] + cy * 20, ux, uy, true);
        sideways("the south wall", "d", ...mid(d.below[0]).slice(0, 2), cx, cy, false);
        sideways("the north wall", "a", ...mid(d.below[1]).slice(0, 2), cx, cy, false);
        // Off the street on either level: the name, the link and Walk stay on that level.
        const name = {over: d.name, under: "Concord Turnpike"};
        out.links = [];
        for (const [x, y, h] of spots) for (const on of ["over", "under"]) {
          const what = `${on} the bridge at ${r(x)},${r(y)}`, hit = data.decks.at(x, y), high = () => {
            const p = mv.position(), t = data.decks.at(p.x, p.y), z = ctx.camera.position.y - eye;
            return t ? Math.abs(z - (on === "over" ? t.base : ground(p.x, p.y))) : Math.abs(z - ground(p.x, p.y));
          };
          mv.goTo(x, y, h, on);
          mv.frame(0);
          if (!hit || high() > 0.1) out.wrong.push(`${what}: opens ${r(high())} ft off its level`);
          press("keydown", "s");
          for (let i = 0; i < 5; i++) mv.frame(0.1); // a few steps back, so that the street is chosen again on foot
          press("keyup", "s");
          if (mv.street() !== name[on]) out.wrong.push(`${what}: the name is ${mv.street()}`);
          if (!ctx.link().endsWith("," + on)) out.wrong.push(`${what}: the link is ${ctx.link()}`);
          const p = mv.position();
          out.links.push({what, on, x: p.x, y: p.y, h, z: ctx.camera.position.y, name: name[on], link: ctx.link()});
          mv.setWalking(true);
          let most = 0;
          for (let i = 0, z = ctx.camera.position.y; i < 60; i++) {
            mv.frame(0.1);
            most = Math.max(most, Math.abs(ctx.camera.position.y - z), high());
            z = ctx.camera.position.y;
          }
          mv.setWalking(false);
          if (most > 1 || mv.street() !== name[on]) out.wrong.push(`${what}: Walk goes ${r(most)} ft off its level, on ${mv.street()}`);
          out.walks.push(what);
        }
        // The columns between the halves of Route 2 are solid, from both sides.
        const near = () => Math.min(...d.beam.posts.map(q => Math.hypot(q[0] - mv.position().x, q[1] - mv.position().y)));
        for (const way of [1, -1]) {
          const q = d.beam.posts[way > 0 ? 0 : d.beam.posts.length - 1];
          let least = Infinity;
          mv.goTo(q[0] - cx * way * 12, q[1] - cy * way * 12, turn(cx * way, cy * way), "under");
          mv.frame(0);
          press("keydown", "w");
          for (let i = 0; i < 300; i++) mv.frame(0.1), (least = Math.min(least, near()));
          press("keyup", "w");
          if (!(least > 2.4 && least < 6)) out.wrong.push(`the columns, going ${way > 0 ? "east" : "west"}: the walker comes within ${r(least)} ft of the middle of one`);
          out.walks.push("columns " + way);
        }
        // What is drawn on and beside Route 2 is at the height that cars, people and trees stand at.
        const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
        // The street section in Illustrated, which taps pass through, and the ground with its colors in Geometry.
        const drawn = [], block = ctx.world.getObjectByName("street section");
        (block || ctx.world).traverse(o => o.isMesh && (block || /^(ground|mapped ground) /.test(o.name)) && drawn.push(o));
        let hits = 0;
        for (const v of d.below) for (let o = -150; o <= 150; o += 25) for (const e of [-40, -25, 0, 25, 40]) {
          const p = mid(v + e), x = p[0] + cx * o, y = p[1] + cy * o, over = data.decks.at(x, y), g = ground(x, y);
          ray.set(new THREE.Vector3(x, over ? over.base - 5 : g + 12, -y), down);
          ray.far = 30;
          const found = [];
          for (const m of drawn) THREE.Mesh.prototype.raycast.call(m, ray, found);
          const z = Math.max(...found.map(h => h.point.y - g));
          if (!found.length) continue;
          hits++;
          if (z < -0.4 || z > 0.7) out.wrong.push(`the drawn ground is ${r(z)} ft off what stands on it at ${r(x)},${r(y)}`);
        }
        // Nothing laid on the ground comes up through a deck where it leaves the ground. (A curb may end up to a foot past the joint.)
        for (const end of [0, 1]) for (const v of [1.5, 3, 4.5, 6, 8, 11, 15]) for (let j = 0; j < 5; j++) for (const s of j % 2 ? [0.1, 0.3, 0.5, 0.7, 0.9] : [0.5]) {
          const [x, y, top] = data.decks.top(d, end ? d.long - v : v, j, s), found = [];
          ray.set(new THREE.Vector3(x, top + 5, -y), down);
          for (const m of drawn) THREE.Mesh.prototype.raycast.call(m, ray, found);
          const z = Math.max(...found.map(h => h.point.y - top));
          if (z > 0.15) out.wrong.push(`the ground comes ${r(z)} ft up through the deck at ${r(x)},${r(y)}`);
        }
        // The beam over the columns reaches the underside of the deck: looking up, the underside comes before the top of the beam (2.8 ft).
        const body = [], {a: p0, b: p1} = d.beam;
        ctx.world.traverse(o => o.isMesh && o.name === "Bridge body" && body.push(o));
        for (let t = 0.02; body.length && t < 1; t += 0.06) {
          const [x, y] = [0, 1].map(i => p0[i] + (p1[i] - p0[i]) * t + 0.2 * d.u[i]), found = [];
          ray.set(new THREE.Vector3(x, d.beam.a[2] - 6, -y), new THREE.Vector3(0, 1, 0));
          ray.far = 40;
          for (const m of body) THREE.Mesh.prototype.raycast.call(m, ray, found);
          const z = found.map(h => h.point.y).sort((a, b) => a - b);
          if (!(z[1] - z[0] < 2.7)) // z[0] is the bottom of the beam
            out.wrong.push(`the beam ends below the deck at ${r(x)},${r(y)}`);
        }
        if (hits < 60) out.wrong.push(`only ${hits} of 130 places on the drawn ground were found`);
        out.hits = hits;
        return out;
      }, [n, spots]);
      problems.push(...got.wrong.slice(0, 6).map(w => `${got.name}, ${w}`));
      if (got.walks.length !== 18) problems.push(`${got.name}: ${got.walks.length} walks of 18`);
      // One link of each level, in the page's own kind, and for the other bridge in the kind with a latitude.
      for (const l of got.links.slice(0, 2)) links.push({...l, at: got.name, hash: n ? writeAt(l.x, l.y, l.h, l.on) : "#" + l.link.split("#")[1]});
      await page.evaluate(at => belmontWalk.goTo(...at), near);
      await page.waitForTimeout(1500);
      await page.screenshot({path: join(options.out, `bridge-${n}-${options.size}-${options.mode}.jpg`), type: "jpeg", quality: 80});
    }
    // Off the top of the bank at Beatrice Circle: a free walk stops at the edge.
    const fall = await page.evaluate(() => {
      const {ctx, modules} = belmontWalk, mv = modules.movement, press = type => document.body.dispatchEvent(new KeyboardEvent(type, {key: "w", code: "KeyW", bubbles: true}));
      mv.goTo(540, 5500, 51);
      mv.frame(0);
      let most = 0;
      press("keydown");
      for (let i = 0, z = ctx.camera.position.y, p = mv.position(); i < 200; i++) {
        mv.frame(0.05);
        const q = mv.position(), far = Math.hypot(q.x - p.x, q.y - p.y);
        if (far > 0.05) most = Math.max(most, Math.abs(ctx.camera.position.y - z) / far);
        [z, p] = [ctx.camera.position.y, q];
      }
      press("keyup");
      return most;
    });
    if (fall > 1.6) problems.push(`the bank at Beatrice Circle: a free walk goes down ${fall.toFixed(1)} ft in 1`);
    // The town map: a tap where the two cross means the street on top, at any size of screen, and a tap beside the bridge means Route 2.
    for (const n of [0, 1]) {
      const spots = await page.evaluate(n => {
        const d = belmontWalk.ctx.data.decks.list[n], [cx, cy] = d.c;
        return [...d.below.flatMap(v => [-20, 0, 20].map(o => [v, o, d.name])), [d.below[0], 400, "Concord Turnpike"]].map(([v, o, name]) => {
          const [x, y] = belmontWalk.ctx.data.decks.top(d, v, 2, 0.5);
          return {x: x + cx * o, y: y + cy * o, name};
        });
      }, n);
      await page.locator("#map").click();
      const box = await page.locator("#cityCanvas").boundingBox();
      for (const q of spots.reverse()) { // the last one is at the bridge
        const [px, py] = await page.evaluate(q => belmontWalk.modules.ui.cityMap().view().toScreen(q.x, q.y), q);
        await (width < 600 ? page.touchscreen.tap(box.x + px, box.y + py) : page.mouse.click(box.x + px, box.y + py));
        const said = await page.locator("#cityPick").innerText();
        if (said !== q.name) problems.push(`the town map at ${q.x.toFixed(0)},${q.y.toFixed(0)} says ${said}, not ${q.name}`);
      }
      await page.locator("#cityGo").click();
      const got = await page.evaluate(() => {
        const {ctx, modules} = belmontWalk;
        modules.movement.frame(0);
        return {on: ctx.state.level, name: modules.movement.street()};
      });
      if (got.on !== "over" || got.name !== spots[spots.length - 1].name) problems.push(`Go here at the bridge of ${spots[spots.length - 1].name} leads ${got.on} it, on ${got.name}`);
    }
    // A link that does not say the level opens on the road that runs the way the visitor looks, else on the one on top.
    for (const [hash, name, on] of OPEN) {
      const got = await page.evaluate(async hash => {
        location.hash = hash;
        await new Promise(done => setTimeout(done, 200));
        belmontWalk.modules.movement.frame(0);
        return {on: belmontWalk.ctx.state.level, name: belmontWalk.modules.movement.street()};
      }, hash);
      if (got.on !== on || got.name !== name) problems.push(`${hash} opens ${got.on} the bridge, on ${got.name}`);
    }
    for (const [hash, name, on] of [OPEN[0], OPEN[1], OPEN[5]]) links.push({hash, name, on, at: "no level in the link", what: on});
    // A link opened afresh, as by a reload, stands on the same level.
    for (const l of links) {
      await page.goto("about:blank");
      await page.goto(`${origin}/walk/${geometry ? "?mode=geometry" : ""}${l.hash}`);
      await page.waitForFunction(() => window.belmontWalk?.ready, null, {timeout: 90000 * SLOW, polling: 250});
      const now = await page.evaluate(() => (belmontWalk.modules.movement.frame(0), {z: belmontWalk.ctx.camera.position.y, on: belmontWalk.ctx.state.level, name: belmontWalk.modules.movement.street()}));
      if (now.on !== l.on || l.z && Math.abs(now.z - l.z) > 1 || now.name !== l.name) problems.push(`${l.at}, ${l.what}: ${l.hash} opens ${now.on} the bridge at ${now.z.toFixed(1)} ft, on ${now.name}`);
    }
  } catch (e) {
    problems.push(said(e));
  }
  await report("the bridges over Route 2", page, problems);
}

// ---------- the drone ----------

/** What the drone and the jet pack have in common (cockpit.mjs): the card with its buttons, the keys while a panel is open, and random flights. */
function cockpitChecks(page, problems, size, kind, id) {
  const touch = size.width < 600;
  const wait = (what, test, arg) => page.waitForFunction(test, arg, {timeout: 60000 * SLOW, polling: 200}).catch(async () => problems.push(`${what} (${await busy(page)}): ` + await page.evaluate(kind => {
    const d = belmontWalk.modules.flight[kind](), s = d?.state();
    return s ? `at ${Math.round(s.x)}, ${Math.round(s.y)}, ${Math.round(s.z)} ft up; the town below is ${d.air.covers(s.x, s.y) ? "" : "not "}there, the picture of the roofs is ${d.air.fresh() ? "" : "not "}up to date` : "it is not flying";
  }, kind)));
  // Whatever words the buttons show, none leaves the card or the screen, is cut, or lies under a pad or anything else, at all sizes.
  const bare = () => page.evaluate(([parts, id]) => {
    const all = [...document.querySelectorAll(parts + `,#${id} :is(button,p,output),#${id}Pads :is(div,button),#notice`)].filter(e => e.checkVisibility() && e.offsetWidth), R = e => e.getBoundingClientRect(), name = e => e.id || e.dataset.stick || e.dataset.lift || e.className || e.tagName, bad = [], card = R(document.querySelector("#" + id));
    all.forEach((e, k) => {
      const a = R(e), inside = e.closest("#" + id);
      if (a.left < -1 || a.top < -1 || a.right > innerWidth + 1 || a.bottom > innerHeight + 1 || (inside && (a.right > card.right || a.bottom > card.bottom))) bad.push(name(e) + " leaves the card or the screen");
      if (inside && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1)) bad.push(name(e) + " is cut");
      if (e.matches(`#${id} button,#${id}Pads :is(div,button)`) && Math.min(a.width, a.height) < 43.5) bad.push(name(e) + " is too small");
      for (const f of all.slice(k + 1)) if (!e.contains(f) && !f.contains(e)) {
        const b = R(f);
        if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) bad.push(`${name(e)} and ${name(f)} lie on each other`);
      }
    });
    return bad;
  }, [PARTS, id]);
  // The pads stand over the credits by their real height, which the page measures before it paints. On a slow machine this script can look sooner than that.
  const settle = async w => {
    await wait("the pads do not stand over the credits at a width of " + w, w => innerWidth === w && parseFloat(document.documentElement.style.getPropertyValue("--foot")) === document.querySelector(".foot").offsetHeight, w);
    await drawn();
  };
  // `parts` are the buttons and numbers by the end of their id, and the longest thing each says. The first two come with `words`.
  const fits = async (words, [one, two] = ["Land", "Eye"], numbers = [["High", "400"], ["Fast", "42"]]) => {
    const sizes = touch ? [[430, 932], [390, 844], [844, 390], [667, 375], [375, 667], [568, 320], [320, 568]] : [[1280, 720], [1024, 768], [700, 800], [1000, 500], [1240, 600]];
    for (const [w, h] of sizes) {
      await page.setViewportSize({width: w, height: h});
      await settle(w);
      // Every name of a street in the town, under the round map. The longest two stay for what comes next.
      const sign = names => page.evaluate(names => {
        const v = document.querySelector("#vicinity"), {shortName} = belmontWalk.modules.ui;
        return (names || [...new Set(belmontWalk.ctx.data.streets.paths.map(p => p[0]).filter(Boolean))].flatMap(n => [shortName(n), "Near " + shortName(n)])).filter(name => {
          v.innerHTML = `<b>${name}</b><small>Belmont Public Library</small>`;
          const b = v.firstChild;
          return b.scrollHeight > b.clientHeight + 2 || b.scrollWidth > b.clientWidth + 1;
        });
      }, names);
      const cut = await sign();
      if (cut.length) problems.push(`the names of ${cut.length} streets are cut at ${w}x${h} (${kind}): ${cut.slice(0, 5).join(", ")}`);
      await sign(["Near Metropolitan Pkwy North"]);
      // On a small phone the words about the pads stand in the place of the buttons, so the card is looked at with them and without.
      for (const told of touch ? [true, false] : [false]) for (const [land, eye] of words) {
        if (touch) await page.evaluate(([id, told]) => document.getElementById(id + "Help").hidden === told && document.getElementById(id + "How").click(), [id, told]);
        await page.waitForTimeout(100);
        await page.evaluate(([id, land, eye]) => {
          for (const [name, text] of [["Land", land], ["Eye", eye], ["High", "400"], ["Fast", "42"]]) document.getElementById(id + name).textContent = text;
        }, [id, land, eye]);
        const bad = await bare();
        if (bad.length) problems.push(`the buttons of the ${kind} at ${w}x${h} (${told ? "with the words about the pads" : land}): ${bad.join(", ")}`);
        const card = await page.evaluate(id => { const e = document.getElementById(id); return [e.offsetHeight, e.querySelector(".acts").checkVisibility(), e.querySelector(".help").checkVisibility()]; }, id);
        const small = touch && (w < 390 || h < 390);
        if (small && told === card[1]) problems.push(`the words of the ${kind} at ${w}x${h} do not take the place of the buttons`);
        if (small && card[0] > 125) problems.push(`the card of the ${kind} at ${w}x${h} is ${card[0]} px high`);
        if (!touch && (card[2] || !card[1])) problems.push(`with a mouse the card of the ${kind} at ${w}x${h} shows the words about the pads, or no buttons`);
      }
      // With larger letters, as on some phones, the credits take more lines. All of it moves up, and the link in the credits still works.
      // What a notice says for a few seconds may lie on the card then.
      await page.evaluate(() => { document.querySelector(".foot").style.fontSize = "18px"; document.querySelector("#notice").hidden = true; });
      await settle(w);
      const bad = await bare();
      if (!await page.evaluate(() => { const a = document.querySelector(".foot a").getBoundingClientRect(); return document.elementFromPoint(a.left + a.width / 2, a.top + a.height / 2)?.closest(".foot a"); })) bad.push("the link in the credits is covered");
      if (bad.length) problems.push(`the buttons of the ${kind} at ${w}x${h} with large credits: ${bad.join(", ")}`);
      await page.evaluate(() => { document.querySelector(".foot").style.fontSize = ""; });
    }
    if (touch) {
      // Somebody who uses only one pad gets the buttons too, some seconds later.
      await page.evaluate(id => document.getElementById(id + "Help").hidden && document.getElementById(id + "How").click(), id);
      const b = await page.locator(`#${id}Pads > div`).first().boundingBox();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await page.mouse.down();
      await drawn();
      await page.mouse.up();
      await wait(`one pad of the ${kind} was used, and the buttons stay away`, id => document.querySelector(`#${id} .acts`).checkVisibility(), id);
    }
    await page.setViewportSize(size);
    if (touch) await page.evaluate(id => document.getElementById(id + "Help").hidden && document.getElementById(id + "How").click(), id); // as at the start
  };
  // The compass: it says and shows the way the picture looks, and a press turns to north. `key`: what the flyer calls its heading.
  const compass = async key => {
    const north = `#${id}Pads .north`, face = deg => page.evaluate(([kind, key, a]) => { const d = belmontWalk.modules.flight[kind](); d.put({...d.state(), [key]: a}); }, [kind, key, deg * Math.PI / 180]);
    const says = (words, name) => wait(`the compass does not say "${words}" and "${name}"`, ([q, words, name]) => { const b = document.querySelector(q); return b.innerText.trim().endsWith(words) && b.getAttribute("aria-label").includes(name); }, [north, words, name]);
    for (const [deg, words, name] of [[45, "Facing NE", "Facing north-east"], [180, "Facing S", "Facing south."], [262, "Facing W", "Facing west."]]) {
      await face(deg);
      await says(words, name);
    }
    // The dial is turned back by the heading, so N on it points to the north, and W stands on the horizon just right of the middle.
    const [dial, west] = await page.evaluate(q => [document.querySelector(q + " svg g").getAttribute("transform"), [...document.querySelectorAll("#skyNames:not([hidden]) i:not([hidden])")].map(e => e.textContent).join()], north);
    const off = ((Number(/-?[\d.]+/.exec(dial)[0]) + 262) % 360 + 360) % 360;
    if (Math.min(off, 360 - off) > 1) problems.push(`the dial of the ${kind} is off by ${off} degrees`);
    if (west && west !== "W") problems.push(`facing west, the ${kind} shows ${west} on the horizon`);
    for (const reducedMotion of ["reduce", "no-preference"]) {
      await page.emulateMedia({reducedMotion});
      await face(120);
      await says("Facing SE", "Facing south-east");
      await page.locator(north).click();
      await wait("the compass does not turn to north", ([kind, key]) => Math.abs(Math.sin(belmontWalk.modules.flight[kind]().state()[key])) < 0.03 && Math.cos(belmontWalk.modules.flight[kind]().state()[key]) > 0, [kind, key]);
      await says("Facing N", "Facing north.");
    }
    await page.emulateMedia({reducedMotion: null});
  };
  // Two pictures: the camera stands where the walk puts it only once the next one is drawn, and on a slow machine that takes longer than any fixed time.
  const drawn = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  // The same keys and pads for both (flykeys.mjs): up, down, ahead, round, and fast after two seconds ahead. `slow`: ft a second at most before that.
  const hands = async slow => {
    const press = (name, on, far = 4) => touch ? page.evaluate(([id, name, on, far]) => {
      const pad = document.querySelector(`#${id}Pads ${name === "ahead" ? "[data-stick]" : `[data-lift=${name}]`}`), b = pad.getBoundingClientRect(), send = (type, y) => pad.dispatchEvent(new PointerEvent(type, {pointerId: 7, pointerType: "touch", bubbles: true, cancelable: true, clientX: b.left + b.width / 2, clientY: y}));
      pad.setPointerCapture = () => {};
      if (on) send("pointerdown", b.top + b.height / 2), name === "ahead" && send("pointermove", b.top + far);
      else send("pointerup", b.top + far);
    }, [id, name, on, far]) : page.keyboard[on ? "down" : "up"]({up: "Space", down: "q", ahead: "w"}[name]);
    const state = () => page.evaluate(kind => belmontWalk.modules.flight[kind]().state(), kind), over = ([kind, ft]) => { const s = belmontWalk.modules.flight[kind]().state(); return s.z - belmontWalk.ctx.data.terrain.surface(s.x, s.y) > ft; };
    const still = kind => { const s = belmontWalk.modules.flight[kind]().state(); return !s.landed && Math.hypot(s.vx, s.vy, s.vz) < 0.3; };
    await press("up", true);
    await wait(`the ${kind} does not climb`, over, [kind, 90]);
    await press("up", false);
    await wait(`the ${kind} does not hover`, still, kind);
    let was = await state();
    await press("down", true);
    await wait(`the ${kind} does not sink`, ([kind, z]) => belmontWalk.modules.flight[kind]().state().z < z - 8, [kind, was.z]);
    await press("down", false);
    await wait(`the ${kind} does not hover again`, still, kind);
    // High over the roofs, the round pad well forward but not at its edge: slow at first, and fast by itself.
    await page.evaluate(kind => { const d = belmontWalk.modules.flight[kind](), s = d.state(); d.put({x: s.x, y: s.y, z: belmontWalk.ctx.data.terrain.surface(s.x, s.y) + 250}); }, kind);
    was = await state();
    await press("ahead", true, touch ? (await page.locator(`#${id}Pads [data-stick]`).boundingBox()).height * 0.17 : 4);
    await wait(`the ${kind} does not fly ahead`, ([kind, x, y]) => { const s = belmontWalk.modules.flight[kind]().state(); return Math.hypot(s.x - x, s.y - y) > 12; }, [kind, was.x, was.y]);
    const first = await state();
    if (Math.hypot(first.vx, first.vy) > slow + 1) problems.push(`a short push makes the ${kind} fast: ${Math.hypot(first.vx, first.vy)}`);
    await wait(`the ${kind} does not get fast by itself`, ([kind, v]) => { const s = belmontWalk.modules.flight[kind]().state(); return Math.hypot(s.vx, s.vy) > v; }, [kind, slow * 1.5]);
    await press("ahead", false);
    await wait(`the ${kind} does not stop`, still, kind);
    const now = await state();
    if (Math.hypot(now.x - was.x, now.y - was.y) < 60) problems.push(`the ${kind} went nowhere`);
    if (touch) {
      // The words about the pads: gone once each was used, and back with a tap.
      const shown = () => page.evaluate(id => !document.getElementById(id + "Help").hidden, id), gone = !await shown();
      await page.evaluate(id => document.getElementById(id + "How").click(), id);
      if (!gone || !await shown()) problems.push(`the words about the pads of the ${kind} do not go and come back`);
      return;
    }
    // The pad and the button work with a mouse too. At its edge the pad is fast at once.
    const pad = await page.locator(`#${id}Pads [data-stick]`).boundingBox(), up = await page.locator(`#${id}Pads [data-lift=up]`).boundingBox();
    await page.mouse.move(pad.x + pad.width / 2, pad.y + pad.height / 2);
    await page.mouse.down();
    await page.mouse.move(pad.x + pad.width / 2, pad.y + 3);
    if (!await page.evaluate(kind => belmontWalk.modules.flight[kind]().pads.stick?.fast, kind)) problems.push("the edge of a pad is not fast");
    await page.mouse.up();
    await page.mouse.move(up.x + up.width / 2, up.y + up.height / 2);
    await page.mouse.down();
    await wait(`Up does not lift the ${kind} with a mouse`, ([kind, z]) => belmontWalk.modules.flight[kind]().state().z > z + 20, [kind, now.z]);
    await page.mouse.up();
    for (const [key, way, sign] of [["ArrowLeft", "turn", -1], ["ArrowRight", "turn", 1], ["a", "side", -1], ["d", "side", 1], ["s", "ahead", -1]]) {
      await wait(`the ${kind} does not hover before ${key}`, still, kind);
      const s = await state(), a = s.yaw ?? s.heading;
      await page.keyboard.down(key);
      await wait(`${key} does not move the ${kind}`, ([kind, s, a, way, sign]) => {
        const d = belmontWalk.modules.flight[kind]().state(), dx = d.x - s.x, dy = d.y - s.y;
        return sign * (way === "turn" ? (d.yaw ?? d.heading) - a : way === "side" ? dx * Math.cos(a) - dy * Math.sin(a) : dx * Math.sin(a) + dy * Math.cos(a)) > (way === "turn" ? 0.1 : 3);
      }, [kind, s, a, way, sign]);
      await page.keyboard.up(key);
    }
  };
  // The round map: it follows the flight, its arrow says what the compass says, it shows more from higher up, and it opens the city map and comes back.
  const roundMap = async () => {
    const place = (up, a) => page.evaluate(([kind, up, a]) => { const d = belmontWalk.modules.flight[kind](), s = d.state(); d.put({x: s.x, y: s.y, z: belmontWalk.ctx.data.terrain.surface(s.x, s.y) + up, yaw: a, heading: a}); }, [kind, up, a]);
    const feet = [];
    for (const up of [60, 350]) {
      await place(up, 1);
      await wait(`the round map does not follow the ${kind}`, ([kind, id, up]) => {
        const s = belmontWalk.modules.flight[kind]().state(), v = belmontWalk.modules.ui.roundMap().view(), dial = Number(/-?[\d.]+/.exec(document.querySelector(`#${id}Pads .north svg g`).getAttribute("transform"))[0]);
        return Math.hypot(v.x - s.x, v.y - s.y) < 3 && Math.cos(v.yaw + dial * Math.PI / 180) > 0.999 && Math.abs(v.feet - 1400 - 5 * up) < 150;
      }, [kind, id, up]);
      feet.push(await page.evaluate(() => belmontWalk.modules.ui.roundMap().view().feet));
    }
    if (!(feet[1] > feet[0] * 1.5)) problems.push("the round map shows no more from higher up: " + feet);
    const ink = await page.evaluate(() => { const c = document.querySelector("#overview"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data, seen = new Set(); for (let k = 0; k < d.length; k += 4) seen.add(d[k] >> 4 << 8 | d[k + 1] >> 4 << 4 | d[k + 2] >> 4); return seen.size; });
    if (ink < 8 || !await page.locator("#map").isVisible() || !(await page.locator("#vicinity").innerText()).trim()) problems.push(`the round map is empty or hidden for the ${kind}: ${ink} colors`);
    await page.locator("#map").click({position: {x: 30, y: 30}});
    await wait("the round map does not open the city map", () => belmontWalk.modules.ui.cityMap().isOpen());
    const was = await page.evaluate(kind => belmontWalk.modules.flight[kind]().state(), kind);
    await page.keyboard.press("Escape");
    await wait("the city map does not close", () => !belmontWalk.modules.ui.cityMap().isOpen());
    await drawn();
    const now = await page.evaluate(kind => belmontWalk.modules.flight[kind]().state(), kind);
    if (!now || Math.hypot(now.x - was.x, now.y - was.y, now.z - was.z) > 3) problems.push(`the ${kind} does not wait behind the city map`);
    if (touch) return;
    // Space climbs after the city map was closed with Escape or with a click on its ×, and where a screen reader left the keyboard on the round map.
    // It opens the map only for somebody who went to it with Tab.
    const isOpen = () => belmontWalk.modules.ui.cityMap().isOpen(), close = {Escape: () => page.keyboard.press("Escape"), "×": () => page.locator("#cityClose").click()};
    for (const way of ["Escape", "×", "a screen reader"]) {
      if (close[way]) {
        await page.locator("#map").click({position: {x: 30, y: 30}});
        await wait("the round map does not open the city map", isOpen);
        await close[way]();
        await wait("the city map does not close with " + way, () => !belmontWalk.modules.ui.cityMap().isOpen());
        await drawn();
        if (await page.evaluate(() => document.activeElement !== belmontWalk.ctx.renderer.domElement)) problems.push(`the city map, closed with ${way}, does not give the keyboard back to the view`);
      } else await page.evaluate(() => document.querySelector("#map").focus());
      const {z} = await page.evaluate(kind => belmontWalk.modules.flight[kind]().state(), kind);
      await page.keyboard.down("Space");
      await wait(`Space does not lift the ${kind} after ${way}`, ([kind, z]) => belmontWalk.modules.flight[kind]().state().z > z + 5, [kind, z]);
      await page.keyboard.up("Space");
      await drawn();
      if (await page.evaluate(isOpen)) problems.push(`Space opens the city map again after ${way}`), await page.keyboard.press("Escape");
    }
    await page.evaluate(() => { const all = [...document.querySelectorAll("button, a[href], input, select, summary, [tabindex='0']")].filter(e => e.checkVisibility({visibilityProperty: true}) && !e.disabled), k = all.indexOf(document.querySelector("#map")); all[k + 1].focus(); });
    await page.keyboard.press("Shift+Tab");
    if (await page.evaluate(() => document.activeElement.id !== "map")) problems.push("Shift and Tab do not lead to the round map, so this check shows nothing");
    await page.keyboard.press("Space");
    await wait("Space does not open the round map for somebody who went there with Tab", isOpen);
    await page.keyboard.press("Escape");
    await wait("the city map does not close", () => !belmontWalk.modules.ui.cityMap().isOpen());
    await page.evaluate(() => belmontWalk.ctx.renderer.domElement.focus());
    await wait(`the ${kind} does not hover after the city map`, kind => { const s = belmontWalk.modules.flight[kind]().state(); return Math.hypot(s.vx, s.vy, s.vz) < 0.05; }, kind);
  };
  const panels = async () => {
    // With the Menu or the search open the keys are theirs, and the flyer waits in the air.
    for (const button of ["#menuButton", "#whereButton"]) {
      await wait(`the ${kind} does not hover`, kind => { const s = belmontWalk.modules.flight[kind]().state(); return Math.hypot(s.vx, s.vy, s.vz) < 0.05; }, kind);
      await page.locator(button).click();
      const was = await page.evaluate(kind => belmontWalk.modules.flight[kind]().state(), kind);
      for (const key of ["ArrowUp", "ArrowDown", "ArrowRight"]) await page.keyboard.down(key);
      await page.waitForTimeout(1200);
      for (const key of ["ArrowUp", "ArrowDown", "ArrowRight"]) await page.keyboard.up(key);
      const far = await page.evaluate(([kind, s]) => { const d = belmontWalk.modules.flight[kind]().state(); return Math.hypot(d.x - s.x, d.y - s.y, d.z - s.z) + Math.abs((d.yaw ?? d.heading) - (s.yaw ?? s.heading)); }, [kind, was]);
      if (far > 0.5) problems.push(`the keys move the ${kind} while ${button} is open: ${far}`);
      await page.keyboard.press("Escape");
      if (touch) continue;
      // Closed with its × or with Escape, it does not open again with Space, which is the flyer's.
      for (const way of ["its ×", "Escape"]) {
        await page.locator(button).click();
        await (way === "Escape" ? page.keyboard.press("Escape") : page.locator(".panel:not([hidden]) [data-close]").first().click());
        const {z} = await page.evaluate(kind => belmontWalk.modules.flight[kind]().state(), kind);
        await page.keyboard.down("Space");
        await wait(`Space does not lift the ${kind} after ${button} was closed with ${way}`, ([kind, z]) => belmontWalk.modules.flight[kind]().state().z > z + 3, [kind, z]);
        await page.keyboard.up("Space");
        await drawn();
        if (await page.evaluate(() => !!document.body.dataset.panel)) problems.push(`Space opens ${button} again after ${way} (${kind})`), await page.keyboard.press("Escape");
      }
    }
  };
  const tried = async (what, x, y, seed) => {
    await page.evaluate(([kind, x, y]) => belmontWalk.modules.flight[kind]().put({x, y, z: belmontWalk.ctx.data.terrain.surface(x, y) + 200}), [kind, x, y]);
    await page.waitForTimeout(500);
    await wait("the city below does not load at " + what, kind => { const d = belmontWalk.modules.flight[kind](), s = d.state(); return belmontWalk.stats().settled && d.air.covers(s.x, s.y) && d.air.fresh(); }, kind);
    await page.waitForTimeout(500);
    const r = await page.evaluate(flights, {n: 70, seed, kind});
    if (r.steps < 15000 || r.bumps < 50 || r.triangles < (options.mode === "geometry" ? 100 : 500)) problems.push(`the random flights at ${what} show nothing: ${JSON.stringify(r)}`);
    problems.push(...r.faults.slice(0, 3).map(f => `${what}: ${f}`));
  };
  // Along a way, a second of flight for each frame, which is faster than anybody flies. The city below must be there all the way.
  const route = async (what, points) => {
    const way = await page.evaluate(async ([kind, points]) => {
      const W = belmontWalk, d = W.modules.flight[kind](), ground = W.ctx.data.terrain.surface, known = new Set(W.manifest.tiles.map(t => t.tile.join("_"))), out = {frames: 0, bare: 0, waited: 0, reached: 0};
      d.put({x: points[0][0], y: points[0][1], z: ground(...points[0]) + 200});
      // A frame in which the flyer waits for the town below is not one of flight: on a slow machine there are hundreds. So those have their own limit.
      for (const [x, y] of points.slice(1)) for (let n = 0, held = 0; n < 400 && held < 2000;) {
        await new Promise(requestAnimationFrame);
        let s = d.state();
        if (Math.hypot(x - s.x, y - s.y) < 60) { out.reached++; break; }
        out.frames++;
        d.air.covers(s.x, s.y) ? n++ : (held++, out.waited++);
        const key = Math.floor(s.x / 1000) + "_" + Math.floor(s.y / 1000);
        if (known.has(key) && !W.tiles.has(key)) out.bare++;
        for (let k = 0; k < 30 && d.air.covers(s.x, s.y); k++) {
          const to = Math.atan2(x - s.x, y - s.y), up = s.z - ground(s.x, s.y) < 180 ? 1 : 0;
          s = kind === "drone" ? d.fly({...s, yaw: to}, {ahead: 1, climb: up}, 1 / 30) : d.fly({...s, heading: to}, {ahead: 1, lift: up, fast: true}, 1 / 30);
        }
        const {view, home, down, ...craft} = s;
        d.put(craft);
      }
      return out;
    }, [kind, points]);
    console.log(`  the flight from ${what}: ${way.frames} pictures, ${way.waited} of them waiting for the town below`);
    if (way.reached < points.length - 1 || way.bare) problems.push(`the flight from ${what}: ${JSON.stringify(way)}`);
  };
  // From the air every window has its blind down, upstairs too: in Leonard Street the glass of a shop and of the floor above it is pale.
  // With the blinds up, in the same picture, it is dark.
  const blinds = async () => {
    await page.evaluate(kind => {
      const d = belmontWalk.modules.flight[kind](), a = Math.PI / 2;
      d.put({x: 840, y: 1010, z: belmontWalk.ctx.data.terrain.surface(840, 1010) + 19, vx: 0, vy: 0, vz: 0, ...(kind === "drone" ? {yaw: a} : {heading: a})});
      d.eye(true);
    }, kind);
    await page.waitForTimeout(500);
    await wait("the street by the windows does not load", () => belmontWalk.stats().settled);
    await page.waitForTimeout(700 * SLOW);
    const [down, up] = await page.evaluate(async () => {
      const {light} = belmontWalk.modules, src = belmontWalk.ctx.renderer.domElement, c = document.createElement("canvas"), pen = c.getContext("2d", {willReadFrequently: true});
      [c.width, c.height] = [300, 200];
      window.drawCity?.();
      await new Promise(requestAnimationFrame);
      const pale = () => {
        light.render();
        pen.drawImage(src, src.width * 0.2, src.height * 0.05, src.width * 0.6, src.height * 0.65, 0, 0, 300, 200);
        const p = pen.getImageData(0, 0, 300, 200).data;
        let n = 0;
        for (let k = 0; k < p.length; k += 4) if (Math.min(p[k], p[k + 1], p[k + 2]) > 90) n++;
        return n / 60000;
      };
      const first = pale();
      light.blinds(false);
      const then = pale();
      light.blinds(true);
      return [first, then];
    });
    console.log(`  ${(down * 100).toFixed(1)} % of the picture of the windows is pale with the blinds down, ${(up * 100).toFixed(1)} % with them up`);
    if (down < up + 0.04) problems.push(`the blinds are not down from the air: ${down.toFixed(3)} of the picture is pale, and ${up.toFixed(3)} without blinds`);
    await page.evaluate(kind => belmontWalk.modules.flight[kind]().eye(false), kind);
  };
  return {wait, fits, hands, roundMap, panels, compass, drawn, tried, route, blinds};
}

async function droneChecks(page, problems, size) {
  const asked = [], touch = size.width < 600, cockpit = cockpitChecks(page, problems, size, "drone", "flight"), {wait} = cockpit;
  page.on("request", r => asked.push(new URL(r.url()).pathname));
  await page.goto(`${origin}/walk/${options.mode === "geometry" ? "?mode=geometry" : ""}#belmont-center`);
  await settled(page);
  if (asked.some(a => /drone/.test(a))) problems.push("the drone loads before anybody chooses it");
  const before = await page.evaluate(() => [belmontWalk.ctx.state.x, belmontWalk.ctx.state.y, belmontWalk.ctx.camera.near, belmontWalk.ctx.camera.far]);
  const fly = async () => {
    await menu(page, "fly");
    await wait("the drone does not take off", () => { const s = belmontWalk.modules.flight.drone()?.state(); return s && !s.waiting && s.rise === null; });
  };
  // Along Concord Avenue under the railway: through the arch at 7 ft over the road, and not through the bank beside it.
  const through = async () => {
    await page.evaluate(() => belmontWalk.modules.flight.drone().put({x: 823, y: 620, z: belmontWalk.ctx.data.terrain.surface(823, 620) + 150}));
    await page.waitForTimeout(300);
    await wait("the railway bridge does not load", () => { const d = belmontWalk.modules.flight.drone(), s = d.state(); return belmontWalk.stats().settled && d.air.covers(s.x, s.y) && d.air.fresh(); });
    const ends = await page.evaluate(() => {
      const d = belmontWalk.modules.flight.drone(), {bridges: [b]} = belmontWalk.ctx.data, [w, e] = b.opening, [s, n] = b.sides, middle = (w + e) / 2;
      return [middle, e + 25].map(x => {
        let p = {...d.state(), x, y: n + 40, yaw: Math.PI, vx: 0, vy: 0, vz: 0, z: Math.max(...b.road) + 7};
        for (let k = 0; k < 400 && p.y > s - 30; k++) p = d.fly(p, {ahead: 1}, 1 / 30);
        return [p.y < s - 25, p.z < Math.max(...b.road) + 14];
      });
    });
    const want = options.mode === "geometry" ? null : "true,true,false";
    if (want && !ends.flat().join().startsWith(want)) problems.push("the drone does not fly under the railway bridge, or flies through its bank: " + JSON.stringify(ends));
  };
  await fly();
  if (!asked.some(a => /drone\.js$/.test(a))) problems.push("drone.js is not asked for");
  await cockpit.fits([["Land", "Look ahead"], ["Stop landing", "From behind"], ["Take off", "Look ahead"]]);
  await page.evaluate(() => belmontWalk.modules.flight.drone().eye(false)); // its own word again
  await cockpit.hands(34);
  await cockpit.roundMap();
  await page.evaluate(() => window.drawCity?.());
  await page.screenshot({path: join(options.out, `drone-${size.width}x${size.height}-${options.mode}.jpg`), type: "jpeg", quality: 80});
  await cockpit.panels();
  await cockpit.compass("yaw");
  if (options.mode !== "geometry") await cockpit.blinds();
  await through();
  // Random flights where a flyer meets most: the shops, the railway on its bank and in its cutting, and Route 2 with its bridges.
  await cockpit.tried("Belmont Center", 822, 700, 11);
  await cockpit.tried("the bridges over the railway at Waverley", -3290, -2560, 12);
  await cockpit.route("Belmont Center to Route 2 and back", [[822, 700], [-845, 5740], [822, 700]]);
  await cockpit.tried("Park Avenue over Route 2", -845, 5740, 13);
  await cockpit.tried("Pleasant Street over Route 2", 3900, 4100, 14);
  // Down onto Route 2. A picture is saved, and Home ends the flight where it began.
  await page.evaluate(() => { const d = belmontWalk.modules.flight.drone(), {x, y} = d.state(); d.put({x, y, z: d.air.floor(x, y, 2000) + 25, vx: 0, vy: 0, vz: 0}); });
  await page.locator("#flightLand").click();
  await wait("the drone does not land", () => belmontWalk.modules.flight.drone().state().landed);
  const picture = page.waitForEvent("download", {timeout: 30000 * SLOW});
  await page.locator("#flightPicture").click();
  if (!/\.jpg$/.test(await picture.then(p => p.suggestedFilename(), () => ""))) problems.push("Picture saves no picture");
  await page.locator("#flightHome").click();
  const home = await page.evaluate(() => [belmontWalk.ctx.state.x, belmontWalk.ctx.state.y, belmontWalk.ctx.camera.near, belmontWalk.ctx.camera.far]);
  if (home.some((v, k) => Math.abs(v - before[k]) > 2) || await page.locator("#flight").isVisible() || !await page.locator("#walk").isVisible()) problems.push(`Home does not bring the walker back: ${home}, not ${before}`);
  await settled(page);
  // J, in the air: the visitor walks on from the street below.
  await fly();
  await page.evaluate(() => { const d = belmontWalk.modules.flight.drone(), {x, y, z} = d.state(); d.put({x: x + 150, y, z: z + 150}); });
  await page.keyboard.press("j");
  await cockpit.drawn();
  const out = await page.evaluate(() => [belmontWalk.modules.flight.flying(), belmontWalk.ctx.state.x, belmontWalk.ctx.state.y, belmontWalk.ctx.camera.position.y - belmontWalk.ctx.data.terrain.surface(belmontWalk.ctx.state.x, belmontWalk.ctx.state.y)]);
  if (out[0] || Math.hypot(out[1] - before[0] - 150, out[2] - before[1]) > 200 || out[3] > 8 || await page.locator("#flight").isVisible() || !await page.locator("#walk").isVisible()) problems.push("J does not lead back to the street: " + out);
  await settled(page);
  // A jump ends a flight, and the visitor is where they jumped to.
  await fly();
  await page.evaluate(() => belmontWalk.modules.movement.goPlace(301, 611, 0));
  const jumped = await page.evaluate(() => [belmontWalk.modules.flight.flying(), Math.hypot(belmontWalk.ctx.state.x - 301, belmontWalk.ctx.state.y - 611) < 60]);
  if (jumped.join() !== "false,true") problems.push("a jump does not end the flight: " + jumped);
}

// ---------- the jet pack ----------

// Where the jet pack is told to land, and whether that is water.
const WATERS = [["Clay Pit Pond", 3839, -254, true], ["the grass by Clay Pit Pond", 3480, -620, false], ["the Underwood Pool", 1853, -209, true], ["Spy Pond", 4417, 4183, true], ["Beaver Brook", -5031, -917, true]];

async function jetChecks(page, problems, size) {
  const asked = [], touch = size.width < 600, cockpit = cockpitChecks(page, problems, size, "jetpack", "jet"), {wait} = cockpit, state = () => page.evaluate(() => belmontWalk.modules.flight.jetpack().state());
  const shot = async name => {
    await page.evaluate(() => window.drawCity?.());
    await page.screenshot({path: join(options.out, `jetpack-${name}-${size.width}x${size.height}-${options.mode}.jpg`), type: "jpeg", quality: 80});
  };
  page.on("request", r => asked.push(new URL(r.url()).pathname));
  await page.goto(`${origin}/walk/${options.mode === "geometry" ? "?mode=geometry" : ""}#789,925,30`);
  await settled(page);
  if (asked.some(a => /jetpack|drone/.test(a))) problems.push("the jet pack loads before anybody chooses it");
  const before = await page.evaluate(() => [belmontWalk.ctx.state.x, belmontWalk.ctx.state.y, belmontWalk.ctx.camera.near, belmontWalk.ctx.camera.far]);
  const wear = async () => {
    await menu(page, "jetpack");
    await wait("the jet pack is not put on", () => { const s = belmontWalk.modules.flight.jetpack()?.state(); return s && !s.waiting && s.landed; });
  };
  await wear();
  if (!asked.some(a => /jetpack\.js$/.test(a))) problems.push("jetpack.js is not asked for");
  await cockpit.fits([["Land", "Look ahead"], ["Stop landing", "From behind"], ["Take off", "Look ahead"]]);
  await page.evaluate(() => belmontWalk.modules.flight.jetpack().eye(false)); // its own word again
  await cockpit.hands(42);
  await cockpit.roundMap();
  await shot("air");
  await cockpit.panels();
  await cockpit.compass("heading");
  // Down onto four roofs: a flat one in Leonard Street, the ridge and the tower of Town Hall, and the ridge of a church.
  for (const [what, x, y] of [["flat roof", 716, 936], ["roof of Town Hall", 357, 700], ["tower of Town Hall", 333, 748], ["gable", 900, 163]]) {
    await page.evaluate(([x, y]) => belmontWalk.modules.flight.jetpack().put({x, y, z: belmontWalk.ctx.data.terrain.surface(x, y) + 140}), [x, y]);
    await page.waitForTimeout(300);
    await wait("the roofs are not measured by the " + what, () => { const d = belmontWalk.modules.flight.jetpack(), s = d.state(); return d.air.covers(s.x, s.y) && d.air.fresh(); });
    await page.evaluate(() => { const d = belmontWalk.modules.flight.jetpack(), {x, y} = d.state(); d.put({x, y, z: d.air.body(x, y).column(2000).floor + 12}); });
    await page.locator("#jetLand").click();
    await wait("one does not land on the " + what, () => belmontWalk.modules.flight.jetpack().state().landed);
    const s = await state();
    if (!await page.evaluate(() => belmontWalk.modules.flight.jetpack().onRoof()) || Math.hypot(s.x - x, s.y - y) > 3) problems.push(`one does not stand on the ${what}: ${JSON.stringify(s)}`);
    await page.waitForTimeout(400 * SLOW);
    await shot(what.replaceAll(" ", "-"));
  }
  // On foot over the gable: down its slope with the feet on it. Then off the edge, a fall, and the pack catches it.
  const ways = await page.evaluate(() => {
    const d = belmontWalk.modules.flight.jetpack(), out = [];
    for (let k = 0; k < 8; k++) { // the shortest way off that roof
      let s = {...d.state(), x: 900, y: 163, heading: k * Math.PI / 4, vx: 0, vy: 0, vz: 0, landed: true, falling: false, dropping: false};
      s.z = d.air.body(s.x, s.y).column(2000).floor;
      const top = s.z;
      let low = top, steps = 0;
      while (s.landed && steps++ < 400) (s = d.fly(s, {ahead: 1}, 1 / 30)), s.landed && (low = Math.min(low, s.z));
      const over = s.z - belmontWalk.ctx.data.terrain.surface(s.x, s.y);
      if (!s.falling) { out.push({k, steps, stays: true}); continue; }
      let fall = 0;
      for (let n = 0; n < 12 && !s.landed; n++) s = d.fly(s, {}, 1 / 30);
      fall = s.vz;
      for (let n = 0; n < 60 && !s.landed && s.vz <= 1; n++) s = d.fly(s, {lift: 1}, 1 / 30);
      out.push({k, steps, slope: top - low, over, fall, caught: !s.landed && s.vz > 0});
    }
    return out;
  });
  // With records only most roofs are flat, this one too.
  if (!ways.some(w => w.slope > (options.mode === "geometry" ? -1 : 3) && w.over > 12 && w.fall < -8 && w.caught)) problems.push("nobody walks down the gable, steps off and is caught by the pack: " + JSON.stringify(ways));
  if (options.mode !== "geometry") await cockpit.blinds();
  // Land, over each kind of water on the map: nobody stands on it, and the page says why. Beside the pools of the town's swimming place one may land.
  for (const [what, x, y, wet] of WATERS) {
    await page.evaluate(([x, y]) => {
      document.querySelector("#notice").textContent = "";
      belmontWalk.modules.flight.jetpack().put({x, y, z: belmontWalk.ctx.data.terrain.surface(x, y) + 60, vx: 0, vy: 0, vz: 0, landed: false, dropping: false});
    }, [x, y]);
    await page.waitForTimeout(300);
    await wait(what + " does not load", () => { const d = belmontWalk.modules.flight.jetpack(), s = d.state(); return d.air.covers(s.x, s.y) && d.air.fresh(); });
    await page.locator("#jetLand").click();
    if (wet) await wait("nothing says that one cannot land on " + what, () => /That is water/.test(document.querySelector("#notice")?.textContent));
    else await wait("one does not land on " + what, () => belmontWalk.modules.flight.jetpack().state().landed);
    await page.waitForTimeout(500 * SLOW);
    const at = await state();
    if (wet && (at.landed || at.dropping)) problems.push(`one stands on ${what}: ${JSON.stringify(at)}`);
  }
  await cockpit.tried("Concord Avenue under the railway", 822, 515, 21);
  await cockpit.route("Leonard Street to Waverley", [[822, 700], [-370, -110], [-3290, -2560]]);
  await cockpit.tried("the bridges over the railway at Waverley", -3290, -2560, 22);
  await cockpit.tried("the footbridge at Clark Street", -370, -110, 23);
  await cockpit.tried("Park Avenue over Route 2", -845, 5740, 24);
  await page.evaluate(() => belmontWalk.modules.flight.jetpack().put({x: 789, y: 925, z: belmontWalk.ctx.data.terrain.surface(789, 925) + 200}));
  // J, in the air: the visitor walks on from the street below. J again puts the pack on.
  await page.evaluate(() => { const d = belmontWalk.modules.flight.jetpack(), {x, y} = d.state(); d.put({x, y, z: belmontWalk.ctx.data.terrain.surface(x, y) + 150}); });
  const over = await state();
  await page.keyboard.press("j");
  await cockpit.drawn();
  const out = await page.evaluate(() => { const {state: s, camera: c, data} = belmontWalk.ctx; return [belmontWalk.modules.flight.flying(), s.x, s.y, c.position.y - data.terrain.surface(s.x, s.y), c.near, c.far]; });
  if (out[0] || Math.hypot(out[1] - over.x, out[2] - over.y) > 250 || out[3] > 8 || out[4] !== before[2] || out[5] !== before[3] || await page.locator("#jet").isVisible() || !await page.locator("#walk").isVisible()) problems.push("J does not lead back to the street: " + out);
  await settled(page);
  await page.keyboard.press("j");
  await wait("J does not put the pack on", () => { const s = belmontWalk.modules.flight.jetpack().state(); return s && !s.waiting; });
  await page.locator("#jetStop").click();
  if (await page.evaluate(() => belmontWalk.modules.flight.flying())) problems.push("Stop flying does not take the pack off");
  // With a card, a panel, the Menu or the search open, a single key starts nothing: J no flight, and M no map.
  await settled(page);
  const quiet = async what => {
    await page.evaluate(() => document.activeElement?.blur());
    for (const key of ["j", "m"]) await page.keyboard.press(key);
    await page.waitForTimeout(700 * SLOW);
    const got = await page.evaluate(() => [belmontWalk.modules.flight.flying() && "J flies", document.querySelector("dialog[open]") && "M opens the map"].filter(Boolean));
    if (got.length) problems.push(`with ${what} open ${got.join(" and ")}`);
    await page.evaluate(() => (belmontWalk.modules.flight.stop(), document.querySelector("dialog[open]")?.close()));
  };
  // A tap on a building opens its card. In Leonard Street, where buildings stand on both sides, and at a place on the screen where the walk says that one is:
  // after the flight the walker may look at nothing but the sky. Two frames later the camera is the walker's again.
  await page.evaluate(() => (belmontWalk.modules.movement.goTo(789, 925, 30), new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))));
  await settled(page);
  const spot = await page.evaluate(() => {
    const W = belmontWalk, canvas = W.ctx.renderer.domElement;
    for (const v of [0.4, 0.3, 0.5]) for (const u of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.1, 0.9]) {
      const x = innerWidth * u, y = innerHeight * v;
      if (document.elementFromPoint(x, y) !== canvas) continue;
      W.pick(x, y);
      const found = W.selected?.row !== undefined;
      document.querySelector("#info .close")?.click();
      if (found) return [x, y];
    }
  });
  if (!spot) problems.push("no building in view in Leonard Street");
  else {
    await (touch ? page.touchscreen.tap(...spot) : page.mouse.click(...spot));
    await wait("a tap on a building opens no card", () => !document.querySelector("#info").hidden && belmontWalk.selected?.row !== undefined);
  }
  await quiet("a building's card");
  await page.evaluate(() => document.querySelector("#info .close")?.click());
  for (const [what, button] of [["the Menu", "#menuButton"], ["the search", "#whereButton"]]) {
    await page.locator(button).click();
    await quiet(what);
    await page.evaluate(() => document.querySelector(".panel:not([hidden]) [data-close]")?.click());
  }
}

const isDrone = p => /^(drone|jetpack)(-|$)/.test(p);
for (const p of places.filter(isDrone)) {
  const [w, h] = (p.split("-")[1] || options.size).split("x").map(Number), size = {width: w, height: h}, {page, problems} = await open(w < 600, size);
  await sparing(page);
  const jet = p.startsWith("jetpack");
  await (jet ? jetChecks : droneChecks)(page, problems, size).catch(e => problems.push(said(e)));
  await report(`the ${jet ? "jet pack" : "drone"} at ${w}x${h}`, page, problems);
}

// Walk leads on from every place in the list, and from every stop of the guided walks: none stands where a wall stops it.
async function pressWalk() {
  const {page, problems} = await open(), {walks} = JSON.parse(await readFile(new URL("../data/walk/walks.json", import.meta.url), "utf8"));
  await sparing(page);
  try {
    await page.goto(`${origin}/walk/`);
    await settled(page);
    const spots = await page.evaluate(() => belmontWalk.ctx.data.manifest.places.map(p => [p.name, p.point[0] / 10, p.point[1] / 10, 0]));
    for (const w of walks) w.stops.forEach((s, k) => spots.push([`${w.title}, stop ${k + 1}`, ...s.at, (Math.atan2(s.look[0] - s.at[0], s.look[1] - s.at[1]) * 180 / Math.PI + 360) % 360]));
    for (const [name, x, y, h] of spots) {
      await page.evaluate(([x, y, h]) => belmontWalk.modules.movement.goPlace(x, y, h), [x, y, h]);
      await page.waitForTimeout(300);
      await settled(page);
      const got = await page.evaluate(() => {
        const mv = belmontWalk.modules.movement, from = mv.position(), link = belmontWalk.ctx.link();
        let far = 0, k = 0;
        document.querySelector("#notice").textContent = "";
        mv.setWalking(true);
        for (; k < 200 && mv.walking(); k++) mv.frame(0.1), (far = Math.max(far, Math.hypot(mv.position().x - from.x, mv.position().y - from.y)));
        const stopped = !mv.walking();
        mv.setWalking(false);
        return {link: link.slice(link.indexOf("#")), far: Math.round(far), stopped, said: document.querySelector("#notice").textContent};
      });
      if (/in the way/.test(got.said) || got.far < 30) problems.push(`Walk stops at a wall at ${name}, ${got.link}, after ${got.far} ft: ${got.said}`);
    }
    console.log(`     Walk pressed at ${spots.length} places`);
    // Walk pressed in a lot behind Leonard Street while the houses round the walker are still on their way: it waits for them, and then it goes.
    await page.evaluate(() => belmontWalk.modules.movement.goTo(640, 980, 30));
    await page.waitForTimeout(300);
    await settled(page);
    const early = await page.evaluate(() => {
      const {ctx, modules: {movement}} = belmontWalk, far = () => Math.hypot(movement.position().x - from.x, movement.position().y - from.y), on = n => { for (let k = 0; k < n && far() < 20; k++) movement.frame(0.05); return far(); };
      let from;
      ctx.emit("untile", "0_0");
      movement.goTo(640, 980, 30);
      from = movement.position();
      document.querySelector("#walk").click();
      const before = on(20);
      ctx.emit("tile", "0_0");
      const after = on(200);
      movement.setWalking(false);
      return [before, after, document.querySelector("#notice").textContent];
    });
    if (early[0] > 0 || early[1] < 20) problems.push("Walk pressed before the houses have come: " + early);
    // From yards and lots round Cushing Square too, where the nearest street is often behind a house.
    await page.evaluate(() => belmontWalk.modules.movement.goPlace(590, -4878, 0));
    await page.waitForTimeout(300);
    await settled(page);
    const yards = await page.evaluate(() => {
      const mv = belmontWalk.modules.movement, out = {tried: 0, stopped: []};
      for (let x = -210; x <= 1390; x += 80) for (let y = -5678; y <= -4078; y += 80) {
        if (belmontWalk.inside(x, y)) continue;
        out.tried++;
        mv.goTo(x, y, 0);
        document.querySelector("#notice").textContent = "";
        mv.setWalking(true);
        for (let k = 0; k < 150 && mv.walking(); k++) mv.frame(0.1);
        mv.setWalking(false);
        if (/in the way/.test(document.querySelector("#notice").textContent)) out.stopped.push(`${x},${y}`);
      }
      return out;
    });
    if (yards.tried < 200 || yards.stopped.length > 2) problems.push(`Walk stops at a wall from ${yards.stopped.length} of ${yards.tried} yards: ${yards.stopped.slice(0, 5).join(" ")}`);
  } catch (e) {
    problems.push(said(e));
  }
  await report("Walk at every place", page, problems);
}

const isScreens = p => /^screens(-|$)/.test(p);
for (const p of places) if (/^walks(:|$)/.test(p)) await walkChecks(p.slice(6));
for (const p of places.filter(isScreens)) {
  const only = p.slice(8);
  if (only !== "sideways") await screenChecks(only);
  if (!only || only === "sideways") await sidewaysChecks();
}
if (places.includes("keyboard")) {
  const {page, problems} = await open();
  await sparing(page);
  await page.setViewportSize({width: 1280, height: 800});
  const visit = async link => {
    await page.goto(`${origin}/walk/${link}`);
    await settled(page);
  };
  await keyboardChecks(page, problems, visit).catch(e => problems.push(said(e)));
  await report("the walk without a mouse", page, problems);
}
if (places.includes("walk")) await pressWalk();
if (places.includes("bridges")) await bridgeChecks();
// The real sun after dark (light.mjs, night.mjs): a link with a date and a time brings night, with the street lamps lit,
// and "Usual light" under Time and weather brings the day back.
async function atNight(page, problems, place) {
  await page.goto("about:blank");
  await page.goto(`${origin}/walk/?date=2026-12-21&time=21:30#${place}`);
  await settled(page);
  await page.waitForTimeout(1000);
  await page.screenshot({path: join(options.out, `night-${options.size}.jpg`), type: "jpeg", quality: 80});
  const lit = () => page.evaluate(() => {
    let n = 0;
    belmontWalk.scene.traverse(o => o.name === "lit lanterns" && o.material.visible && n++);
    return n;
  });
  const see = () => page.evaluate(() => ({light: belmontWalk.stats().light, link: belmontWalk.ctx.link(), said: document.querySelector("#clock").textContent.replace(/\s+/g, " ")}));
  const night = await see(), lamps = await lit();
  if (night.light.look !== "time" || !(night.light.altitude < -10) || night.light.shadows || !lamps) problems.push(`there is no night: ${JSON.stringify(night.light)}, ${lamps} lit lamps`);
  if (!night.link.includes("?light=time&date=2026-12-21&time=21:30#")) problems.push("the link loses the date and time: " + night.link);
  if (!/Sunrise 7:1\d am, sunset 4:1\d pm\./.test(night.said) || !/weather, stars and lights are drawn/.test(night.said)) problems.push("the clock says: " + night.said);
  await menu(page, "weather");
  await page.screenshot({path: join(options.out, `clock-${options.size}.jpg`), type: "jpeg", quality: 80});
  const small = await page.evaluate(() => [...document.querySelectorAll("#clock input,#clock button")].filter(e => e.offsetWidth && e.getBoundingClientRect().height < 44).map(e => e.id));
  if (small.length) problems.push("too small to tap: " + small);
  await page.locator("#clockTime").fill("780");
  await page.waitForTimeout(300);
  const noon = await see();
  if (!(noon.light.altitude > 15) || !noon.light.shadows || !/time=13:00/.test(noon.link)) problems.push("the time slider does not move the sun: " + JSON.stringify(noon.light) + " " + noon.link);
  // A reload opens in the same light, and the usual light leaves the address as it was.
  await page.waitForFunction(() => ["time", "2026-12-21", "13:00"].join() === ["light", "date", "time"].map(k => new URLSearchParams(location.search).get(k)).join(), null, {timeout: 5000 * SLOW}).catch(() => problems.push("the address does not keep the light"));
  await page.reload();
  await settled(page);
  const again = await see();
  if (again.light.look !== "time" || Math.abs(again.light.altitude - noon.light.altitude) > 0.1) problems.push("a reload loses the light: " + JSON.stringify(again.light));
  await menu(page, "weather");
  await page.locator("#clockUsual").click();
  await page.waitForFunction(() => !/light=|date=|time=/.test(location.search), null, {timeout: 5000 * SLOW}).catch(() => problems.push("the usual light stays in the address"));
  // The lamps go out on the next frame, which is slow where Chrome draws in software.
  for (let i = 0; i < 20 * SLOW && await lit(); i++) await page.waitForTimeout(250);
  const day = await see();
  if (day.light.look !== "springAfterRain" || /light=|date=/.test(day.link) || await lit()) problems.push("Usual light does not bring back the day: " + JSON.stringify(day.light));
}

// Back and Forward bring the spot, the light and the year of each address, whichever of them was chosen in between.
async function backAndForward(page, problems) {
  const spots = {start: "#590,-4878,118", next: "#789,925,30"};
  const see = () => page.evaluate(() => {
    const s = belmontWalk.ctx.state;
    return {x: s.x, y: s.y, light: belmontWalk.stats().light.look, time: s.time, year: s.year, ages: s.ages, open: !document.querySelector("#years").hidden, address: location.search + location.hash};
  });
  const expect = async (what, hash, want) => {
    const [x, y] = hash.slice(1).split(",").map(Number);
    let got;
    for (let i = 0; i < 12 * SLOW; i++) {
      got = await see();
      if (Math.hypot(got.x - x, got.y - y) < 3 && Object.entries(want).every(([k, v]) => got[k] === v)) return;
      await page.waitForTimeout(250);
    }
    problems.push(`${what}: wanted ${hash} ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  };
  const usual = {light: "springAfterRain", year: null, ages: false, open: false};
  const choices = {
    light: [{light: "time", time: 1290, year: null, open: false}, /light=time&date=2026-12-21&time=21:30/, async () => {
      await menu(page, "weather");
      await page.locator("#clockDate").fill("2026-12-21");
      await page.locator("#clockTime").fill("1290");
    }],
    year: [{light: "springAfterRain", year: 1922, open: true}, /year=1922/, async () => {
      await menu(page, "past");
      await page.locator("#yearGone").click();
    }],
  };
  for (const [name, [chosen, inAddress, choose]] of Object.entries(choices)) {
    await page.goto("about:blank");
    await page.goto(`${origin}/walk/${spots.start}`);
    await settled(page);
    await page.evaluate(h => (location.hash = h), spots.next);
    await expect(`a link within the page, before the ${name}`, spots.next, usual);
    await choose();
    await page.waitForFunction(r => new RegExp(r).test(decodeURIComponent(location.search)), inAddress.source, {timeout: 5000 * SLOW}).catch(() => problems.push(`the address does not keep the ${name}`));
    await page.evaluate(() => history.back());
    await expect(`Back after a choice of ${name}`, spots.start, usual);
    await page.evaluate(() => history.forward());
    await expect(`Forward to a choice of ${name}`, spots.next, chosen);
    await page.evaluate(() => history.back());
    await expect(`Back again from a choice of ${name}`, spots.start, usual);
  }
}

for (const place of places.filter(p => !/^(bridges|keyboard|walk)$/.test(p) && !isScreens(p) && !isDrone(p) && !/^walks(:|$)/.test(p))) {
  const {page, problems} = await open();
  try {
    await page.goto(`${origin}/walk/${options.mode === "geometry" ? "?mode=geometry" : ""}#${place}`);
    await page.waitForFunction(() => window.belmontWalk?.ready && belmontWalk.stats().settled && document.querySelector("#cover").hidden, null, {timeout: 90000 * SLOW, polling: 500});
    await page.waitForTimeout(1000);
    await page.screenshot({path: join(options.out, `${place}-${options.size}-${options.mode}.jpg`), type: "jpeg", quality: 80});
    // Under the round map: the street the walker is on, in full.
    const bar = await page.evaluate(() => {
      const el = document.querySelector("#vicinity b"), box = document.querySelector("#map").getBoundingClientRect(), mv = belmontWalk.modules.movement;
      return {street: mv.street(), near: mv.away() > 60, text: el?.textContent || "", cut: !!el && el.scrollWidth > el.clientWidth, out: !box.width || box.left < 0 || box.right > innerWidth || box.bottom > innerHeight};
    });
    // A phone shortens the last words, such as "Street" to "St".
    const short = {Street: "St", Avenue: "Ave", Road: "Rd", Square: "Sq", Parkway: "Pkwy", Boulevard: "Blvd", Drive: "Dr", Lane: "Ln", Place: "Pl", Terrace: "Ter", Court: "Ct"};
    const wanted = (bar.near ? "Near " : "") + (width < 791 ? bar.street.split(" ").map(w => short[w] || w).join(" ") : bar.street);
    if (bar.street && bar.text !== wanted) problems.push(`the name under the round map says "${bar.text}", not "${wanted}"`);
    if (bar.cut || bar.out) problems.push("the name under the round map is cut off: " + bar.text);
    // No part of a car parked anywhere in town stands on a crosswalk. Looked at every foot of its length, with an inch or two to spare.
    const over = await page.evaluate(() => {
      const {ctx, modules} = belmontWalk, parked = modules.life?.planned(), all = ctx.data.streets?.crossings;
      if (ctx.style().name !== "illustrated") return [];
      if (!(parked?.length > 1000) || !(all?.length > 100)) return [["no cars or no crosswalks to look at"]];
      const on = (c, half) => all.some(r => {
        const x = c.x * 10 - r.x, y = c.y * 10 - r.y;
        if (Math.hypot(x, y) > r.half + 250) return false;
        for (let d = -half; d <= half; d++) for (const w of [-3, 0, 3]) {
          const dx = x + 10 * (Math.sin(c.h) * d + Math.cos(c.h) * w), dy = y + 10 * (Math.cos(c.h) * d - Math.sin(c.h) * w);
          if (Math.abs(dx * r.ux + dy * r.uy) < r.half && Math.abs(dy * r.ux - dx * r.uy) < r.wide - 15) return true;
        }
        return false;
      });
      return parked.filter(c => on(c, 8)).map(c => [Math.round(c.x), Math.round(c.y)]);
    });
    if (over.length) problems.push(`${over.length} parked cars stand on a crosswalk: ${over.slice(0, 5).join(" ")}`);
    // The good cars stand near the walker, and none of the simple ones, which are for far off. No delivery truck is parked.
    const carsHere = await page.evaluate(async () => {
      const {ctx, modules} = belmontWalk, out = [];
      if (ctx.style().name !== "illustrated") return out;
      for (let n = 0; n < 200 && !modules.life.carState().loaded; n++) await new Promise(r => setTimeout(r, 100));
      await new Promise(r => setTimeout(r, 2500)); // the parked cars are set out again every 2 s
      const V = ctx.camera.position, m = new ctx.THREE.Matrix4(), near = (x, z) => Math.hypot(x - V.x, z - V.z) < 190;
      let simple = 0;
      ctx.scene.traverseVisible(o => {
        if (/^simple /.test(o.name) && near(o.position.x, o.position.z)) simple++;
        if (o.isInstancedMesh && o.name === "parked cars" && o.userData.paint) for (let i = 0; i < o.count; i++) if (o.getMatrixAt(i, m), near(m.elements[12], m.elements[14])) simple++;
      });
      if (simple) out.push(`${simple} simple cars stand near the walker (${JSON.stringify(modules.life.carState())})`);
      ctx.scene.traverseVisible(o => { if (o.isInstancedMesh && o.count && /^parked delivery truck/.test(o.name)) out.push("a delivery truck is parked"); });
      return out;
    });
    problems.push(...carsHere);
    const where = () => page.evaluate(() => (({x, y}) => [x, y])(belmontWalk.modules.movement.position()));
    await share(page, problems);
    await page.keyboard.press("Escape");
    const station = {"belmont-center": "Belmont", "waverley-square": "Waverley"}[place];
    if (station) await stationChecks(page, problems, station, options.mode !== "geometry");
    if (place === "belmont-center") {
      const opening = await standing(page);
      await spotChecks(page, problems);
      // Sound is off on a first visit, a tap on its button turns it on, and the choice is kept.
      const sound = () => page.locator("#sfx").getAttribute("aria-pressed");
      if (await sound() !== "false") problems.push("sound is on at a first visit");
      await menu(page, "sfx");
      if (await sound() !== "true" || !await page.evaluate(() => JSON.parse(localStorage.getItem("open-cambridge.sfx.v1")).on)) problems.push("the sound button does not turn sound on");
      await page.locator("#sfx").click(); // the Menu stays open
      if (await sound() !== "false") problems.push("the sound button does not turn sound off");
      await shut(page);
      // A tap can land on a tree or the sky, so try a few spots: one must open a building's card with its source.
      const card = () => !document.querySelector("#info").hidden && /State and Town records[^]*Footprint/.test(document.querySelector("#info").innerText);
      let found = false;
      for (const [u, v] of [[0.7, 0.42], [0.95, 0.42], [0.8, 0.3], [0.05, 0.55], [0.6, 0.4], [0.25, 0.45]]) {
        await page.evaluate(([x, y]) => belmontWalk.pick(x, y), [width * u, height * v]);
        if ((found = await page.evaluate(card))) break;
      }
      if (!found) problems.push("no building card opened");
      if (!await page.waitForFunction(() => (t => /Voting precinct/.test(t) && /What zoning allows/.test(t))(document.querySelector("#cardFacts")?.textContent), null, {timeout: 10000 * SLOW}).catch(() => 0)) problems.push("the card has no State facts or no zoning");
      await cardChecks(page, problems);
      if (!found) throw Error("no card");
      await page.locator("#info .cardFoot").scrollIntoViewIfNeeded();
      await page.screenshot({path: join(options.out, `card-foot-${options.size}.jpg`), type: "jpeg", quality: 80});
      await page.locator("#info").evaluate(e => e.scrollTo(0, 0));
      await page.screenshot({path: join(options.out, `card-${options.size}.jpg`), type: "jpeg", quality: 80});
      // The Town's list: on Leonard Street one side is on it in part, and the other is not. Each card says what the data says.
      await page.evaluate(a => belmontWalk.goTo(a.x, a.y, a.heading), opening); // the spot menu's check turned the walker
      // A tap goes by the last picture drawn, and on a busy computer the next one can take seconds.
      await page.waitForFunction(() => Math.cos(belmontWalk.ctx.camera.rotation.y + belmontWalk.modules.movement.position().yaw) > 0.9999, null, {timeout: 30000 * SLOW});
      const town = JSON.parse(await (await fetch(origin + "/walk/data/walk/card-facts.json")).text()).town, seen = {};
      // Traffic can stand in the way, so tap along each side until both kinds are found.
      for (const [u, v] of [0.95, 0.05, 0.85, 0.15, 0.1, 0.2, 0.25, 0.3].flatMap(u => [0.46, 0.42, 0.36].map(v => [u, v]))) {
        if (seen.part && seen.none) break;
        const row = await page.evaluate(([x, y]) => (belmontWalk.pick(x, y), document.querySelector("#info").hidden ? null : belmontWalk.selected?.row), [width * u, height * v]);
        if (!row || !await page.waitForFunction(() => /Voting precinct/.test(document.querySelector("#cardFacts")?.textContent), null, {timeout: 10000 * SLOW}).catch(() => 0)) continue;
        const t = town[row] || {}, text = await page.evaluate(() => document.querySelector("#cardFacts").textContent);
        const want = t.listed ? `${t.part ? "Part of this building" : "Listed"}, as ${t.listed.join(" and ")}` : "";
        if (want ? !text.includes("Town demolition delay list" + want) : /demolition/.test(text)) problems.push(`building ${row}'s card is wrong about the demolition delay list`);
        if (t.district ? !text.includes("Town historic district" + t.district[0]) : /Town historic district/.test(text)) problems.push(`building ${row}'s card is wrong about its historic district`);
        seen[t.part ? "part" : t.listed || t.district ? "whole" : "none"] = 1;
      }
      if (!seen.part || !seen.none) problems.push("tapped cards for: " + Object.keys(seen) + ", not for both a listed building and an unlisted one");
      // The legend gives the four words with their meanings.
      const legend = await page.evaluate(() => document.querySelector("#legend-list").textContent);
      if (!["Recorded: A public record", "Estimated: Worked out", "Drawn: Made up", "Missing: No record"].every(w => legend.includes(w))) problems.push("the legend does not say what the four words mean");
      // A card with an Overture height says "estimated" beside it, and in its line.
      const guessed = await page.evaluate(() => {
        const {modules, ctx} = belmontWalk, at = modules.movement.position();
        const rec = modules.buildings.near(at.x, at.y, 3000).find(r => r.height != null && /Overture/.test(r.heightSource));
        if (!rec) return null;
        modules.ui.card(rec);
        return {height: document.querySelector("#info dl.height dd").innerText, line: document.querySelector("#info p.real").innerText};
      });
      if (!guessed) problems.push("found no building with an Overture height to check");
      else if (!/ ft estimated/.test(guessed.height) || !/Estimated: [^.]*height/.test(guessed.line) || /Recorded: [^.]*height/.test(guessed.line)) problems.push("a card with an Overture height does not say estimated: " + JSON.stringify(guessed));
      // A roof with a color read from the aerial pictures says so, as an estimate, and only where the roof is drawn in it.
      const roof = await page.evaluate(() => {
        const {modules} = belmontWalk, at = modules.movement.position(), rec = modules.buildings.near(at.x, at.y, 1500).find(r => r.roofColor);
        return rec ? (modules.ui.card(rec), document.querySelector("#info").innerText) : "";
      });
      if (options.mode === "geometry" ? roof : !/Roof color[^]*aerial picture/i.test(roof) || !/Estimated: [^.]*roof color/.test(roof)) problems.push("a roof's color is not on its card: " + roof.slice(0, 200));
      // A house on the Town's list of 1931 gives its owner then, and says what list and how it was read.
      const owned = await page.evaluate(async () => {
        const {modules} = belmontWalk, at = modules.movement.position(), [{owners}, f] = await Promise.all(["owners-1931", "fronts"].map(async n => (await fetch(`data/walk/${n}.json`)).json()));
        const lot = new Map(f.structures.filter(s => s[2]).map(s => [s[0], f.parcels[s[1]][0]]));
        const rec = modules.buildings.near(at.x, at.y, 2000).find(r => owners[lot.get(r.row)]);
        return rec && (modules.ui.card(rec), owners[lot.get(rec.row)][0][1]);
      });
      if (!owned || !await page.waitForFunction(name => (t => t?.includes(name) && /Owner in 1931/.test(t) && /Read by computer/.test(t))(document.querySelector("#cardOwner")?.textContent), owned, {timeout: 10000 * SLOW}).catch(() => 0)) problems.push("a card does not give the owner of 1931: " + owned);
      // A shop is found by its name, and choosing it leads there. A station and a bus stop say what leaves next, by the
      // schedule and never live: here on a Wednesday morning, with the times read from the MBTA's own timetable.
      const back = await page.evaluate(() => (belmontWalk.modules.trains.setClock("2027-01-06T08:00:00"), {...belmontWalk.ctx.state}));
      const seek = async (text, row, card) => {
        await page.locator("#whereButton").click();
        await page.locator("#search").fill(text);
        await page.waitForFunction(r => new RegExp(r).test(document.querySelector("#results").innerText), row, {timeout: 8000 * SLOW}).catch(() => problems.push(`the search for "${text}" does not find ${row}`));
        await page.locator("#search").press("Enter");
        await page.waitForFunction(c => new RegExp(c).test(document.querySelector("#info").innerText), card, {timeout: 8000 * SLOW}).catch(async () => problems.push(`the search for "${text}" opens the wrong card: ` + (await page.locator("#info").innerText()).slice(0, 200)));
        await page.screenshot({path: join(options.out, `found-${text.replace(/ /g, "-")}-${options.size}.jpg`), type: "jpeg", quality: 80});
      };
      await seek("starbucks", "Starbucks\\s+Cafe, Trapelo Road", "Starbucks[^]*OpenStreetMap");
      await seek("belmont station", "Belmont station", "Belmont station[^]*8:00 AM in Belmont[^]*To North Station\\s+8:[^]*not live");
      await seek("trapelo church bus stop", "Trapelo Rd at Church St", "Trapelo Rd at Church St[^]*73 to Harvard\\s+8:[^]*not live");
      if (options.mode !== "geometry") {
        // A tap on the thin pole of a stop opens the same card.
        const pole = await page.evaluate(() => {
          const {ctx, modules} = belmontWalk, s = ctx.data.transit.bus.stops.find(s => s.name === "Trapelo Rd @ Church St"), q = modules.life.stopAt(s.id);
          document.querySelector("#info .close").click();
          document.querySelector("#info").textContent = "";
          const x = q.x + q.u * 22, y = q.y + q.v * 22;
          modules.movement.goTo(x, y, (Math.atan2(q.x - x, q.y - y) * 180 / Math.PI + 360) % 360);
          return q;
        });
        // Once the walker has turned to it, which takes many slow frames without a graphics card.
        const spot = await page.waitForFunction(q => {
          const {ctx} = belmontWalk, v = new ctx.THREE.Vector3(q.x, ctx.data.terrain.surface(q.x, q.y) + 5, -q.y).project(ctx.camera);
          return Math.abs(v.x) < 0.1 && v.z < 1 && [(v.x + 1) / 2 * innerWidth, (1 - v.y) / 2 * innerHeight];
        }, pole, {timeout: 15000 * SLOW}).then(h => h.jsonValue()).catch(() => [0, 0]);
        await page.waitForTimeout(500);
        await page.mouse.click(...spot);
        await page.waitForFunction(() => /^\W*Trapelo Rd at Church St/.test(document.querySelector("#info").innerText), null, {timeout: 5000 * SLOW}).catch(async () => problems.push("a tap on a bus stop's pole does not open its card: " + spot + " " + (await page.locator("#info").innerText()).slice(0, 120)));
        await page.screenshot({path: join(options.out, `stop-${options.size}.jpg`), type: "jpeg", quality: 80});
      }
      await page.keyboard.press("Escape");
      await page.evaluate(b => (document.querySelector("#info .close")?.click(), belmontWalk.modules.trains.setClock(null), belmontWalk.modules.movement.goTo(b.x, b.y, b.heading)), back);
      await page.waitForTimeout(800);
      // "What is real?": it fits, keeps the keys from the walker, and its switch shows only what is on record. The way back is at the top.
      await menu(page, "real");
      const shown = await page.evaluate(() => (d => ({fits: d.getBoundingClientRect().right <= innerWidth && d.scrollWidth <= d.clientWidth, text: d.innerText}))(document.querySelector("#real"))), stood = await where();
      if (!shown.fits || !["Recorded", "Estimated", "Drawn", "Missing"].every(w => shown.text.includes(w))) problems.push("What is real? does not open, or does not fit");
      await page.screenshot({path: join(options.out, `real-${options.size}-${options.mode}.jpg`), type: "jpeg", quality: 80});
      await page.keyboard.press("ArrowDown");
      await page.waitForTimeout(300);
      if (String(await where()) !== String(stood)) problems.push("a key in What is real? moved the walker");
      const drawing = () => page.evaluate(() => belmontWalk.ctx.state.mode), back2 = page.locator(".banner:not([hidden])", {hasText: "Only what is on record"});
      if (options.mode === "illustrated") await page.locator("#records").click();
      if (await drawing() !== "geometry" || await page.locator("#records").getAttribute("aria-checked") !== "true") problems.push("the switch in What is real? does not show only records");
      if (!await page.locator("#geoKey").isVisible() || await page.locator("#illustration").isVisible()) problems.push("What is real? has no key of the colors, or still says what is drawn");
      await page.waitForTimeout(3000);
      await page.keyboard.press("Escape");
      await back2.click({timeout: 10000 * SLOW}).catch(() => problems.push("nothing at the top leads back from records only"));
      if (await drawing() !== "illustrated") problems.push("Show the rest does not show the rest");
      await page.waitForTimeout(3000);
      if (options.mode === "geometry") {
        await menu(page, "real");
        await page.locator("#records").click();
        await shut(page);
        await page.waitForTimeout(3000);
      }
      // The city map: a tap off the streets goes nowhere, and a tap across town, then Go here, moves the walker.
      const from = await where(), wide = await page.locator("#map").click().then(() => page.locator("#cityCanvas").boundingBox());
      await page.waitForFunction(() => belmontWalk.modules.ui.cityMap().view().buildings, null, {timeout: 15000 * SLOW});
      await page.waitForTimeout(400);
      await page.screenshot({path: join(options.out, `map-${options.size}.jpg`), type: "jpeg", quality: 80});
      // Each layer of records loads, shows its key and its source, puts color on the map and goes again.
      const index = JSON.parse(await readFile(new URL("../data/maplayers/index.json", import.meta.url), "utf8")).layers;
      const shade = () => page.evaluate(() => {
        const c = document.querySelector("#cityCanvas"), o = document.createElement("canvas"), g = o.getContext("2d", {willReadFrequently: true});
        [o.width, o.height] = [120, 120];
        g.drawImage(c, c.width * 0.2, c.height * 0.2, c.width * 0.6, c.height * 0.6, 0, 0, 120, 120);
        return [...g.getImageData(0, 0, 120, 120).data];
      });
      const differ = (a, b) => a.reduce((n, v, i) => n + (Math.abs(v - b[i]) > 12), 0), plain = await shade();
      const chosen = await page.evaluate(() => [...document.querySelector("#cityLayer").options].map(o => o.value).filter(Boolean));
      if (chosen.join() !== index.map(l => l.name).join()) problems.push("the town map does not offer its layers: " + chosen);
      for (const l of index) {
        await page.locator("#cityLayer").selectOption(l.name);
        await page.waitForFunction(() => belmontWalk.modules.maplayers.loaded(), null, {timeout: 15000 * SLOW}).catch(() => problems.push(`the map layer ${l.name} does not load`));
        const key = await page.evaluate(() => ({lines: document.querySelectorAll("#cityLayerKey li").length, link: !!document.querySelector("#cityLayerKey a[href^=https]")}));
        if (key.lines !== l.key.length || !key.link) problems.push(`the map layer ${l.name} has no key or source`);
        let changed = 0; // pictures in squares come a few at a time
        for (let i = 0; i < 20 * SLOW && changed < 25; i++) await page.waitForTimeout(150), changed = differ(plain, await shade());
        if (changed < 25) problems.push(`the map layer ${l.name} changes only ${changed} dots of the map`);
        if (/^(zoning|photo-2025|built)$/.test(l.name)) await page.screenshot({path: join(options.out, `layer-${l.name}-${options.size}.jpg`), type: "jpeg", quality: 80});
      }
      await page.locator("#cityLayer").selectOption("");
      let left = Infinity;
      for (let i = 0; i < 20 * SLOW && left > 60; i++) await page.waitForTimeout(150), left = differ(plain, await shade());
      if (left > 60 || await page.locator("#cityLayerKey").isVisible() || await page.locator("#cityRecord").innerText()) problems.push(`a map layer stays on: ${left} dots still differ`);
      // A tap says what the layer records there: this lot behind Leonard Street is in a business zone. (It also marks a street, so it comes last.)
      await page.locator("#cityLayer").selectOption("zoning");
      await page.waitForFunction(() => belmontWalk.modules.maplayers.loaded(), null, {timeout: 15000 * SLOW});
      const [zx, zy] = await page.evaluate(() => belmontWalk.modules.ui.cityMap().view().toScreen(1097, 1166));
      await page.mouse.click(wide.x + zx, wide.y + zy);
      const zone = await page.locator("#cityRecord").innerText();
      if (!/Local Business I\./.test(zone)) problems.push("a tap on the zoning layer does not say the zone: " + zone);
      await page.screenshot({path: join(options.out, `layer-tap-${options.size}.jpg`), type: "jpeg", quality: 80});
      await page.locator("#cityLayer").selectOption("");
      if (await page.locator("#cityRecord").innerText()) problems.push("the record of a layer stays after the layer has gone");
      await page.mouse.click(wide.x + 4, wide.y + wide.height - 40);
      if (await page.locator("#cityGo").isVisible()) problems.push("the city map offers to go where there is no street");
      const [px, py] = await page.evaluate(at => belmontWalk.modules.ui.cityMap().view().toScreen(...at), FAR);
      await page.mouse.click(wide.x + px, wide.y + py);
      const name = await page.locator("#cityPick").innerText();
      await page.locator("#cityGo").click();
      const to = await where();
      if (Math.hypot(to[0] - FAR[0], to[1] - FAR[1]) > 1000 || Math.hypot(to[0] - from[0], to[1] - from[1]) < 5000) problems.push(`the city map went to ${to.map(Math.round)} for ${name}`);
      if (await page.evaluate(() => document.querySelector("#cityMap").open)) problems.push("the city map stayed open");
      await oldMap(page, problems);
    }
    if (place === "belmont-center") await trainChecks(page, problems);
    if (place === "town-hall") {
      // Town Hall stands in a Town historic district: its card says so once, from the Town's map.
      const text = () => page.evaluate(() => document.querySelector("#info").hidden ? "" : document.querySelector("#cardFacts")?.textContent || "");
      let said = "";
      for (const [u, v] of [[0.5, 0.42], [0.4, 0.45], [0.6, 0.45], [0.5, 0.3], [0.3, 0.5], [0.7, 0.5]]) {
        await page.evaluate(([x, y]) => belmontWalk.pick(x, y), [width * u, height * v]);
        await page.waitForFunction(() => /Voting precinct/.test(document.querySelector("#cardFacts")?.textContent), null, {timeout: 3000 * SLOW}).catch(() => 0);
        if (/Town historic district/.test(said = await text())) break;
      }
      if (!/Town historic districtPleasant Street Historic District/.test(said) || !/Historic District Commission's approval/.test(said)) problems.push("Town Hall's card does not give its historic district");
      if (/\(local\)|In a local historic district/.test(said)) problems.push("the card says the district twice");
      await page.screenshot({path: join(options.out, `district-card-${options.size}.jpg`), type: "jpeg", quality: 80});
    }
    if (place === "cushing-square") {
      // The years panel: 1920 leaves out newer buildings here and on the maps, a tap goes through them, and the close button brings them back.
      const state = () => page.evaluate(() => {
        const at = belmontWalk.modules.movement.position(), HERE = [at.x, at.y];
        const {modules, ctx} = belmontWalk, all = modules.buildings.near(...HERE, 700), {time} = modules;
        return {gone: all.filter(r => time.gone(r.row)).length, wrong: all.filter(r => time.gone(r.row) && !(time.built(r.row) > time.year())).length, here: all.length,
          said: document.querySelector("#yearNow").textContent + " " + document.querySelector("#yearCount").textContent, life: ctx.world.getObjectByName("street life")?.visible, link: ctx.link()};
      });
      const details = () => page.waitForFunction(() => belmontWalk.modules.buildings.stats().relief?.boxes, null, {timeout: 15000 * SLOW}).then(h => h.jsonValue());
      const drawn = options.mode === "geometry" ? 0 : await details();
      const before = await state();
      await menu(page, "past");
      await page.locator("#yearRange").fill("1920");
      await page.waitForFunction(() => /buildings standing today were here/.test(document.querySelector("#yearCount").textContent), null, {timeout: 15000 * SLOW});
      await page.waitForTimeout(1500);
      const old = await state();
      // The buildings of 1922 that are gone stand here in the years round it, in Illustrated only, and a card says what they are.
      if (options.mode !== "geometry") await page.waitForFunction(() => belmontWalk.modules.gone.stats().left === 0, null, {timeout: 30000 * SLOW}).catch(() => problems.push("the buildings of 1922 did not load"));
      const lost = await page.evaluate(() => {
        const {modules, ctx} = belmontWalk, at = modules.movement.position(), rec = modules.gone.near(at.x, at.y, 2500)[0];
        if (rec) modules.ui.card(ctx.W.selected = rec);
        return {...modules.gone.stats(), card: rec ? document.querySelector("#info").innerText : "", panel: document.querySelector("#yearLost").textContent};
      });
      if (options.mode === "geometry" ? lost.shown || lost.card : !lost.shown || !lost.built || !/Gone today/.test(lost.card) || !/Estimated: height/.test(lost.card) || !/\d+ lost buildings/.test(lost.panel)) problems.push("the buildings of 1922 are wrong: " + JSON.stringify(lost));
      if (before.gone || !old.gone || old.gone === old.here || old.wrong || old.life || !/^1920 [\d,]+ buildings/.test(old.said) || !/year=1920/.test(old.link)) problems.push("the year 1920 is wrong: " + JSON.stringify(old));
      if (!/are missing/.test(await page.locator("#years").innerText())) problems.push("the years panel does not say what is missing");
      await page.screenshot({path: join(options.out, `year-${options.size}-${options.mode}.jpg`), type: "jpeg", quality: 80});
      const tapped = await page.evaluate(() => {
        const {modules, pick, ctx} = belmontWalk, seen = [];
        for (let u = 0.1; u < 1; u += 0.2) for (let v = 0.3; v < 0.6; v += 0.1) {
          pick(innerWidth * u, innerHeight * v);
          if (ctx.W.selected?.row !== undefined) seen.push(ctx.W.selected.row);
        }
        return seen.filter(r => modules.time.gone(r)).length;
      });
      if (tapped) problems.push(tapped + " taps opened a building that is not there in 1920");
      await page.evaluate(() => document.querySelector("#info:not([hidden]) .close")?.click()); // on a phone the years wait under an open card
      await page.locator("#yearRange").focus();
      await page.keyboard.press("ArrowRight");
      if (!/^1921 /.test((await state()).said)) problems.push("the arrow keys do not move the year");
      // A reload, or a link copied from the address bar, opens what is on the screen.
      const address = () => page.evaluate(() => location.search + location.hash);
      if (!/[?&]year=1921\b/.test(await address())) problems.push("the page's address does not say 1921: " + await address());
      await page.locator("#yearsClose").click();
      const after = await state();
      if (/year=|ages=/.test(await address())) problems.push("the page's address keeps the year after the years close: " + await address());
      if (!await page.waitForFunction(() => !belmontWalk.modules.gone.stats().shown && !/Gone today/.test(document.querySelector("#info:not([hidden])")?.innerText || ""), null, {timeout: 5000 * SLOW}).catch(() => 0)) problems.push("a building of 1922 stays after the years are closed");
      if (after.gone || /year=/.test(after.link) || await page.locator("#years").isVisible()) problems.push("closing the years does not go back to today");
      if (drawn) {
        await page.waitForTimeout(500);
        const again = await details();
        if (again !== drawn) problems.push(`${again} pieces of near detail came back of ${drawn}`);
      }
    }
    await named(page, problems, "the walk");
    await narrow(page, problems, "the walk");
    if (place === "cushing-square" && options.mode !== "geometry") { // last: they load the page anew
      await atNight(page, problems, place);
      await backAndForward(page, problems);
    }
  } catch (e) {
    problems.push(said(e));
  }
  await report(place, page, problems);
  await linkChecks();
}
await browser.close();
server.close();
process.exit(failed ? 1 : 0);
