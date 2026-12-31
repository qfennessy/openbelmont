// The photo app: take a picture, confirm what it shows on a small map, keep it on the phone, then send a .zip to the
// computer. Nothing is uploaded: the page asks no server for anything but its own files.
//
// Safari takes the location out of a picture taken through a web page, so the page reads the phone's place and compass
// itself, at the press of the button.
import {project, unproject} from "../../walk/src/vehicles.mjs";
import {DECLINATION, faced, inside, likely, readTown, shopsFrom, sideways, title} from "./place.mjs";
import {createMap} from "./map.mjs";
import {cards, file, remove, save, update} from "./store.mjs";
import {zip} from "./zip.mjs";

const $ = s => document.querySelector(s);
const BATCH = 40; // photos in one .zip: a phone runs short of memory with many more
const STALE = 60000; // ms: a place older than this is not where the person stands now
const CENTER = [805, 918]; // Belmont Center, when the phone's place is not known
const VIEWS = {front: "Straight on", corner: "Corner", detail: "Close-up", wide: "Wide view"};
const FULL = "Not saved: the phone is out of space for this app. Send your photos to the computer and delete them here, then try again.";
const phone = {fix: null, compass: null};
let town = null, list = [], draft = null, ready = null;

const say = text => ($("#say").textContent = text);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// ---------- where the phone is ----------

function status() {
  const f = phone.fix, el = $("#where");
  if (f) el.textContent = `Location is on, to within about ${Math.round(f.accuracy * 3.281)} feet. ` + (phone.compass === null ? "Compass is off, so the first guess is the nearest building." : "Compass is on.");
  $("#start").hidden = !!f;
}

async function start() {
  $("#where").textContent = "Finding you…";
  // The compass needs a press of its own on an iPhone, and has to be asked first, while this press still counts.
  try {
    if (!window.DeviceOrientationEvent?.requestPermission || await DeviceOrientationEvent.requestPermission() === "granted")
      addEventListener("deviceorientation", e => {
        if (!Number.isFinite(e.webkitCompassHeading)) return;
        const first = phone.compass === null;
        phone.compass = (e.webkitCompassHeading + sideways(e.beta, e.gamma) + DECLINATION + 360) % 360;
        if (first) status();
      });
  } catch { /* no compass: the guess is the nearest building */ }
  if (!navigator.geolocation) return void ($("#where").textContent = "This browser can't find your location. You can still take photos and choose the place yourself.");
  navigator.geolocation.watchPosition(p => {
    phone.fix = {lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, at: Date.now()};
    status();
  }, e => {
    if (phone.fix) return;
    $("#where").textContent = e.code === 1 ? "Location is blocked. To allow it, open Settings, Privacy & Security, Location Services, Safari Websites. You can still take photos and choose the place yourself."
      : "Can't find you yet. You can still take photos and choose the place yourself.";
  }, {enableHighAccuracy: true, maximumAge: 5000});
}

// ---------- taking a picture ----------

let pressed = null;
$("#take").onclick = () => {
  pressed = {fix: phone.fix && Date.now() - phone.fix.at < STALE ? phone.fix : null, heading: phone.compass};
  $("#camera").value = "";
  $("#camera").click();
};

async function small(blob) {
  const url = URL.createObjectURL(blob), img = new Image();
  try {
    img.src = url;
    await img.decode();
    const k = 480 / Math.max(img.naturalWidth, img.naturalHeight), c = document.createElement("canvas");
    c.width = img.naturalWidth * k;
    c.height = img.naturalHeight * k;
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.7);
  } finally {
    URL.revokeObjectURL(url);
  }
}

$("#camera").onchange = async e => {
  const picture = e.target.files[0];
  if (!picture) return;
  try {
    const photo = {id: `${Date.now()}`, bytes: await picture.arrayBuffer(), type: picture.type, thumb: await small(picture), taken: new Date().toISOString(), ...pressed};
    if ($("#burst").checked) await keep(photo);
    else ask(photo);
  } catch (err) {
    draft = null;
    screen("home");
    say(err?.name === "QuotaExceededError" ? FULL : `That picture could not be kept (${err.message || err.name}). Please take it again.`);
  }
};

