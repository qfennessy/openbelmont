// The doors of a garage: which walls of its front get one, how wide, and from where to where. node --test tools/garage.test.mjs
import {test} from "node:test";
import assert from "node:assert/strict";
import {garageDoorAt, garageDoors} from "../belmont/walk/src/fronts.mjs";

/** A garage with the corners given, counterclockwise, and a driveway south of it from x = a to b. */
function garage(corners, a, b) {
  const walls = corners.map(([x0, y0], i) => {
    const [x1, y1] = corners[(i + 1) % corners.length], len = Math.hypot(x1 - x0, y1 - y0);
    return {x0, y0, x1, y1, len, nx: (y1 - y0) / len, ny: (x0 - x1) / len, body: true};
  });
  const p = {cls: "outbuilding", shed: true, walls, shopWalls: []};
  const n = garageDoors(p, (x, y) => x > a && x < b && y < 0 && y > -40);
  return {n, walls, doors: walls.flatMap(w => (w.layout?.[0] || []).map(t => ({from: w.x0 + t.u - t.wide / 2, to: w.x0 + t.u + t.wide / 2})))};
}

test("a front in two halves gets a pair of doors, also where the driveway reaches only one half", () => {
  const {n, doors} = garage([[0, 0], [7, 0], [14, 0], [14, 20], [0, 20]], 0, 6.9);
  assert.equal(n, 2);
  assert.ok(doors.every(d => Math.abs(d.to - d.from - 5) < 0.01));
});

test("a short piece of wall lends its width to the door beside it", () => {
  const {n, doors, walls} = garage([[0, 0], [6.4, 0], [7.9, 0], [7.9, 4.4], [12.8, 4.4], [12.8, 21], [0, 21]], 0, 6.3);
  assert.equal(n, 1);
  assert.ok(Math.abs(doors[0].to - doors[0].from - 6.9) < 0.01);
  assert.ok(doors[0].from > 0 && doors[0].to < 7.9);
  assert.deepEqual(walls[1].layout, [[], []]); // no window there, under the door
});

test("a wide front gets two doors, and a garage with no driveway gets none", () => {
  assert.equal(garage([[0, 0], [20, 0], [20, 20], [0, 20]], 1, 19).n, 2);
  assert.equal(garage([[0, 0], [20, 0], [20, 20], [0, 20]], 100, 110).n, 0);
});

test("the foot of a door goes down to the lowest ground in front of it, and its top is measured from the highest", () => {
  const wall = {x0: 0, y0: 0, x1: 10, y1: 0, len: 10, nx: 0, ny: -1}, door = {u: 5, wide: 8}, on = fall => garageDoorAt({surface: x => 100 - fall * x / 8}, wall, door, 112);
  const level = on(0), slope = on(1.5), steep = on(4);
  assert.ok(Math.abs(level.top - level.foot - 7.45) < 0.01);
  assert.ok(slope.foot < 100 - 1.5 * 9 / 8 && slope.foot > 100 - 1.5 * 9 / 8 - 0.1);
  assert.ok(steep.foot < 100 - 4 * 9 / 8 && steep.top - (100 - 4 / 8) > 6.4); // still room for a car on the high side
  assert.ok(steep.top < slope.top);
});

test("a wall too low under the lowest edge of the roof is measured alone, and a lower one gets no door", () => {
  const wall = {x0: 0, y0: 0, x1: 10, y1: 0, len: 10, nx: 0, ny: -1, tops: [[0, 107], [10, 107]]}, p = {surface: () => 100}, door = {u: 5, wide: 8};
  assert.ok(garageDoorAt(p, wall, door, 105).top > 106);
  assert.equal(garageDoorAt(p, {...wall, tops: [[0, 104], [10, 104]]}, door, 104), null);
});
