// The old maps of the town, laid on the walk's grid and served as small pictures (data/oldmap/<year>/). The town map
// (citymap.mjs) draws them. They are records, shown unchanged, and nothing of one loads until someone asks for it.
// A new one needs a line in OLD_MAPS and its pictures: build/old_map.py, old_map_1931.py and old_map_1898.py show how.
//
// Interface: OLD_MAPS, the years with what each map says of itself; nearest(year), the year of the map closest to it;
//   createOldMap(changed) -> {year(), set(year), covers(x, y), sheets(), paint(o, {cx, cy, k, w, h, dpr})}
//   year() is the map shown, or 0. set(0) puts it away. changed() is called then, and when more of it has loaded.
//   sheets() lists each sheet's number and its outline in feet, once loaded.
import {createPyramid} from "./pyramid.mjs";

export const OLD_MAPS = {
  1898: {
    key: "1898, an atlas of who owned the land. Yellow: wood. Pink blocks: brick. A box with a cross: a stable. Pink lines: the town line. Purple: today’s streets. It was bent to fit today’s streets. Half of the old houses we could match lie within 16 feet of today’s map, and a farm can be 60 feet off.",
    credit: "1898: Stadly atlas, Boston Public Library", href: "https://collections.leventhalmap.org/search/commonwealth:st74gf056",
  },
  1922: {
    key: "March 1922. Pink: brick. Yellow: wood. Blue: stone or cement. Purple: today’s streets. Names are of 1922. Near old houses it lies within about 6 feet of today’s map. At McLean Hospital and on the old farms it can be 40 feet off.",
    credit: "1922: Sanborn map, Library of Congress", href: "https://www.loc.gov/item/sanborn03690_004/",
  },
  1931: {
    key: "April 1931, the Town’s plans for its assessors. Each lot has its size in square feet, or in acres (A). Small numbers are lots and houses. Purple: today’s streets. Half of the old houses on it lie within 6 feet of today’s map. The fields in the north are rougher.",
    credit: "1931: Town plans, Boston Public Library", href: "https://collections.leventhalmap.org/search/commonwealth:ng454d07t",
  },
};
const YEARS = Object.keys(OLD_MAPS).map(Number);
export const nearest = year => YEARS.reduce((a, b) => (Math.abs(b - year) < Math.abs(a - year) ? b : a));

export function createOldMap(changed) {
  let shown = 0, told = 0;
  const maps = {};
  // Many pictures land together: one new drawing does for all of them.
  const soon = () => told || (told = setTimeout(() => ((told = 0), changed()), 60));
  const now = () => maps[shown];
  return {
    year: () => shown,
    sheets: () => (now() && now().sheets) || [],
    covers: (x, y) => !!now() && now().map.covers(x, y),
    paint: (...to) => now() && now().map.paint(...to),
    /** Settles once the list of pictures is here, so covers() can answer. */
    async set(year) {
      shown = year;
      soon();
      if (!year) return;
      const root = `data/oldmap/${year}/`, one = (maps[year] ||= {map: createPyramid(root, soon), sheets: []});
      try {
        await one.map.load();
        one.sheets = (await (await fetch(root + "index.json")).json()).sheets;
        soon();
      } catch (err) {
        console.warn(`the map of ${year} did not load`, err);
      }
    },
  };
}
