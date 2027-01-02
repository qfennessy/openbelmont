// The sun and the moon of belmont/walk/src/sun.mjs, against the US Naval Observatory's published figures for
// 42.40 N, 71.18 W (https://aa.usno.navy.mil/data, read 2027-01-01), and the choices that the night makes from them.
import test from "node:test";
import assert from "node:assert/strict";
import {instant, moonPosition, parseDate, parseTime, sunPosition, sunTimes, wallTime} from "../belmont/walk/src/sun.mjs";
import {lightNow} from "../belmont/walk/src/night.mjs";
import {lightPools} from "../belmont/walk/src/life-props.mjs";
import * as THREE from "../viewer/node_modules/three/build/three.module.js";
import {lateness, lightAt} from "../belmont/walk/src/skylook.mjs";
import {terrain, writeState} from "../belmont/walk/src/geo.mjs";

const near = (got, want, within, what) => assert.ok(Math.abs(got - want) <= within, `${what}: ${got}, not ${want}`);
const noon = date => {
  let best = {altitude: -90};
  for (let m = 600; m <= 900; m++) {
    const at = sunPosition(instant(date, m));
    if (at.altitude > best.altitude) best = {...at, minutes: m};
  }
  return best;
};

test("the sun at noon on the solstices and the equinoxes", () => {
  // 90 degrees less the latitude, plus or minus the tilt of the Earth.
  for (const [date, height, minutes] of [["2026-03-20", 47.58, "12:52"], ["2026-06-21", 71.04, "12:47"], ["2026-09-23", 47.38, "12:37"], ["2026-12-21", 24.16, "11:43"]]) {
    const at = noon(date);
    near(at.altitude, height, 0.3, date);
    near(at.azimuth, 180, 1.5, date + " azimuth");
    near(at.minutes, parseTime(minutes), 2, date + " noon");
  }
});

test("sunrise and sunset on Belmont's clock, in summer and winter time", () => {
  for (const [date, rise, set] of [["2026-03-08", "7:08", "18:43"], ["2026-03-20", "6:48", "18:57"], ["2026-06-21", "5:08", "20:25"], ["2026-09-23", "6:33", "18:40"], ["2026-12-21", "7:11", "16:15"]]) {
    const at = sunTimes(date);
    near(at.rise, parseTime(rise), 2, date + " rise");
    near(at.set, parseTime(set), 2, date + " set");
  }
});

test("the sun and the moon in the sky, within half a degree", () => {
  const evening = Date.UTC(2026, 5, 21, 20, 15), sun = sunPosition(evening), moon = moonPosition(evening);
  near(sun.altitude, 43.19, 0.5, "sun height");
  near(sun.azimuth, 263.20, 0.5, "sun azimuth");
  // The observatory gives the moon's centre seen from the Earth's centre; ours is seen from the ground.
  near(moon.altitude, 34.90 - 0.95 * Math.cos(34.90 * Math.PI / 180), 0.6, "moon height");
  near(moon.azimuth, 134.08, 0.8, "moon azimuth");
  near(moon.lit, 0.49, 0.02, "half moon");
  const full = moonPosition(Date.UTC(2026, 11, 24, 2, 0));
  near(full.azimuth, 100.66, 0.8, "full moon azimuth");
  near(full.lit, 1, 0.01, "full moon");
});

test("Belmont time, with daylight saving", () => {
  assert.equal(instant("2026-12-21", 12 * 60), Date.UTC(2026, 11, 21, 17));
  assert.equal(instant("2026-06-21", 12 * 60), Date.UTC(2026, 5, 21, 16));
  assert.deepEqual(wallTime(Date.UTC(2026, 6, 1, 3, 30)), {date: "2026-06-30", minutes: 23 * 60 + 30});
  // 2:30 on the night the clocks go forward does not exist; it still gives an instant that night.
  assert.equal(wallTime(instant("2026-03-08", 150)).date, "2026-03-08");
  assert.equal(parseDate("2026-02-29"), null);
  assert.equal(parseDate("1776-07-04"), null);
  assert.equal(parseTime("24:00"), null);
  assert.equal(parseTime("20:15"), 1215);
});

