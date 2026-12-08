// World events: random things that happen to the world every few rounds.
// Pure rules (no screen code), so they can run on a server later.
//
// Each event: pick(S, map) -> where it happens (or null if it can't happen now)
//             world events apply right away; choice events wait for a player's decision.

const rnd = a => a[Math.floor(Math.random() * a.length)];
const owned = (S, p) => S.owner.map((o, t) => o === p ? t : -1).filter(t => t >= 0);
// lose a share of a country's armies: at least 1 if it can spare one, never below 1
const lose = (S, t, frac) => { const n = Math.min(S.armies[t] - 1, Math.max(1, Math.round(S.armies[t] * frac))); S.armies[t] -= n; return n; };
const lost = n => n ? `${n} ${n === 1 ? "army" : "armies"} lost` : "luckily, no armies lost";
const names = (map, ts) => ts.map(t => map.territories[t].name);
const regionName = (map, r) => map.regions[r].name;
const alive = S => S.players.map((p, i) => p.alive ? i : -1).filter(i => i >= 0);
const addEffect = (S, e) => S.effects.push(e);

export const EVENTS = {
  drought: {
    icon: "🌵", title: "Drought", weight: 3,
    pick: (S, map) => ({ region: rnd(map.regions).id }),
    apply(S, map, w) {
      const ts = map.regions[w.region].territories; let n = 0;
      ts.forEach(t => n += lose(S, t, 0.25));
      addEffect(S, { type: "noBonus", region: w.region, until: S.round + 2, label: `Drought in ${regionName(map, w.region)}: no region bonus` });
      return { text: `Crops fail across ${regionName(map, w.region)}. Armies there go hungry (${lost(n)}), and nobody gets this region's bonus for the next 3 rounds.`, territories: ts };
    },
  },
  tsunami: {
    icon: "🌊", title: "Tsunami", weight: 2,
    pick: (S, map) => {
      const coast = map.territories.filter(T => T.coastal && T.sea.size && ["South-Eastern Asia", "Eastern Asia", "Southern Asia", "Oceania", "Caribbean", "Central America", "South America"].includes(map.regions[T.region].name));
      return coast.length ? { t: rnd(coast).id } : null;
    },
    apply(S, map, w) {
      const T = map.territories[w.t];
      const hit = [w.t, ...map.territories.filter(o => o.region === T.region && o.coastal && o.id !== w.t).map(o => o.id), ...T.sea].filter((v, i, a) => a.indexOf(v) === i);
      let n = 0; hit.forEach(t => n += lose(S, t, t === w.t ? 0.5 : 0.25));
      addEffect(S, { type: "seaClosed", region: T.region, until: S.round + 1, label: `Tsunami: sea routes in ${regionName(map, T.region)} closed` });
      return { text: `A tsunami strikes off ${T.name}. Coastal countries in ${regionName(map, T.region)} are hit (${lost(n)}), and ships can't sail there for 2 rounds, so no attacks by sea.`, territories: hit, epicenter: w.t };
    },
  },
  earthquake: {
    icon: "🏚️", title: "Earthquake", weight: 2,
    pick: (S, map) => { const c = map.territories.filter(T => S.armies[T.id] >= 4); return c.length ? { t: rnd(c).id } : null; },
    apply(S, map, w) {
      const n = lose(S, w.t, 0.5);
      return { text: `A huge earthquake hits ${map.territories[w.t].name}. ${n} ${n === 1 ? "army is" : "armies are"} pulled away to help with rescue efforts.`, territories: [w.t], epicenter: w.t };
    },
  },
  hurricane: {
    icon: "🌀", title: "Hurricane season", weight: 2,
    pick: (S, map) => ({ region: rnd(map.regions.filter(r => ["Caribbean", "Central America", "North America", "South-Eastern Asia", "Eastern Asia", "Oceania"].includes(r.name))).id }),
    apply(S, map, w) {
      const ts = map.regions[w.region].territories; let n = 0;
      ts.forEach(t => { if (S.armies[t] > 1) { S.armies[t]--; n++; } });
      return { text: `Powerful storms tear through ${regionName(map, w.region)}. Every country with armies to spare loses 1 (${lost(n)} in all).`, territories: ts };
    },
  },
  pandemic: {
    icon: "🦠", title: "Pandemic", weight: 2,
    pick: (S, map) => ({ t: rnd(map.territories).id }),
    apply(S, map, w) {
      const T = map.territories[w.t];
      const hit = [w.t, ...T.adj]; let n = 0;
      hit.forEach(t => n += lose(S, t, 0.2));
      addEffect(S, { type: "recession", until: S.round, label: "Pandemic: everyone gets half the usual new armies" });
      return { text: `A new disease spreads from ${T.name} to its neighbors (${lost(n)}). The whole world slows down: everyone gets half the usual new armies this round.`, territories: hit, epicenter: w.t };
    },
  },
  volcano: {
    icon: "🌋", title: "Volcano erupts", weight: 1,
    pick: (S, map) => { const c = map.territories.filter(T => T.sea.size); return { t: rnd(c).id }; },
    apply(S, map, w) {
      const n = lose(S, w.t, 0.4);
      addEffect(S, { type: "seaClosed", t: w.t, until: S.round + 2, label: `Ash cloud: no sea routes from ${map.territories[w.t].name}` });
      return { text: `A volcano erupts in ${map.territories[w.t].name} (${lost(n)}). Its ash cloud closes the sea routes to and from it for 3 rounds.`, territories: [w.t], epicenter: w.t };
    },
  },
  rebellion: {
    icon: "✊", title: "Rebellion", weight: 2,
    pick: (S, map) => {
      // strikes the player who controls the most countries
      const p = alive(S).sort((a, b) => owned(S, b).length - owned(S, a).length)[0];
      const c = owned(S, p).filter(t => S.armies[t] >= 3);
      return c.length ? { t: rnd(c), p } : null;
    },
    apply(S, map, w) {
      const n = lose(S, w.t, 0.5);
      return { text: `People in ${map.territories[w.t].name} rise up against ${S.players[w.p].name}, the biggest power in the world right now. Putting it down costs ${n} ${n === 1 ? "army" : "armies"}.`, territories: [w.t], epicenter: w.t };
    },
  },
  recession: {
    icon: "📉", title: "Global recession", weight: 1,
    pick: () => ({}),
    apply(S) {
      addEffect(S, { type: "recession", until: S.round, label: "Recession: everyone gets half the usual new armies" });
      return { text: "Markets crash worldwide. Every player gets only half the usual new armies this round.", territories: [] };
    },
  },
  ceasefire: {
    icon: "🕊️", title: "UN ceasefire", weight: 1,
    pick: () => ({}),
    apply(S) {
      addEffect(S, { type: "ceasefire", until: S.round, label: "UN ceasefire: no attacks this round" });
      return { text: "The United Nations brokers a worldwide ceasefire. Nobody can attack this round. Use the time to build up and move your armies.", territories: [] };
    },
  },
  harvest: {
    icon: "🌾", title: "Bumper harvest", weight: 2,
    pick: (S, map) => ({ region: rnd(map.regions).id }),
    apply(S, map, w) {
      const ts = map.regions[w.region].territories;
      ts.forEach(t => S.armies[t]++);
      return { text: `A record harvest in ${regionName(map, w.region)}. Every country there gains 1 army.`, territories: ts, good: true };
    },
  },

  /* ----- decision events: a player has to choose ----- */
  borderWar: {
    icon: "⚔️", title: "War breaks out", weight: 3, choice: true,
    pick: (S, map) => {
      const pairs = [];
      map.territories.forEach(A => A.adj.forEach(b => { if (A.id < b && S.owner[A.id] >= 0 && S.owner[b] >= 0 && S.owner[A.id] !== S.owner[b]) pairs.push([A.id, b]); }));
      if (!pairs.length) return null;
      const [a, b] = rnd(pairs);
      const others = alive(S).filter(p => p !== S.owner[a] && p !== S.owner[b]);
      return { a, b, p: others.length ? rnd(others) : rnd(alive(S)) };
    },
    options: (S, map, w) => [
      { key: "a", label: `Back ${map.territories[w.a].name}`, desc: `${map.territories[w.a].name} +3 armies, ${map.territories[w.b].name} −2` },
      { key: "b", label: `Back ${map.territories[w.b].name}`, desc: `${map.territories[w.b].name} +3 armies, ${map.territories[w.a].name} −2` },
      { key: "out", label: "Stay out of it", desc: "They fight it out alone: both lose 2 armies" },
    ],
    resolve(S, map, w, k) {
      const A = map.territories[w.a].name, B = map.territories[w.b].name;
      const hurt = (t, n) => { S.armies[t] = Math.max(1, S.armies[t] - n); };
      if (k === "a") { S.armies[w.a] += 3; hurt(w.b, 2); return `${S.players[w.p].name} backed ${A}. ${A} gets 3 armies, and ${B} loses 2.`; }
      if (k === "b") { S.armies[w.b] += 3; hurt(w.a, 2); return `${S.players[w.p].name} backed ${B}. ${B} gets 3 armies, and ${A} loses 2.`; }
      hurt(w.a, 2); hurt(w.b, 2); return `${S.players[w.p].name} stayed out. ${A} and ${B} both lose 2 armies.`;
    },
    intro: (S, map, w) => `Fighting breaks out on the border between ${map.territories[w.a].name} (${S.players[S.owner[w.a]].name}) and ${map.territories[w.b].name} (${S.players[S.owner[w.b]].name}). Both sides ask ${S.players[w.p].name} for help.`,
    territories: w => [w.a, w.b],
  },
  oil: {
    icon: "🛢️", title: "Oil discovered", weight: 2, choice: true,
    pick: (S, map) => { const c = map.territories.filter(T => S.owner[T.id] >= 0); if (!c.length) return null; const t = rnd(c).id; return { t, p: S.owner[t] }; },
    options: (S, map, w) => [
      { key: "drill", label: "Drill right away", desc: `${map.territories[w.t].name} +4 armies, but every enemy neighbor gets nervous and gains 1` },
      { key: "sell", label: "Sell the drilling rights", desc: "+1 army in 3 of your other countries, and nobody notices" },
    ],
    resolve(S, map, w, k) {
      const T = map.territories[w.t];
      if (k === "drill") {
        S.armies[w.t] += 4;
        const en = T.adj.filter(a => S.owner[a] !== w.p); en.forEach(a => S.armies[a]++);
        return `${S.players[w.p].name} drills in ${T.name} (+4). ${en.length} nervous neighbors arm up (+1 each).`;
      }
      const mine = owned(S, w.p).filter(t => t !== w.t).sort(() => Math.random() - 0.5).slice(0, 3);
      mine.forEach(t => S.armies[t]++);
      return `${S.players[w.p].name} quietly sells the rights. +1 army in ${names(map, mine).join(", ")}.`;
    },
    intro: (S, map, w) => `Huge oil reserves are found in ${map.territories[w.t].name}, controlled by ${S.players[w.p].name}.`,
    territories: w => [w.t],
  },
  protests: {
    icon: "📢", title: "Mass protests", weight: 2, choice: true,
    pick: (S) => {
      const p = rnd(alive(S)); const mine = owned(S, p).sort((a, b) => S.armies[b] - S.armies[a]);
      return { t: mine[0], p };
    },
    options: (S, map, w) => [
      { key: "crack", label: "Crack down", desc: `Lose 3 armies in ${map.territories[w.t].name}` },
      { key: "give", label: "Give in to their demands", desc: "Get 3 fewer new armies next turn" },
    ],
    resolve(S, map, w, k) {
      const T = map.territories[w.t];
      if (k === "crack") { const n = Math.min(3, S.armies[w.t] - 1); S.armies[w.t] -= n; return `${S.players[w.p].name} cracks down in ${T.name}: ${n} armies lost.`; }
      addEffect(S, { type: "reinfPenalty", p: w.p, amount: 3, until: S.round + 1, label: `${S.players[w.p].name}: 3 fewer new armies (protests)` });
      return `${S.players[w.p].name} gives in. They'll get 3 fewer new armies next turn.`;
    },
    intro: (S, map, w) => `Huge crowds fill the streets of ${map.territories[w.t].name}, ${S.players[w.p].name}'s strongest country.`,
    territories: w => [w.t],
  },
  armsDeal: {
    icon: "📦", title: "Arms deal offer", weight: 2, choice: true,
    pick: (S) => {
      // offered to the player who's behind, to keep games close
      const p = alive(S).sort((a, b) => owned(S, a).length - owned(S, b).length)[0];
      return { p };
    },
    options: () => [
      { key: "buy", label: "Take the deal", desc: "+5 armies on your strongest border country now, but 2 fewer new armies next turn" },
      { key: "no", label: "Say no", desc: "Nothing happens" },
    ],
    resolve(S, map, w, k) {
      if (k === "no") return `${S.players[w.p].name} turns the deal down.`;
      const mine = owned(S, w.p);
      const border = mine.filter(t => map.territories[t].adj.some(a => S.owner[a] !== w.p));
      const t = (border.length ? border : mine).sort((a, b) => S.armies[b] - S.armies[a])[0];
      S.armies[t] += 5;
      addEffect(S, { type: "reinfPenalty", p: w.p, amount: 2, until: S.round + 1, label: `${S.players[w.p].name}: 2 fewer new armies (arms deal)` });
      return `${S.players[w.p].name} takes the deal: +5 armies in ${map.territories[t].name}.`;
    },
    intro: (S, map, w) => `A shadowy arms dealer offers ${S.players[w.p].name} weapons, at a price.`,
    territories: () => [],
  },
};

