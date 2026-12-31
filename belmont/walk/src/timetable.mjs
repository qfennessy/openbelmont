// When each commuter train is where (data/walk/trains.json, build/trains.py). Pure: no three.js, no DOM.
//
// The times at Belmont and Waverley are the MBTA's schedule, never live. How a train runs between them (how fast
// it speeds up and slows, how long it stands) is made up. A "wall" time is Belmont's clock as seconds since 1970,
// as if Belmont kept no time zone, so a service day is a whole number of days.

export const CAR_FT = [71, 85, 85, 85, 85, 85], GAP_FT = 2.5; // a locomotive and five coaches
export const TRAIN_FT = CAR_FT.reduce((a, b) => a + b + GAP_FT, -GAP_FT);
const CRUISE = 60, ACCEL = 2; // ft/s on the way in and out, and ft/s²
const EARLY = 15, LATE = 5; // a train that stops stands from 15 s before its time at a station to 5 s after

const zone = typeof Intl === "undefined" ? null : new Intl.DateTimeFormat("en-US", {timeZone: "America/New_York",
  hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric"});
/** Belmont's clock at a moment (ms since 1970), as a wall time. */
export function wallTime(ms) {
  const p = Object.fromEntries(zone.formatToParts(ms).map(x => [x.type, +x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) / 1000 + (((ms % 1000) + 1000) % 1000) / 1000;
}
export const dayOf = wall => Math.floor(wall / 86400);
const stamp = day => new Date(day * 864e5).toISOString().slice(0, 10).replace(/-/g, "");

function running(s, date, weekday) {
  if (s.add.includes(date)) return true;
  return !s.drop.includes(date) && date >= s.from && date <= s.to && s.days[weekday] === "1";
}
/** Which services of a schedule run on one service day: [true or false]. */
export function onDay(table, day) {
  const date = stamp(day), weekday = (new Date(day * 864e5).getUTCDay() + 6) % 7;
  return table.services.map(s => running(s, date, weekday));
}
/** The scheduled trains of one service day, by their time at Belmont. */
export function runsOn(table, day) {
  const base = day * 86400, on = onDay(table, day);
  return table.trains.filter(t => on[t[0]]).map(([, dir, number, to, b, w, stops, speed]) =>
    ({id: day + " " + number, dir, number, to, belmont: base + b, waverley: base + w, stops, speed}));
}
export const ended = (table, wall) => stamp(dayOf(wall)) > table.end;

/** The next train to leave or pass Belmont at or after `wall`, looking a week ahead, or null. */
export function nextRun(table, wall) {
  for (let d = dayOf(wall) - 1; d <= dayOf(wall) + 7; d++) {
    const run = runsOn(table, d).find(r => r.belmont + LATE >= wall);
    if (run) return run;
  }
  return null;
}

// Feet covered τ seconds after standing still, up to cruising speed.
const away = tau => (tau < CRUISE / ACCEL ? (ACCEL * tau * tau) / 2 : CRUISE * (tau - CRUISE / ACCEL / 2));

/**
 * Where a run's train is: {at(wall) -> feet of the line its middle has covered, from, until}. `marks` is
 * {length, belmont, waverley}: the track's length and the two stops, in feet from the west end. Outbound (dir 0)
 * runs from the east end west, inbound from the west end east.
 */
export function course(run, marks) {
  const p = s => (run.dir ? s : marks.length - s), B = {p: p(marks.belmont), t: run.belmont, stop: run.stops & 1};
  const W = {p: p(marks.waverley), t: run.waverley, stop: run.stops & 2};
  const [a, b] = run.dir ? [W, B] : [B, W], out = marks.length + TRAIN_FT / 2;
  let at;
  if (!a.stop && !b.stop) {
    const v = run.speed || CRUISE;
    at = t => B.p + v * (t - B.t);
  } else {
    const arriveA = a.t - EARLY, leaveA = a.t + LATE, D = b.p - a.p;
    // Never faster than the train can get there, speeding up and then slowing.
    const T = Math.max(b.t - EARLY - leaveA, 2 * Math.sqrt(D / ACCEL)), arriveB = leaveA + T, leaveB = arriveB + EARLY + LATE;
    const v = (ACCEL * T - Math.sqrt(Math.max(0, ACCEL * ACCEL * T * T - 4 * ACCEL * D))) / 2, ramp = v / ACCEL;
    const between = t => (t < ramp ? (ACCEL * t * t) / 2 : t > T - ramp ? D - (ACCEL * (T - t) ** 2) / 2 : v * (t - ramp / 2));
    at = t => (t < arriveA ? a.p - away(arriveA - t) : t <= leaveA ? a.p : t < arriveB ? a.p + between(t - leaveA)
      : t <= leaveB ? b.p : b.p + away(t - leaveB));
  }
  const course = {at, stops: [a, b].filter(m => m.stop)};
  course.from = when(course, -TRAIN_FT / 2, B.t - 3600, B.t + 3600);
  course.until = when(course, out, B.t - 3600, B.t + 3600);
  return course;
}
/** The first wall time at which the train's middle reaches `p` feet, between two times. */
export function when(course, p, lo, hi) {
  while (hi - lo > 0.05) {
    const mid = (lo + hi) / 2;
    course.at(mid) < p ? (lo = mid) : (hi = mid);
  }
  return hi;
}

// ---------- the level crossing ----------

const ZONE = 20; // ft of line each side of the middle of the street that a train must be clear of
export const WARN = 32; // s the lights flash before a train reaches the street
const DOWN_AFTER = 7, LOWER = 8, RAISE = 7;

/** When one train warns and holds a crossing `p` feet along its course: {from, to, clear}. */
export function crossingTimes(c, p) {
  const reach = when(c, p - ZONE - TRAIN_FT / 2, c.from - 120, c.until), clear = when(c, p + ZONE + TRAIN_FT / 2, c.from, c.until + 120);
  return {from: reach - WARN, to: clear, reach};
}
const unit = v => Math.max(0, Math.min(1, v));
/** The crossing at a wall time, from every train's times: {closed, lights, down (0 up to 1 down), train (one is at the street)}. */
export function crossingAt(times, wall) {
  const spans = [];
  for (const t of [...times].sort((a, b) => a.from - b.from)) {
    const last = spans[spans.length - 1];
    // Too soon to raise and lower again: the arms stay down for both.
    if (last && t.from - last.to < 20) last.to = Math.max(last.to, t.to);
    else spans.push({from: t.from, to: t.to});
  }
  const state = {closed: false, lights: false, down: 0, train: times.some(t => wall > t.reach - 4 && wall < t.to + 1)};
  for (const {from, to} of spans) {
    if (wall < from || wall > to + 2 + RAISE) continue;
    state.lights = true;
    state.closed = wall < to + 4;
    state.down = unit((wall - from - DOWN_AFTER) / LOWER) * (1 - unit((wall - to - 2) / RAISE));
  }
  return state;
}
