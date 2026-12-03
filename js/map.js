// Builds the board: hex tiles grouped into territories on five islands.
// Pure data, no 3D code, so the same map can be shared with a server later.

const SQ3 = Math.sqrt(3);
export const COLS = 36, ROWS = 26;

// c = island center [x, z], r = radius [x, z], terr = [name, seedX, seedZ]
export const ISLANDS = [
  { name: "Northreach", bonus: 3, c: [-17, -9], r: [10, 6.5], biome: "#5f8a4e",
    terr: [["Frosthold", -23, -11], ["Pinecrest", -17, -13.5], ["Ironvale", -10.5, -10], ["Wolfden", -21, -5], ["Greywater", -14, -5]] },
  { name: "Emberlands", bonus: 3, c: [15, -10], r: [11, 6], biome: "#8a5a3c",
    terr: [["Ashfall", 7, -11], ["Cinderpeak", 13.5, -14], ["Blackrock", 21, -12], ["Emberglen", 11, -6], ["Smoketide", 19, -6.5]] },
  { name: "Heartisle", bonus: 2, c: [0, 1.5], r: [7, 5], biome: "#7d8f48",
    terr: [["Crownhaven", -3.5, -0.5], ["Stonebridge", 3.5, -0.5], ["Mistmoor", -2.5, 4.5], ["Lanternport", 3.5, 4]] },
  { name: "Sunmere", bonus: 2, c: [-17, 10.5], r: [9, 6], biome: "#b39a5a",
    terr: [["Goldshore", -22, 8], ["Dunewatch", -15, 7], ["Saltmarsh", -20, 13.5], ["Amberfield", -12.5, 12.5]] },
  { name: "Coral Reach", bonus: 3, c: [16, 10.5], r: [10.5, 6], biome: "#4f8f86",
    terr: [["Tidecall", 9, 8], ["Pearlbay", 16, 6.5], ["Reefgate", 23, 9.5], ["Shellport", 12, 13.5], ["Coralspire", 19.5, 14]] },
];
// Sea routes between islands (closest territories get linked)
const LINKS = [[0, 2], [1, 2], [3, 2], [4, 2], [0, 3], [1, 4], [0, 1]];

// neighbor offsets for "odd-r" hex rows
const NB = [
  [[1, 0], [-1, 0], [0, -1], [-1, -1], [0, 1], [-1, 1]],
  [[1, 0], [-1, 0], [1, -1], [0, -1], [1, 1], [0, 1]],
];
const noise = (x, z) => 0.5 * Math.sin(x * 0.55 + z * 0.35) + 0.3 * Math.sin(z * 0.8 - x * 0.45 + 1.3) + 0.2 * Math.sin(x * 1.3 + z * 1.1 + 2.1);
export const hash = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
const key = (c, r) => c + "," + r;
const nbrs = (c, r) => NB[r & 1].map(([dc, dr]) => [c + dc, r + dr]);

