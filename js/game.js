// Game rules. The whole game lives in one plain object (state), so it can be
// saved, or sent to other players' screens when we add online multiplayer.

export const COLORS = ["#e5484d", "#3e8ef7", "#f5b93a", "#30c48d"];

export function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const rollDie = () => 1 + Math.floor(Math.random() * 6);
const owned = (S, p) => S.owner.map((o, t) => o === p ? t : -1).filter(t => t >= 0);
const log = (S, p, msg) => { S.log.push({ p, msg }); if (S.log.length > 60) S.log.shift(); };

export function newGame(map, players) {
  const n = map.territories.length, P = players.length;
  const owner = Array(n), armies = Array(n).fill(1);
  shuffle([...Array(n).keys()]).forEach((t, i) => owner[t] = i % P);
  const S = { players: players.map((p, i) => ({ ...p, color: COLORS[i], alive: true })), owner, armies,
    turn: 0, round: 1, phase: "reinforce", reinforcements: 0, pending: null, winner: null, log: [] };
  const start = Math.ceil(n / P) + { 2: 40, 3: 30, 4: 24 }[P]; // one army per country plus extras
  for (let p = 0; p < P; p++) {
    const mine = owned(S, p);
    for (let left = start - mine.length; left > 0; left--) armies[mine[Math.floor(Math.random() * mine.length)]]++;
  }
  log(S, -1, "The world has been divided. Let the game begin!");
  beginTurn(S, map);
  return S;
}

export function regionOwner(S, map, i) {
  const ts = map.regions[i].territories, o = S.owner[ts[0]];
  return ts.every(t => S.owner[t] === o) ? o : -1;
}

export function reinforceInfo(S, map, p) {
  const n = owned(S, p).length;
  const base = Math.max(3, Math.floor(n / 3));
  const held = map.regions.filter(is => regionOwner(S, map, is.id) === p);
  const bonus = held.reduce((s, is) => s + is.bonus, 0);
  return { base, bonus, regions: held.map(i => i.name), total: base + bonus };
}

function beginTurn(S, map) {
  S.phase = "reinforce";
  S.reinforcements = reinforceInfo(S, map, S.turn).total;
  S.pending = null;
  log(S, S.turn, `gets ${S.reinforcements} new armies.`);
}

export function place(S, map, t, n) {
  if (S.phase !== "reinforce" || S.owner[t] !== S.turn) return false;
  n = Math.max(1, Math.min(n, S.reinforcements));
  S.armies[t] += n; S.reinforcements -= n;
  if (S.reinforcements === 0) S.phase = "attack";
  return true;
}

export const enemyNeighbors = (S, map, t) => map.territories[t].adj.filter(a => S.owner[a] !== S.owner[t]);
export const canAttackFrom = (S, map, t) => S.owner[t] === S.turn && S.armies[t] >= 2 && enemyNeighbors(S, map, t).length > 0;

export function attack(S, map, from, to) {
  if (S.phase !== "attack" || !canAttackFrom(S, map, from) || S.owner[to] === S.turn || !map.territories[from].adj.includes(to)) return null;
  const defender = S.owner[to];
  const a = Math.min(3, S.armies[from] - 1), d = Math.min(2, S.armies[to]);
  const ad = Array.from({ length: a }, rollDie).sort((x, y) => y - x);
  const dd = Array.from({ length: d }, rollDie).sort((x, y) => y - x);
  let aLoss = 0, dLoss = 0;
  for (let i = 0; i < Math.min(a, d); i++) ad[i] > dd[i] ? dLoss++ : aLoss++;
  S.armies[from] -= aLoss; S.armies[to] -= dLoss;
  const res = { from, to, ad, dd, aLoss, dLoss, captured: false, defender };
  if (S.armies[to] === 0) {
    res.captured = true;
    S.owner[to] = S.turn;
    log(S, S.turn, `captured ${map.territories[to].name} from ${S.players[defender].name}.`);
    if (owned(S, defender).length === 0) {
      S.players[defender].alive = false;
      log(S, S.turn, `knocked ${S.players[defender].name} out of the game!`);
    }
    S.phase = "occupy";
    S.pending = { from, to, min: a, max: S.armies[from] - 1 };
    if (owned(S, S.turn).length === map.territories.length) {
      occupy(S, map, S.pending.max);
      S.phase = "over"; S.winner = S.turn;
      log(S, S.turn, "controls every territory and wins!");
    }
  }
  return res;
}

export function occupy(S, map, n) {
  if (S.phase !== "occupy" || !S.pending) return false;
  const { from, to, min, max } = S.pending;
  n = Math.max(min, Math.min(max, n));
  S.armies[from] -= n; S.armies[to] += n;
  S.pending = null; S.phase = "attack";
  return true;
}

export function endAttack(S) { if (S.phase === "attack") S.phase = "fortify"; }

// territories the player can reach from t by walking through their own land
export function connected(S, map, t) {
  const p = S.owner[t], seen = new Set([t]), stack = [t];
  while (stack.length) map.territories[stack.pop()].adj.forEach(a => { if (S.owner[a] === p && !seen.has(a)) { seen.add(a); stack.push(a); } });
  seen.delete(t);
  return seen;
}

export function fortify(S, map, from, to, n) {
  if (S.phase !== "fortify" || S.owner[from] !== S.turn || !connected(S, map, from).has(to)) return false;
  n = Math.max(1, Math.min(n, S.armies[from] - 1));
  S.armies[from] -= n; S.armies[to] += n;
  log(S, S.turn, `moved ${n} ${n === 1 ? "army" : "armies"} to ${map.territories[to].name}.`);
  endTurn(S, map);
  return true;
}

export function endTurn(S, map) {
  if (S.phase === "over") return;
  const P = S.players.length;
  let next = S.turn;
  do { next = (next + 1) % P; if (next === 0) S.round++; } while (!S.players[next].alive);
  S.turn = next;
  beginTurn(S, map);
}
