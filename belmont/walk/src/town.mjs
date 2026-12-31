// The town in the page's own words. The words were written for Belmont. say() puts another town's name, years and
// links in them, and claims() leaves out a sentence about something this town has no data for, so that no page says
// a thing it cannot show. For Belmont both change nothing. Pure functions: the walk and landing/build.mjs use them.
import TOWN from "../../../town.json" with {type: "json"};

export let town = TOWN;
// What the data holds (bundle.mjs works it out). null: everything.
let parts = typeof TOWN_HAS === "undefined" ? null : new Set(TOWN_HAS);
export const has = part => !parts || parts.has(part);
/** For a build that runs in Node: the town and what its data holds. */
export function useTown(t, list) {
  town = t;
  parts = list && new Set(list);
}

/** A sentence that matches is shown only where the town has that part. */
export const CLAIMS = [
  [/new library/i, "library"],
  [/station platform|platform heights|Station (platforms|edges)|station details|Railway stations/i, "stations"],
  [/commuter train|a train that|Brighton Street|Railway tracks and platforms/i, "trains"],
  [/railway’s (banks|bed)/i, "railway"],
  [/1922/, "oldmap"],
  [/Town Hall|old station|old Belmont/, "landmarks"],
  [/Town’s outlines|Pavement, sidewalks|Since the Town drew|Changes to streets since/i, "townStreets"],
  [/public trees|Public trees|the Town's list|listed tree/, "townTrees"],
  [/street islands|Brick street islands/i, "islands"],
  [/Zoning: /, "zoning"],
  [/Historic districts and significant/, "townHistoric"],
  [/State(’s)? width|Street widths:/, "widths"],
  [/Historic inventory|historic inventory/, "historic"],
  [/Overture Maps/, "overture"],
];
export const claims = text => CLAIMS.every(([pattern, part]) => !pattern.test(text) || has(part));

export function say(text) {
  const {name, kind, repo, places = [], start, assessor_year: year, outlines, laser} = town;
  // The commuter rail lines in the data, which bundle.mjs lists among its parts.
  const lines = parts ? [...parts].filter(p => p.startsWith("line:")).map(p => p.slice(5)) : ["Fitchburg Line"];
  const first = places.find(p => p[0] === start?.place)?.[1] || name;
  const swap = (from, to) => (text = text.replaceAll(from, to));
  // A part of a sentence that only some towns can say.
  if (!has("landmarks")) swap(", and the Town's historic survey", "");
  if (!has("trains")) swap(", rail lines, stations and commuter train times (from the schedule, not live)", ", rail lines and stations");
  if (!has("zoning")) swap("zoning, ", "");
  if (lines.length) swap("Fitchburg Line", lines.join(" and "));
  else for (const from of [", with the Fitchburg Line", " and the Fitchburg Line"]) swap(from, "");
  if (name === "Belmont") return text;
  if (!repo) swap(`<a href="https://github.com/qfennessy/openbelmont/blob/main/SOURCES.md">SOURCES.md</a>`, "SOURCES.md, with the code");
  swap("Belmont Center, Cushing Square, Waverley Square", places.slice(0, 3).map(p => p[1]).join(", "));
  swap("Town of Belmont", `${kind} of ${name}`);
  swap("Belmont Center", first);
  swap("belmont-center", start?.place || "");
  swap("Belmont", name);
  if (kind === "City") for (const from of ["Town assessor", "Town map", "town line"]) swap(from, from.replace("Town", "City").replace("town", "city"));
  if (year) for (const from of ["Assessors, 2024", "for 2024", "assessor's 2024"]) swap(from, from.replace("2024", year));
  if (outlines) for (const [from, to] of [["2011", outlines.first], ["April 2025", outlines.last]]) swap(from, to);
  if (laser) for (const from of ["lidar, 2021", "survey of 2021", "from the air in 2021", "lidar of 2021"]) swap(from, from.replace("2021", laser.year));
  if (repo) swap("https://github.com/qfennessy/openbelmont", repo);
  return text;
}
