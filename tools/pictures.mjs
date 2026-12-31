// Retake the landing page's pictures: node tools/pictures.mjs [name ...]
// Opens the built walk in Google Chrome (or CHROME=/path/to/chrome) and saves belmont/landing/img/<name>.jpg.
// Run it after a change to how the walk looks, then look at every picture before committing.
import {mkdir, readFile} from "node:fs/promises";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {chromium} from "playwright-core";
import {serve} from "./serve.mjs";

const out = process.env.TOWN_DIR ? join(process.env.TOWN_DIR, "img") : fileURLToPath(new URL("../belmont/landing/img/", import.meta.url));
// With TOWN_DIR, another town's pictures, into its own img/.
const home = process.env.TOWN_DIR;
const {places, start} = JSON.parse(await readFile(home ? join(home, "data/walk/manifest.json") : new URL("../data/walk/manifest.json", import.meta.url), "utf8"));
const BARE = "body>:not(#scene){visibility:hidden!important}";
const shots = [
  {name: "hero", at: "#" + start.place, size: [1600, 1000], css: BARE},
  {name: "share", at: "#" + start.place, size: [1200, 630], css: BARE},
  ...places.map(p => ({name: p.key, at: "#" + p.key, size: [640, 400], css: BARE})),
];
const wanted = process.argv.slice(2);

const {server, origin} = await serve();
const browser = await chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {channel: "chrome"});
await mkdir(out, {recursive: true});
for (const s of shots) {
  if (wanted.length && !wanted.includes(s.name)) continue;
  const page = await browser.newPage({viewport: {width: s.size[0], height: s.size[1]}});
  await page.goto(`${origin}/walk/${s.at}`);
  await page.waitForFunction(() => window.belmontWalk?.ready && belmontWalk.stats().settled && document.querySelector("#cover").hidden, null, {timeout: 90000, polling: 500});
  await page.waitForTimeout(1500);
  for (const [u, v] of s.pick || []) {
    await page.evaluate(([x, y]) => belmontWalk.pick(x, y), [s.size[0] * u, s.size[1] * v]);
    if (await page.waitForFunction(() => /State and Town records/.test(document.querySelector("#info")?.innerText || ""), null, {timeout: 4000}).then(() => true, () => false)) break;
  }
  await page.addStyleTag({content: s.css});
  await page.screenshot({path: join(out, s.name + ".jpg"), type: "jpeg", quality: 74});
  console.log("saved", s.name);
  await page.close();
}
await browser.close();
server.close();
