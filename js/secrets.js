// Home countries, secret objectives and secret red lines.
// Pure rules (no screen code). Everything stored in the state is plain data,
// so it can be sent to other players' screens later.
import { LEADERS } from "./leaders.js";

const rnd = a => a[Math.floor(Math.random() * a.length)];
const shuffled = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const byCode = map => Object.fromEntries(map.territories.map(T => [T.code, T.id]));
const countOwned = (S, p) => S.owner.filter(o => o === p).length;

export const HOME_BONUS = 2;      // extra armies each turn while you hold your home country
export const HOME_START = 10;     // armies on your home country at the start (your only country)
export const MAX_CAPTURES = 3;    // for the "don't grab too much" red line

/* ---------- objectives ---------- */
// "list" objectives: hold `need` of these real countries
const LISTS = [
  { key: "oil", title: "Control the oil", need: 5, codes: ["USA", "SAU", "RUS", "CAN", "IRQ", "CHN", "ARE", "BRA", "IRN", "KWT"],
    why: "the world's 10 biggest oil producers" },
  { key: "chips", title: "Control the chip supply chain", need: 4, codes: ["TWN", "KOR", "JPN", "USA", "NLD", "CHN", "DEU", "MYS"],
    why: "the countries that design, make and package computer chips" },
  { key: "grain", title: "Feed the world", need: 5, codes: ["USA", "BRA", "ARG", "UKR", "RUS", "CAN", "AUS", "IND", "FRA"],
    why: "the world's biggest grain growers" },
  { key: "sea", title: "Rule the sea lanes", need: 4, codes: ["EGY", "PAN", "SGP", "MYS", "TUR", "YEM", "DJI", "OMN", "IRN"],
    why: "the countries beside the world's key shipping straits and canals (Suez, Panama, Malacca, the Bosphorus, Bab el-Mandeb, Hormuz)" },
  { key: "unsc", title: "Take the Security Council", need: 3, codes: ["USA", "CHN", "RUS", "GBR", "FRA"],
    why: "the 5 permanent members of the UN Security Council" },
  { key: "g7", title: "Take over the G7", need: 4, codes: ["USA", "CAN", "GBR", "FRA", "DEU", "ITA", "JPN"],
    why: "the G7, the club of 7 big rich democracies" },
];
// "continent" objectives: hold half the countries there
const CONTS = [
  { key: "africa", title: "Rule Africa", conts: ["af"] },
  { key: "europe", title: "Rule Europe", conts: ["eu"] },
  { key: "asia", title: "Rule Asia", conts: ["as", "me"], label: "Asia and the Middle East" },
  { key: "americas", title: "Rule the Americas", conts: ["na", "sa"], label: "North and South America" },
];

function makeObjectives(S, map) {
  const id = byCode(map), n = map.territories.length, P = S.players.length;
  const out = LISTS.map(L => ({ key: L.key, kind: "list", title: L.title, need: L.need, targets: L.codes.map(c => id[c]),
    text: `Hold ${L.need === L.codes.length ? "all" : "at least " + L.need} of ${L.why}: ${L.codes.map(c => map.territories[id[c]].name).join(", ")}.` }));
  CONTS.forEach(C => {
    const ts = map.continents.filter(c => C.conts.includes(c.key)).flatMap(c => c.territories);
    const need = Math.ceil(ts.length * 0.5), label = C.label || map.continents.find(c => c.key === C.conts[0]).name;
    out.push({ key: C.key, kind: "list", title: C.title, need, targets: ts, text: `Hold ${need} of the ${ts.length} countries in ${label}.` });
  });
  const need = Math.round(n * 0.6 / P); // you start with 1 country, so this is a lot
  out.push({ key: "empire", kind: "count", title: "Build an empire", need, targets: null, text: `Hold ${need} countries anywhere in the world.` });
  return out;
}

export function progress(S, p) {
  const o = S.players[p].objective;
  if (!o) return { have: 0, need: 1, pct: 0 };
  const have = o.kind === "count" ? countOwned(S, p) : o.targets.filter(t => S.owner[t] === p).length;
  return { have, need: o.need, pct: Math.min(1, have / o.need) };
}

