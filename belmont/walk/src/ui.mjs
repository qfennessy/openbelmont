// UI: what fills the first screen (screen/screen.mjs): the search box and the places behind "Where to?", the cards, the name of
// the street under the round map, the switch to records only, the settings that other modules add, the legend and the sources,
// notices, the always-visible attribution, and a cover that holds until the first view has finished building, then fades.
// Writes only to the DOM; moves the walker through the movement module and asks the shell to change
// mode or City set through ctx.
//
// Interface: createUI(ctx) -> {wire(), mode(), credits(), legend(), pick(x, y), frame(dt, now),
//   addSwitch({id, label, title, checked, onChange}) -> input, notice(text, ms), closePanel(), station(name)}
import {frameStats, parcelsAt, tileKey, tileOf} from "./geo.mjs";
import {SOURCES} from "./style.mjs";
import {WORDS as REAL_WORDS, cardLine, drawnNote, isEstimate} from "./real.mjs";
import {createCityMap} from "./citymap.mjs";
import {LAYERS} from "./maplayers.mjs";
import {createMinimap} from "./minimap.mjs";
import {createSearch} from "./search.mjs";
import {createHere} from "./here.mjs";
import {somethingOpen} from "./keys.mjs";
import {createScreen, keep} from "../../../screen/screen.mjs";
import {MENU, WORDS as FIRST} from "./menu.mjs";

// The sound effect sources (sound.mjs), from the same place.
const SFX_SOURCES = "audio/sfx/SOURCES.md";
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);

// Plain names for the map layers in the legend, and the City layers this city does not publish.
const LAYER_NAMES = {"water-line": "streams and rivers", "crossings-line": "crossings", "parks-rec": "parks", ponds: "ponds",
  "pavement-road": "pavement", "pavement-edge": "edge of the pavement", "pavement-rest": "streets outside the Town's outline", "pavement-verge": "grass beside the street"};
const EMPTY_LAYERS = new Set(["asphalt-paint", "open-space", "recreation", "mystic-river", "streams", "trails", "walkways", "driveways", "parks-rec", "ponds", "bridges"]);

