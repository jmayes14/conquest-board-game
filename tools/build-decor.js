// Places the little 3D mountains and trees for the diorama look, using real geography:
// mountains where the land is steep (from NASA-based terrain images), trees where it's green.
// Writes data/decor.json:  { items: [[country, x, z, kind, size, snow], ...] }
//   kind: 0 = mountain, 1 = tree
// Run with:  npm run build-decor   (after build-world, since it needs the stretched country shapes)
import { readFileSync, writeFileSync } from "node:fs";
import { geoEqualEarth } from "d3-geo";
import jpeg from "jpeg-js";
import { makeWarp } from "./warp.js";

const BASE = "https://raw.githubusercontent.com/mrdoob/three.js/r160/examples/textures/";
const get = async f => Buffer.from(await (await fetch(BASE + f)).arrayBuffer());
const proj = geoEqualEarth().fitSize([120, 60], { type: "Sphere" }); proj.translate([0, 0]);
const warp = makeWarp(proj);
const world = JSON.parse(readFileSync("data/world.json"));
const normal = jpeg.decode(await get("planets/earth_normal_2048.jpg"));
const color = jpeg.decode(await get("planets/earth_atmos_2048.jpg"));

const px = (img, lon, lat) => {
  const x = Math.floor(((lon + 180) / 360) * img.width) % img.width, y = Math.min(img.height - 1, Math.floor(((90 - lat) / 180) * img.height));
  const i = (y * img.width + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]];
};
// average over a small patch so single noisy pixels don't decide
const patch = (img, lon, lat, d = 0.35) => {
  const out = [0, 0, 0]; let n = 0;
  for (const a of [-d, 0, d]) for (const b of [-d, 0, d]) { const v = px(img, lon + a, lat + b); out[0] += v[0]; out[1] += v[1]; out[2] += v[2]; n++; }
  return out.map(v => v / n);
};
const inside = (p, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) c = !c; } return c; };
const edgeDist = (p, polys) => { let d = Infinity; for (const poly of polys) for (const r of poly) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
  const [ax, ay] = r[j], [bx, by] = r[i], dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1;
  let t = ((p[0] - ax) * dx + (p[1] - ay) * dy) / L; t = Math.max(0, Math.min(1, t)); d = Math.min(d, Math.hypot(p[0] - ax - t * dx, p[1] - ay - t * dy)); } return d; };

// seeded random so the map looks the same every build
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

const C = world.countries;
const bbox = C.map(c => { const P = c.polys.flatMap(p => p[0]); return [Math.min(...P.map(q => q[0])), Math.max(...P.map(q => q[0])), Math.min(...P.map(q => q[1])), Math.max(...P.map(q => q[1]))]; });
const items = [];
const STEP = 0.42;
for (let x = -60; x <= 60; x += STEP) for (let z = -34; z <= 24; z += STEP) {
  const p = [x + (rnd() - 0.5) * STEP * 0.9, z + (rnd() - 0.5) * STEP * 0.9];
  const t = C.findIndex((c, i) => { const b = bbox[i]; return p[0] >= b[0] && p[0] <= b[1] && p[1] >= b[2] && p[1] <= b[3] && c.polys.some(poly => inside(p, poly[0]) && !poly.slice(1).some(h => inside(p, h))); });
  if (t < 0) continue;
  // keep clear of the coast/border and of the army pin in the middle
  if (edgeDist(p, C[t].polys) < 0.16) continue;
  if (Math.hypot(p[0] - C[t].label[0], p[1] - C[t].label[1]) < 0.55) continue;
  const ll = proj.invert(warp.inv(p[0], p[1]));
  if (!ll) continue;
  const [lon, lat] = ll;
  const n = patch(normal, lon, lat), c = patch(color, lon, lat);
  const steep = 1 - (n[2] / 255 * 2 - 1);                // 0 = flat, higher = steeper
  const bright = (c[0] + c[1] + c[2]) / 3;
  if (steep > 0.1 && rnd() < Math.min(0.95, (steep - 0.06) * 4)) {
    const size = Math.min(1.6, 0.65 + steep * 2.4) * (0.8 + rnd() * 0.4);
    const snow = Math.abs(lat) > 44 || steep > 0.28 ? 1 : 0;
    items.push([t, +p[0].toFixed(2), +p[1].toFixed(2), 0, +size.toFixed(2), snow]);
  } else if (bright < 64 && Math.abs(lat) < 66 && rnd() < Math.min(0.8, (64 - bright) / 30)) { // forests are the dark land in these images
    // a little cluster of 1-3 trees
    const k = 1 + Math.floor(rnd() * 3);
    for (let j = 0; j < k; j++) items.push([t, +(p[0] + (rnd() - 0.5) * 0.3).toFixed(2), +(p[1] + (rnd() - 0.5) * 0.3).toFixed(2), 1, +(0.7 + rnd() * 0.5).toFixed(2), 0]);
  }
}
writeFileSync("data/decor.json", JSON.stringify({ items }));
console.log(`decor: ${items.filter(i => i[3] === 0).length} mountains, ${items.filter(i => i[3] === 1).length} trees`);
