// Browser check of the photo app: node tools/snap.mjs [--size 390x844] [--out shots]
// Takes pictures at two real spots with a set place and compass, corrects a guess, drops a pin, sends the .zip and
// reads it back. Needs what check.mjs needs, and `unzip`. A real iPhone's camera and Share sheet are not covered.
import {execFileSync} from "node:child_process";
import {mkdir, readFile, rm} from "node:fs/promises";
import {join} from "node:path";
import {chromium} from "playwright-core";
import {serve} from "./serve.mjs";

const args = process.argv.slice(2), options = {size: "390x844", out: "shots"};
for (let i = 0; i < args.length; i += 2) options[args[i].slice(2)] = args[i + 1];
const [width, height] = options.size.split("x").map(Number), {server, origin} = await serve(), problems = [];
const browser = await chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {channel: "chrome"});
await mkdir(options.out, {recursive: true});
const context = await browser.newContext({viewport: {width, height}, hasTouch: true, deviceScaleFactor: 2, permissions: ["geolocation"], acceptDownloads: true}), page = await context.newPage();
page.on("pageerror", e => problems.push("page error: " + e.message));
page.on("request", r => !r.url().startsWith(origin) && !/^(data|blob):/.test(r.url()) && problems.push("outside request: " + r.url()));
page.on("request", r => r.method() !== "GET" && problems.push("something was sent out: " + r.url()));
// Desktop Chrome has no compass; an iPhone asks before it gives one.
await page.addInitScript(() => (window.DeviceOrientationEvent.requestPermission = async () => "granted"));
page.on("dialog", d => d.accept());
const need = (ok, what) => ok || problems.push(what);
const shot = name => page.screenshot({path: join(options.out, `snap-${name}-${options.size}.png`)});
// The same outside figures as in check.mjs: a fit to points that pyproj converted, not the app's own formula.
const lonLat = (x, y) => ({longitude: -71.17854376 + 3.701959e-6 * x + 1.3949e-8 * y, latitude: 42.39463863 - 1.00437e-8 * x + 2.744017e-6 * y});
const stand = async (x, y, trueHeading, {beta, gamma, top} = {beta: 80, gamma: 0, top: 0}) => {
  await context.setGeolocation({...lonLat(x, y), accuracy: 6});
  await page.waitForFunction(want => Math.abs(belmontSnap.phone.fix?.lat - want) < 1e-6, lonLat(x, y).latitude, {timeout: 10000});
  // An iPhone gives the magnetic heading, which in Belmont is 14 degrees more than the true one.
  // It gives the way the phone's top edge points: `top` degrees from the way the camera faces.
  await page.evaluate(e => dispatchEvent(Object.assign(new Event("deviceorientation"), e)), {webkitCompassHeading: (trueHeading + 14 + top + 360) % 360, beta, gamma});
};
const picture = await readFile(new URL("../belmont/landing/img/belmont-center.jpg", import.meta.url));
const take = async () => {
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#take").click();
  await (await chooser).setFiles({name: "image.jpg", mimeType: "image/jpeg", buffer: picture});
  await page.locator("#confirm").waitFor();
};
const chosen = () => page.locator("#choices label:has(:checked)").innerText();
const wide = async what => need(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), what + " scrolls sideways");

