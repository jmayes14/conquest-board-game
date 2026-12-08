// Game rules. The whole game lives in one plain object (state), so it can be
// saved, or sent to other players' screens when we add online multiplayer.

import { scheduleNext, startEvent, active } from "./events.js";
import { deal, progress, attackCrosses, cross, HOME_BONUS, HOME_START, MAX_CAPTURES } from "./secrets.js";

export const ROUND_OPTIONS = [10, 15, 25]; // how long a game lasts

export const COLORS = ["#e2645a", "#4f8fdc", "#efc04e", "#58b97a"]; // soft toy-paint colors
export const NEUTRAL = -1;            // a country nobody owns yet
export const NEUTRAL_COLOR = "#b4bcc6"; // cool light gray, unlike any player color

export function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const rollDie = () => 1 + Math.floor(Math.random() * 6);
const owned = (S, p) => S.owner.map((o, t) => o === p ? t : -1).filter(t => t >= 0);
const log = (S, p, msg) => { S.log.push({ p, msg }); if (S.log.length > 60) S.log.shift(); };

export function newGame(map, players, opts = {}) {
  const n = map.territories.length, P = players.length;
  // every country starts neutral, with a small local army of 1-3
  const owner = Array(n).fill(NEUTRAL), armies = Array.from({ length: n }, () => 1 + Math.floor(Math.random() * 3));
  const S = { players: players.map((p, i) => ({ ...p, color: COLORS[i], alive: true })), owner, armies,
    turn: 0, round: 1, phase: "reinforce", reinforcements: 0, pending: null, winner: null, log: [],
    eventMode: opts.events || "normal", effects: [], event: null, lastEvent: null, nextEvent: Infinity,
    maxRounds: opts.rounds || 15, capturesThisTurn: 0, playerCaptures: 0, redLineAlert: null, winReason: null };
  scheduleNext(S);
  deal(S, map); // each player gets only a home country, plus a secret objective and red line
  S.players.forEach(pl => armies[pl.home] = HOME_START);
  log(S, -1, "Every leader starts with just their home country. The rest of the world is neutral. Let the game begin!");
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
  // events can switch off a region's bonus, halve everyone's armies, or cost one player
  const blocked = new Set(active(S, "noBonus").map(e => e.region));
  const paying = held.filter(r => !blocked.has(r.id));
  const bonus = paying.reduce((s, is) => s + is.bonus, 0);
  const pl = S.players[p];
  const home = pl.home != null && S.owner[pl.home] === p ? HOME_BONUS : 0; // leader bonus for holding your home country
  let total = base + bonus + home;
  const halved = active(S, "recession").length > 0;
  if (halved) total = Math.ceil(total / 2);
  const penalty = active(S, "reinfPenalty").filter(e => e.p === p).reduce((s, e) => s + e.amount, 0);
  total = Math.max(1, total - penalty);
  return { base, bonus, regions: paying.map(i => i.name), blocked: held.filter(r => blocked.has(r.id)).map(r => r.name), halved, penalty, home, total };
}

