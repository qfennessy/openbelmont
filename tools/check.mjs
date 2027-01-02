// Browser check: node tools/check.mjs [place ...] [--size 390x844] [--mode geometry] [--out shots]
// Checks the landing page: it must not load the walk's code or data, scroll sideways or break old walk links.
// Checks that nothing scrolls sideways or lies off the screen at 320 wide.
// Checks the place pages and the files for search engines and agents.
// Checks that the walk asks again for a lost file, and says so when it stays lost.
// Then opens each place in the walk, waits for the scene to settle, taps a building, saves a screenshot and
// fails on a page error, a missing file, or a request to another site.
// The place `walks` checks the three guided walks, stop by stop, and `walks:waverley-square` only that one.
// The place `screens` checks a phone held sideways (844x390 and other sizes): no title, close button, street name or
// control lies under another. It also checks two street names on an upright phone. It picks its own sizes.
// The place `bridges` walks over and under both bridges over Route 2, in both directions.
// Needs `npm ci --prefix tools` and Google Chrome (or CHROME=/path/to/chrome). Software rendering takes
// about 20 seconds a place; a real graphics card is far quicker.
import {mkdir, readFile} from "node:fs/promises";
import {join} from "node:path";
import {chromium} from "playwright-core";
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
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]});
await mkdir(options.out, {recursive: true});
let failed = 0;
async function open() {
  const page = await browser.newPage({viewport: {width, height}, hasTouch: width < 600}), problems = [];
  page.setDefaultTimeout(30000 * SLOW);
  page.on("pageerror", e => problems.push("page error: " + e.message));
  page.on("response", r => r.status() > 399 && problems.push(r.status() + " " + r.url()));
  page.on("request", r => !r.url().startsWith(origin) && !/^(data|blob):/.test(r.url()) && problems.push("outside request: " + r.url()));
  return {page, problems};
}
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

