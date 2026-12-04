// Builds data/world.json: every recognized country, flattened onto the game board.
// Run with:  npm run build-world
// Sources: Natural Earth via world-atlas@2.0.2 (shapes), mledoze world-countries (names, regions, land borders),
// Natural Earth populated places v5.1.2 (capitals, big cities; downloaded during the build).
import { readFileSync, writeFileSync } from "node:fs";
import { geoEqualEarth, geoPath, geoContains } from "d3-geo";
import * as topo from "topojson-client";
import { presimplify, simplify, quantile } from "topojson-simplify";
import { makeWarp } from "./warp.js";

const atlas = JSON.parse(readFileSync("node_modules/world-atlas/countries-50m.json"));
const info = JSON.parse(readFileSync("node_modules/world-countries/countries.json"));

// 193 UN members + Vatican City (observer) + Palestine, Taiwan, Kosovo
const EXTRA = ["PSE", "TWN", "UNK"];
const recognized = info.filter(c => c.unMember || EXTRA.includes(c.cca3));
const byNum = new Map(info.filter(c => c.ccn3).map(c => [c.ccn3, c]));
const NAME_TO = { "Kosovo": "UNK", "Somaliland": "SOM", "N. Cyprus": "CYP" };
const REC = new Set(recognized.map(c => c.cca3));

// game regions (from UN subregions, Pacific merged into one)
const REGION_OF = sub => ({
  "Australia and New Zealand": "Oceania", "Melanesia": "Oceania", "Micronesia": "Oceania", "Polynesia": "Oceania",
  "Southeast Europe": "Balkans",
}[sub] || sub);

// projection: Equal Earth (fair sizes), ~120 units wide, centered on 0,0
const proj = geoEqualEarth().fitSize([120, 60], { type: "Sphere" });
const [tx, ty] = proj.translate(); proj.translate([0, 0]);
const r2 = v => Math.round(v * 100) / 100;

const simple = simplify(presimplify(atlas), quantile(presimplify(atlas), 0.35));
const features = topo.feature(simple, simple.objects.countries).features;

function ringsOf(geo) {
  const rings = []; let cur = null;
  const ctx = { moveTo(x, y) { cur = [[r2(x), r2(y)]]; rings.push(cur); }, lineTo(x, y) { cur.push([r2(x), r2(y)]); }, closePath() {}, arc() {}, rect() {} };
  geoPath(proj, ctx)(geo);
  return rings.filter(r => r.length >= 3);
}
const area = r => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return a / 2; };
const inside = (p, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) c = !c; } return c; };

