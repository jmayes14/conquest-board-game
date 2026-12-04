// "Magnifying glass" stretches for crowded parts of the map, so small countries are bigger.
// Each stretch pushes points smoothly away from a center: strongest at the middle, fading out.
// One stretch never folds the map (strength < 2.2), and applying them one after another keeps
// it that way, so countries never overlap or flip. The empty space around each one gets squeezed.
//
// Used by build-world.js (country shapes) and build-relief.js (terrain textures).

// [lon, lat, radius (map units), strength]
export const LENSES = [
  [12, 50, 9.5, 1.0],     // Europe
  [19, 43, 3.6, 0.8],     // Balkans
  [44, 41, 3.0, 0.9],     // Caucasus
  [36, 32, 3.8, 1.2],     // Levant: Israel, Palestine, Lebanon, Jordan, Syria
  [51, 25.5, 3.6, 1.0],   // Persian Gulf: Qatar, Bahrain, UAE, Kuwait
  [-80, 15, 7.5, 1.1],    // Central America + Caribbean
  [-62, 14, 3.2, 1.0],    // eastern Caribbean islands
  [-5, 10, 7.0, 0.8],     // West Africa
  [31, -1.5, 3.8, 0.8],   // Great Lakes: Rwanda, Burundi, Uganda
  [104, 4, 5.5, 0.7],     // Southeast Asia: Singapore, Malaysia, Brunei
];

const fwd1 = (x, y, cx, cy, R, s) => {
  const dx = x - cx, dy = y - cy, r2 = (dx * dx + dy * dy) / (R * R);
  const f = 1 + s * Math.exp(-r2);
  return [cx + dx * f, cy + dy * f];
};
const inv1 = (x, y, cx, cy, R, s) => { // solve the 1-D stretch backwards (it only moves along the radius)
  const dx = x - cx, dy = y - cy, rp = Math.hypot(dx, dy);
  if (rp < 1e-9) return [cx, cy];
  let lo = 0, hi = rp; // r * f(r) = rp, and f >= 1 so r <= rp
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; (m * (1 + s * Math.exp(-(m * m) / (R * R))) < rp ? lo = m : hi = m); }
  const r = (lo + hi) / 2;
  return [cx + dx / rp * r, cy + dy / rp * r];
};

export function makeWarp(proj) {
  // each center is moved by the stretches before it, so it stays on its place on the map
  const L = [];
  for (const [lon, lat, R, s] of LENSES) {
    let p = proj([lon, lat]);
    for (const [cx, cy, R0, s0] of L) p = fwd1(p[0], p[1], cx, cy, R0, s0);
    L.push([p[0], p[1], R, s]);
  }
  return {
    fwd: (x, y) => { let p = [x, y]; for (const [cx, cy, R, s] of L) p = fwd1(p[0], p[1], cx, cy, R, s); return p; },
    inv: (x, y) => { let p = [x, y]; for (let i = L.length - 1; i >= 0; i--) { const [cx, cy, R, s] = L[i]; p = inv1(p[0], p[1], cx, cy, R, s); } return p; },
  };
}
