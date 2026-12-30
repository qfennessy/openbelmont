// Opening views for the named places, written by build/views.py: a point on a mapped street and a heading.
// These are camera choices, not records.
//
// Interface: viewFor(key) -> {x, y, heading, street} in local feet, headings clockwise from north, or null.

export const VIEWS = {
  "belmont-center": {x: 789, y: 925, heading: 30, street: "Leonard Street"},
  "town-hall": {x: 301, y: 611, heading: 17, street: "Concord Avenue"},
  "library": {x: 1644, y: 144, heading: 150, street: "Concord Avenue"},
  "clay-pit-pond": {x: 3492, y: -600, heading: 56, street: "Concord Avenue"},
  "cushing-square": {x: 590, y: -4878, heading: 118, street: "Trapelo Road"},
  "waverley-square": {x: -2559, y: -2774, heading: 298, street: "Trapelo Road"},
  "payson-park": {x: 3091, y: -4951, heading: 124, street: "Townsend Road"},
  "beaver-brook": {x: -4839, y: -1265, heading: 317, street: "Brookside Trail"},
  "lone-tree-hill": {x: -3174, y: 1369, heading: 306, street: "Lone Tree Trail"},
  "habitat": {x: -1475, y: 2577, heading: 6, street: "Juniper Road"},
};

export function viewFor(key) {
  return (key && VIEWS[key]) || null;
}
