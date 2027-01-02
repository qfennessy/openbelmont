// What a visitor can do with the spot where they stand: copy a link to it, compare it with a street
// photo, or report a mistake. They sit in the Menu (Share this spot, Report a mistake) and at the foot of a
// building's card. Street photo is a plain link, so Google hears nothing until it is pressed.
//
// Interface: createHere(ctx, {address}) -> {wire(), foot(), sync(), credit(el)}
import {writeAt, writeState} from "./geo.mjs";
import {unproject} from "./vehicles.mjs";

const REPO = "https://github.com/qfennessy/openbelmont";
const PHOTO = "https://www.google.com/maps/@?api=1&map_action=pano";
// Google's guidelines forbid copying from Street View, so the button says it wherever it is.
const LOOK_ONLY = "Look only: don't copy, trace or measure anything from it.";
const GUIDELINES = "https://about.google/brand-resource-center/products-and-services/geo-guidelines/";
const PHOTO_WORDS = `Street photo <span aria-hidden="true">↗</span>`;
const $ = s => document.querySelector(s);
const degrees = yaw => ((Math.round(yaw * 180 / Math.PI) % 360) + 360) % 360;

export function createHere(ctx, {address}) {
  const mv = () => ctx.get("movement");

  // The nearest point on the street, so Google does not pick a photo from inside a shop.
  function photoURL() {
    const s = mv().position(), nav = ctx.data.nav, road = nav && mv().road();
    const p = road ? nav.sample(road) : s;
    const [lon, lat] = unproject(p.x, p.y);
    return `${PHOTO}&viewpoint=${lat.toFixed(6)},${lon.toFixed(6)}&heading=${degrees(s.yaw)}`;
  }
  // A link that opens here, facing this way, in the same drawing and view.
  function spotURL() {
    const s = mv().position();
    return location.origin + location.pathname + writeState(ctx.state).split("#")[0] + writeAt(s.x, s.y, degrees(s.yaw), ctx.state.level);
  }
  // The issue form (.github/ISSUE_TEMPLATE/mistake.yml), filled in. Of a building, only its address
  // and record number: never anything about a person.
  function reportURL() {
    const rec = !$("#info").hidden && ctx.W.selected?.row !== undefined ? ctx.W.selected : null;
    const s = mv().position(), far = p => Math.hypot(p.point[0] / 10 - s.x, p.point[1] / 10 - s.y);
    const near = mv().street() || [...ctx.data.manifest.places].sort((a, b) => far(a) - far(b))[0]?.name || "Belmont";
    const fields = {template: "mistake.yml", title: "Mistake near " + near, spot: spotURL()};
    if (rec) fields.building = [address(rec), "record " + rec.struct].filter(Boolean).join(", ");
    return `${REPO}/issues/new?${new URLSearchParams(fields)}`;
  }

  // ---------- street photo links ----------

  // Kept true to where the visitor stands and faces; gray, with the reason, when the view is from above.
  function sync() {
    const roof = mv().view() === "roof";
    for (const a of document.querySelectorAll("a[data-here=photo]")) {
      a.setAttribute("aria-disabled", String(roof));
      if (roof) a.removeAttribute("href");
      else a.href = photoURL();
    }
    for (const n of document.querySelectorAll("[data-here=why]"))
      n.textContent = roof ? "Street photo works only at street level. Choose Back to the street first." : "Street photo opens Google. " + LOOK_ONLY;
  }
  const photoLink = (role, inside) => `<a data-here="photo" ${role} tabindex="0" target="_blank" rel="noopener noreferrer" title="Opens Google Street View in a new tab. ${LOOK_ONLY}">${inside}</a>`;

  async function copy() {
    const link = spotURL(), said = $("#spotSaid");
    try {
      await navigator.clipboard.writeText(link);
      said.textContent = "Link copied.";
    } catch {
      said.textContent = "Copy this link: " + link;
    }
  }

  // ---------- the report ----------

  function ask() {
    const url = reportURL(), box = $("#report");
    mv().setWalking(false);
    $("#reportGo").href = url;
    $("#reportFills").textContent = /[?&]building=/.test(url) ? "a link to this spot, and this building's address and record number" : "a link to this spot";
    box.showModal();
  }

  function wire() {
    const box = $("#report");
    $("#sharePhoto").innerHTML = photoLink(`aria-describedby="shareWhy"`, PHOTO_WORDS);
    $("#spotLink").addEventListener("click", copy);
    $("#reportOpen").addEventListener("click", ask);
    // The link is set again as it is pressed, as the visitor may have looked round since.
    for (const holder of [$("#share"), $("#info")]) {
      for (const ev of ["pointerdown", "keydown", "focusin", "click"]) holder.addEventListener(ev, e => e.target.closest("[data-here=photo]") && sync());
      holder.addEventListener("click", e => e.target.closest("[data-here=report]") && ask());
    }
    ctx.on("panel", name => {
      if (name !== "share") return;
      $("#spotSaid").textContent = "";
      sync();
    });
    ctx.on("view", sync);
    box.addEventListener("keydown", e => e.stopPropagation()); // Escape closes it; no key walks behind it
    box.addEventListener("click", e => {
      if (e.target === box || e.target.closest("#reportNo")) box.close();
      else if (e.target.closest("#reportGo")) setTimeout(() => box.close());
    });
  }

  // The foot of a building's card.
  const foot = () => `<div class="cardFoot">${photoLink("", PHOTO_WORDS)}` +
    `<button type="button" data-here="report">Spotted a mistake?</button><p class="small" data-here="why"></p></div>`;

  function credit(el) {
    el.insertAdjacentHTML("beforeend", ` · Street photo and mistake buttons: an idea from <a href="https://github.com/gregmiller00/open-dc" target="_blank" rel="noopener">Open DC</a>` +
      ` · Street photos open on Google and none is in this map; <a href="${GUIDELINES}" target="_blank" rel="noopener">Google's rules</a> forbid copying from them`);
  }

  return {wire, foot, sync, credit};
}
