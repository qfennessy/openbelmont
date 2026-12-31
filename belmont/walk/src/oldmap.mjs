// The map of March 1922: a Sanborn fire insurance map from the Library of Congress, laid on the walk's grid by
// build/old_map.py and served as small pictures (data/oldmap/1922/). The town map (citymap.mjs) draws it. It is
// a record, shown unchanged, and nothing of it loads until someone asks for it.
//
// Interface: createOldMap(changed) -> {on(), set(on), covers(x, y), sheets(), paint(o, {cx, cy, k, w, h, dpr})}
//   changed() is called when it is turned on or off and when more of it has loaded.
//   sheets() lists each sheet's number and its outline in feet, once loaded.
import {createPyramid} from "./pyramid.mjs";

const ROOT = "data/oldmap/1922/";

export function createOldMap(changed) {
  let shown = false, sheets = [], told = 0;
  // Many pictures land together: one new drawing does for all of them.
  const soon = () => told || (told = setTimeout(() => ((told = 0), changed()), 60));
  const map = createPyramid(ROOT, soon);
  return {
    paint: map.paint, covers: map.covers, on: () => shown, sheets: () => sheets,
    /** Settles once the list of pictures is here, so covers() can answer. */
    async set(on) {
      shown = on;
      soon();
      if (!on) return;
      try {
        await map.load();
        sheets = (await (await fetch(ROOT + "index.json")).json()).sheets;
        soon();
      } catch (err) {
        console.warn("the map of 1922 did not load", err);
      }
    },
  };
}