function beginTurn(S, map) {
  // still holding a completed objective one round later? that's a win
  const pl = S.players[S.turn];
  if (pl.done != null) {
    if (progress(S, S.turn).pct >= 1) return finish(S, S.turn, "objective");
    pl.done = null;
    log(S, S.turn, "was stopped just short of their objective.");
  }
  S.phase = "reinforce";
  S.reinforcements = reinforceInfo(S, map, S.turn).total;
  S.effects = S.effects.filter(e => !(e.type === "reinfPenalty" && e.p === S.turn)); // used up
  S.pending = null;
  S.capturesThisTurn = 0; S.playerCaptures = 0;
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
// is the route from a to b closed by an event (ceasefire, tsunami, ash cloud)?
export function routeBlocked(S, map, a, b) {
  if (active(S, "ceasefire").length) return "ceasefire";
  if (!map.territories[a].sea || !map.territories[a].sea.has(b)) return null;
  const A = map.territories[a], B = map.territories[b];
  return active(S, "seaClosed").some(e => e.t === a || e.t === b || (e.region != null && (e.region === A.region || e.region === B.region))) ? "sea" : null;
}
export const attackTargets = (S, map, t) => enemyNeighbors(S, map, t).filter(b => !routeBlocked(S, map, t, b));
export const canAttackFrom = (S, map, t) => S.owner[t] === S.turn && S.armies[t] >= 2 && attackTargets(S, map, t).length > 0;

export function attack(S, map, from, to) {
  if (S.phase !== "attack" || !canAttackFrom(S, map, from) || S.owner[to] === S.turn || !map.territories[from].adj.includes(to) || routeBlocked(S, map, from, to)) return null;
  const defender = S.owner[to];
  if (attackCrosses(S, map, from, to)) cross(S, S.turn); // allowed, but it counts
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
    S.capturesThisTurn++;
    const them = S.players[defender]; // undefined for a neutral country
    log(S, S.turn, `captured ${map.territories[to].name}${them ? " from " + them.name : ""}.`);
    const me = S.players[S.turn];
    if (them) S.playerCaptures++;
    if (them && me.redLine?.kind === "greedy" && S.playerCaptures > MAX_CAPTURES) cross(S, S.turn);
    if (them && them.home === to) {
      log(S, S.turn, `took ${them.name}'s home country!`);
      if (them.redLine?.kind === "home") cross(S, defender);
    }
    if (them && owned(S, defender).length === 0) {
      S.players[defender].alive = false;
      log(S, S.turn, `knocked ${S.players[defender].name} out of the game!`);
    }
    S.phase = "occupy";
    S.pending = { from, to, min: a, max: S.armies[from] - 1 };
    if (owned(S, S.turn).length === map.territories.length) {
      occupy(S, map, S.pending.max);
      S.phase = "over"; S.winner = S.turn; S.winReason = "world";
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
  // finished your secret objective? everyone gets one round to stop you
  const pl = S.players[S.turn];
  if (progress(S, S.turn).pct >= 1 && pl.done == null) {
    pl.done = S.round;
    log(S, S.turn, `has completed their secret objective (${pl.objective.title})! Stop them before their next turn, or they win.`);
  }
  const P = S.players.length;
  let next = S.turn;
  do { next = (next + 1) % P; if (next === 0) S.round++; } while (!S.players[next].alive);
  // out of time: whoever is closest to their objective wins
  if (S.round > S.maxRounds) { S.round = S.maxRounds; return finish(S, closest(S), "time"); }
  S.turn = next;
  // a new round: maybe a world event happens first
  if (next === firstAlive(S) && S.round >= S.nextEvent && startEvent(S, map)) { S.phase = "event"; return; }
  beginTurn(S, map);
}
const firstAlive = S => S.players.findIndex(p => p.alive);

// after everyone has seen the event card (and any decision is made)
export function finishEvent(S, map) {
  if (S.phase !== "event" || !S.event || !S.event.done) return false;
  S.effects = S.effects.filter(e => S.round <= e.until);
  scheduleNext(S);
  S.event = null;
  beginTurn(S, map);
  return true;
}

// ranking for the end of the game: closest to their objective, then most countries
export function standings(S) {
  const n = p => S.owner.filter(o => o === p).length;
  return S.players.map((_, p) => ({ p, ...progress(S, p), countries: n(p) }))
    .sort((a, b) => S.players[b.p].alive - S.players[a.p].alive || b.pct - a.pct || b.countries - a.countries);
}
const closest = S => standings(S)[0].p;
function finish(S, p, reason) {
  S.phase = "over"; S.winner = p; S.winReason = reason;
  log(S, p, reason === "objective" ? "completed their secret objective and wins!" : `is closest to their objective after ${S.maxRounds} rounds and wins!`);
}