test("night follows the sun, and fewer windows are lit late", () => {
  assert.deepEqual([lightAt(40).lamps, lightAt(40).night, lightAt(40).shadows], [false, 0, true]);
  assert.deepEqual([lightAt(-20).lamps, lightAt(-20).night, lightAt(-20).shadows], [true, 1, false]);
  assert.ok(lightAt(-4).night > 0 && lightAt(-4).night < 1, "twilight");
  assert.ok(lightAt(-20).fill > 1, "streets stay readable");
  assert.equal(lateness(19 * 60), 0);
  assert.equal(lateness(2 * 60), 1);
  assert.ok(lateness(22 * 60) > 0 && lateness(22 * 60) < 1);
});

test("the light never jumps to another side", () => {
  // The light that is cast, as an arrow as long as it is strong, 1 at most. In a minute it may change by a tenth.
  for (const date of ["2027-01-02", "2027-03-20", "2027-06-21", "2027-06-28", "2027-09-15", "2027-12-13"]) {
    let was = null, gone = 0;
    for (let m = 0; m < 1440; m++) {
      const {offset, cast} = lightNow(instant(date, m)), arrow = offset.map(v => v / 300 * cast);
      if (was) assert.ok(Math.hypot(...arrow.map((v, i) => v - was[i])) < 0.1, `${date}, minute ${m}: ${Math.hypot(...arrow.map((v, i) => v - was[i]))}`);
      if (cast < 0.02) gone++;
      was = arrow;
    }
    assert.ok(gone > 1, date + ": one light goes before the next comes");
  }
  assert.equal(lightNow(instant("2027-06-21", 720)).cast, 1);
});

test("the light under a street lamp lies on the ground", () => {
  // Posts every 25 ft, with a bank of 12 ft in one square, and a square with posts every 5 ft beside it.
  const values = Array.from({length: 9}, (_, r) => Array.from({length: 9}, (_, c) => 10 * (3 * r + (c > 4 ? 120 : 0) / 10 + (r * c) % 5)));
  const fine = {step: 5, squares: [[4, 3, Array.from({length: 36}, (_, k) => 200 + (k * 37) % 90)]]};
  const {surface} = terrain({grid: {west: 0, north: 200, step: 25}, values, fine});
  const pools = lightPools(THREE, [[101, 97, 20], [63, 88, 25, 12]], surface), at = pools.geometry.attributes.position, uv = pools.geometry.attributes.uv, ix = pools.geometry.index.array;
  assert.ok(ix.length > 300);
  for (let i = 0; i < ix.length; i += 3) for (const [a, b, c] of [[0.98, 0.01, 0.01], [0.49, 0.49, 0.02], [0.02, 0.49, 0.49], [0.49, 0.02, 0.49], [1 / 3, 1 / 3, 1 / 3]]) {
    const [x, h, z] = ["getX", "getY", "getZ"].map(k => a * at[k](ix[i]) + b * at[k](ix[i + 1]) + c * at[k](ix[i + 2]));
    near(h - surface(x, -z), 0.5, 0.01, `over the ground at ${x}, ${-z}`);
  }
  assert.ok(Math.max(...Array.from({length: at.count}, (_, i) => Math.hypot(uv.getX(i) - 0.5, uv.getY(i) - 0.5))) >= 0.5, "past the rim");
});

test("a link keeps the date and the time", () => {
  const s = {mode: "illustrated", city: true, light: "time", date: "2026-06-21", time: 1215, x: 1, y: 2, heading: 3};
  assert.equal(writeState(s), "?light=time&date=2026-06-21&time=20:15#1.0,2.0,3");
  assert.equal(writeState({...s, date: null, time: null}), "?light=time#1.0,2.0,3");
  assert.equal(writeState({...s, light: "golden"}), "?light=golden#1.0,2.0,3");
});
