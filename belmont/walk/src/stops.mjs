// The card of a railway station or a bus stop: which trains or buses leave it next, by the MBTA's schedule and never live
// (data/walk/trains.json, build/trains.py; data/walk/stop-times.json, build/stop_times.py).
//
// Interface: createStops(ctx) -> {stationAt(hit), stopAlong(ray, distance), card({station} or {stop}) -> Promise<html>, find(q, at)}
import {dayOf, ended, onDay, runsOn} from "./timetable.mjs";
import {clockText, dateText, whenText} from "./trains.mjs";

const esc = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
const AHEAD = 7; // days to look for the next one
const PARTS = {Belmont: 1, Waverley: 2}; // the bits of a train's stops

/** The next `most` times each way that trains leave a station: [{to, times}], the soonest first. */
export function nextTrains(table, station, wall, most = 3) {
  const ways = [new Map(), new Map()]; // outbound, inbound
  for (let d = dayOf(wall) - 1; d <= dayOf(wall) + AHEAD; d++)
    for (const r of runsOn(table, d)) {
      const at = station === "Belmont" ? r.belmont : r.waverley, way = ways[r.dir];
      if (r.stops & PARTS[station] && at >= wall && !way.has(at)) way.set(at, r.to);
    }
  return ways.map((way, dir) => [...way].sort((a, b) => a[0] - b[0]).slice(0, most).map(([at, to]) => ({at, to, dir}))).filter(l => l.length).sort((a, b) => a[0].at - b[0].at);
}
/** The next `most` times of each route and way at a bus stop: [{route, to, times}], the soonest first. */
export function nextBuses(table, stop, wall, most = 3) {
  const lines = new Map();
  for (let d = dayOf(wall) - 1; d <= dayOf(wall) + AHEAD; d++) {
    const on = onDay(table, d);
    for (const [route, to, service, ...steps] of table.stops[stop] || []) {
      if (!on[service]) continue;
      const key = route + "|" + to, line = lines.get(key) || lines.set(key, {route, to: table.toward[to], times: new Set()}).get(key);
      let minute = 0;
      for (const s of steps) {
        const at = d * 86400 + (minute += s) * 60;
        if (at + 59 >= wall) line.times.add(at);
      }
    }
  }
  return [...lines.values()].map(l => ({...l, times: [...l.times].sort((a, b) => a - b).slice(0, most)})).filter(l => l.times.length).sort((a, b) => a.times[0] - b.times[0]);
}
/** "1:05 PM, 1:35 PM and 5:10 AM tomorrow". */
const list = (times, wall) => {
  const t = times.map(at => whenText(at, wall));
  return t.length > 1 ? t.slice(0, -1).join(", ") + " and " + t.at(-1) : t[0];
};

export function createStops(ctx) {
  const {THREE, data} = ctx;
  let buses = null, asking = null;
  const load = () => (asking ||= fetch("data/walk/stop-times.json").then(r => (r.ok ? r.json() : Promise.reject(new Error("stop-times.json " + r.status))))
    .then(d => (buses = d)).catch(err => (console.warn("bus times unavailable", err), (asking = null))));
  const stops = () => data.transit.bus?.stops || [];

  const foot = (table, id) => `<p class="small">By the MBTA’s schedule of ${dateText(table.start)} to ${dateText(table.end)}, not live. One may be late or canceled: ` +
    `<a href="https://www.mbta.com/stops/${encodeURIComponent(id)}" target="_blank" rel="noopener">live times at mbta.com</a>.</p>`;
  const sheet = (name, sub, table, id, rows, wall, none) => `<h2>${esc(name)}</h2><p class="sub">${esc(sub)}</p>` + (!table ? "<p>The schedule could not load.</p>"
    : ended(table, wall) ? `<p>The schedule in this map ended on ${dateText(table.end)}.</p>${foot(table, id)}`
    : (rows.length ? `<dl class="next"><dt>Now</dt><dd>${clockText(wall)} in Belmont</dd>${rows.map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join("")}</dl>` : `<p>${none}</p>`) + foot(table, id));

  function stationCard(station) {
    const table = data.trains, wall = ctx.get("trains").now(), id = data.stations.find(s => s.name === station)?.id || "";
    const rows = table && !ended(table, wall) ? nextTrains(table, station, wall).map(l => {
      const ends = [...new Set(l.map(t => t.to))];
      return ["To " + ends.join(" or "), list(l.map(t => t.at), wall)];
    }) : [];
    return sheet(station + " station", "Commuter rail, Fitchburg Line", table, id, rows, wall, "The schedule has no train here in the coming week.");
  }
  async function stopCard(id) {
    const stop = stops().find(s => s.id === id);
    await load();
    const wall = ctx.get("trains").now(), rows = buses && !ended(buses, wall) ? nextBuses(buses, id, wall).map(l => [`${l.route} to ${l.to}`, list(l.times, wall)]) : [];
    return sheet(stop.name.replace(" @ ", " at "), `Bus stop, route${stop.routes.length > 1 ? "s" : ""} ${stop.routes.join(", ")}`, buses, id, rows, wall, "The schedule has no bus here in the coming week.");
  }

  const box = new THREE.Box3(), at = new THREE.Vector3();
  return {
    /** The station whose sign or platform was tapped, or null. */
    stationAt(hit) {
      const u = hit.object.userData;
      return u.kind === "station" ? u.station.name : u.kind === "platforms" ? u.station : null;
    },
    /** The bus stop whose pole a tap is on or close beside, no farther than `distance` ft: the pole is only two inches wide. */
    stopAlong({ray}, distance) {
      if (ctx.state.mode !== "illustrated") return null;
      let best = null;
      for (const s of stops()) {
        const p = ctx.get("life").stopAt(s.id);
        if (!p || Math.hypot(p.x - ray.origin.x, -p.y - ray.origin.z) > 260) continue;
        const z = data.terrain.surface(p.x, p.y), x = p.x + p.u * 0.8, y = p.y + p.v * 0.8;
        box.min.set(x - 1.4, z + 0.5, -y - 1.4);
        box.max.set(x + 1.4, z + 11, -y + 1.4);
        const d = ray.intersectBox(box, at) ? at.distanceTo(ray.origin) : Infinity;
        if (d < distance + 3 && d < (best?.d ?? Infinity)) best = {d, id: s.id};
      }
      return best && best.id;
    },
    card: it => (it.station ? Promise.resolve(stationCard(it.station)) : stopCard(it.stop)),
    /** What the search can find: the two stations, and the bus stops where they are drawn. */
    all: () => [...data.stations.map(s => ({kind: "Station", name: s.name + " station", also: "train commuter rail", station: s.name, x: s.point[0], y: s.point[1]})),
      ...stops().map(s => ({kind: "Bus stop", name: s.name.replace(" @ ", " at "), also: "bus stop " + s.routes.join(" "), detail: "Bus stop, " + s.routes.join(", "), stop: s.id, x: s.point[0], y: s.point[1]}))],
  };
}
