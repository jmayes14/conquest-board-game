// A simple computer opponent. Each call returns the next single move,
// so the screen can show it step by step.
import { enemyNeighbors, attackTargets, connected, regionOwner } from "./game.js";

let attacksThisTurn = 0, turnKey = "";

function regionProgress(S, map, p, t) {
  const ts = map.regions[map.territories[t].region].territories;
  return ts.filter(x => S.owner[x] === p).length / ts.length;
}

export function aiAction(S, map) {
  const p = S.turn, T = map.territories;
  const mine = S.owner.map((o, t) => o === p ? t : -1).filter(t => t >= 0);
  const k = S.round + ":" + p;
  if (k !== turnKey) { turnKey = k; attacksThisTurn = 0; }

  if (S.phase === "reinforce") {
    // stack armies where we can win a fight, favoring regions we nearly own
    let best = mine[0], bs = -Infinity;
    mine.forEach(t => {
      const en = enemyNeighbors(S, map, t);
      if (!en.length) return;
      const weakest = Math.min(...en.map(e => S.armies[e]));
      const s = S.armies[t] - weakest + 4 * regionProgress(S, map, p, t) + Math.random();
      if (s > bs) { bs = s; best = t; }
    });
    return { type: "place", t: best, n: S.reinforcements };
  }

  if (S.phase === "occupy") {
    const { from, to, max, min } = S.pending;
    const stillThreatened = enemyNeighbors(S, map, from).filter(e => e !== to).length > 0;
    return { type: "occupy", n: stillThreatened ? Math.max(min, Math.ceil(max / 2)) : max };
  }

  if (S.phase === "attack") {
    let best = null, bs = -Infinity;
    if (attacksThisTurn < 40) mine.forEach(from => {
      if (S.armies[from] < 3) return;
      attackTargets(S, map, from).forEach(to => {
        if (S.armies[from] < S.armies[to] + 2) return;
        const isl = map.territories[to].region;
        const completes = regionProgress(S, map, p, to) + 1 / map.regions[isl].territories.length >= 0.999;
        const breaks = regionOwner(S, map, isl) >= 0 ? 2 : 0;
        const s = S.armies[from] / (S.armies[to] + 1) + (completes ? 3 : 0) + breaks;
        if (s > bs) { bs = s; best = { from, to }; }
      });
    });
    if (best) { attacksThisTurn++; return { type: "attack", ...best }; }
    return { type: "endAttack" };
  }

  if (S.phase === "fortify") {
    // move idle armies from safe land to the most threatened border
    const idle = mine.filter(t => S.armies[t] > 1 && !enemyNeighbors(S, map, t).length).sort((a, b) => S.armies[b] - S.armies[a]);
    for (const from of idle) {
      const reach = [...connected(S, map, from)].filter(t => enemyNeighbors(S, map, t).length);
      if (!reach.length) continue;
      const threat = t => enemyNeighbors(S, map, t).reduce((s, e) => s + S.armies[e], 0) - S.armies[t];
      const to = reach.sort((a, b) => threat(b) - threat(a))[0];
      return { type: "fortify", from, to, n: S.armies[from] - 1 };
    }
    return { type: "endTurn" };
  }
  return null;
}
