// node --test tools/spans.test.mjs : where the bridges and the railway's ground are, for what flies (belmont/walk/src/spans.mjs), with the town's own data
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {createSpans, onFace} from "../belmont/walk/src/spans.mjs";

const {bridges, cuts, section} = JSON.parse(await readFile(new URL("../data/walk/bridges.json", import.meta.url), "utf8"));
const at = (land, mode = "illustrated") => createSpans({state: {mode}, data: {bridges, cuts, section, decks: null, terrain: {surface: () => land}}});
const [b] = bridges, middle = (b.opening[0] + b.opening[1]) / 2, centre = (b.sides[0] + b.sides[1]) / 2, road = Math.max(...b.road);

test("the height of a triangle over a point, and nothing beside it", () => {
  const face = [[0, 0, 10], [10, 0, 20], [0, 10, 10]];
  assert.equal(onFace(face, 5, 0), 15);
  assert.equal(onFace(face, 9, 9), null);
});

test("one flies under the railway bridge on Concord Avenue, and not through its bank", () => {
  const spans = at(road), [under] = spans.at(middle, centre), [bank] = spans.at(b.opening[1] + 10, centre);
  assert.ok(under.open && under.on && under.z > road + 15);
  assert.ok(under.posts[0][0] > road + b.clearance_ft - 2.5 && under.posts[0][1] < under.z, "the arch hangs over the road");
  assert.equal(bank.open, false);
  assert.deepEqual(spans.at(middle, b.sides[1] + 20), []);
});

test("the railway's cutting lies lower than the land, and a bridge over it is open below with sides at its edges alone", () => {
  for (const c of cuts) for (const o of c.over) {
    const [[p, q], [r, s]] = o.sides, x = (p[0] + q[0] + r[0] + s[0]) / 4, y = (p[1] + q[1] + r[1] + s[1]) / 4, land = Math.min(...c.rows.map(w => w[7][9])) + 30, spans = at(land);
    assert.ok(spans.ground(x, y) < land - 10, `${o.name}: no cutting under it`);
    const [h] = spans.at(x, y);
    assert.ok(h.open && h.on && Math.abs(h.z - land) < 1, `${o.name}: no bridge`);
    const edge = spans.at((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, 1)[0];
    assert.ok(edge.rails.length === 1 && edge.rails[0][1] > land + 2, `${o.name}: no side`);
    if (!o.foot) assert.deepEqual(h.rails, []);
  }
});

test("Geometry draws no railway bridge, so none stands in the way there", () => assert.deepEqual(at(road, "geometry").at(middle, centre), []));
