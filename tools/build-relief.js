// Builds the terrain textures for the board: real mountains and land detail,
// reprojected from NASA Earth images (equirectangular) onto our Equal Earth board.
// Run with:  npm run build-relief
// Source images: three.js r160 examples (earth_normal_2048.jpg, earth_atmos_2048.jpg),
// derived from NASA Blue Marble imagery; waternormals.jpg from the same repo.
import { writeFileSync } from "node:fs";
import { geoEqualEarth } from "d3-geo";
import jpeg from "jpeg-js";
import { makeWarp } from "./warp.js";

const BASE = "https://raw.githubusercontent.com/mrdoob/three.js/r160/examples/textures/";
const get = async f => Buffer.from(await (await fetch(BASE + f)).arrayBuffer());

// must match tools/build-world.js and js/worldboard.js
const proj = geoEqualEarth().fitSize([120, 60], { type: "Sphere" }); proj.translate([0, 0]);
const warp = makeWarp(proj);
const OX0 = -66, OX1 = 66, OZ0 = -35, OZ1 = 29;
const W = 2048, H = 1024;

const normalSrc = jpeg.decode(await get("planets/earth_normal_2048.jpg"));
const colorSrc = jpeg.decode(await get("planets/earth_atmos_2048.jpg"));

function sample(img, lon, lat) { // bilinear
  const x = ((lon + 180) / 360) * img.width - 0.5, y = ((90 - lat) / 180) * img.height - 0.5;
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, out = [0, 0, 0];
  for (const [dx, dy, w] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]]) {
    const xx = (x0 + dx + img.width) % img.width, yy = Math.min(img.height - 1, Math.max(0, y0 + dy));
    const i = (yy * img.width + xx) * 4;
    for (let c = 0; c < 3; c++) out[c] += img.data[i + c] * w;
  }
  return out;
}

const nrm = Buffer.alloc(W * H * 4), det = Buffer.alloc(W * H * 4);
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
  const x = OX0 + (i + 0.5) / W * (OX1 - OX0), z = OZ0 + (j + 0.5) / H * (OZ1 - OZ0);
  const ll = proj.invert(warp.inv(x, z)); // undo the map stretching, then the projection
  const k = (j * W + i) * 4;
  if (!ll || !isFinite(ll[0]) || Math.abs(ll[0]) > 180) { nrm.set([128, 128, 255, 255], k); det.set([128, 128, 128, 255], k); continue; }
  const n = sample(normalSrc, ll[0], ll[1]), c = sample(colorSrc, ll[0], ll[1]);
  nrm.set([n[0], n[1], n[2], 255], k);
  // land detail: how light or dark the ground is (deserts light, forests dark), centered on gray
  const lum = 0.3 * c[0] + 0.55 * c[1] + 0.15 * c[2];
  const v = Math.max(0, Math.min(255, 128 + (lum - 95) * 0.9));
  det.set([v, v, v, 255], k);
}
writeFileSync("data/relief-normal.jpg", jpeg.encode({ data: nrm, width: W, height: H }, 88).data);
writeFileSync("data/relief-detail.jpg", jpeg.encode({ data: det, width: W, height: H }, 85).data);
writeFileSync("data/waternormals.jpg", await get("waternormals.jpg"));
console.log("wrote data/relief-normal.jpg, data/relief-detail.jpg, data/waternormals.jpg");