// how often events happen
export const EVENT_MODES = { off: null, normal: [3, 5], chaos: [1, 1] };

export function scheduleNext(S) {
  const r = EVENT_MODES[S.eventMode];
  S.nextEvent = r ? S.round + r[0] + Math.floor(Math.random() * (r[1] - r[0] + 1)) : Infinity;
}

// pick and start an event. World events are applied now; choice events wait.
export function startEvent(S, map) {
  const ids = Object.keys(EVENTS);
  for (let tries = 0; tries < 20; tries++) {
    const bag = ids.flatMap(id => Array(EVENTS[id].weight).fill(id));
    const id = rnd(bag), E = EVENTS[id];
    if (S.lastEvent === id) continue; // never the same event twice in a row
    const w = E.pick(S, map);
    if (!w) continue;
    S.lastEvent = id;
    if (E.choice) {
      S.event = { id, icon: E.icon, title: E.title, w, text: E.intro(S, map, w), territories: E.territories(w),
        epicenter: E.territories(w)[0] ?? null, decider: w.p, options: E.options(S, map, w), done: false };
    } else {
      const res = E.apply(S, map, w);
      S.event = { id, icon: E.icon, title: E.title, w, text: res.text, territories: res.territories, epicenter: res.epicenter ?? null, good: !!res.good, done: true };
    }
    S.log.push({ p: -1, msg: `${E.icon} ${E.title}: ${S.event.text}` });
    return S.event;
  }
  return null;
}

export function decideEvent(S, map, key) {
  const ev = S.event; if (!ev || ev.done) return null;
  ev.result = EVENTS[ev.id].resolve(S, map, ev.w, key);
  ev.done = true; ev.chosen = key;
  S.log.push({ p: -1, msg: ev.result });
  return ev.result;
}

// simple computer choices
export function aiDecide(S, map) {
  const ev = S.event, w = ev.w;
  switch (ev.id) {
    case "borderWar": { // back whoever owns less, to keep the leader in check
      const size = p => owned(S, p).length;
      if (S.owner[w.a] === w.p) return "a"; if (S.owner[w.b] === w.p) return "b";
      return size(S.owner[w.a]) <= size(S.owner[w.b]) ? "a" : "b";
    }
    case "oil": return map.territories[w.t].adj.some(a => S.owner[a] !== w.p) ? "drill" : "sell";
    case "protests": return S.armies[w.t] > 8 ? "crack" : "give";
    case "armsDeal": return "buy";
  }
  return ev.options[0].key;
}

export const active = (S, type) => S.effects.filter(e => e.type === type && S.round <= e.until);
