// The two drawing modes. Geometry mode draws only what the records give, in flat colours keyed by
// source. Illustrated mode adds labelled illustration on top. Every pass names its source; a pass
// that invents anything carries `illustration`, and geometry mode may hold none.

export const SOURCES = {
  MassGIS: "MassGIS building outlines, parcels and street islands, with Town of Belmont assessor facts",
  City: "Parking lots and cemeteries: (c) OpenStreetMap contributors",
  OSM: "(c) OpenStreetMap contributors",
  TREES: "Town of Belmont public tree map; other trees (c) OpenStreetMap contributors",
  TOWN: "Town of Belmont pavement, sidewalk and crosswalk outlines",
  MBTA: "MassDOT and MBTA: bus routes, stops and the Fitchburg Line",
  USGS: "USGS 3DEP terrain",
};

// OpenStreetMap street classes, widest first, for a street with no width on record (build/road_widths.py).
const ROAD_FT = {motorway: 44, trunk: 40, primary: 40, secondary: 34, tertiary: 30, unclassified: 24,
  residential: 24, living_street: 20, service: 12, track: 10, busway: 12};

/** Street width in feet: the State's pavement width, else the mapped `width` tag (metres), else a class default. */
export function roadWidth(tags) {
  if (tags.town_ft) return tags.town_ft; // measured across the Town's pavement (build/town_streets.py)
  if (tags.drawn_ft) return tags.drawn_ft; // beside an island: out to the kerb (build/islands.py)
  if (tags.pavement_ft) return tags.pavement_ft;
  const w = parseFloat(tags.width);
  if (Number.isFinite(w) && w > 2 && w < 40) return w * 3.2808;
  const k = String(tags.highway || "").replace(/_link$/, "");
  return ROAD_FT[k] || 0;
}

const isRoad = f => f.tags && ROAD_FT[String(f.tags.highway || "").replace(/_link$/, "")] !== undefined &&
  !/^(proposed|construction)$/.test(f.tags.highway);
const tree = f => f.kind === "tree";
const notTree = f => f.kind !== "tree";

const GEOMETRY = {
  name: "geometry",
  background: "#e4e6e8",
  ground: "#d7d4ca",
  groundSource: "USGS",
  passes: [
    {layer: "osm:parks", kind: "fill", color: "#f6d3b0", source: "OSM"},
    {layer: "city:parks-rec", kind: "outline", color: "#2f8f8a", width: 1.5, source: "City"},
    {layer: "city:open-space", kind: "outline", color: "#2f8f8a", width: 1.5, source: "City"},
    {layer: "city:cemeteries", kind: "outline", color: "#2f8f8a", width: 1.5, source: "City"},
    {layer: "city:recreation", kind: "outline", color: "#3aa39d", width: 1, source: "City"},
    {layer: "osm:water", kind: "fill", color: "#f2b98a", source: "OSM"},
    {layer: "city:ponds", kind: "fill", color: "#7cbfc0", source: "City"},
    {layer: "city:mystic-river", kind: "fill", color: "#7cbfc0", source: "City"},
    {layer: "city:streams", kind: "line", color: "#4fa7a8", width: 3, source: "City"},
    {layer: "city:parking", kind: "fill", color: "#c3dcd9", source: "City"},
    {layer: "city:driveways", kind: "fill", color: "#a9d4d0", source: "City"},
    {layer: "city:walkways", kind: "fill", color: "#8fc9c4", source: "City"},
    {layer: "city:sidewalks", kind: "fill", color: "#6fbab4", filter: f => !f.p.osm, source: "TOWN"},
    {layer: "city:crosswalks", kind: "outline", color: "#0e5652", width: 1, source: "TOWN"},
    {layer: "city:pavement-edge", kind: "line", color: "#0e5652", width: 1, source: "TOWN"},
    {layer: "city:bridges", kind: "fill", color: "#0d4f6b88", source: "City"},
    {layer: "city:bridges", kind: "outline", color: "#0d4f6b", width: 2.5, source: "City"},
    {layer: "city:trails", kind: "line", color: "#2f8f8a", width: 1.5, dash: [6, 4], source: "City"},
    {layer: "city:asphalt-paint", kind: "line", color: "#0e5652", width: 1, source: "City"},
    {layer: "massgis:parcels", kind: "lot", color: "#3f4f73", width: 0.9, source: "MassGIS"},
    {layer: "osm:paths", kind: "line", color: "#e9a15c", width: 1.2, source: "OSM"},
    {layer: "osm:sidewalks", kind: "line", color: "#e48a3a", width: 1.6, source: "OSM"},
    {layer: "osm:water-line", kind: "line", color: "#f2b98a", width: 3, source: "OSM"},
    {layer: "osm:streets", kind: "line", color: "#c8571a", width: 2.2, source: "OSM"},
    {layer: "state:islands", kind: "outline", color: "#3f4f73", width: 1, source: "MassGIS"},
    {layer: "osm:crossings-line", kind: "line", color: "#a83c0c", width: 1.4, source: "OSM"},
    {layer: "mbta:bus", kind: "line", color: "#a479c2", width: 1.6, source: "MBTA"},
    {layer: "mbta:rail", kind: "line", color: "#6d2f94", width: 3.5, source: "MBTA"},
    {layer: "mbta:stops", kind: "dot", color: "#6d2f94", radius: 2.5, source: "MBTA"},
    {layer: "osm:crossings", kind: "dot", color: "#a83c0c", radius: 2, source: "OSM"},
    {layer: "osm:signals", kind: "dot", color: "#6e1f00", radius: 3, source: "OSM"},
    {layer: "city:trees", kind: "dot", color: "#0b4a47", radius: 1.6, filter: tree, source: "TREES"},
    {layer: "city:trees", kind: "ring", color: "#0b4a47", radius: 1.6, width: 0.5, filter: notTree, source: "TREES"},
  ],
  building: {wall: "#c5cad4", roof: "#a3abba", slab: "#efebe0", slabRoof: "#f4f1e8", slabEdge: "#4b4336"},
  fog: [900, 2100],
  light: {hemi: 2.2, sun: 1.6},
};

