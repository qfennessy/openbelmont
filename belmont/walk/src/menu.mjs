// This town's own lines in the Menu (screen/screen.mjs draws them), and its words on the first screen.
// A line opens a panel of index.html, does one thing, or goes to a page.
import {LOOKS} from "./light.mjs";

const move = ctx => ctx.get("movement");
export const MENU = [
  {label: "See it from above", id: "above", note: ctx => (move(ctx).view() === "roof" ? "On" : ""), go: ctx => move(ctx).setView(move(ctx).view() === "roof" ? "street" : "roof")},
  {label: "Go back in time", id: "past", go: ctx => (ctx.get("flight").leave(), ctx.get("time").enter())},
  {label: "Time and weather", panel: "weather", note: ctx => (ctx.state.mode === "geometry" ? "" : LOOKS.find(l => l[0] === ctx.get("light").look())?.[1] || "")},
  {label: "Sound", id: "sfx", stay: true}, // sound.mjs turns it on and off
  {label: "Trains", panel: "trains", note: ctx => (ctx.get("trains").soon() ? "Next " + ctx.get("trains").soon() : "")},
  {heading: "Ways to get around"},
  {label: "Fly a drone", id: "fly", go: ctx => ctx.get("flight").start()}, // flight.mjs
  {label: "Put on a jet pack", id: "jetpack", go: ctx => ctx.get("flight").start("jetpack")},
  {heading: "About"},
  {label: "What is real?", panel: "real"},
  {label: "Share this spot", panel: "share"},
  {label: "Report a mistake", id: "reportOpen"}, // here.mjs
  {label: "Settings", panel: "settings"},
  {label: "Home page", href: "../"},
];
export const WORDS = {name: "Belmont Walk", hint: "Drag to look around. Tap a building to learn about it."};
