// What a town's data holds, by part, so that no page says a thing it has nothing for (src/town.mjs). A part that
// cannot be read off the data, because one building is drawn by hand for it, is named in town.json's `own`.
export function partsOf(town, json) {
  const facts = json("walk/card-facts.json"), trees = json("city/trees.json"), m = json("walk/manifest.json"), some = o => Object.keys(o || {}).length > 0;
  const found = {
    trains: json("walk/trains.json")?.trains.length > 0,
    stations: json("walk/stations.json").stations.length > 0,
    railway: json("walk/rail-bed.json").cuts.length > 0 || json("walk/bridges.json").cuts.length > 0,
    islands: json("walk/islands.json").features.length > 0,
    townStreets: m.city.layers.some(l => l.key === "pavement" && l.count),
    townTrees: trees.town > 0,
    zoning: some(facts.zones),
    townHistoric: some(facts.town),
    historic: some(facts.buildings),
    widths: json("osm/streets.json").features.some(f => f.tags.pavement_ft),
    buses: json("layers/bus-routes.json").routes.length > 0,
    overture: json("walk/heights.json").sources.includes("Overture Maps height"),
  };
  const lines = json("layers/service-shapes.json").routes.map(r => "line:" + r.name);
  if (town.repo) lines.push("repo");
  return [...lines, ...Object.keys(found).filter(k => found[k]), ...["library", "landmarks"].filter(k => town.own?.includes(k))];
}
