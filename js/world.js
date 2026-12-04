// Loads data/world.json and shapes it for the rules and the 3D board.
const REGION_COLORS = ["#6d8f5a", "#8a6a4a", "#5d7f8f", "#8f7a50", "#6a6f9a", "#7a8f6a", "#9a6a6a", "#5f8f80"];

const CONTINENTS = {
  na: { name: "North America", regions: ["North America", "Central America", "Caribbean"] },
  sa: { name: "South America", regions: ["South America"] },
  eu: { name: "Europe", regions: ["Western Europe", "Northern Europe", "Southern Europe", "Central Europe", "Eastern Europe", "Balkans"], skip: ["RUS"] }, // Russia reaches the Pacific; frame Europe without it
  af: { name: "Africa", regions: ["Northern Africa", "Western Africa", "Middle Africa", "Eastern Africa", "Southern Africa"] },
  me: { name: "Middle East", regions: ["Western Asia", "Central Asia"] },
  as: { name: "Asia", regions: ["Southern Asia", "Eastern Asia", "South-Eastern Asia"] },
  oc: { name: "Oceania", regions: ["Oceania"], east: 30 }, // far Pacific islands sit on the other edge of the map; frame Australia + nearby
};

export async function loadWorld(url = "data/world.json") {
  const [data, decor] = await Promise.all([fetch(url).then(r => r.json()), fetch("data/decor.json").then(r => r.json()).catch(() => ({ items: [] }))]);
  const territories = data.countries.map((c, i) => ({
    id: i, code: c.id, name: c.name, flag: c.flag, capital: c.capital, region: c.region,
    adj: c.adj, polys: c.polys, label: c.label, size: c.size, capitalXY: c.capitalXY, coastal: !c.landlocked,
  }));
  // which neighbors are reached by sea (used by events that close sea routes)
  territories.forEach(T => T.sea = new Set());
  data.sea.forEach(([a, b]) => { territories[a].sea.add(b); territories[b].sea.add(a); });
  // continents for the camera (groups of game regions)
  const regionCont = {};
  Object.entries(CONTINENTS).forEach(([c, def]) => def.regions.forEach(r => regionCont[r] = c));
  const continents = Object.entries(CONTINENTS).map(([key, def]) => {
    const ts = territories.filter(T => regionCont[data.regions[T.region].name] === key).map(T => T.id);
    // frame the continent around its countries' centers (Russia's huge size would stretch Europe)
    const framed = ts.filter(t => !(def.skip || []).includes(territories[t].code) && (def.east == null || territories[t].label[0] > def.east));
    const xs = framed.map(t => territories[t].label[0]), zs = framed.map(t => territories[t].label[1]);
    const box = { x0: Math.min(...xs) - 3, x1: Math.max(...xs) + 3, z0: Math.min(...zs) - 3, z1: Math.max(...zs) + 3 };
    return { key, name: def.name, territories: ts, box: def.box || box };
  });
  territories.forEach(T => T.continent = continents.findIndex(c => c.territories.includes(T.id)));
  return {
    territories, continents, decor: decor.items, regions: data.regions, seaLinks: data.sea, other: data.other, cities: data.cities, source: data.source,
    regionColor: r => REGION_COLORS[r % REGION_COLORS.length],
  };
}
