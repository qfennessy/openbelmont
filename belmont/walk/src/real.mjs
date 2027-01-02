// What is recorded, estimated, drawn or missing: one list, in one set of words, for the landing page, the walk's
// "What is real?" panel with the note under its switch, its legend and the building card. To add a line, add it to ITEMS.
// Pure functions, no three.js: the build (landing/build.mjs) fills in the counts from the data.
import {STYLES} from "./style.mjs";

export const WORDS = {
  recorded: ["Recorded", "A public record or a measurement gives it."],
  estimated: ["Estimated", "Worked out or guessed from other facts, by us or by the source. It may be wrong."],
  drawn: ["Drawn", "Made up so that it looks like a street. It is not evidence of anything."],
  missing: ["Missing", "No record, so it is left out or marked."],
};

// [word, line, a few words for the note under the switch and the legend]. {NAMES} are counts from the data.
export const ITEMS = [
  ["recorded", "Where {BUILDINGS} buildings stand, and their outlines"],
  ["recorded", "{MEASURED} building heights, measured by laser from the air in 2021"],
  ["recorded", "{ROOFS} roof shapes from the same laser survey"],
  ["recorded", "Pavement, sidewalks and where {CROSSWALKS} crosswalks are, from the Town’s outlines of 2021"],
  ["recorded", "The State’s width for {WIDTHS} stretches of street, used outside those outlines"],
  ["recorded", "The height of {CROWNS} tree tops, measured by laser from the air in 2021"],
  ["recorded", "The place, kind and size of {TOWN_TREES} public trees"],
  ["recorded", "{SIGNS} business names from OpenStreetMap, for shop signs"],
  ["recorded", "What is on file for a parcel: its address, use, year built, zoning, historic district and more"],
  ["recorded", "Parks, water, bus routes, rail lines and the shape of the ground"],
  ["recorded", "When trains and buses leave, from the MBTA’s schedule. Nothing is live"],
  ["recorded", "The height of the rails and the shape of the railway’s banks and cuttings, from laser surveys"],
  ["recorded", "The top of the two bridges over Route 2, from the laser survey: its height, curbs and sidewalks"],
  ["recorded", "When a commuter train is due at Belmont and Waverley, from the MBTA’s schedule (never live), and where the two tracks are"],
  ["recorded", "Seven plates of the atlas of 1898 on the town map, with the houses and landowners of that time. They were bent to fit today’s streets"],
  ["recorded", "The fire insurance maps of 1905, 1910 and 1915 on the town map. Each covers only parts of town"],
  ["recorded", "The fire insurance map of 1922 on the town map, with all 24 sheets. Where it was wrong, it still is"],
  ["recorded", "The outline, material, use and floors of {GONE} buildings that are gone today, from the fire insurance map of 1922. They stand here in the years 1917 to 1927, unless only what is on record is shown"],
  ["recorded", "The Town’s 67 plans of April 1931 on the town map, with every lot and house then drawn"],
  ["recorded", "Who owned {OWNERS_1931} of today’s lots in April 1931, from the Town’s typed lists. Read by computer"],
  ["recorded", "Where the station platforms, stairs and ramps are, from OpenStreetMap"],
  ["estimated", "{OVERTURE} building heights from Overture Maps, many of them a computer’s reading of pictures", "some heights"],
  ["estimated", "A height from the assessor’s number of stories, where none is on record. It is left out when only what is on record is shown"],
  ["estimated", "The heights of the lost buildings of 1922, from their floors"],
  ["estimated", "Where the trunk of a tree stands under its crown, and how wide the crown is, from the laser survey", "tree trunks and widths"],
  ["estimated", "{ROOF_COLORS} roof colors, read from the State’s aerial pictures of spring 2025", "roof colors"],
  ["estimated", "The width of a street with no outline and no State width: a usual one for its kind", "some street widths"],
  ["estimated", "{EYE} street islands, read by eye from aerial pictures"],
  ["estimated", "Driveways: {DRIVEWAYS}, read by computer from the State’s aerial pictures of spring 2025. About 1 in 30 may be wrong, and an edge may be a foot or two off", "driveways"],
  ["estimated", "The time of a train that does not stop in town, worked out from the stations on each side"],
  ["estimated", "The height of a sidewalk: close to level with the edge of the street. The survey blurs a bank over it", "sidewalk heights"],
  ["estimated", "The shore of Clay Pit Pond in Illustrated, brought in a few feet to the trees that stand on its bank", "the shore of Clay Pit Pond"],
  ["estimated", "Where the sun and the moon stand at a date and time you choose: worked out, not observed"],
  ["estimated", "The height of a station platform: level with the rails", "platform heights"],
  ["drawn", "Windows, doors, porches, shutters and paint. House styles follow records, but the details are ours", "windows, doors, porches and paint"],
  ["drawn", "A roof where the laser survey shows no clear shape", "some roofs"],
  ["drawn", "A thin strip at the edge of some roofs, where the survey and the mapped outline are a few feet apart. The slope behind it is drawn on to the edge. That added slope is illustration. When only what is on record is shown, the roof is as it was measured", "the edge of some roofs"],
  ["drawn", "The shape of every tree, and every bush", "the shape of trees"],
  ["drawn", "Curb height, lane paint, crosswalk bars and the grass beside a street", "curbs and lane paint"],
  ["drawn", "{PATHS} paths from a front door to the sidewalk. We drew one where nothing was in the way", "front paths"],
  ["drawn", "The doors of a garage, on the side that a driveway reaches", "garage doors"],
  ["drawn", "People, cars, buses, street lamps and signals", "people, cars"],
  ["drawn", "Commuter trains, how fast they run between stations, and the lights and arms at Brighton Street", "trains"],
  ["drawn", "Station edges, treads, railings and benches, and the walls of the old Belmont Center station", "station details"],
  ["drawn", "The railings, sides, columns and end walls of the two bridges over Route 2, and how thick they are", "bridge railings and columns"],
  ["drawn", "The drone and the jet pack that you can fly with, and the blinds in every window while you do"],
  ["drawn", "The sky, the weather, the stars, the light and the sounds, and which windows, lamps and signs are lit at night", "the sky"],
  ["missing", "{NOHEIGHT} buildings with no height on record"],
  ["missing", "Buildings finished after April 2025"],
  ["missing", "Two small corner maps on the map of 1922: the Belmont Springs Country Club and the McLean Hospital farm. The map of 1931 has both places"],
  ["missing", "On the maps of 1905, 1910 and 1915: the McLean Hospital farm and gate, and the Belmont Springs Country Club. Nothing on them shows where they belong"],
  ["missing", "Trees planted or cut down since the laser survey of 2021, except on the Town’s list"],
  ["missing", "Changes to streets since the Town drew them in 2021"],
  ["missing", "A driveway that the pictures do not show clearly, or that has no garage at its end"],
];

