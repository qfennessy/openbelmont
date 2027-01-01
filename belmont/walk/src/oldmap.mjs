// The old maps of the town, laid on the walk's grid and served as small pictures (data/oldmap/<year>/). The town map
// (citymap.mjs) draws them. They are records, shown unchanged, and nothing of one loads until someone asks for it.
// A new one needs a line in OLD_MAPS and its pictures: build/old_map.py, old_map_early.py, old_map_1931.py and old_map_1898.py show how.
//
// Interface: OLD_MAPS, the years with what each map says of itself; nearest(year), the year of the whole-town map closest to it;
//   createOldMap(changed) -> {year(), set(year), covers(x, y), sheets(), paint(o, {cx, cy, k, w, h, dpr})}
//   year() is the map shown, or 0. set(0) puts it away. changed() is called then, and when more of it has loaded.
//   sheets() lists each sheet's number and its outline in feet, once loaded.
import {createPyramid} from "./pyramid.mjs";

export const OLD_MAPS = {
  1898: {
    key: "1898, an atlas of who owned the land. Yellow: wood. Dark pink: brick. Pale pink: streets. A box with a cross: a stable. Purple: today’s streets. It was bent to fit today’s streets. Half of the old houses we could match lie within 16 feet of today’s map, and a farm can be 60 feet off.",
    credit: "1898: Stadly atlas, Boston Public Library", href: "https://collections.leventhalmap.org/search/commonwealth:st74gf056",
  },
  1905: {
    part: true,
    key: "July 1905, parts of town only. Pink: brick. Yellow: wood. Blue or green: stone, cement or metal. A box with a cross: a stable or shed. Purple: today’s streets. It covers the Center, Waverley, School Street, McLean Hospital, and small pieces of Hittinger and Brighton streets. Half of the old houses on it lie within 10 feet of today’s map, and a few are 40 feet off.",
    credit: "1905: Sanborn map, Library of Congress", href: "https://www.loc.gov/item/sanborn03690_001/",
  },
  1910: {
    part: true,
    key: "July 1910, parts of town only. Pink: brick. Yellow: wood. Blue or green: stone, cement or metal. A box with a cross: a stable or shed. Purple: today’s streets. It covers the Center, Waverley, School Street, McLean Hospital, the east end of Belmont Street, and small pieces elsewhere. Half of the old houses on it lie within 10 feet of today’s map, and a few are 40 feet off.",
    credit: "1910: Sanborn map, Library of Congress", href: "https://www.loc.gov/item/sanborn03690_002/",
  },
  1915: {
    part: true,
    key: "July 1915, parts of town only. Pink: brick. Yellow: wood. Blue or green: stone, cement or metal. A box with a cross: a stable or shed. Purple: today’s streets. It covers the Center, Waverley, School Street, McLean Hospital and the south along Belmont Street. Half of the old houses on it lie within 8 feet of today’s map, and a few are 35 feet off.",
    credit: "1915: Sanborn map, Library of Congress", href: "https://www.loc.gov/item/sanborn03690_003/",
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
// A map of parts of town (part) may have nothing where the walker stands, so the years panel never offers one.
const YEARS = Object.keys(OLD_MAPS).map(Number).filter(y => !OLD_MAPS[y].part);
export const nearest = year => YEARS.reduce((a, b) => (Math.abs(b - year) < Math.abs(a - year) ? b : a));

/** Whether a sheet's outline [x, y, x, y, ...] holds the point. */
function inside(ring, x, y) {
  let yes = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [ax, ay, bx, by] = [ring[i], ring[i + 1], ring[j], ring[j + 1]];
    if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) yes = !yes;
  }
  return yes;
}

export function createOldMap(changed) {
  let shown = 0, told = 0;
  const maps = {};
  // Many pictures land together: one new drawing does for all of them.
  const soon = () => told || (told = setTimeout(() => ((told = 0), changed()), 60));
  const now = () => maps[shown];
  return {
    year: () => shown,
    sheets: () => (now() && now().sheets) || [],
    covers: (x, y) => !!now() && (OLD_MAPS[shown].part ? now().sheets.some(s => inside(s.ring, x, y)) : now().map.covers(x, y)),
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