const ILLUSTRATED = {
  name: "illustrated",
  background: "#bcd3e2",
  ground: "#a8b68c",
  groundIllustration: "ground color",
  passes: [
    {layer: "osm:parks", kind: "fill", color: "#93ad72", source: "OSM", illustration: "park color"},
    {layer: "city:parks-rec", kind: "fill", color: "#93ad72", source: "City", illustration: "park color"},
    {layer: "city:open-space", kind: "fill", color: "#8ea86e", source: "City", illustration: "park color"},
    {layer: "city:cemeteries", kind: "fill", color: "#9bb27c", source: "City", illustration: "park color"},
    {layer: "city:recreation", kind: "fill", color: "#a5b98b", source: "City", illustration: "field color"},
    {layer: "osm:water", kind: "fill", color: "#7fa9c2", source: "OSM", illustration: "water color"},
    {layer: "city:ponds", kind: "fill", color: "#7fa9c2", source: "City", illustration: "water color"},
    {layer: "city:mystic-river", kind: "fill", color: "#7fa9c2", source: "City", illustration: "water color"},
    {layer: "city:streams", kind: "line", color: "#7fa9c2", width: 4, source: "City", illustration: "water color"},
    {layer: "osm:water-line", kind: "line", color: "#7fa9c2", width: 4, source: "OSM", illustration: "water color"},
    {layer: "city:pavement-verge", kind: "fill", color: "#93ad72", source: "TOWN", illustration: "grass beside the street"},
    {layer: "city:pavement-rest", kind: "road", color: "#6c6e72", source: "OSM", illustration: "paving color"},
    {layer: "city:pavement-road", kind: "fill", color: "#6c6e72", source: "TOWN", illustration: "paving color"},
    {layer: "osm:streets", kind: "road", color: "#6c6e72", filter: f => isRoad(f) && !f.paved, source: "OSM",
      illustration: "paving color"},
    {layer: "state:islands", kind: "fill", color: "#668748", filter: f => f.kind === "planted", source: "MassGIS", illustration: "planting color"},
    {layer: "state:islands", kind: "fill", color: "#cfcbc2", filter: f => f.kind === "paved", source: "MassGIS", illustration: "paving color"},
    {layer: "state:islands", kind: "fill", color: "#a5604c", filter: f => f.kind === "brick", source: "MassGIS", illustration: "paving color"},
    {layer: "city:parking", kind: "fill", color: "#9c9890", source: "City", illustration: "paving color"},
    {layer: "city:driveways", kind: "fill", color: "#9c9890", source: "City", illustration: "paving color"},
    {layer: "state:driveways", kind: "fill", color: "#6c6e72", source: "MassGIS", illustration: "paving color"},
    {layer: "city:walkways", kind: "fill", color: "#cfcbc2", source: "City", illustration: "paving color"},
    {layer: "city:sidewalks", kind: "fill", color: "#cfcbc2", raise: 0.5, source: "TOWN",
      illustration: "paving color and curb height"},
    {layer: "city:sidewalks", kind: "fill", color: "#5d3c33", own: true, filter: f => f.p.Type === "MALL", source: "City", illustration: "paving color"},
    {layer: "city:crosswalks", kind: "fill", color: "#d9d5ca", source: "TOWN", illustration: "crosswalk paint"},
    {layer: "osm:sidewalks", kind: "line", color: "#cfcbc2", width: 5, filter: f => !f.paved, source: "OSM", illustration: "sidewalk width"},
    {layer: "osm:paths", kind: "line", color: "#c9b99a", width: 4, source: "OSM", illustration: "path width"},
    {layer: "city:bridges", kind: "fill", color: "#8d8a84", source: "City", illustration: "deck color"},
    {layer: "city:bridges", kind: "outline", color: "#0d4f6b", width: 2, source: "City"},
    {layer: "city:trails", kind: "line", color: "#b9a67f", width: 3, source: "City", illustration: "trail width"},
    {layer: "osm:crossings-line", kind: "line", color: "#e9e5da", width: 6, source: "OSM",
      illustration: "crossing width"},
    {layer: "city:asphalt-paint", kind: "line", color: "#f4f1e6", width: 1, source: "City"},
    {layer: "massgis:parcels", kind: "lot", color: "#4a5a7a55", width: 0.6, source: "MassGIS"},
  ],
  building: {
    walls: ["#d9ccb6", "#cbb79c", "#bba78f", "#e2d8c6", "#aaa59b", "#c08a68", "#d3c2a3", "#b9b2a4"],
    // integration r3: a no-height marker in Illustrated is a neutral, ground-seated pad, not a bright slab
    roof: "#77706a", edge: "#5e5750", slab: "#8f8a80", slabRoof: "#a19b90", slabEdge: "#4b4336",
  },
  illustrations: ["sky and clouds", "sunlight and shadows", "ground color", "surface colors and textures",
    "curb lines and height", "paint line width",
    // [gauntlet buildings] fronts drawn from the assessor record
    "roof covers (their color is read from an aerial picture where one shows it), and the roof form where the laser survey shows no clear roof", "eaves, rakes and cornices", "paint colors and wall finishes",
    "window bays and rhythm, glass, its reflections and rooms",
    "windows in dormers and gables", "doors, side entries, stoops, porches, porticoes, lanterns, foundations and bay windows",
    "shopfronts, shop doors, window displays, awnings, sign boards and their lamps (only on a retail, mixed-use or office assessor record)",
    "sign lettering: typeface and colors (the names are recorded in OpenStreetMap)",
    "a small outbuilding with no height or stories, drawn as a one-story garage or shed",
    // --- green.mjs (trees): what of a tree is drawn rather than recorded ---
    "tree branches, leaves and the stem below the crown (the laser survey gives only the place, height and width)",
    "the shape of each tree (the Town's list gives the kind of a public tree; no other tree has one)", "far tree crowns",
    "a listed tree set back up to 10 ft, to stand clear of the drawn street",
    "tree pits", "mulch rings and contact shade at tree feet", "the path from the front steps of a house to the sidewalk", "stakes beside young trees", "shrubs along park edges and house fronts",
    // --- end green.mjs ---
    // --- street life (src/life-streets.mjs LIFE_ILLUSTRATIONS; added by the street life builder) ---
    "signal mast arms, heads and phases at mapped OpenStreetMap signals", "street lamps, utility poles and wires, and their light at dusk (not mapped)",
    "street-name blades (names from OpenStreetMap)", "parked and moving vehicles and their lights", "people on the sidewalks",
    "bus stop poles at MBTA stop points", "buses on MBTA routes (not live positions, not the timetable)",
    "hydrants, litter bins and bus stop benches",
    "curbside bins, benches, bike racks, newspaper boxes, parking meters and sign posts on shop, office and civic frontage",
    "rail track along the two lines OpenStreetMap maps",
    "the thickness, sides, railings, end walls, columns and paint of the two bridges over Route 2 (the top of each is measured)",
    "grass on ground beside Route 2 that is too steep for a street",
    "commuter trains: the locomotive, the coaches, how fast they run and the crossing's timing (times are the MBTA's schedule, not live)",
    // --- end street life ---
    // light builder: the distance beyond the walk range (distance.mjs)
    "distant skyline: building outlines simplified to boxes at recorded heights", "distant ground color",
  ],
  fog: [700, 2000],
  light: {hemi: 1.9, sun: 2.2},
};

export const STYLES = {geometry: GEOMETRY, illustrated: ILLUSTRATED};