// By keyboard: each dialog and card gives the focus back, the walk says where you are, and letter keys can be turned off.
async function keyboardChecks(page, problems) {
  const focused = () => page.evaluate(() => {
    const e = document.activeElement;
    return e.id || e.closest("summary")?.parentElement.id || e.dataset.here || e.tagName;
  });
  const press = async (selector, key = "Enter") => {
    await page.locator(selector).focus();
    await page.keyboard.press(key);
  };
  const back = async (what, want) => {
    await page.waitForTimeout(150);
    const got = await focused();
    if (got !== want) problems.push(`after ${what}, the focus is on ${got}, not ${want}`);
  };
  await press("#realLink");
  await named(page, problems, "What is real?");
  await page.keyboard.press("Escape");
  await back("What is real?", "realLink");
  await press("#map");
  await named(page, problems, "the town map");
  await page.keyboard.press("Escape");
  await back("the town map", "map");
  await press("#views>summary");
  await named(page, problems, "Places");
  await press("#openMap");
  await page.keyboard.press("Escape");
  await back("the town map from Places", "views");
  await press("#display>summary");
  await named(page, problems, "Display");
  await press("#illustration button");
  await page.keyboard.press("Escape");
  await back("What is real? from Display", "display");
  await press("#hereButton");
  await press("#hereMenu [data-here=report]");
  await page.keyboard.press("Escape");
  await back("the report", "hereButton");
  await press("#nextTurn");
  await page.keyboard.press("Escape");
  await back("the turns", "nextTurn");
  // Enter on the view reads the building ahead; the card takes the keyboard, and closing it gives it back.
  await press("#scene");
  await back("Enter on the view", "info");
  await named(page, problems, "a building's card");
  await page.keyboard.press("ArrowDown");
  if (!await page.locator("#info").isVisible()) problems.push("an arrow key in the card walked and closed it");
  await press("#info .close");
  await back("closing the card", "scene");
  // The search box names what it found, and which one is chosen.
  await page.locator("#search").fill("Town Hall");
  await page.waitForFunction(() => document.querySelector("#search").getAttribute("aria-activedescendant") && /result/.test(document.querySelector("#announce").textContent), null, {timeout: 15000 * SLOW})
    .catch(() => problems.push("the search results are not told to a screen reader"));
  await page.keyboard.press("Escape");
  // Said once after a move, politely. To Waverley Square, where no earlier check leaves the walker.
  await page.evaluate(() => belmontWalk.goTo(-2544.4, -2738.5, 0));
  await page.waitForFunction(() => /Waverley Square/.test(document.querySelector("#announce").textContent), null, {timeout: 30000 * SLOW})
    .catch(() => problems.push("a move to Waverley Square is not announced"));
  // Letter keys off: M opens no map and W walks nowhere.
  await page.evaluate(() => document.querySelector("#letters").click());
  await page.locator("#scene").focus();
  const at = () => page.evaluate(() => JSON.stringify(belmontWalk.modules.movement.position()));
  const from = await at();
  await page.keyboard.press("m");
  await page.keyboard.down("w");
  await page.waitForTimeout(700);
  await page.keyboard.up("w");
  if (await page.locator("#cityMap").isVisible() || await at() !== from) problems.push("letter keys still act when turned off");
  await page.evaluate(() => document.querySelector("#letters").click());
  // Page Down and minus look more steeply down and go further off in the Rooftops view.
  await page.evaluate(() => belmontWalk.modules.movement.setView("roof"));
  await page.locator("#scene").focus();
  await page.waitForTimeout(400);
  for (const [key, what] of [["PageDown", "looks down"], ["-", "goes further off"]]) {
    const was = await page.evaluate(() => belmontWalk.camera.position.y);
    await page.keyboard.down(key);
    await page.waitForFunction(z => belmontWalk.camera.position.y > z + 10, was, {timeout: 15000 * SLOW}).catch(() => problems.push(`from the rooftops, ${key} no longer ${what}`));
    await page.keyboard.up(key);
  }
  await page.evaluate(() => belmontWalk.modules.movement.setView("street"));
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
const photo = "#hereMenu a[data-here=photo]", links = [];
async function menu(page, problems) {
  await page.locator("#hereButton").click();
  const href = await page.locator(photo).getAttribute("href"), wrong = photoProblem(href, await standing(page));
  if (wrong) problems.push(wrong);
  const box = await page.locator("#hereMenu").boundingBox(), {width: w, height: h} = page.viewportSize();
  if (box.x < 0 || box.y < 0 || box.x + box.width > w || box.y + box.height > h) problems.push("the spot menu does not fit at " + w + " wide");
  if (!/Look only/.test(await page.locator("#hereMenu").innerText())) problems.push("the spot menu does not say to copy nothing");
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
  const button = page.locator("#hereButton"), shown = () => page.locator("#hereMenu").isVisible();
  // By keyboard: it opens on its first entry, the arrows move in it and not the walker, and Escape goes back.
  const from = await standing(page), focused = () => page.evaluate(() => document.activeElement.textContent || document.activeElement.id);
  await button.focus();
  await page.keyboard.press("Enter");
  const first = await focused();
  await page.keyboard.press("ArrowDown");
  const second = await focused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  if (!/Copy link/.test(first) || !/Street photo/.test(second) || !/mistake/.test(await focused())) problems.push("the spot menu does not work by keyboard");
  await page.keyboard.press("Escape");
  if (await shown() || await page.evaluate(() => document.activeElement.id) !== "hereButton") problems.push("Escape does not close the spot menu");
  if (JSON.stringify(await standing(page)) !== JSON.stringify(from)) problems.push("keys in the spot menu moved the walker");
  await button.click();
  await page.locator("#credits").dispatchEvent("pointerdown");
  if (await shown()) problems.push("a tap outside does not close the spot menu");
  await button.click();
  await page.locator("#views>summary").focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(100);
  if (await shown()) problems.push("opening Places does not close the spot menu");
  await button.focus(); // the open Places list lies over the street name
  await page.keyboard.press("Enter");
  if (!await shown() || await page.evaluate(() => document.querySelector("#views").open)) problems.push("opening the spot menu does not close Places");
  await page.keyboard.press("Escape");
  await page.locator("#roof").click();
  await button.click();
  const gray = page.locator(photo);
  if (await gray.getAttribute("href") !== null || await gray.getAttribute("aria-disabled") !== "true" || !/street level/.test(await page.locator("#hereMenu").innerText())) problems.push("the street photo is not grayed out from the rooftops");
  await page.keyboard.press("Escape");
  await page.locator("#street").click();
  // Turned a quarter, so the links are checked facing somewhere other than the opening view.
  await page.evaluate(() => (({x, y}) => belmontWalk.goTo(x, y, 110))(belmontWalk.modules.movement.position()));
  await page.waitForTimeout(500);
  await menu(page, problems);
  await page.screenshot({path: join(options.out, `menu-${options.size}.jpg`), type: "jpeg", quality: 80});
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.locator("#hereMenu [data-here=copy]").click();
  const copied = await page.evaluate(() => navigator.clipboard.readText()), there = await standing(page);
  const fields = await reported(page, problems, async () => {
    await button.click();
    await page.locator("#hereMenu [data-here=report]").click();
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
    await menu(page, problems);
    await page.screenshot({path: join(options.out, "menu-340x640.jpg"), type: "jpeg", quality: 80});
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
      problems.push(e.message.split("\n")[0]);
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
    if ((await trains()).on || await page.locator("#trains").isVisible()) problems.push("Geometry mode draws a train or names the next one");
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
  const chip = await page.locator("#trainNext").innerText();
  if (!/^Train in town: 9|^Train in town: 1/.test(chip)) problems.push("the button does not name the train in town: " + chip);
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

  // "Street life" off takes the trains and the button with it.
  await clock(run.belmont - 8);
  await page.evaluate(() => document.querySelector("#life").click());
  await frames();
  now = await trains();
  if (now.on || now.trains.length || await page.locator("#trains").isVisible()) problems.push("trains stay with Street life off");
  await page.evaluate(() => document.querySelector("#life").click());
  // Brought early, and said so.
  await clock((run.belmont - run.belmont % 86400) + 10 * 3600);
  await frames();
  await wait(() => /Next train|Train in town/.test(document.querySelector("#trainNext").textContent), "the next train is not named");
  await page.locator("#trainNext").click();
  const menu = await page.locator("#trains").innerText();
  if (!/schedule of December 21, 2026 to April 3, 2027, not live/.test(menu)) problems.push("the next train's panel does not say where the time is from: " + menu);
  await shot("train-panel");
  await page.locator("#trainBring").click();
  await wait(() => belmontWalk.modules.trains.state().trains.some(t => t.brought), "no train comes when asked");
  const said = await page.locator("#trains").innerText();
  now = await trains();
  if (!/not by the timetable/i.test(said) || now.trains.find(t => t.brought)?.times.from < now.wall) problems.push("a brought train is not labelled, or gives no warning: " + said);
  await page.keyboard.press("Escape");
  // After the schedule's last day no train is claimed.
  await clock((run.belmont - run.belmont % 86400) + 140 * 86400);
  await wait(() => /No train timetable|Not by the timetable/.test(document.querySelector("#trainNext").textContent), "the button does not say the timetable has ended");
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
          const covered = ["#placeBar", "#nav .card", "#trains", "#info"].filter(q => {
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
          const room = () => page.evaluate(() => (document.querySelector("#walkCard").getBoundingClientRect().top - document.querySelector("#searchbox").getBoundingClientRect().bottom) / innerHeight);
          const free = await room();
          if (free < 0.5) problems.push(`${name}'s card leaves ${Math.round(free * 100)}% of the screen for the picture`);
          if (!k) {
            await page.locator("#walkFold").click();
            if (await page.locator("#walkText").isVisible() || !await page.locator("#walk").isVisible()) problems.push("the walk's text does not fold away for the walk bar");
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
      // And it starts again from the Places menu.
      await page.locator("#views>summary").click();
      await page.locator(`#walkList [data-walk=${walk.key}]`).click();
      if (!await page.locator("#walkCard").isVisible()) problems.push("the Places menu does not start the walk");
      await there(0);
      await page.keyboard.press("Escape");
      if (await page.locator("#walkCard").isVisible()) problems.push("Escape does not end the walk");
    } catch (e) {
      problems.push(e.message.split("\n")[0]);
    }
    await report("walk " + walk.key, page, problems);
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
async function screenChecks() {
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
  const SIDEWAYS = [844, 390], OTHERS = [[932, 430], [740, 360], [667, 375]], BAR = ["#hereButton", "#nextPlace"];
  const onSizes = async test => {
    for (const size of [SIDEWAYS, ...OTHERS]) {
      await page.setViewportSize({width: size[0], height: size[1]});
      await page.waitForTimeout(400);
      await test(size.join("x"), size[0] > 790);
    }
    await page.setViewportSize({width: SIDEWAYS[0], height: SIDEWAYS[1]});
    await page.waitForTimeout(400);
  };
  try {
    // The years, with their colors: the year, its close button and the street stay in view.
    await visit("?year=1900#1909.2,-2375.9,64", SIDEWAYS);
    await page.locator("#yearAges").check();
    await onSizes((size, wide) => clear(`the years at ${size}`, "#yearsClose", "#yearPlay", "#yearNow", "#yearRange", "#yearLink", "#nav .card", ...(wide ? BAR : [])));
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
    await onSizes(size => clear(`a building's card at ${size}`, "#info h2", "#info .close", "#nav .card", "#map", ...BAR));
    await shot("card");
    await page.locator("#info .close").click();
    await clear("with the card closed", "#nextTurn", "#nav .card", ...BAR);
    // Between two stops of a guided walk the words lie clear of the card and the bars.
    await visit("?walk=belmont-center", SIDEWAYS);
    for (let k = 0; k < 4; k++) {
      await page.waitForFunction(() => !document.querySelector("#walkFade.on"), null, {timeout: 20000 * SLOW});
      await page.locator("#walkNext").click();
      const under = await page.evaluate(() => {
        const t = document.querySelector("#walkFade p").getBoundingClientRect();
        return ["#placeBar", "#walkCard", "#toolbar", "#nav .card", "#trains", "#map"].filter(q => {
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
      if (got.text !== name || got.cut) problems.push(`the street bar says ${JSON.stringify(got)}, not all of ${name}`);
    }
  } catch (e) {
    problems.push(e.message.split("\n")[0]);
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
    problems.push(e.message.split("\n")[0]);
  }
  await report("the bridges over Route 2", page, problems);
}

for (const p of places) if (/^walks(:|$)/.test(p)) await walkChecks(p.slice(6));
if (places.includes("screens")) await screenChecks();
if (places.includes("bridges")) await bridgeChecks();
for (const place of places.filter(p => !/^(screens|bridges)$/.test(p) && !/^walks(:|$)/.test(p))) {
  const {page, problems} = await open();
  try {
    await page.goto(`${origin}/walk/${options.mode === "geometry" ? "?mode=geometry" : ""}#${place}`);
    await page.waitForFunction(() => window.belmontWalk?.ready && belmontWalk.stats().settled && document.querySelector("#cover").hidden, null, {timeout: 90000 * SLOW, polling: 500});
    await page.waitForTimeout(1000);
    await page.screenshot({path: join(options.out, `${place}-${options.size}-${options.mode}.jpg`), type: "jpeg", quality: 80});
    // The place bar names the street the walker is on, in full, and clear of the buttons above it.
    const bar = await page.evaluate(() => {
      const el = document.querySelector("#vicinity b"), box = document.querySelector("#placeBar").getBoundingClientRect(), next = document.querySelector("#nextPlace"), mv = belmontWalk.modules.movement, street = mv.street();
      const above = Math.max(...[...document.querySelectorAll("header .card, #views>summary")].map(e => e.getBoundingClientRect()).filter(r => r.height && r.height < 60).map(r => r.bottom));
      return {street, near: mv.away() > 60, place: document.querySelector("#vicinity small")?.textContent || "", text: el?.textContent || "", cut: !!el && el.scrollWidth > el.clientWidth || next.scrollWidth > next.clientWidth, over: box.top < above, out: box.left < 0 || box.right > innerWidth};
    });
    // A phone shortens the last words, such as "Street" to "St".
    const short = {Street: "St", Avenue: "Ave", Road: "Rd", Square: "Sq", Parkway: "Pkwy", Boulevard: "Blvd", Drive: "Dr", Lane: "Ln", Place: "Pl", Terrace: "Ter", Court: "Ct"};
    const wanted = (bar.near ? "Near " : "") + (width < 791 ? bar.street.split(" ").map(w => short[w] || w).join(" ") : bar.street);
    if (bar.street ? bar.text !== wanted : bar.place) problems.push(`the place bar says "${bar.text}", not "${wanted}"`);
    if (bar.cut || bar.over || bar.out) problems.push("the place bar is cut off or covered: " + bar.text);
    // "What is real?" is always in view, clear of the buttons at the bottom.
    const link = await page.evaluate(() => {
      const r = document.querySelector("#realLink").getBoundingClientRect();
      const hit = e => e.width && r.left < e.right && r.right > e.left && r.top < e.bottom && r.bottom > e.top;
      return r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && ![...document.querySelectorAll("#nav .card, #junction .card, #map")].some(e => hit(e.getBoundingClientRect()));
    });
    if (!link) problems.push('the "What is real?" link is out of view or covered');
    const where = () => page.evaluate(() => (({x, y}) => [x, y])(belmontWalk.modules.movement.position()));
    await menu(page, problems);
    await page.keyboard.press("Escape");
    const station = {"belmont-center": "Belmont", "waverley-square": "Waverley"}[place];
    if (station) await stationChecks(page, problems, station, options.mode !== "geometry");
    if (place === "belmont-center") {
      const opening = await standing(page);
      await spotChecks(page, problems);
      // Sound is off on a first visit, a tap on its button turns it on, and the choice is kept.
      const sound = () => page.locator("#sfx").getAttribute("aria-pressed");
      if (await sound() !== "false") problems.push("sound is on at a first visit");
      await page.locator("#sfx").click();
      if (await sound() !== "true" || !await page.evaluate(() => JSON.parse(localStorage.getItem("open-cambridge.sfx.v1")).on)) problems.push("the sound button does not turn sound on");
      await page.locator("#sfx").click();
      if (await sound() !== "false") problems.push("the sound button does not turn sound off");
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
      // The panel: opens from the keyboard, keeps the keys from the walker, fits the screen, and switches the drawing.
      const panel = () => page.evaluate(() => (d => ({open: d.open, fits: d.getBoundingClientRect().right <= innerWidth && d.scrollWidth <= d.clientWidth, text: d.innerText}))(document.querySelector("#whatIsReal")));
      const open = async () => {
        await page.locator("#realLink").focus();
        await page.keyboard.press("Enter");
        return panel();
      };
      const shown = await open(), stood = await where();
      if (!shown.open || !shown.fits || !["Recorded", "Estimated", "Drawn", "Missing"].every(w => shown.text.includes(w))) problems.push('the "What is real?" panel does not open, or does not fit');
      await page.screenshot({path: join(options.out, `real-${options.size}-${options.mode}.jpg`), type: "jpeg", quality: 80});
      await page.keyboard.press("ArrowUp");
      await page.waitForTimeout(300);
      await page.keyboard.press("Escape");
      if ((await panel()).open) problems.push("Escape does not close the panel");
      if (String(await where()) !== String(stood)) problems.push("a key in the panel moved the walker");
      const drawing = () => page.evaluate(() => belmontWalk.ctx.state.mode);
      for (const want of options.mode === "geometry" ? ["illustrated", "geometry"] : ["geometry", "illustrated"]) {
        if (!(await open()).open) break;
        await page.locator("#realMode").click();
        if (await drawing() !== want || (await panel()).open) problems.push("the panel's button does not switch to " + want);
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
      await page.locator("#yearsButton").click();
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
    if (place === "belmont-center") await keyboardChecks(page, problems);
    await narrow(page, problems, "the walk");
  } catch (e) {
    problems.push(e.message.split("\n")[0]);
  }
  await report(place, page, problems);
  await linkChecks();
}
await browser.close();
server.close();
process.exit(failed ? 1 : 0);