/* ---------- red lines ---------- */
function makeRedLines(S, map, p) {
  const home = S.players[p].home, H = map.territories[home], id = byCode(map);
  const others = LEADERS.map(l => id[l.code]).filter(t => t !== home && map.territories[t].region !== H.region);
  const big = rnd(others);
  const island = H.adj.every(a => H.sea.has(a)); // no land borders: this line would trap you
  const lines = [
    { kind: "sea", text: "Never attack across the sea. Only attack over land borders." },
    { kind: "region", region: H.region, text: `Never attack another player's country in your own region (${map.regions[H.region].name}). Neutral countries there are fine.` },
    { kind: "weakest", text: "Never attack the player who has the fewest countries." },
    { kind: "country", t: big, text: `Never attack ${map.territories[big].name}, whoever owns it.` },
    { kind: "home", text: `Never let ${H.name}, your home country, be captured.` },
    { kind: "greedy", text: `Never take more than ${MAX_CAPTURES} countries from other players in one turn. Neutral countries don't count.` },
  ];
  // with 2 players your only rival is always the weakest, so skip that one
  return lines.filter(l => !(l.kind === "sea" && island) && !(l.kind === "weakest" && S.players.length < 3));
}

const alivePlayers = S => S.players.map((pl, i) => pl.alive ? i : -1).filter(i => i >= 0);

// would this attack break the attacker's red line? (checked before the dice roll)
export function attackCrosses(S, map, from, to) {
  const p = S.turn, r = S.players[p].redLine;
  if (!r) return false;
  switch (r.kind) {
    case "sea": return map.territories[from].sea.has(to);
    case "region": return S.owner[to] >= 0 && map.territories[to].region === r.region;
    case "country": return to === r.t;
    case "weakest": {
      const d = S.owner[to]; if (d < 0) return false;
      const counts = alivePlayers(S).filter(i => i !== p).map(i => countOwned(S, i));
      return countOwned(S, d) === Math.min(...counts);
    }
  }
  return false;
}
// the "greedy" line is crossed by capturing, so the screen can only warn that it might be
export const captureWouldCross = (S, p, to) => S.players[p].redLine?.kind === "greedy" && S.owner[to] >= 0 && S.playerCaptures >= MAX_CAPTURES;

// record a crossing (at most once per player per turn)
export function cross(S, p) {
  const pl = S.players[p], key = S.round + ":" + S.turn;
  if (pl.crossedKey === key) return false;
  pl.crossedKey = key; pl.crossings++;
  S.redLineAlert = { p, n: pl.crossings, round: S.round, turn: S.turn };
  S.log.push({ p, msg: `crossed their secret red line! (${pl.crossings} ${pl.crossings === 1 ? "time" : "times"} so far)` });
  return true;
}

/* ---------- dealing at the start ---------- */
// gives each player a random home country (with its real leader), an objective and a red line
export function deal(S, map) {
  const id = byCode(map), objectives = shuffled(makeObjectives(S, map));
  // pick home countries at least 3 steps apart, so nobody starts next door to a rival
  const steps = (a, b) => { // fewest moves from a to b
    let seen = new Set([a]), ring = [a];
    for (let d = 0; ring.length; d++) {
      if (ring.includes(b)) return d;
      ring = ring.flatMap(t => map.territories[t].adj).filter(t => !seen.has(t) && seen.add(t));
    }
    return Infinity;
  };
  let leaders = [];
  for (let tries = 0; tries < 50 && leaders.length < S.players.length; tries++) {
    leaders = [];
    for (const L of shuffled(LEADERS)) if (leaders.every(o => steps(id[o.code], id[L.code]) >= 3)) leaders.push(L);
  }
  S.players.forEach((pl, p) => {
    const L = leaders[p], home = id[L.code];
    pl.leader = { ...L };
    pl.home = home;
    pl.crossings = 0; pl.crossedKey = null;
    S.owner[home] = p; // your one starting country
  });
  S.players.forEach((pl, p) => {
    // an objective that isn't already mostly done
    let i = objectives.findIndex(o => { pl.objective = o; return progress(S, p).pct < 0.5; });
    if (i < 0) i = 0;
    pl.objective = objectives.splice(i, 1)[0];
    pl.redLine = rnd(makeRedLines(S, map, p));
  });
}