export function createUI(ctx) {
  const {THREE, camera, state, data} = ctx;
  const ray = new THREE.Raycaster();
  const mv = () => ctx.get("movement");
  let minimap = null, search = null, cityMap = null;
  const screen = createScreen(ctx, {menu: MENU, words: FIRST, key: "belmontWalk"});

  // ---------- notices ----------

  let noticeTimer = 0;
  function notice(text, ms = 3200) {
    const n = $("#notice");
    n.textContent = text;
    n.hidden = false;
    ctx.emit("say", text);
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => (n.hidden = true), ms);
  }

  // What a notice says of one spot, such as the end of a street, is over when the walker goes on or goes elsewhere.
  for (const event of ["jump", "walking", "turn"]) ctx.on(event, on => on !== false && ($("#notice").hidden = true));

  // Share this spot, Report a mistake, and the same at the foot of a building's card (here.mjs).
  const here = createHere(ctx, {address: rec => titleCase(rec.address || rec.found || "")});

  // ---------- where to ----------

  function wirePlaces() {
    const m = data.manifest;
    const go = key => {
      const p = m.places.find(q => q.key === key);
      if (!p) return;
      visit(p.point[0] / 10, p.point[1] / 10, key === m.start.place ? m.start.heading_deg || 0 : 0);
      screen.close(false);
    };
    const title = Object.assign(document.createElement("h3"), {textContent: "Places"});
    $("#placeList").replaceChildren(title, ...m.places.map(p => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "row";
      b.innerHTML = `${esc(p.name)} <small></small>`;
      b.dataset.key = p.key;
      b.addEventListener("click", () => go(p.key));
      return b;
    }));
  }

  /** A named place opens at street level and today. */
  function visit(x, y, heading = 0) {
    mv().setView("street");
    ctx.get("time").leave();
    hideInfo();
    mv().goPlace(x, y, heading);
  }

  // Go to something the search or the city map found: {kind: "Address" | "Place" | "Shop" | "Station" | "Bus stop" | "Street", name, x, y}.
  function goFound(it, byKey) {
    if (it.kind === "Place") return visit(it.x, it.y);
    mv().setView("street");
    if (it.kind === "Address") {
      mv().goAddress(it.x, it.y);
      return showAddress(it, byKey);
    }
    if (it.kind === "Shop") {
      mv().goAddress(it.x, it.y);
      return showShop(it, byKey);
    }
    if (it.station || it.stop) {
      mv().goAddress(it.x, it.y);
      return showStop(it, byKey, true);
    }
    mv().goStreet(it.x, it.y, it.on);
    hideInfo();
  }

  function wireSearch() {
    search = createSearch(ctx);
    const q = $("#search"), list = $("#results");
    let items = [], active = -1, ask = 0;
    function render() {
      list.replaceChildren(...items.map((it, k) => {
        const b = document.createElement("button");
        b.type = "button";
        b.setAttribute("role", "option");
        b.setAttribute("aria-selected", String(k === active));
        b.innerHTML = `<span>${esc(it.name)}</span><small>${esc(it.detail || it.kind)}</small>`;
        b.addEventListener("pointerdown", e => e.preventDefault());
        b.addEventListener("click", () => choose(it));
        return b;
      }));
      if (!items.length && q.value.trim().length > 1) {
        const p = document.createElement("p");
        p.textContent = "No Belmont street, place, shop or address matches.";
        list.replaceChildren(p);
      }
      $("#whereList").hidden = q.value.trim().length > 1; // the answers take the place of the list
    }
    function choose(it, byKey) {
      screen.close(false);
      goFound(it, byKey);
    }
    // The panel opens with an empty box.
    ctx.on("panel", name => {
      if (name !== "where") return;
      q.value = "";
      ask++;
      items = [];
      render();
      search.warm();
    });
    q.addEventListener("input", async () => {
      const mine = ++ask;
      const found = await search.find(q.value);
      if (mine !== ask) return;
      items = found;
      active = items.length ? 0 : -1;
      render();
    });
    q.addEventListener("keydown", e => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (!items.length) return;
        active = (active + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
        render();
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (items[active]) choose(items[active], true);
      }
    });
  }

  function wireSettings() {
    $("#city").addEventListener("change", e => ctx.setCity(e.target.checked));
    // Letter keys can be turned off, for speech input. Kept in this browser only.
    const letters = $("#letters"), kept = keep(() => localStorage, "belmontWalk.letters");
    letters.checked = kept.get() !== "off";
    letters.addEventListener("change", () => kept.set(letters.checked ? "on" : "off"));
    $("#capture").addEventListener("change", e => mv().setCapture(e.target.checked));
    addSwitch({id: "life", label: "Street life",
      title: "People, vehicles and curbside furniture: drawn and simulated, not observed", onChange: on => (lifeOn = on, showLife())});
    addSwitch({id: "showMap", label: "Round map", onChange: on => ($("#map").hidden = !on)});
  }

  let lifeOn = true;
  ctx.on("year", () => {
    showLife();
    const rec = ctx.W.selected;
    if (rec?.gone ? !ctx.get("gone").on() : rec?.row !== undefined && ctx.get("time").gone(rec.row)) hideInfo();
  });
  function showLife() {
    const g = ctx.world.getObjectByName("street life");
    if (g) g.visible = lifeOn && ctx.state.mode === "illustrated" && !ctx.get("time").past(); // no cars or people of today in another year
  }
  // Other modules add their own switches to Settings here (README.md, "Modules").
  function addSwitch({id, label, title, checked = true, onChange}) {
    const l = document.createElement("label");
    if (title) l.title = title;
    const i = document.createElement("input");
    i.type = "checkbox";
    if (id) i.id = id;
    i.checked = checked;
    if (onChange) i.addEventListener("change", () => onChange(i.checked));
    l.append(i, " " + label);
    $("#displaySwitches").append(l);
    return i;
  }

  // ---------- the map ----------

  function wireMap() {
    minimap = createMinimap(ctx, $("#overview"));
    cityMap = createCityMap(ctx, {find: text => search.find(text), go: goFound});
    const open = () => {
      screen.close();
      cityMap.open();
    };
    $("#map").addEventListener("click", open);
    $("#openMap").addEventListener("click", open);
    addEventListener("keydown", e => {
      if (e.code !== "KeyM" || e.repeat || e.metaKey || e.ctrlKey || e.altKey || ctx.W.covered) return;
      if (!$("#letters").checked || somethingOpen() || e.target.closest && e.target.closest("input, select, textarea")) return;
      e.preventDefault();
      open();
    });
  }

  // The nearest named place, and the next one on a tour of the manifest's places.
  let near = null;
  // Under a phone's round map there is room for about twenty letters.
  const SHORT = [[/\s*\(.*?\)/g, ""], [/\bStreet\b/g, "St"], [/\bAvenue\b/g, "Ave"], [/\bRoad\b/g, "Rd"], [/\bSquare\b/g, "Sq"],
    [/\bParkway\b/g, "Pkwy"], [/\bBoulevard\b/g, "Blvd"], [/\bDrive\b/g, "Dr"], [/\bLane\b/g, "Ln"], [/\bPlace\b/g, "Pl"],
    [/\bTerrace\b/g, "Ter"], [/\bCourt\b/g, "Ct"], [/\bUniversity\b/g, "Univ"], [/^The /, ""]];
  const shortName = v => SHORT.reduce((t, [a, b]) => t.replace(a, b), v);
  const NEAR_PLACE = 1500;
  function nearest() {
    const s = mv().position();
    let best = null, d = Infinity;
    for (const p of data.manifest.places) {
      const e = Math.hypot(p.point[0] / 10 - s.x, p.point[1] / 10 - s.y);
      if (e < d) [best, d] = [p, e];
    }
    return [best, d];
  }
  // Under the round map: the street you are on, and the place you are in below it.
  const OFF_STREET = 60; // ft from the middle of the street: farther than this is "near" it, not on it
  function vicinity() {
    const m = data.manifest;
    const [best, d] = nearest();
    if (!best) return;
    const next = m.places[(m.places.indexOf(best) + (d < NEAR_PLACE ? 1 : 0)) % m.places.length];
    const place = d < NEAR_PLACE ? best.name : "", name = mv().street(), phone = innerWidth < 791 || !!ctx.W.ride?.air; // in the air the pads leave less room on a computer, too
    const street = name && (mv().away() > OFF_STREET ? "Near " : "") + (phone ? shortName(name) : name);
    const key = [place, street, next.key].join(">");
    if (key === near) return;
    near = key;
    // The list of places marks the one you are in.
    for (const b of document.querySelectorAll("#placeList button")) {
      const here = d < NEAR_PLACE && b.dataset.key === best.key;
      b.setAttribute("aria-current", here ? "location" : "false");
      b.lastElementChild.textContent = here ? "You are here" : "";
    }
    // Some drives and paths have no name: then the place stands alone.
    $("#vicinity").innerHTML = `<b>${esc(street || place || "This spot")}</b>${street && place ? `<small>${esc(place)}</small>` : ""}`;
    $("#vicinity").title = name;
    $("#map").setAttribute("aria-label", "Open the town map" + (street || place ? `. You are ${street ? (street === name ? "on " : "") + street + (place ? ", " + place : "") : "in " + place}` : ""));
    $("#nextPlace").innerHTML = `Next place <small>${esc(next.name)}</small>`;
    ctx.emit("vicinity", {street: name, place});
    $("#nextPlace").onclick = () => {
      visit(next.point[0] / 10, next.point[1] / 10);
      screen.close(false);
    };
  }

  // Back to Illustrated: the scene is rebuilt with its walls, windows and trees, which takes a moment. Hold
  // the Geometry frame over the view until the illustrated drawing is in, then swap in one frame. (Going to
  // Geometry swaps at once: an illustrated frame is never shown once Geometry is chosen.)
  let holding = null;
  function switchMode(mode) {
    if (ctx.state.mode === mode) return;
    const canvas = ctx.renderer.domElement;
    if (holding) holding.remove();
    let hold = null;
    if (mode === "illustrated") try {
      hold = document.createElement("canvas");
      hold.id = "hold";
      hold.setAttribute("aria-hidden", "true");
      [hold.width, hold.height] = [canvas.width, canvas.height];
      ctx.get("light").render();
      hold.getContext("2d").drawImage(canvas, 0, 0);
      canvas.after(hold);
    } catch {
      hold = null;
    }
    holding = hold;
    // While the frame is held, the builders take the larger slice they take under the cover (pace.mjs).
    if (hold) ctx.W.covered = performance.now();
    ctx.setMode(mode);
    const t0 = performance.now();
    let readyAt = 0;
    const wait = () => {
      if (ctx.state.mode !== mode) return;
      const relief = ctx.get("buildings").stats().relief;
      const ready = ctx.W.stats().settled && (mode !== "illustrated" || relief);
      if (ready && !readyAt) readyAt = performance.now();
      if (!(ready && ctx.W.compiledFrom >= readyAt) && performance.now() - t0 < 2500) return requestAnimationFrame(wait);
      requestAnimationFrame(() => {
        if (hold) hold.remove();
        if (hold && coverDone) ctx.W.covered = 0;
        holding = null;
      });
    };
    requestAnimationFrame(wait);
  }

  function wire() {
    wirePlaces();
    wireSearch();
    wireSettings();
    wireMap();
    here.wire();
    screen.wire();
    // One of these shows at the top only while the view is not the usual one.
    screen.banner(() => mv().view() === "roof" && "Back to the street", () => mv().setView("street"));
    screen.banner(() => ctx.get("time").sign(), () => ctx.get("time").leave());
    screen.banner(() => state.mode === "geometry" && "Only what is on record · Show the rest", () => switchMode("illustrated"));
    const showView = v => (document.body.dataset.view = v);
    ctx.on("view", showView);
    showView(mv().view());
    ctx.on("notice", t => notice(t));
    ctx.on("panel", name => name && hideInfo());
    // Escape puts away what is on top: a panel, then a card, then the years.
    ctx.on("escape", () => {
      if (screen.close()) return;
      if (!$("#info").hidden) return hideInfo();
      if (ctx.get("time").isOpen()) $("#yearsClose").click();
    });
    $("#records").addEventListener("click", () => switchMode(state.mode === "geometry" ? "illustrated" : "geometry"));
    $("#info").addEventListener("click", e => {
      if (e.target.closest(".close")) hideInfo();
    });
    ctx.on("pick", ({x, y, key}) => (key ? pickAhead() : pick(x, y)));
    // Arrows scroll an open card, and do not walk (walking would close the card being read).
    $("#info").addEventListener("keydown", e => {
      if (!/^(Arrow|Page|Home|End|Space)/.test(e.code)) return;
      e.stopPropagation();
      const body = $("#info .cardBody"), by = {ArrowDown: 40, ArrowUp: -40, PageDown: 300, PageUp: -300, Space: e.shiftKey ? -300 : 300, Home: -1e5, End: 1e5}[e.code];
      if (by && body && e.target === $("#info")) body.scrollBy(0, by); // the keyboard is on the card and not on its words. On a link in it, the browser scrolls
    });
    ctx.on("moved", () => {
      if (!$("#info").hidden && ctx.W.selected && !ctx.W.selected.keep) hideInfo();
    });
    const place = data.manifest.places.find(p => Math.hypot(p.point[0] / 10 - state.x, p.point[1] / 10 - state.y) < 400);
    coverName = place ? place.name : "";
  }
  // The cover says what it is doing, on a phone too: the place (or street) and the drawing under way.
  let coverName = "", coverTextAt = 0;
  function coverText(now) {
    if (now - coverTextAt < 150) return;
    coverTextAt = now;
    const name = coverName || (mv() && mv().street()) || "";
    const W = ctx.W, built = W.tiles ? W.tiles.size : 0, left = Math.max(0, W.loading);
    const doing = !W.ready ? "Loading the map…" : left ? `Drawing the streets and buildings · ${Math.round(100 * built / (built + left))}%`
      : "Finishing the view…";
    $("#coverPlace").textContent = (name ? "Opening " + name + " · " : "") + doing;
  }

  function mode() {
    const st = ctx.style();
    const geometry = st.name === "geometry";
    document.body.dataset.mode = st.name;
    $("#records").setAttribute("aria-checked", String(geometry));
    $("#illustration").hidden = geometry;
    geoKey(st);
    showLife();
    legend();
    hideInfo();
  }

  // Records only: a short key of the colors, under the switch.
  function geoKey(st) {
    const key = $("#geoKey");
    key.hidden = st.name !== "geometry";
    if (key.hidden) return;
    const color = layer => (st.passes.find(p => p.layer === layer) || {}).color || "#888";
    const city = state.city && data.manifest.city;
    const sw = (c, text, line) => `<span><i class="${line ? "line" : ""}" style="background:${c}"></i>${text}</span>`;
    key.innerHTML = `<b>What the colors mean</b>` +
      sw(st.building.wall, "building, recorded or estimated height") + sw(st.building.slab + ";border:2px solid " + st.building.slabEdge, "height not mapped") +
      sw("#a9aba4", "tree crown") +
      sw(color("osm:streets"), "street centreline", 1) +
      (city ? sw(color("city:sidewalks"), "sidewalk") + sw(color("city:pavement-edge"), "edge of the pavement", 1) : "") + sw(color("osm:sidewalks"), "mapped sidewalk", 1) + sw(color("mbta:bus"), "bus route", 1);
  }

  function credits() {
    const m = data.manifest;
    const city = state.city && m.city;
    // One short line over the view keeps the two credits the walk must always show; every source and
    // credit is listed in "Sources and licenses", one tap inside "What is real?".
    const all = [`Map data ${m.osm.attribution}, ODbL`, "Building outlines: MassGIS, from pictures of 2011 to 2025", "The new library: outline from OpenStreetMap, heights and windows measured from drawings filed with the Belmont Planning Board, 2023", "Parcels, addresses and assessor facts: MassGIS and the Town of Belmont Assessors, 2024", "Building heights and roof shapes: USGS 3DEP lidar, 2021; where it shows no clear roof, Overture Maps (ODbL), many of them estimates", "Historic inventory: Massachusetts Historical Commission, through MassGIS", "House styles: drawn, after the inventory, the assessor's style and year, and the Town's historic survey", "Station platforms, stairs and ramps: OpenStreetMap (ODbL); walls of the old Belmont Center station: drawn after its National Register form, 1998", "Front of Town Hall and colors of the old station: drawn after photographs by Daderot (public domain) and John Phelan (CC BY-SA 3.0) on Wikimedia Commons", "Street widths: MassDOT Road Inventory", "Pavement, sidewalks, crosswalks and street islands: Town of Belmont GIS, 2021", "Brick street islands, roof colors and driveways: read from MassGIS aerial pictures, 2025", "Precincts and open space: MassGIS", "Zoning: Town of Belmont GIS and Zoning By-Law, copied December 30, 2026", "Historic districts and significant buildings: Town of Belmont GIS and General By-Laws, copied December 30, 2026", "Flood map: FEMA National Flood Hazard Layer", "Map of 1898: Atlas of the Towns of Watertown, Belmont, Arlington and Lexington, Geo. W. Stadly & Co., Norman B. Leventhal Map & Education Center at the Boston Public Library (no known copyright restrictions)", "Maps of 1905, 1910, 1915 and 1922: Sanborn Map Company fire insurance maps, Library of Congress, Geography and Map Division, Sanborn Maps Collection (public domain)", "Map and owners of 1931: Town of Belmont Assessors Plans, Norman B. Leventhal Map & Education Center at the Boston Public Library (no known copyright restrictions)", "Terrain: USGS 3DEP",
      // --- green.mjs (trees): the detected tree crowns' source ---
      "Public trees: the Town of Belmont's public tree map, copied December 30, 2026",
      "Tree crowns: USGS 3DEP lidar, 2021",
      // --- end green.mjs ---
      "Bus routes and stops, rail lines, stations and commuter train times (from the schedule, not live): MassDOT and MBTA, under the MassDOT Developers License Agreement",
      "Railway tracks and platforms: OpenStreetMap contributors (ODbL). The trains and the crossing's lights and arms are drawn",
      ...new Set(LAYERS.map(l => `Town map layers: ${l.source} (${l.licence})`)),
      city ? `${m.city.notice}. Credit: ${m.city.credit}` : `State and Town layers ${m.city ? "off" : "not in this build"}`];
    $("#credits").innerHTML = `<a href="${m.osm.copyright_url}">${m.osm.attribution}</a>` +
      (city ? `<span class="notice">${m.city.notice}</span>` : `<span>State and Town layers ${m.city ? "off" : "not in this build"}</span>`);
    $("#sources").textContent = "Sources: " + all.join(" · ");
    // The sound effects (sound.mjs): illustration, with the clips' model, licence and prompts listed.
    $("#sources").insertAdjacentHTML("beforeend", " · Sound effects: AI-generated clips (Stable Audio 3 Small SFX) and sounds " +
      `synthesized in the browser, made up, not recordings of Belmont; <a href="${SFX_SOURCES}">sound sources and licence</a>`);
    here.credit($("#sources"));
    $("#city").checked = !!city;
    $("#city").disabled = !m.city;
    $("#city-label").title = m.city ? m.city.notice : "This build has no State or Town layer.";
  }

  function legend() {
    const st = ctx.style();
    const seen = new Map();
    for (const p of st.passes) {
      if ((p.source === "City" || p.source === "TOWN") && !(state.city && data.manifest.city)) continue;
      if (!seen.has(p.source)) seen.set(p.source, []);
      const name = p.layer.split(":")[1];
      if (EMPTY_LAYERS.has(name) && p.layer.startsWith("city:")) continue;
      if (seen.get(p.source).some(row => row.includes(`</i>${LAYER_NAMES[name] || name}`))) continue;
      seen.get(p.source).push(`<i style="background:${p.color}"></i>${LAYER_NAMES[name] || name}${p.illustration ? " *" : ""}`);
    }
    const rows = [`<li><b>What is real?</b><span>${Object.values(REAL_WORDS).map(([name, meaning]) => `<span><em>${name}:</em> ${meaning}</span>`).join("")}</span></li>`,
      `<li><b>${SOURCES.MassGIS}</b><span><span><i style="background:${st.building.wall || st.building.walls[0]}"></i>building: drawn to its recorded or estimated height</span>` +
      `<span><i style="background:${st.building.slab};border:2px solid ${st.building.slabEdge}"></i>structure with no height mapped: ` +
      `a pale low marker with a dark outline when only what is on record is shown. Its height is unknown.</span></span></li>`];
    if (state.city && data.manifest.city)
      rows.push(`<li><b>Bridges</b><span><span><i style="background:${st.name === "geometry" ? "#0d4f6b88" : "#8d8a84"};border:2px solid #0d4f6b"></i>` +
        `Bridge outline, drawn on the ground with a dark blue edge. The deck height is not mapped.</span></span></li>`);
    if (st.name === "illustrated")
      rows.push(`<li><b>Street section *</b><span>${state.city && data.manifest.city ? "Near you: the Town's outlines of its pavement, sidewalks and crosswalks. Outside them, streets from OpenStreetMap, at the State's width, or at a usual width (estimated) where the State gives none. Lane paint, crosswalk bars, curb height and the grass beside a street are drawn." : "Near you: asphalt on OpenStreetMap street centerlines, at the State's width, or at a usual width (estimated) where the State gives none, and OpenStreetMap sidewalk lines drawn 5 ft wide. Lane paint and curbs are drawn."}</span></li>`);
    for (const [k, v] of seen) rows.push(`<li><b>${SOURCES[k]}</b><span>${v.join("")}</span></li>`);
    rows.push(`<li><b>Map</b><span>The round map shows State building outlines and parcels, OpenStreetMap street centrelines and the town line. ` +
      `It is drawn from records only.</span></li>`);
    $("#legend-list").innerHTML = rows.join("") +
      (st.name === "illustrated" ? `<li class="note">* ${drawnNote()}</li>` : "");
  }

  let statusAt = 0;
  const DEBUG = typeof location !== "undefined" && new URLSearchParams(location.search).has("debug");
  function status(now) {
    if (now - statusAt < 500 || screen.isOpen() !== "settings") return;
    statusAt = now;
    const loading = ctx.W.loading;
    // Plain words for walkers; the counts and frame time only with ?debug in the address.
    if (!DEBUG) {
      $("#status").textContent = loading > 0 ? "Drawing the streets ahead…" : "";
      return;
    }
    const n = ctx.get("buildings").count();
    const fs = frameStats(ctx.W.frameTimes.slice(-240));
    $("#status").textContent = `${n.toLocaleString()} of ${data.manifest.counts.buildings.toLocaleString()} structures in view range` +
      (loading > 0 ? ` · loading ${loading} tiles` : "") + (fs.median ? ` · ${fs.median} ms a frame` : "");
  }

  // ---------- the cover: hold until the first view is built ----------

  let coverAt = 0, coverDone = false, settledAt = 0, vicinityAt = 0;
  function cover(now) {
    if (coverDone || ctx.W.failed) return;
    const W = ctx.W;
    if (!coverAt) coverAt = W.covered = now;
    coverText(now);
    const settled = W.ready && W.stats && W.stats().near;
    // Lift once the view is built and a compile of its materials begun after that has finished (app.mjs),
    // so the first drawn frame does not stall on shaders.
    if (settled && !settledAt) settledAt = now;
    if (!(settled && W.compiledFrom >= settledAt) && now - coverAt < 15000) return;
    coverDone = true;
    W.covered = 0;
    W.shown = now;
    ctx.emit("shown");
    const c = $("#cover");
    // The address list (for search and the inspector's headings) loads once the walk is showing.
    setTimeout(() => search && search.warm(), 1500);
    // Two frames on the finished view, then fade.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      c.classList.add("gone");
      setTimeout(() => (c.hidden = true), 200);
    }));
  }

  // ---------- inspector ----------

  const close = `<button type="button" class="close" aria-label="Close">×</button>`;
  // What had the keyboard when a card opened: it gets it back when a card that holds it closes.
  let opener = null;
  function hideInfo() {
    const box = $("#info"), had = box.contains(document.activeElement);
    box.hidden = true;
    ctx.W.selected = null;
    if (had) (opener?.checkVisibility?.({visibilityProperty: true}) ? opener : ctx.renderer.domElement).focus({preventScroll: true});
  }
  // byKey: opened from the keyboard, so the keyboard goes into the card; otherwise it is only announced.
  function showInfo(html, byKey) {
    const box = $("#info");
    if (!box.contains(document.activeElement)) opener = document.activeElement;
    box.innerHTML = close + `<div class="cardBody">${html}</div>`; // the close button stays while the card scrolls
    box.hidden = false;
    const text = s => box.querySelector(s)?.textContent || "";
    const said = [text("h2"), text(".sub"), text(".real")].filter(Boolean).join(". ").replace(/\.\./g, ".");
    box.setAttribute("aria-label", text("h2") || "Record");
    if (byKey) box.focus({preventScroll: true});
    else ctx.emit("card", said);
  }

  // A structure: its site address first (the MassGIS parcel it stands on), then what the assessor says,
  // the height, one action; the record's identifiers, outline source and caveats sit in a fold.
  function parcelOf(rec) {
    if (rec.front && rec.front.loc) return rec.front.loc;
    if (!rec.bbox) return null;
    const cx = (rec.bbox[0] + rec.bbox[2]) / 2, cy = (rec.bbox[1] + rec.bbox[3]) / 2;
    const tile = ctx.W.tiles.get(tileKey(...tileOf(cx, cy)));
    const parts = tile && tile.data ? parcelsAt({p: tile.data.p || []}, cx * 10, cy * 10) : [];
    return parts.length ? parts[0][0] : null;
  }
  // Assessor wording, read aloud: "16 HIGH ST" -> "16 High St", "Mixed Use Comm" -> "Mixed use commercial",
  // "IMPUTED - Small Retail ..." -> "Small retail ... (imputed by the assessor)". The raw text stays in Record details.
  const titleCase = t => String(t).toLowerCase().replace(/(^|[\s/-])([a-z])/g, (m, a, b) => a + b.toUpperCase());
  const WORDS = {comm: "commercial", res: "residential", resid: "residential", conv: "conventional", apt: "apartment",
    apts: "apartments", mfg: "manufacturing", bldg: "building", bldgs: "buildings", sf: "single-family", ind: "industrial"};
  const plain = t => {
    const s = String(t).toLowerCase().replace(/\b[a-z]+\b/g, w => WORDS[w] || w);
    return s.charAt(0).toUpperCase() + s.slice(1);
  };
  function useOf(use) {
    const m = /^\s*imputed\s*-\s*(.*)$/i.exec(use || "");
    return m ? plain(m[1]) + " (imputed by the assessor)" : plain(use || "");
  }
  // Footprint area of a record's outline (rings in tenths of a foot): outer ring less its holes.
  function areaOf(rings) {
    let a = 0;
    for (const poly of rings || [])
      poly.forEach((r, k) => {
        let s2 = 0;
        for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) s2 += r[j] * r[i + 1] - r[i] * r[j + 1];
        a += (k ? -1 : 1) * Math.abs(s2) / 200;
      });
    return a;
  }
  // The State's historic inventory for a building, and the precinct, flood map, district and open space of its parcel,
  // read when the first card opens (build/card_facts.py).
  let factsDoc = null;
  function cardFacts() {
    return factsDoc ||= fetch("data/walk/card-facts.json").then(r => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status))))
      .catch(err => (console.warn("The card facts could not load: " + err.message), factsDoc = null));
  }
  // Who owned the house in 1931, from the Town's typed lists (build/owners_1931.py). The project shows no owner after 1940.
  let ownersDoc = null;
  function owners1931() {
    return ownersDoc ||= fetch("data/walk/owners-1931.json").then(r => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status))))
      .catch(err => (console.warn("The owners of 1931 could not load: " + err.message), ownersDoc = null));
  }
  function ownersHTML(several, built) {
    const where = several.map(([address]) => address).filter((a, i, all) => all.indexOf(a) === i);
    return `<dl class="height"><dt>Owner in 1931</dt><dd>${several.length === 1 ? esc(several[0][1]) : `<ul>${several.map(([address, name]) => `<li>${esc(name)} (${esc(address)})</li>`).join("")}</ul>`}` +
      `<small>As typed in the Town's list of April 1931${where.length === 1 ? " for " + esc(where[0]) : ""}. Read by computer, so a letter may be wrong.${built > 1931 ? " This building is newer." : ""}</small></dd></dl>`;
  }
  function factsHTML(records = [], p = {}, d = {}, at) {
    const row = (k, v) => v ? `<dt>${k}</dt><dd>${v}</dd>` : "";
    const list = a => !a || !a.length ? "" : a.length === 1 ? esc(a[0]) : `<ul>${a.map(s => `<li>${esc(s)}</li>`).join("")}</ul>`;
    const flood = p.flood100 ? `${p.flood100}% of the parcel is in the 1% annual chance flood area` :
      p.flood500 ? `${p.flood500}% of the parcel is in the 0.2% annual chance flood area` : "";
    const around = row("National Register district", list(p.district)) + row("Open space", list(p.open)) + row("Voting precinct", esc(p.precinct || "")) + row("Flood map", flood);
    // The Town's zoning map: a line on the card, and what the By-Law allows there in short (words in card_facts.py).
    const [zone, allowed, high] = (d.zones || {})[p.zone] || [], over = (p.overlay || []).map(c => d.overlays[c]).filter(Boolean);
    const zoning = !zone ? "" : `<dl class="facts"><dt>Zoning</dt><dd>${esc(zone)}</dd></dl><details class="fold"><summary>What zoning allows here</summary><dl>` +
      row("New buildings", esc(allowed)) + row("Tallest", high && esc(high)) +
      row(over.length > 1 ? "Extra choices" : "Extra choice", list(over.map(([name, what]) => name + (what ? ": " + what : "")))) +
      `</dl><p class="small">In short, from the Town's zoning map, and its Zoning By-Law as changed to March 2025. A building can be older than the rules. ` +
      `${over.length ? "An overlay gives the owner another set of rules to choose. " : ""}Exceptions are left out, so ask the Town's Office of Planning and Building before you rely on this.</p></details>`;
    // The Town's own map and list, by building. The State's record says the same of a district, so it is not repeated.
    const t = (d.town || {})[at] || {};
    const historic = !t.district && !t.listed ? "" : `<dl class="facts">` + row("Town historic district", list(t.district)) +
      row("Town demolition delay list", t.listed && esc(`${t.part ? "Part of this building" : "Listed"}, as ${t.listed.join(" and ")}`)) + `</dl><p class="small">` +
      (t.district ? "Here, outside changes that can be seen from a public way need the Historic District Commission's approval. " : "") +
      (t.listed ? "If the Commission rules that a listed building should be kept, its demolition can be held back up to 12 months. " : "") +
      "From the Town's map and list.</p>";
    const listed = a => t.district ? (a || []).filter(v => v !== "In a local historic district") : a;
    return zoning + historic + records.map(r => `<details class="fold"><summary>Historic inventory${records.length > 1 ? ": " + esc(r.name || r.id) : ""}</summary><dl>` +
      row("Name", esc(r.name || "")) + row("Listed", list(listed(r.listed))) + row("Built", esc(r.built || "")) + row("Style", list(r.style)) +
      row("Architect or builder", list(r.maker)) + row("Record", esc(r.id)) +
      `</dl>${r.now ? `<p>The assessors date the building here to ${r.now}. It may be a new building, or an old one that was made over.</p>` : ""}<p class="small">Massachusetts Historical Commission. A building in the inventory is not always protected. The record may cover more than this building, and its year can differ from the assessor's.</p></details>`).join("") +
      (around ? `<details class="fold"><summary>Around this building</summary><dl>${around}</dl>` +
        `<p class="small">State and federal records for the parcel, not only this building. Not an official flood determination.</p></details>` : "");
  }
  // A building of 1922 that is gone today (gone.mjs).
  function showGone(rec, byKey) {
    const {word, name, floors, material} = rec.gone, glass = rec.gone.kind === "greenhouse";
    showInfo(`<h2 id="infoTitle">${esc(name || word)}</h2><p class="sub">${name ? esc(word) + " · " : ""}Gone today · Fire insurance map, March 1922</p>` +
      `<p class="real">Recorded: outline, use, material${floors ? " and floors" : ""}. Estimated: height. Drawn: roof${glass ? " and glass" : ", paint, windows and doors"}.</p><dl class="facts">` +
      `<dt>On the map</dt><dd>${esc(word)}</dd><dt>Material</dt><dd>${{wood: glass ? "Wood and glass" : "Wood", brick: "Brick", stone: "Stone or cement"}[material]}</dd>` +
      `<dt>Floors</dt><dd>${floors || "None printed on the map"}</dd><dt>Footprint</dt><dd>${Math.round(areaOf(rec.rings)).toLocaleString("en-US")} ft²</dd></dl>` +
      `<p class="small">When it was built and when it went is not known here. No building of today matches it. Its height is estimated from the floors. Map: Sanborn Map Company, Library of Congress.</p>` + here.foot(), byKey);
    here.sync();
  }
  function showBuilding(rec, byKey) {
    if (rec.gone) return showGone(rec, byKey);
    const m = data.manifest;
    // Recorded height, or (Illustrated, buildings piece) the assessor storeys it is drawn from as illustration.
    const storeys = rec.drawnFrom || rec.storeys;
    let h;
    if (rec.height !== null && rec.height !== undefined)
      h = `${rec.height.toFixed(rec.levels ? 0 : 1)} ft${isEstimate(rec.heightSource) ? ` <b class="est">estimated</b>` : ""}<small>${rec.levels ? `This part only. The building has ${rec.levels} roof levels, ${rec.surveyed ? "measured by laser from the air" : "from the drawings filed with the Town. It is newer than the laser survey"}. ` : ""}Source: ${esc(rec.heightSource)}.${isEstimate(rec.heightSource) ? " Many of these are a computer's reading of pictures." : ""}` +
        `${rec.was ? ` ${esc(rec.wasSource)}${isEstimate(rec.wasSource) ? ", estimated" : ""}: ${rec.was} ft${rec.levels ? " for the whole building" : ""}.` : ""}</small>`;
    else if (storeys && ctx.style().name === "illustrated")
      h = `<span class="illus">Not recorded. Drawn from ${storeys} stories: <b>estimated</b>.</span>` +
        `<small>Stories: Town assessor or OpenStreetMap record. When only what is on record is shown, it stays a low marker.</small>`;
    // [gauntlet buildings] a small outbuilding with no height and no storeys, drawn as a shed or garage
    else if (rec.drawnAs && ctx.style().name === "illustrated")
      h = `<span class="illus">Height not recorded and no assessor stories; drawn as ${esc(rec.drawnAs)}.</span>` +
        `<small>When only what is on record is shown, it stays a low marker.</small>`;
    else h = "Height not recorded. Drawn as a low marker. No height is invented.";
    const f = rec.front;
    const row = (k, v) => v ? `<dt>${k}</dt><dd>${v}</dd>` : "";
    const area = areaOf(rec.whole || rec.rings);
    // [gauntlet buildings] Illustrated fronts: what is drawn from the assessor record, and what is illustration.
    const assessor = f ? `<dt>Assessor (parcel ${esc(f.loc)})</dt><dd>${esc(f.style || "no style")}` +
      `${f.stories ? ", " + f.stories + " stories" : ""}${f.year ? ", built " + f.year : ""}` +
      `${f.use ? "; " + esc(f.use) : ""}${f.main ? "" : ". Not the largest structure on the parcel."}</dd>` : "";
    const illustrated = rec.illustration ? `<dt>Drawn</dt><dd>${esc(rec.illustration)}</dd>` : "";
    const loc = parcelOf(rec);
    // [gauntlet buildings] The rank 1 parcel's assessor site address titles the card when there is one;
    // otherwise the parcel, renamed once the address list is in. [gauntlet feel r3] IDs sit in Record details.
    const title = rec.name ? esc(rec.name) : rec.address ? esc(titleCase(rec.address)) : loc ? "Structure on parcel " + esc(loc) : "Structure";
    showInfo(`<h2 id="infoTitle">${title}</h2>` +
      `<p class="sub">${f && !f.main ? "One of several structures on its parcel" : "Structure"} · ${/^OpenStreetMap/.test(rec.struct) ? "OpenStreetMap record" : "State and Town records"}</p>` +
      `<p class="real">${cardLine(rec, ctx.style().name === "illustrated")}</p>` +
      `<dl class="facts">` +
      row("Use", f && f.use ? esc(useOf(f.use)) : "") +
      row("Style", f && f.style ? esc(plain(f.style)) : "") +
      // The kind of front, from the parcel's use on record (fronts.mjs TRADES)
      row("Front", f && f.trade && ctx.style().name === "illustrated" ?
        `<span class="illus">Drawn as ${/^[aeiou]/.test(f.trade) ? "an" : "a"} ${esc(f.trade)}, from the use on record.</span>` : "") +
      row("Address", rec.name && rec.address ? esc(titleCase(rec.address)) : "") +
      row("Walls", rec.walls ? esc(plain(rec.walls)) : "") +
      row("Roof shape", rec.roofFaces ? (rec.roofHigh ? `${rec.roofFaces} ${rec.roofFaces === 1 ? "face" : "faces"}, up to ${Math.round(rec.roofHigh)} ft above the ground.` : "Flat.") + ` Measured by laser in ${rec.roofSurvey}` : "") +
      row("Roof color", rec.roofColor && ctx.style().name === "illustrated" ? esc(plain(rec.roofColor)) + ` <small>(read from the State's aerial picture of spring 2025)</small>` : "") +
      row("Roof", rec.roofCover ? esc(plain(rec.roofCover)) : "") +
      // The assessor counts a parcel's main building, and a condo's record may be for one unit of a tall building.
      row("Stories", !f || !f.stories ? "" : !f.main ? `None on record<small> (the parcel's main building: ${esc(String(f.stories))})</small>` :
        esc(String(f.stories)) + (/condo/i.test(f.use) ? "<small> (the assessor's condo record, which may be for one unit)</small>" : "")) +
      row("Built", rec.opened ? `Opened in ${rec.opened}` : f && f.year && f.main ? esc(String(f.year)) : f && f.year ? `No year on record<small> (the parcel's main building: ${f.year})</small>` :
        ctx.get("time").on() ? "No year on record" : "") +
      row("Footprint", area > 1 ? Math.round(area).toLocaleString("en-US") + " ft²" : "") +
      `</dl><dl class="height"><dt>Height</dt><dd>${h}</dd></dl><div id="cardFacts"></div><div id="cardOwner"></div>
      <details class="fold"><summary>Record details</summary><dl>
      ${rec.address ? `<dt>Site address (as recorded)</dt><dd>${esc(rec.address)}</dd>` : ""}
      <dt>Structure</dt><dd>${esc(rec.struct)}</dd>
      <dt>Snapshot and row</dt><dd>${esc(m.snapshot)}, row ${rec.row}</dd>
      ${loc ? `<dt>Parcel LOC_ID</dt><dd>${esc(loc)}</dd>` : ""}
      <dt>Outline</dt><dd>${esc(rec.type)}</dd>
      ${assessor}${illustrated}</dl>
      <p class="small">Use, style, stories and year come from the Town assessor's 2024 record of the parcel the building stands on;
      the footprint is the outline's area. Records can be out of date or wrong.</p></details>` + here.foot(), byKey);
    here.sync();
    cardFacts().then(d => {
      const box = $("#cardFacts");
      if (d && box && ctx.W.selected === rec) box.innerHTML = factsHTML(d.buildings[rec.row], d.parcels[d.parcel_of[rec.row] || loc], d, rec.row);
    });
    if (loc && (!f || f.main)) owners1931().then(d => {
      const box = $("#cardOwner"), several = d && d.owners[loc];
      if (several && box && ctx.W.selected === rec) box.innerHTML = ownersHTML(several, f && f.year);
    });
    // The heading becomes the parcel's site address once the address list is in (it loads on first use).
    if (!rec.address && loc && search) search.addressOf(loc).then(name => {
      const t = $("#infoTitle");
      rec.found = name;
      if (name && t && ctx.W.selected === rec) t.textContent = titleCase(name);
    });
  }

  function showGround(x, y, parcels, illustration = null) {
    const parts = parcelsAt({p: parcels || []}, x * 10, y * 10);
    const lots = parts.map(p => `<li><b>${esc(p[0])}</b>${p[1] ? " · " + esc(p[1]) : ""}${p[2] ? " · " + esc(p[2]) : ""}` +
      `</li>`);
    showInfo(`<h2>Ground</h2><dl><dt>Point</dt><dd>${x.toFixed(1)} ft east, ${y.toFixed(1)} ft north of the map origin;
      ground ${data.terrain.surface(x, y).toFixed(1)} ft NAVD88 (USGS 3DEP)</dd>
      <dt>Parcel LOC_ID</dt><dd>${lots.length ? `<ul>${lots.join("")}</ul>` : "No parcel here (street, water or outside the town)."}</dd></dl>
      <p class="small">Parcel lines are for planning, not legal or surveyed boundaries.</p>` +
      // [integration r1] A tap on an illustrated object (a lamp, a car, a person, paving) names it before the ground under it.
      (illustration ? `<p class="small illus">You tapped ${esc(illustration)}: drawn, not recorded. The record below is the ground under it.</p>` : ""));
  }

  function showAddress(it, byKey) {
    ctx.W.selected = {address: it.name, loc: it.loc, keep: true};
    showInfo(`<h2>${esc(it.name)}</h2><dl>
      <dt>Parcel LOC_ID</dt><dd>${esc(it.loc)}</dd>
      <dt>Where</dt><dd>You face a point inside the parcel, ${it.x.toFixed(0)} ft east and ${it.y.toFixed(0)} ft north of the map origin,
      from the nearest mapped street.</dd></dl>
      <p class="small">Address from the Town assessor's table. The point is not a surveyed door; parcel lines are for planning only.</p>`, byKey);
    // The next move closes it, as with any other record.
    setTimeout(() => ctx.W.selected && (ctx.W.selected.keep = false), 600);
  }

  function showShop(it, byKey) {
    ctx.W.selected = {address: it.name, keep: true};
    showInfo(`<h2>${esc(it.name)}</h2><dl>
      <dt>What</dt><dd>${esc(it.detail || it.what)}</dd>
      <dt>Where</dt><dd>You face the point where OpenStreetMap puts it, from the nearest mapped street.</dd></dl>
      <p class="small">Name and kind from <a href="https://www.openstreetmap.org/${esc(it.osm)}" target="_blank" rel="noopener">OpenStreetMap</a>. A business may have moved or closed since. Tap the building for its own records.</p>`, byKey);
    setTimeout(() => ctx.W.selected && (ctx.W.selected.keep = false), 600);
  }
  // A station or a bus stop, with the next ones by the schedule (stops.mjs). `keep`: a search has just moved the walker.
  async function showStop(it, byKey, keep = false) {
    const mine = (ctx.W.selected = {transit: true, keep});
    if (keep) setTimeout(() => (mine.keep = false), 600);
    const html = await ctx.get("stops").card(it);
    if (ctx.W.selected === mine) showInfo(html, byKey);
  }

  // The structure record a hit belongs to: a structures mesh face, or near relief (bays, doors, stoops,
  // porches, shopfronts) standing on or against a structure.
  function ownerOf(hit) {
    let o = hit.object, u = o.userData;
    while (!u.kind && o.parent && o.parent !== ctx.world) {
      o = o.parent;
      u = o.userData;
    }
    return {o, u};
  }
  function structureOf(hit) {
    const {u} = ownerOf(hit);
    if (u.kind === "structures" && u.starts) {
      let lo = 0, hi = u.starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        u.starts[mid] <= hit.faceIndex ? (lo = mid) : (hi = mid - 1);
      }
      return u.records[lo];
    }
    const label = hit.object.userData.illustration || u.illustration;
    const b = ctx.get("buildings");
    if (!u.kind && label && /window|door|stoop|porch|shopfront|bays/.test(label) && b.structureAt) return b.structureAt(hit.point.x, -hit.point.z);
    return null;
  }
  // A building of a later year than the chosen one is not drawn (time.mjs), so a tap goes through it.
  const visibleHit = h => {
    if (h.object.visible === false) return false;
    const rec = ctx.get("time").past() && h.object.userData.kind === "structures" ? structureOf(h) : null;
    return !(rec && ctx.get("time").gone(rec.row));
  };
  function castAt(cx, cy, r, objects) {
    ray.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), camera);
    return ray.intersectObjects(objects, true).filter(visibleHit);
  }
  // [feel r2] A click means the building you are looking at: a structure just behind a tree crown, a lamp
  // or a car, or a few pixels to the side of a click on the pavement, wins over the tree, prop or ground.
  function structureNear(cx, cy, r, hits) {
    const first = hits[0];
    // --- green.mjs (trees): a click that lands on a tree's leaves or trunk is the tree (leaf gaps already
    // let the ray through to what is behind) ---
    if (first.object.userData.kind === "trees" && first.object.userData.treeRanges) return null;
    // --- end green.mjs ---
    for (const h of hits) {
      if (h.distance > first.distance + 80) break;
      const rec = structureOf(h);
      if (rec) return rec;
    }
    const meshes = [];
    ctx.world.traverse(o => o.isMesh && o.visible !== false && o.userData.kind === "structures" && meshes.push(o));
    if (!meshes.length) return null;
    const reach = ctx.phone() ? 26 : 16;
    for (const k of [0.5, 1])
      for (let a = 0; a < 8; a++) {
        const h = castAt(cx + Math.cos(a * Math.PI / 4) * reach * k, cy + Math.sin(a * Math.PI / 4) * reach * k, r, meshes)[0];
        if (h && h.distance < first.distance + 80) return structureOf(h);
      }
    return null;
  }

  // Enter on the view: the building nearest the middle of it, for a visitor who cannot point at one.
  function pickAhead() {
    const r = ctx.renderer.domElement.getBoundingClientRect();
    ctx.world.updateMatrixWorld();
    for (const u of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.1, 0.9])
      for (const v of [0.48, 0.38]) {
        const hit = castAt(r.left + r.width * u, r.top + r.height * v, r, ctx.world.children)[0], rec = hit && structureOf(hit);
        if (rec) return showBuilding((ctx.W.selected = rec), true);
      }
    hideInfo();
    ctx.emit("say", "No building in view. Turn with the left and right arrows, then press Enter again.");
  }

  function pick(cx, cy) {
    const el = ctx.renderer.domElement, r = el.getBoundingClientRect();
    screen.close(false);
    // Moving vehicles are posed every frame; bring their matrices up to date before the ray is cast.
    ctx.world.updateMatrixWorld();
    const hits = castAt(cx, cy, r, ctx.world.children), hit = hits[0];
    if (!hit) return hideInfo();
    if (hit.object.userData.train) {
      ctx.W.selected = {transit: true};
      return showInfo(hit.object.userData.train());
    }
    for (let o = hit.object; o && o !== ctx.world; o = o.parent)
      if (o.userData.transit) {
        ctx.W.selected = {transit: true};
        return showInfo(`<h2>MBTA bus${o.userData.route ? ", route " + esc(o.userData.route) : ""}</h2><p>Drawn. The route is from the MBTA's schedule. ` +
          `The bus, its place and its timing are made up, not live.</p>`);
      }
    const stops = ctx.get("stops"), station = stops.stationAt(hit), stop = !station && stops.stopAlong(ray, hit.distance);
    if (station || stop) return showStop({station, stop});
    const near = structureNear(cx, cy, r, hits);
    if (near) {
      ctx.W.selected = near;
      return showBuilding(near);
    }
    const {o, u} = ownerOf(hit);
    // [integration r1] Modules that own a kind of object describe it: inspect(hit) -> {selected, html}.
    for (const name of ["green", "life", "distance", "buildings"]) {
      const m = ctx.get(name), card = m && m.inspect && m.inspect(hit, o);
      if (card) {
        ctx.W.selected = card.selected;
        return showInfo(card.html);
      }
    }
    const label = hit.object.userData.illustration || u.illustration;
    if (u.kind === "ground") {
      ctx.W.selected = {ground: [hit.point.x, -hit.point.z]};
      showGround(hit.point.x, -hit.point.z, u.parcels);
    } else if (u.record && u.describe) {
      // Any module may describe its own objects: userData.describe() returns the card's HTML.
      ctx.W.selected = u.record;
      showInfo(u.describe());
    } else {
      // Anything else stands on a parcel or a street: read the ground under it.
      const x = hit.point.x, y = -hit.point.z;
      const tile = ctx.W.tiles.get(tileKey(...tileOf(x, y)));
      ctx.W.selected = {ground: [x, y]};
      showGround(x, y, tile && tile.data ? tile.data.p : [], label);
    }
  }

  return {
    wire,
    // For tools/check.mjs: the card of a given record.
    card: rec => (ctx.W.selected = rec, showBuilding(rec)),
    mode,
    credits,
    legend,
    pick,
    addSwitch,
    closePanel: () => screen.close(false),
    /** The card of a railway station, from the panel Trains. */
    station(name) {
      screen.close(false);
      showStop({station: name}, document.activeElement?.matches(":focus-visible"), true);
    },
    cityMap: () => cityMap,
    roundMap: () => minimap,
    shortName,
    notice,
    frame(dt, now) {
      cover(now);
      screen.frame(dt, now);
      if (minimap) minimap.draw();
      if (now - vicinityAt > 400) {
        vicinityAt = now;
        vicinity();
      }
      status(now);
    },
  };
}