const short = word => ITEMS.filter(i => i[0] === word && i[2]).map(i => i[2]);
const sentence = a => a.length > 1 ? a.slice(0, -1).join(", ") + " and " + a.at(-1) : a.join("");
export const drawnNote = () => `${WORDS.drawn[0]}, not recorded: ${sentence(short("drawn"))}.`;
export const estimatedNote = () => `${WORDS.estimated[0]}: ${sentence(short("estimated"))}.`;

/** The four lists as HTML, with the counts filled in. `tag` is the heading of a list. */
export function listHTML(counts, tag = "h3") {
  return Object.entries(WORDS).map(([word, [name, meaning]]) => `<section class="${word}"><${tag}>${name}</${tag}><p>${meaning}</p><ul>` +
    ITEMS.filter(i => i[0] === word).map(([, line]) => "<li>" + line.replace(/\{(\w+)\}/g, (_, key) => {
      if (!(key in counts)) throw new Error("What is real: no count for " + key);
      return counts[key];
    }) + "</li>").join("") + "</ul>" +
    // Every made-up thing by name, from the list the drawing itself keeps (style.mjs).
    (word === "drawn" ? `<details><summary>Every drawn thing</summary><p>${STYLES.illustrated.illustrations.join("; ")}.</p></details>` : "") +
    "</section>").join("");
}
export const CREDIT = `The idea of sorting it this way is from <a href="https://github.com/aatmaj28/open-jp">Open JP</a>. The words here are ours.`;

export const isEstimate = source => /Overture/.test(source || "");

/**
 * The building card's line: what of this one building, as it is drawn now, is under each word.
 * `rec` is its record (buildings.mjs), `rec.shown` says what the drawing made up or took from a record.
 */
export function cardParts(rec, illustrated) {
  const recorded = ["outline"], estimated = [], drawn = [], missing = [], s = rec.shown || {};
  const has = rec.height !== null && rec.height !== undefined;
  if (has) (isEstimate(rec.heightSource) ? estimated : recorded).push("height");
  else {
    missing.push("height");
    if (illustrated && rec.drawnFrom) estimated.push("a height, from stories");
  }
  if (illustrated && rec.driveway) estimated.push("driveway, from the State’s aerial picture of spring 2025");
  // A marker for a building with no height shows no roof and no walls.
  const stands = has || illustrated && (rec.drawnFrom || rec.drawnAs);
  if (stands) {
    if (s.special === "library") recorded.push("roof shape", "where the windows are");
    else if (s.roof === "measured") recorded.push("roof shape");
    else if (!illustrated) missing.push("roof shape");
    if (s.special === "townHall") recorded.push("towers");
  }
  if (rec.signs?.length && illustrated) recorded.push(rec.signs.length > 1 ? "shop names" : "shop name");
  if (illustrated) {
    if (stands && rec.roofColor) estimated.push("roof color");
    if (s.special === "library") drawn.push("brick", "stone", "colors");
    else if (stands) {
      if (rec.drawnAs) drawn.push("garage shape");
      else if (s.roof !== "measured") drawn.push("roof shape");
      else if (rec.roofEdge) drawn.push("part of the roof’s edge");
      if (s.special === "townHall") drawn.push("arch", "carvings", "doors");
      if (s.special === "oldStation") drawn.push("stone and timber", "arches", "columns", "windows", "doors");
      if (s.windows) drawn.push("windows");
      if (s.doors) drawn.push("doors");
      if (rec.frontPath) drawn.push("front path");
      if (s.shops) drawn.push("shopfronts");
      drawn.push("paint");
    }
  }
  return {recorded, estimated, drawn, missing};
}
export function cardLine(rec, illustrated) {
  const parts = cardParts(rec, illustrated);
  return Object.entries(WORDS).filter(([word]) => parts[word].length).map(([word, [name]]) => `<b>${name}:</b> ${parts[word].join(", ")}.`).join(" ");
}
