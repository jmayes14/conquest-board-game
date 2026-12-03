// Loads data/world.json and shapes it for the rules and the 3D board.
const REGION_COLORS = ["#6d8f5a", "#8a6a4a", "#5d7f8f", "#8f7a50", "#6a6f9a", "#7a8f6a", "#9a6a6a", "#5f8f80"];

export async function loadWorld(url = "data/world.json") {
  const data = await (await fetch(url)).json();
  const territories = data.countries.map((c, i) => ({
    id: i, code: c.id, name: c.name, flag: c.flag, capital: c.capital, region: c.region,
    adj: c.adj, polys: c.polys, label: c.label, size: c.size, capitalXY: c.capitalXY, coastal: !c.landlocked,
  }));
  // which neighbors are reached by sea (used by events that close sea routes)
  territories.forEach(T => T.sea = new Set());
  data.sea.forEach(([a, b]) => { territories[a].sea.add(b); territories[b].sea.add(a); });
  return {
    territories, regions: data.regions, seaLinks: data.sea, other: data.other, cities: data.cities, source: data.source,
    regionColor: r => REGION_COLORS[r % REGION_COLORS.length],
  };
}