// Keeps a photo with where the phone was and which way it faced, to be sorted later.
async function keep({bytes, ...photo}) {
  await save({...photo, sent: false, unsorted: true}, bytes);
  draft = null;
  screen("home");
  await refresh();
  say("Saved on this phone, to sort later.");
  $("#take").focus();
}

// Asks what a photo shows: one just taken, which still has its bytes, or one kept to be sorted.
function ask(photo) {
  const {fix, heading} = photo, [x, y] = fix ? project(fix.lon, fix.lat) : CENTER, b = town.bounds;
  const here = !!fix && x > b[0] && x < b[2] && y > b[1] && y < b[3], at = here ? [x, y] : CENTER;
  draft = {...photo, building: null, pin: null, spot: null};
  const choices = here ? likely(town, ...at, heading) : [], left = list.filter(c => c.unsorted).length;
  $("#thumb").src = draft.thumb;
  $("#thumb").alt = photo.bytes ? "The photo you just took" : "The photo to sort";
  $("#left").textContent = photo.bytes ? "" : `${plural(left, "photo")} to sort`;
  $("#note").value = $("#what").value = "";
  document.querySelector("[name=view][value=front]").checked = true;
  screen("confirm");
  $("#ask").textContent = choices.length ? "Is this the right building?" : "Which building is this?";
  $("#help").textContent = here ? "If not, press the right number on the map, or choose another below. For a bench, sign or tree, press its spot on the ground."
    : (fix ? "You are outside Belmont, so the map starts at Belmont Center. " : "Your location wasn't found, so the map starts at Belmont Center. ") + "Move the map and press the building.";
  map.show({town, x: at[0], y: at[1], here, heading: here ? heading : null, choices, done: new Set(list.map(c => c.building?.row))});
  Object.assign(draft, {choices, from: at, facing: here ? heading : null});
  choose(choices[0] || null);
  $("#ask").focus();
}

// The next photo to sort, the oldest first, or the first screen when none is left.
async function next(done) {
  draft = null;
  await refresh();
  const photo = list.findLast(c => c.unsorted);
  if (photo) return ask(photo);
  screen("home");
  say(done);
  $("#take").focus();
}
$("#sort").onclick = () => next("");

// ---------- confirming the place ----------

const map = createMap($("#map"), (x, y) => {
  const b = town.buildings.find(b => inside(x, y, b.rings));
  choose(b || null, [x, y]);
});
$("#in").onclick = () => map.zoom(1.5);
$("#out").onclick = () => map.zoom(1 / 1.5);

// `spot` is where the map was pressed: on a building, or on the ground, where it drops a pin.
function choose(building, spot = null) {
  const pin = building ? null : spot;
  Object.assign(draft, {building, pin, spot: building ? spot || faced(building, ...draft.from, draft.facing) : pin});
  map.choose(building, pin);
  const all = building && !draft.choices.includes(building) ? [building, ...draft.choices] : draft.choices;
  $("#choices").replaceChildren(...all.map(b => {
    const label = document.createElement("label"), input = Object.assign(document.createElement("input"), {type: "radio", name: "building", checked: b === building});
    input.onchange = () => choose(b);
    label.append(input, " " + title(b));
    return label;
  }));
  // One building can hold a whole row of shops, so the photo may be of one of them.
  const shops = building ? shopsFrom(building, draft.spot) : [];
  $("#which").hidden = shops.length < 2;
  $("#shop").replaceChildren(new Option("The whole building, or not sure", ""), ...shops.map(s => new Option(s)));
  $("#thing").hidden = !pin;
  $("#views").hidden = !!pin;
  $("#save").disabled = !building && !pin;
}