// group rings into polygons [outer, ...holes]
function polygonsOf(rings) {
  if (!rings.length) return [];
  const sorted = rings.map(r => ({ r, a: area(r) })).sort((a, b) => Math.abs(b.a) - Math.abs(a.a));
  const sign = Math.sign(sorted[0].a);
  const polys = [];
  sorted.forEach(({ r, a }) => {
    if (Math.abs(a) < 0.0008 && polys.length) return; // drop specks
    if (Math.sign(a) === sign) polys.push([r]);
    else { const host = polys.find(p => inside(r[0], p[0])); if (host) host.push(r); }
  });
  return polys;
}
// a label point well inside the biggest polygon
function labelPoint(poly) {
  const o = poly[0]; const xs = o.map(p => p[0]), ys = o.map(p => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  let best = [(x0 + x1) / 2, (y0 + y1) / 2], bd = -1;
  const segD = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1; let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L; t = Math.max(0, Math.min(1, t)); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
  for (let i = 0; i <= 24; i++) for (let j = 0; j <= 24; j++) {
    const p = [x0 + (x1 - x0) * i / 24, y0 + (y1 - y0) * j / 24];
    if (!inside(p, o) || poly.slice(1).some(h => inside(p, h))) continue;
    let d = Infinity; for (const r of poly) for (let k = 0, m = r.length - 1; k < r.length; m = k++) d = Math.min(d, segD(p, r[m], r[k]));
    if (d > bd) { bd = d; best = p; }
  }
  return best.map(r2);
}

// collect shapes per country
const shapes = new Map(), other = [];
features.forEach(f => {
  const c = f.id ? byNum.get(f.id) : null;
  const code = NAME_TO[f.properties.name] || (c && c.cca3);
  if (f.properties.name === "Antarctica") return;
  const rings = ringsOf(f);
  if (code && REC.has(code)) { if (!shapes.has(code)) shapes.set(code, []); shapes.get(code).push(...rings); }
  else if (rings.length) other.push({ name: f.properties.name, polys: polygonsOf(rings) });
});

// Natural Earth (de facto) draws Crimea inside Russia; the game follows the
// UN General Assembly position (Resolution 68/262) and gives it to Ukraine.
{
  const crimea = proj([34.1, 45.0]);
  const rus = shapes.get("RUS"), moved = rus.filter(r => inside(crimea, r));
  shapes.set("RUS", rus.filter(r => !moved.includes(r)));
  shapes.get("UKR").push(...moved);
  console.log("Crimea rings moved to Ukraine:", moved.length);
}

const countries = recognized.map(c => {
  let polys = polygonsOf(shapes.get(c.cca3) || []);
  let marker = false;
  if (!polys.length) { // too small for the map (Tuvalu): draw a small dot
    const [x, y] = proj([c.latlng[1], c.latlng[0]]);
    polys = [[[...Array(10)].map((_, i) => [r2(x + 0.18 * Math.cos(i / 10 * 2 * Math.PI)), r2(y + 0.18 * Math.sin(i / 10 * 2 * Math.PI))])]];
    marker = true;
  }
  const size = Math.sqrt(polys.reduce((s, p) => s + Math.abs(area(p[0])), 0));
  return { id: c.cca3, name: c.name.common, region: REGION_OF(c.subregion), capital: (c.capital || [])[0] || "", landlocked: !!c.landlocked,
    flag: c.flag, areaKm2: c.area, latlng: c.latlng, landBorders: (c.borders || []).filter(b => REC.has(b)),
    polys, label: labelPoint(polys.reduce((a, b) => Math.abs(area(b[0])) > Math.abs(area(a[0])) ? b : a)), size: r2(size), marker };
});
const idx = new Map(countries.map((c, i) => [c.id, i]));

// neighbors: real land borders + short sea crossings (< ~500 km)
const adj = countries.map(c => new Set(c.landBorders.map(b => idx.get(b))));
const pts = countries.map(c => c.polys.flatMap(p => p[0]));
const bbox = pts.map(P => [Math.min(...P.map(p => p[0])), Math.min(...P.map(p => p[1])), Math.max(...P.map(p => p[0])), Math.max(...P.map(p => p[1]))]);
function closest(i, j) {
  let d = Infinity, pa = null, pb = null;
  for (const a of pts[i]) for (const b of pts[j]) { const e = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2; if (e < d) { d = e; pa = a; pb = b; } }
  return [Math.sqrt(d), pa, pb];
}
const gap = (i, j) => closest(i, j)[0];
// is this point on anyone's land?
const onLand = p => countries.some(c => c.polys.some(poly => inside(p, poly[0]) && !poly.slice(1).some(h => inside(p, h))))
  || other.some(o => o.polys.some(poly => inside(p, poly[0])));
const SEA = 1.3, sea = [];
for (let i = 0; i < countries.length; i++) for (let j = i + 1; j < countries.length; j++) {
  if (adj[i].has(j)) continue;
  const A = bbox[i], B = bbox[j];
  if (A[0] - SEA > B[2] || B[0] - SEA > A[2] || A[1] - SEA > B[3] || B[1] - SEA > A[3]) continue;
  const [d, a, b] = closest(i, j);
  if (d >= SEA) continue;
  // only a sea link if the gap between them is water, not someone else's land
  const mids = [0.35, 0.5, 0.65].map(t => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  if (d > 0.15 && mids.some(onLand)) continue;
  adj[i].add(j); adj[j].add(i); sea.push([i, j, r2(d)]);
}
// long ocean routes so continents connect sensibly
const LANES = [["USA", "GBR"], ["CAN", "ISL"], ["BRA", "SEN"], ["AUS", "NZL"], ["USA", "JPN"]];
LANES.forEach(([a, b]) => { const i = idx.get(a), j = idx.get(b); if (!adj[i].has(j)) { adj[i].add(j); adj[j].add(i); sea.push([i, j, r2(gap(i, j))]); } });
// any country still alone gets linked to its two nearest countries
countries.forEach((c, i) => {
  if (adj[i].size >= 1) return;
  countries.map((_, j) => j).filter(j => j !== i).map(j => [j, gap(i, j)]).sort((a, b) => a[1] - b[1]).slice(0, 2)
    .forEach(([j, d]) => { adj[i].add(j); adj[j].add(i); sea.push([i, j, r2(d)]); });
});
// join any disconnected groups at their closest pair
for (;;) {
  const seen = new Set([0]), st = [0];
  while (st.length) adj[st.pop()].forEach(j => { if (!seen.has(j)) { seen.add(j); st.push(j); } });
  if (seen.size === countries.length) break;
  let best = null;
  for (const i of seen) for (let j = 0; j < countries.length; j++) if (!seen.has(j)) { const d = gap(i, j); if (!best || d < best[2]) best = [i, j, d]; }
  adj[best[0]].add(best[1]); adj[best[1]].add(best[0]); sea.push([best[0], best[1], r2(best[2])]);
}
countries.forEach((c, i) => { c.adj = [...adj[i]].sort((a, b) => a - b); delete c.landBorders; });

// regions with a bonus for holding all of them
const regionNames = [...new Set(countries.map(c => c.region))].sort();
const regions = regionNames.map((name, id) => {
  const ts = countries.map((c, i) => c.region === name ? i : -1).filter(i => i >= 0);
  return { id, name, territories: ts, bonus: Math.max(2, Math.round(ts.length / 2)) };
});
countries.forEach(c => c.region = regionNames.indexOf(c.region));

// city lights: each country's capital (bright) + very large cities (dim)
// Natural Earth populated places, pinned to v5.1.2
const PLACES = "https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@v5.1.2/geojson/ne_10m_populated_places_simple.geojson";
const places = (await (await fetch(PLACES)).json()).features.map(f => f.properties);
const A3 = { KOS: "UNK" };
countries.forEach(c => {
  const want = c.capital.toLowerCase();
  const mine = places.filter(p => /Admin-0 capital/.test(p.featurecla) && (A3[p.adm0_a3] || p.adm0_a3) === c.id);
  const hit = mine.find(p => p.name.toLowerCase() === want || p.nameascii.toLowerCase() === want)
    || mine.find(p => p.featurecla === "Admin-0 capital")
    || places.find(p => p.name.toLowerCase() === want || p.nameascii.toLowerCase() === want);
  if (!hit) { console.log("no capital found for", c.name); return; }
  const [x, y] = proj([hit.longitude, hit.latitude]);
  c.capitalXY = [r2(x), r2(y)];
});
const owning = ([x, y]) => countries.findIndex(c => c.polys.some(poly => inside([x, y], poly[0]) && !poly.slice(1).some(h => inside([x, y], h))));
const cities = [];
places.filter(p => p.pop_max >= 2500000 && !/Admin-0 capital/.test(p.featurecla)).forEach(p => {
  const xy = proj([p.longitude, p.latitude]).map(r2), t = owning(xy);
  if (t >= 0) cities.push([t, ...xy]);
});
console.log("capitals:", countries.filter(c => c.capitalXY).length, "big cities:", cities.length);

// stretch crowded areas (Europe, Middle East, Caribbean...) so small countries are bigger.
// Neighbors and sea routes were worked out on the real map above; only the drawing changes.
const warp = makeWarp(proj);
const wp = ([x, y]) => warp.fwd(x, y).map(r2);
const warpPolys = polys => polys.map(p => p.map(r => r.map(wp)));
countries.forEach(c => {
  c.polys = warpPolys(c.polys);
  c.label = labelPoint(c.polys.reduce((a, b) => Math.abs(area(b[0])) > Math.abs(area(a[0])) ? b : a));
  c.size = r2(Math.sqrt(c.polys.reduce((s, p) => s + Math.abs(area(p[0])), 0)));
  if (c.capitalXY) c.capitalXY = wp(c.capitalXY);
});
other.forEach(o => o.polys = warpPolys(o.polys));
cities.forEach(c => { const [x, y] = wp([c[1], c[2]]); c[1] = x; c[2] = y; });
const allX = countries.flatMap(c => c.polys.flatMap(p => p[0].map(q => q[0]))), allY = countries.flatMap(c => c.polys.flatMap(p => p[0].map(q => q[1])));
console.log("map extent after stretching: x", Math.min(...allX), Math.max(...allX), "y", Math.min(...allY), Math.max(...allY));

writeFileSync("data/world.json", JSON.stringify({
  source: "Natural Earth (world-atlas@2.0.2, 1:50m) + mledoze/world-countries; Equal Earth projection",
  countries, regions, sea, other, cities }));
console.log(`${countries.length} countries, ${regions.length} regions, ${sea.length} sea links, ${other.length} other lands`);
console.log("markers:", countries.filter(c => c.marker).map(c => c.name).join(", ") || "none");
console.log(regions.map(r => `${r.name} ${r.territories.length} (+${r.bonus})`).join(" | "));