export function buildMap() {
  const ox = SQ3 * (COLS - 0.5) / 2, oz = 1.5 * (ROWS - 1) / 2;
  const pos = (c, r) => [SQ3 * (c + 0.5 * (r & 1)) - ox, 1.5 * r - oz];

  const territories = [];
  ISLANDS.forEach((is, i) => is.terr.forEach(([name, x, z]) =>
    territories.push({ id: territories.length, name, island: i, seed: [x, z], hexes: [], adj: new Set() })));

  // 1. which hexes are land, and which territory each belongs to
  let hexes = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const [x, z] = pos(c, r);
    let best = -1, bs = 1;
    ISLANDS.forEach((is, i) => {
      const s = ((x - is.c[0]) / is.r[0]) ** 2 + ((z - is.c[1]) / is.r[1]) ** 2 - 0.22 * noise(x, z);
      if (s < bs) { bs = s; best = i; }
    });
    if (best < 0) continue;
    let t = -1, td = Infinity;
    territories.forEach(T => { if (T.island !== best) return; const d = (T.seed[0] - x) ** 2 + (T.seed[1] - z) ** 2; if (d < td) { td = d; t = T.id; } });
    hexes.push({ c, r, x, z, t });
  }

  // 2. keep only the largest connected piece of each territory
  const grid = new Map(hexes.map((h, i) => [key(h.c, h.r), i]));
  const drop = new Set();
  territories.forEach(T => {
    const mine = hexes.map((h, i) => h.t === T.id ? i : -1).filter(i => i >= 0);
    const seen = new Set(); let biggest = [];
    mine.forEach(s => {
      if (seen.has(s)) return;
      const comp = [], stack = [s]; seen.add(s);
      while (stack.length) {
        const i = stack.pop(); comp.push(i);
        nbrs(hexes[i].c, hexes[i].r).forEach(([c, r]) => { const j = grid.get(key(c, r)); if (j != null && hexes[j].t === T.id && !seen.has(j)) { seen.add(j); stack.push(j); } });
      }
      if (comp.length > biggest.length) { biggest.forEach(i => drop.add(i)); biggest = comp; } else comp.forEach(i => drop.add(i));
    });
  });
  hexes = hexes.filter((_, i) => !drop.has(i));
  grid.clear(); hexes.forEach((h, i) => grid.set(key(h.c, h.r), i));

  // 3. heights, territory membership, adjacency
  hexes.forEach((h, i) => {
    const T = territories[h.t]; T.hexes.push(i);
    const around = nbrs(h.c, h.r).map(([c, r]) => grid.get(key(c, r)));
    h.coast = around.some(j => j == null);
    h.h = 0.55 + 0.55 * hash(h.t, 7) + 0.15 * hash(h.c, h.r) + (h.coast ? 0 : 0.22);
    around.forEach(j => { if (j != null && hexes[j].t !== h.t) T.adj.add(hexes[j].t); });
  });

  // 4. shared edges (for border lines) and each territory's outline
  const corners = (x, z, R) => [0, 1, 2, 3, 4, 5].map(k => [x + R * Math.sin(k * Math.PI / 3), z + R * Math.cos(k * Math.PI / 3)]);
  const sideToward = (h, tx, tz, R) => corners(h.x, h.z, R).map(p => [p, (p[0] - tx) ** 2 + (p[1] - tz) ** 2]).sort((a, b) => a[1] - b[1]).slice(0, 2).map(a => a[0]);
  const CAP = 0.14;
  const borders = [], outlines = territories.map(() => []);
  hexes.forEach((h, i) => {
    nbrs(h.c, h.r).forEach(([c, r]) => {
      const j = grid.get(key(c, r));
      const [nx, nz] = j != null ? [hexes[j].x, hexes[j].z] : pos(c, r);
      if (j != null && hexes[j].t === h.t) return;
      const [a, b] = sideToward(h, nx, nz, 0.93);
      const y = h.h + CAP + 0.03;
      outlines[h.t].push(a[0], y, a[1], b[0], y, b[1]);
      if (j != null && i < j) {
        const [p, q] = sideToward(h, nx, nz, 1.0);
        const yy = Math.max(h.h, hexes[j].h) + CAP + 0.02;
        borders.push(p[0], yy, p[1], q[0], yy, q[1]);
      }
    });
  });

  // 5. sea routes between islands
  const seaLinks = [];
  LINKS.forEach(([A, B]) => {
    let best = null, bd = Infinity;
    hexes.forEach(h => { if (territories[h.t].island !== A) return;
      hexes.forEach(g => { if (territories[g.t].island !== B) return;
        const d = (h.x - g.x) ** 2 + (h.z - g.z) ** 2; if (d < bd) { bd = d; best = [h.t, g.t]; } }); });
    seaLinks.push(best);
    territories[best[0]].adj.add(best[1]); territories[best[1]].adj.add(best[0]);
  });

  // 6. where each territory's army piece stands (inland hex nearest its middle)
  territories.forEach(T => {
    const mx = T.hexes.reduce((s, i) => s + hexes[i].x, 0) / T.hexes.length;
    const mz = T.hexes.reduce((s, i) => s + hexes[i].z, 0) / T.hexes.length;
    let bi = T.hexes[0], bd = Infinity;
    T.hexes.forEach(i => { const d = (hexes[i].x - mx) ** 2 + (hexes[i].z - mz) ** 2 + (hexes[i].coast ? 4 : 0); if (d < bd) { bd = d; bi = i; } });
    T.piece = [hexes[bi].x, hexes[bi].h + CAP, hexes[bi].z];
    T.adj = [...T.adj];
  });

  // 7. shallow water ring around the coasts (just for looks)
  const shallows = [];
  for (let r = -2; r < ROWS + 2; r++) for (let c = -2; c < COLS + 2; c++) {
    if (grid.has(key(c, r))) continue;
    if (nbrs(c, r).some(([a, b]) => grid.has(key(a, b)))) shallows.push(pos(c, r));
  }

  const islands = ISLANDS.map((is, i) => ({ ...is, id: i, territories: territories.filter(T => T.island === i).map(T => T.id) }));
  return { hexes, territories, islands, seaLinks, borders, outlines, shallows, CAP };
}