$("#save").onclick = async () => {
  const d = draft, [lon, lat] = unproject(...d.spot), shops = d.building ? shopsFrom(d.building, d.spot) : [];
  const card = {
    id: d.id, taken: d.taken, type: d.type, thumb: d.thumb, sent: false, view: d.pin ? null : document.querySelector("[name=view]:checked").value,
    building: d.building && {row: d.building.row, record: d.building.record, address: d.building.address, shop: shops.length === 1 ? shops[0] : $("#shop").value || null, shops},
    thing: d.pin && ($("#what").value.trim() || "Not said"),
    spot: {lat: +lat.toFixed(6), lon: +lon.toFixed(6)},
    phone: d.fix && {lat: +d.fix.lat.toFixed(6), lon: +d.fix.lon.toFixed(6), accuracy_ft: Math.round(d.fix.accuracy * 3.281), heading: d.heading === null ? null : Math.round(d.heading)},
    note: $("#note").value.trim(),
  };
  $("#save").disabled = true;
  try {
    await (d.bytes ? save(card, d.bytes) : update([card]));
  } catch (err) {
    $("#save").disabled = false;
    return void ($("#help").textContent = err?.name === "QuotaExceededError" ? FULL : `Not saved (${err?.message || "unknown error"}). Please try again.`);
  }
  if (!d.bytes) return next("All sorted.");
  draft = null;
  screen("home");
  await refresh();
  say("Saved on this phone.");
  $("#take").focus();
};
$("#later").onclick = async () => {
  try {
    if (draft.bytes) return await keep(draft);
  } catch (err) {
    return void ($("#help").textContent = err?.name === "QuotaExceededError" ? FULL : `Not saved (${err?.message || "unknown error"}). Please try again.`);
  }
  draft = null;
  screen("home");
  $("#take").focus();
};
$("#drop").onclick = async () => {
  if (!confirm("Throw this photo away?")) return;
  if (!draft.bytes) {
    await remove([draft.id]);
    return next("Thrown away.");
  }
  draft = null;
  screen("home");
  $("#take").focus();
};

// ---------- the list, and sending it ----------

const cardTitle = c => c.unsorted ? "Not sorted yet" : c.building ? c.building.shop || c.building.address || "Building with no address" : c.thing;

async function refresh() {
  list = (await cards()).sort((a, b) => b.id - a.id);
  const fresh = list.filter(c => !c.sent && !c.unsorted), sent = list.filter(c => c.sent).length, unsorted = list.filter(c => c.unsorted).length;
  ready = null;
  $("#count").textContent = list.length ? `${plural(list.length, "photo")} on this phone` : "No photos yet";
  $("#empty").hidden = !!list.length;
  $("#sort").hidden = !unsorted;
  $("#sort").textContent = `Sort ${plural(unsorted, "photo")}`;
  $("#sort").disabled = !town;
  $("#pack").hidden = !fresh.length;
  $("#pack").disabled = false;
  $("#pack").textContent = fresh.length > BATCH ? `Get the first ${BATCH} ready to send` : `Get ${plural(fresh.length, "photo")} ready to send`;
  $("#send").hidden = true;
  $("#again").hidden = $("#clear").hidden = !sent;
  $("#clear").textContent = `Delete ${plural(sent, "sent photo")}`;
  $("#photos").replaceChildren(...list.map(c => {
    const li = document.createElement("li"), img = Object.assign(new Image(), {src: c.thumb, alt: ""}), words = document.createElement("div"), b = document.createElement("strong"), p = document.createElement("p");
    b.textContent = cardTitle(c);
    p.textContent = [c.view && VIEWS[c.view], new Date(c.taken).toLocaleTimeString([], {hour: "numeric", minute: "2-digit"}), c.sent && "sent"].filter(Boolean).join(", ");
    const x = Object.assign(document.createElement("button"), {type: "button", textContent: "Delete", className: "plain"});
    x.setAttribute("aria-label", "Delete the photo of " + cardTitle(c));
    x.onclick = async () => {
      if (!confirm("Delete this photo from the phone?")) return;
      await remove([c.id]);
      await refresh();
      $("#take").focus();
    };
    words.append(b, p);
    li.append(img, words, x);
    return li;
  }));
}

const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "photo";