try {
  await page.goto(origin + "/snap/");
  await page.locator("#take:enabled").waitFor({timeout: 15000});
  await shot("start");
  await wide("the first screen");

  // Without a place, the map opens at Belmont Center and nothing is guessed.
  await take();
  need(await page.locator("#save").isDisabled() && !await page.locator("#choices label").count(), "with no place, a building was guessed");
  await page.locator("#drop").click();

  // On Leonard Street, facing Il Casale (OpenStreetMap puts it at 778, 1019) and then the shops across the street.
  await page.locator("#start").click();
  await stand(850, 988, 293);
  await take();
  const shops = () => page.locator("#shop option").allInnerTexts();
  need(/^60-62 Leonard/.test(await chosen()) && (await shops())[1] === "Il Casale", "facing Il Casale, the guess is " + await chosen() + ", " + await shops());
  await page.locator("#shop").selectOption("Il Casale");
  need(await page.evaluate(() => belmontSnap.map.numbers().some(n => n.text === "60-62")), "the guessed building has no number on the map");
  await shot("confirm");
  await wide("the second screen");
  await page.locator("#note").fill("Awning is green");
  await page.locator("#save").click();
  await page.locator("#home").waitFor();
  await stand(850, 988, 113);
  await take();
  const across = await chosen();
  need(/^73-89 Leonard/.test(across), "facing the shops across the street, the guess is " + across);
  await page.locator("#which").scrollIntoViewIfNeeded();
  await shot("shops");
  // A wrong guess is put right from the list, and by a press on the map.
  await page.locator("#choices label").nth(1).click();
  need(await chosen() !== across, "choosing another building in the list did nothing");
  const press = async (x, y) => {
    const [a, b] = await page.evaluate(p => belmontSnap.map.toScreen(...p), [x, y]);
    await page.locator("#map").click({position: {x: a, y: b}});
  };
  await page.locator("#map").scrollIntoViewIfNeeded();
  for (let i = 0; i < 2; i++) await page.locator("#out").click();
  // The street numbers are on the map, and pressing one chooses that building.
  const numbers = await page.evaluate(() => belmontSnap.map.numbers()), before = await chosen();
  const other = numbers.find(n => !before.startsWith(n.text + " "));
  need(numbers.some(n => n.text === "73-89") && other, "street numbers are missing from the map: " + numbers.map(n => n.text));
  await page.locator("#map").click({position: {x: other.x, y: other.y}});
  need((await chosen()).startsWith(other.text + " "), `a press on number ${other.text} chose ` + await chosen());
  await press(778, 1019);
  need(/^60-62 Leonard/.test(await chosen()) && (await shops())[1] === "Il Casale", "a press on Il Casale chose " + await chosen());
  await page.locator("[name=view][value=corner]").check();
  await page.locator("#save").click();
  await page.locator("#home").waitFor();

  // Held sideways, either way up, as on the first real walk, where the guess was the house next door.
  for (const held of [{beta: 0, gamma: -80, top: -90}, {beta: 0, gamma: 80, top: 90}]) {
    await stand(850, 988, 293, held);
    await take();
    need(/^60-62 Leonard/.test(await chosen()), `held sideways (${held.gamma}), the guess is ` + await chosen());
    await page.locator("#drop").click();
  }
  // A phone 45 ft out, which puts it inside the shops behind, still guesses from the street.
  await stand(895, 970, 293);
  await take();
  need(/^60-62 Leonard/.test(await chosen()), "from inside the shops across the street, the guess is " + await chosen());
  await page.locator("#drop").click();
  await stand(850, 988, 113);

  // A bench: a pin on the ground, in the street where no building is.
  await take();
  await press(850, 988);
  need(!await page.locator("#choices :checked").count() && await page.locator("#thing").isVisible(), "a press on the ground did not drop a pin");
  await page.locator("#what").fill("Bench");
  await shot("pin");
  await page.locator("#save").click();
  await page.locator("#home").waitFor();

  // Keep shooting, sort later: three photos are kept without a question, and outlive a reload.
  await page.locator("#burst").check();
  const shoot = async n => {
    const chooser = page.waitForEvent("filechooser");
    await page.locator("#take").click();
    await (await chooser).setFiles({name: "image.jpg", mimeType: "image/jpeg", buffer: picture});
    await page.locator("#sort", {hasText: `Sort ${n} photo`}).waitFor({timeout: 5000});
  };
  await stand(850, 988, 293);
  await shoot(1);
  await stand(850, 988, 113);
  await shoot(2);
  await shoot(3);
  need(await page.locator("#pack").innerText() === "Get 3 photos ready to send", "photos not sorted yet would be sent");
  await shot("unsorted");
  await page.reload();
  await page.locator("#sort:enabled").waitFor();
  need(await page.locator("#burst").isChecked(), "the choice to sort later did not outlive a reload");
  // Each is asked about from the place and direction of its own shot, the oldest first.
  await page.locator("#sort").click();
  await page.locator("#left", {hasText: "3 photos to sort"}).waitFor();
  need(/^60-62 Leonard/.test(await chosen()), "sorting the first photo, the guess is " + await chosen());
  await shot("sorting");
  await page.setViewportSize({width: 320, height: 640});
  await wide("sorting at 320 wide");
  await page.setViewportSize({width, height});
  await page.locator("#later").click();
  need(await page.locator("#sort").innerText() === "Sort 3 photos", "putting off sorting lost a photo");
  await page.locator("#sort").click();
  await page.locator("#note").fill("Sorted later");
  await page.locator("#save").click();
  await page.locator("#left", {hasText: "2 photos to sort"}).waitFor();
  need(/^73-89 Leonard/.test(await chosen()) && await page.locator("#note").inputValue() === "", "sorting the second photo, the guess is " + await chosen());
  await page.locator("#save").click();
  await page.locator("#left", {hasText: "1 photo to sort"}).waitFor();
  await page.locator("#drop").click();
  await page.locator("#home").waitFor();
  need(await page.locator("#sort").isHidden(), "a photo is still to sort");
  await page.locator("#burst").uncheck();

  // The photos outlive a reload, then go out in one file.
  await page.reload();
  await page.locator("#take:enabled").waitFor();
  need(await page.locator("#photos li").count() === 5, "the photos did not outlive a reload");
  await page.setViewportSize({width: 320, height: 640});
  await wide("the list at 320 wide");
  await page.setViewportSize({width, height});
  await page.locator("#pack").click();
  await page.locator("#send").waitFor();
  await shot("send");
  await page.evaluate(() => (navigator.canShare = () => false)); // no Share sheet here, so it is a download
  const download = page.waitForEvent("download");
  await page.locator("#send").click();
  const zip = join(options.out, "snap.zip"), folder = join(options.out, "snap");
  await (await download).saveAs(zip);
  execFileSync("unzip", ["-tq", zip]); // checks every checksum
  await rm(folder, {recursive: true, force: true});
  execFileSync("unzip", ["-qj", zip, "-d", folder]);
  const {photos} = JSON.parse(await readFile(join(folder, "photos.json"), "utf8"));
  need(photos.length === 5, "the file lists " + photos.length + " photos");
  for (const p of photos) need(picture.equals(await readFile(join(folder, p.file))), p.file + " is not the picture that was taken");
  const [first, second, bench, later] = photos, at = lonLat(850, 988);
  need(first.building.shop === "Il Casale" && first.view === "front" && first.note === "Awning is green" && first.phone.heading === 293, "the first photo's facts are wrong: " + JSON.stringify(first));
  need(second.building.row === first.building.row && second.view === "corner", "the second photo's facts are wrong: " + JSON.stringify(second));
  need(later.building.row === first.building.row && later.note === "Sorted later" && later.phone.heading === 293 && !("unsorted" in later) && !("fix" in later), "the photo sorted later has wrong facts: " + JSON.stringify(later));
  need(bench.building === null && bench.thing === "Bench" && Math.abs(bench.spot.lat - at.latitude) < 2e-5 && Math.abs(bench.spot.lon - at.longitude) < 2e-5, "the bench is in the wrong place: " + JSON.stringify(bench));
  await page.locator("#clear").click();
  await page.locator("#empty").waitFor({timeout: 5000}).catch(() => problems.push("the sent photos were not deleted"));
} catch (e) {
  problems.push(e.message.split("\n").slice(0, 3).join(" "));
}
console.log(problems.length ? "FAIL" : "ok  ", "photo app", options.size, [...new Set(problems)].join("; "));
await browser.close();
server.close();
process.exit(problems.length ? 1 : 0);