// Two presses, because a phone opens its Share sheet only straight after a press, and packing takes longer than that.
$("#pack").onclick = async () => {
  $("#pack").disabled = true;
  say("Getting your photos ready…");
  try {
    const batch = list.filter(c => !c.sent && !c.unsorted).reverse().slice(0, BATCH), now = new Date(), two = v => String(v).padStart(2, "0");
    const folder = `belmont-photos-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`, files = [], about = [];
    for (const [i, c] of batch.entries()) {
      const {thumb, sent, id, type, ...facts} = c, ext = {"image/png": "png", "image/heic": "heic", "image/heif": "heic", "image/webp": "webp"}[type] || "jpg";
      const name = `${String(i + 1).padStart(3, "0")}-${slug(c.building ? [c.building.address || c.building.record, c.building.shop].filter(Boolean).join(" ") : c.thing)}${c.view ? "-" + c.view : ""}.${ext}`;
      files.push({name: `${folder}/${name}`, bytes: new Uint8Array(await file(id))});
      about.push({file: name, ...facts});
    }
    const words = {about: "Photos taken with the Open Belmont photo app. Each place was confirmed by the person who took the photo. Keep these off GitHub and the website.",
      units: "spot is the place on the building that was faced or pressed on the map, or where a pin was dropped. shops are nearest to it first. heading is degrees from true north, and the phone's place is only as good as accuracy_ft. building.row and building.record are those of data/walk/tiles.", data: town.snapshot, photos: about};
    files.push({name: `${folder}/photos.json`, bytes: new TextEncoder().encode(JSON.stringify(words, null, 1))});
    ready = {batch, file: new File([zip(files, now)], folder + ".zip", {type: "application/zip"})};
    $("#pack").hidden = true;
    $("#send").hidden = false;
    $("#send").textContent = `Send ${plural(batch.length, "photo")} (${Math.max(1, Math.round(ready.file.size / 1e6))} MB)`;
    say("Ready. Press Send, then choose AirDrop and your Mac.");
    $("#send").focus();
  } catch (err) {
    $("#pack").disabled = false;
    say(`The photos could not be packed (${err?.message || "unknown error"}). They are still on this phone.`);
  }
};

$("#send").onclick = async () => {
  const {batch, file: f} = ready;
  if (navigator.canShare?.({files: [f]})) {
    try {
      await navigator.share({files: [f]});
    } catch (err) {
      return say(err.name === "AbortError" ? "Not sent. Your photos are still here." : `Not sent (${err.message}). Your photos are still here.`);
    }
  } else {
    const a = Object.assign(document.createElement("a"), {href: URL.createObjectURL(f), download: f.name});
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  await update(batch.map(c => ({...c, sent: true})));
  await refresh();
  say("Check that the file is on your computer before you delete anything here.");
};
$("#again").onclick = async () => {
  await update(list.map(c => ({...c, sent: false})));
  await refresh();
  say("All your photos can be sent again.");
};
$("#clear").onclick = async () => {
  const sent = list.filter(c => c.sent);
  if (!confirm(`Delete ${plural(sent.length, "sent photo")} from this phone? Check first that they are on your computer.`)) return;
  await remove(sent.map(c => c.id));
  await refresh();
  say("Deleted from this phone.");
};

// ---------- the two screens ----------

function screen(name) {
  for (const s of ["home", "confirm"]) $("#" + s).hidden = s !== name;
  say("");
  scrollTo(0, 0);
}
$("#start").onclick = start;
$("#burst").checked = localStorage.getItem("sort-later") === "yes";
$("#burst").onchange = e => localStorage.setItem("sort-later", e.target.checked ? "yes" : "no");

async function open() {
  try {
    await refresh();
    navigator.storage?.persist?.(); // asks the browser not to clear the photos to save space
    const r = await fetch("town.json");
    if (!r.ok) throw Error(r.status);
    town = readTown(await r.json());
    const boxes = town.buildings.map(b => b.box), edge = (i, f) => boxes.reduce((a, b) => f(a, b[i]), boxes[0][i]);
    town.bounds = [edge(0, Math.min) - 500, edge(1, Math.min) - 500, edge(2, Math.max) + 500, edge(3, Math.max) + 500];
    $("#take").disabled = $("#sort").disabled = false;
    $("#take").textContent = "Take a photo";
  } catch (err) {
    $("#take").textContent = "Not ready";
    say(`The app could not start (${err?.message || err}). Check your signal and reload the page.`);
  }
}
open();
globalThis.belmontSnap = {map, phone};
