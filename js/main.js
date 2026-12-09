// Connects the rules, the 3D board and the on-screen panels.
import { loadWorld } from "./world.js";
import * as G from "./game.js";
import { WorldBoard } from "./worldboard.js";
import { aiAction } from "./ai.js";
import { decideEvent, aiDecide, active } from "./events.js";
import { progress, attackCrosses, captureWouldCross, HOME_BONUS } from "./secrets.js";
import { AS_OF } from "./leaders.js";

const $ = id => document.getElementById(id);
const map = await loadWorld();
const board = new WorldBoard($("board"), map);
const T = map.territories;
let speed = 1;         // computer speed: 1x, 2x, 4x
const sleep = ms => new Promise(r => setTimeout(r, ms / speed));

let S = null;          // game state
let sel = null, tgt = null;
let amount = 1;        // how many armies a click places
let moveN = 1;         // slider value
let battle = null;     // last dice roll
let busy = false, cpuRunning = false;
let eventMode = "normal"; // world events: off / normal / chaos
let view = -1;             // which continent the camera shows (-1 = whole world)
let turnShown = "";
let rounds = 15;           // game length
let cardOpen = false;      // is the current player's secret card showing?
let alertShown = null;

/* ---------- start screen ---------- */
const seats = [
  { name: "Player 1", type: "human" }, { name: "Computer 1", type: "cpu" },
  { name: "Computer 2", type: "cpu" }, { name: "Player 4", type: "off" },
];
function drawSeats() {
  $("seats").innerHTML = seats.map((s, i) => `
    <div class="seat ${s.type === "off" ? "off" : ""}">
      <span class="dot" style="color:${G.COLORS[i]};background:${G.COLORS[i]}"></span>
      <input value="${s.name}" data-i="${i}" maxlength="16" aria-label="Player ${i + 1} name">
      <div class="seg">${["human", "cpu", "off"].map(t => `<button data-i="${i}" data-t="${t}" class="${s.type === t ? "on" : ""}">${{ human: "Person", cpu: "Computer", off: "Off" }[t]}</button>`).join("")}</div>
    </div>`).join("");
}
drawSeats();
$("seats").addEventListener("click", e => {
  const b = e.target.closest("button[data-t]"); if (!b) return;
  seats[+b.dataset.i].type = b.dataset.t; drawSeats();
});
function drawEvMode() {
  $("evMode").innerHTML = `<span>World events</span><div class="seg">${[["off", "Off"], ["normal", "Every few rounds"], ["chaos", "Chaos"]].map(([k, l]) =>
    `<button data-m="${k}" class="${eventMode === k ? "on" : ""}">${l}</button>`).join("")}</div>`;
}
drawEvMode();
function drawLength() {
  $("lenMode").innerHTML = `<span>Game length</span><div class="seg">${G.ROUND_OPTIONS.map(r =>
    `<button data-r="${r}" class="${rounds === r ? "on" : ""}">${r} rounds</button>`).join("")}</div>`;
}
drawLength();
$("lenMode").addEventListener("click", e => { const b = e.target.closest("button[data-r]"); if (b) { rounds = +b.dataset.r; drawLength(); } });
$("evMode").addEventListener("click", e => { const b = e.target.closest("button[data-m]"); if (b) { eventMode = b.dataset.m; drawEvMode(); } });
$("seats").addEventListener("input", e => { if (e.target.dataset.i) seats[+e.target.dataset.i].name = e.target.value || `Player ${+e.target.dataset.i + 1}`; });
$("startBtn").onclick = () => {
  const players = seats.filter(s => s.type !== "off");
  if (players.length < 2) return toast("You need at least 2 players.");
  S = G.newGame(map, players.map(p => ({ name: p.name, type: p.type })), { events: eventMode, rounds });
  cardOpen = false; alertShown = null;
  evShownFor = null; $("eventCard").hidden = true;
  sel = tgt = battle = null; amount = 1;
  $("start").hidden = true; $("win").hidden = true;
  ["hud", "panel", "legend", "log", "conts"].forEach(id => $(id).hidden = false);
  view = -1; turnShown = "";
  refresh(); maybeCpu();
};
$("againBtn").onclick = () => { $("win").hidden = true; $("start").hidden = false; };
document.addEventListener("click", e => {
  const o = e.target.closest("[data-open]"); if (o) $(o.dataset.open).hidden = false;
  if (e.target.closest("[data-close]") || e.target.classList.contains("modal") && e.target.id === "help") $("help").hidden = true;
});
$("helpBtn").onclick = () => $("help").hidden = false;
$("speedBtn").onclick = () => { speed = speed === 4 ? 1 : speed * 2; $("speedBtn").textContent = `Speed ${speed}x`; };

/* ---------- helpers ---------- */
const P = i => S.players[i];
const me = () => P(S.turn);
const isHuman = () => S && S.phase !== "over" && me().type === "human";
// "President of the United States", not "President of United States"
const ofName = n => /^(United |Netherlands|Philippines)/.test(n) ? "the " + n : n;
const tname = t => `<b>${T[t].name}</b>`;
const pname = i => i < 0 ? `<span style="color:${G.NEUTRAL_COLOR};font-weight:700">Neutral</span>` : `<span style="color:${P(i).color};font-weight:700">${P(i).name}</span>`;
const colorOf = t => S.owner[t] < 0 ? G.NEUTRAL_COLOR : P(S.owner[t]).color;
const pcolor = i => i < 0 ? G.NEUTRAL_COLOR : P(i).color;
let toastTimer;
function toast(msg) { $("toast").innerHTML = msg; $("toast").hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => $("toast").hidden = true, 2600); }

function highlights() {
  if (!S || S.phase === "over") return {};
  const mine = T.map(t => t.id).filter(t => S.owner[t] === S.turn);
  if (S.phase === "reinforce") return { sources: isHuman() ? new Set(mine) : new Set() };
  if (S.phase === "occupy") return { selected: S.pending.to, targets: new Set([S.pending.from]) };
  if (S.phase === "attack") {
    if (sel != null) return { selected: sel, targets: tgt != null ? new Set([tgt]) : new Set(G.attackTargets(S, map, sel)) };
    return { sources: isHuman() ? new Set(mine.filter(t => G.canAttackFrom(S, map, t))) : new Set() };
  }
  if (S.phase === "fortify") {
    if (sel != null) return { selected: sel, targets: tgt != null ? new Set([tgt]) : G.connected(S, map, sel) };
    return { sources: isHuman() ? new Set(mine.filter(t => S.armies[t] > 1 && G.connected(S, map, t).size)) : new Set() };
  }
  return {};
}

/* ---------- drawing the panels ---------- */
function refresh() {
  board.update(S);
  board.setHighlight(highlights());
  if (!S) return;
  // top bar
  $("turnDot").style.cssText = `color:${me().color};background:${me().color}`;
  $("who").textContent = me().name + (me().type === "cpu" ? " (computer)" : "");
  $("round").textContent = `Round ${S.round} of ${S.maxRounds}`;
  const order = ["reinforce", "attack", "fortify"], cur = S.phase === "occupy" ? "attack" : S.phase;
  document.querySelectorAll(".steps li").forEach(li => {
    const i = order.indexOf(li.dataset.p), c = order.indexOf(cur);
    li.className = i === c ? "on" : i < c ? "done" : "";
  });
  drawPanel(); drawLegend(); drawLog(); drawConts();
  // a person's turn starts: fly to the continent where most of their armies are
  const k = S.round + ":" + S.turn;
  if (S.phase === "reinforce" && me().type === "human" && turnShown !== k) { turnShown = k; viewContinent(homeContinent(S.turn)); }
  if (S.phase === "event") showEvent(); else $("eventCard").hidden = true;
  const al = S.redLineAlert;
  if (al && alertShown !== al) {
    alertShown = al;
    board.flash(P(al.p).home, "#ff3b3b");
    toast(`🚩 ${pname(al.p)} crossed their secret red line! <small>(Fallout cards are coming in the next update.)</small>`);
  }
  if (S.phase === "over") {
    $("winText").textContent = `${P(S.winner).name} wins!`;
    $("winSub").innerHTML = {
      objective: `${P(S.winner).leader.name} completed their secret objective and held it for a full round.`,
      time: `After ${S.maxRounds} rounds, ${P(S.winner).leader.name} was closest to their secret objective.`,
      world: `${P(S.winner).leader.name} took over the whole world.`,
    }[S.winReason] + revealHTML();
    setTimeout(() => $("win").hidden = false, 900);
  }
}

function dieHTML(v, kind, lost) {
  const pips = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] }[v];
  return `<div class="die ${kind} ${lost ? "lost" : ""}">${[...Array(9)].map((_, i) => `<i class="${pips.includes(i) ? "on" : ""}"></i>`).join("")}</div>`;
}
function battleHTML() {
  if (!battle) return "";
  const n = Math.min(battle.ad.length, battle.dd.length);
  const aLost = battle.ad.map((v, i) => i < n && v <= battle.dd[i]);
  const dLost = battle.dd.map((v, i) => i < n && battle.ad[i] > v);
  const res = battle.captured ? `🏴 Captured!` : `Attacker lost ${battle.aLoss} · Defender lost ${battle.dLoss}`;
  return `<div class="dice">
      <div class="col"><small>ATTACKER</small><div class="row">${battle.ad.map((v, i) => dieHTML(v, "att", !aLost[i] ? false : true)).join("")}</div></div>
      <div class="col"><small>DEFENDER</small><div class="row">${battle.dd.map((v, i) => dieHTML(v, "def", dLost[i])).join("")}</div></div>
    </div><div class="result">${res}</div>`;
}
function targetList(from) {
  const ts = G.attackTargets(S, map, from).sort((a, b) => S.armies[a] - S.armies[b]);
  return `<div class="tlist">${ts.map(t => `<button data-t="${t}" title="${T[t].continent !== T[from].continent ? "On another continent: the camera will fly there" : ""}">
    <span>${T[t].flag} ${T[t].name}${T[t].continent !== T[from].continent ? ` <i>✈ ${map.continents[T[t].continent].name}</i>` : ""}</span>
    <b style="color:${colorOf(t)}">${S.armies[t]}</b></button>`).join("")}</div>`;
}
function vsHTML(a, b) {
  return `<div class="vs"><div class="side"><small>${T[a].name}</small><b style="color:${colorOf(a)}">${S.armies[a]}</b></div>
    <div class="sw">⚔️</div><div class="side"><small>${T[b].name}</small><b style="color:${colorOf(b)}">${S.armies[b]}</b></div></div>`;
}

function drawPanel() {
  drawPanelBody();
  $("panel").insertAdjacentHTML("afterbegin", doneHTML());
  if (isHuman()) $("panel").insertAdjacentHTML("beforeend", cardHTML(S.turn));
  $("panel").insertAdjacentHTML("beforeend", newsHTML());
}

/* ---------- secret cards ---------- */
const bar = pct => `<div class="bar"><i style="width:${Math.round(pct * 100)}%"></i></div>`;
function cardHTML(p) {
  const pl = P(p), H = T[pl.home], pr = progress(S, p);
  if (!cardOpen) return `<button class="secretBtn" data-act="card">🔒 Show my secret card <small>(make sure nobody else is looking)</small></button>`;
  return `<div class="secret">
    <div class="who">${H.flag} <div><b>${pl.leader.name}</b><small>${pl.leader.title} of ${ofName(H.name)}</small></div></div>
    <p class="hint">${pl.leader.bio}</p>
    <p class="hint">Home country: <b>${H.name}</b>. You get +${HOME_BONUS} armies each turn while you hold it.</p>
    <h5>🎯 Secret objective: ${pl.objective.title}</h5>
    <p>${pl.objective.text}</p>
    ${bar(pr.pct)}<p class="hint">${pr.have} of ${pr.need} so far. Finish it and still hold it when your next turn starts, and you win. Otherwise, whoever is closest after ${S.maxRounds} rounds wins.</p>
    <h5>🚩 Secret red line</h5>
    <p>${pl.redLine.text}</p>
    <p class="hint">You're allowed to cross it, but it costs you. Crossed so far: <b>${pl.crossings}</b>.</p>
    <button class="ghost" data-act="card">Hide card</button>
  </div>`;
}
// someone finished their objective: warn everyone
function doneHTML() {
  const d = S.players.map((pl, i) => pl.done != null && pl.alive ? i : -1).filter(i => i >= 0);
  return d.map(i => `<div class="alarm">⏰ ${pname(i)} completed their objective: <b>${P(i).objective.title}</b>. Take back one of their countries before their next turn, or they win!</div>`).join("");
}
function revealHTML() {
  return `<table class="reveal"><tr><th>Leader</th><th>Objective</th><th>Red line</th></tr>` + G.standings(S).map(x => {
    const pl = P(x.p);
    return `<tr><td>${pname(x.p)}<small>${T[pl.home].flag} ${pl.leader.name}</small></td>
      <td><b>${pl.objective.title}</b>${bar(x.pct)}<small>${x.have} of ${x.need}</small></td>
      <td>${pl.redLine.text}<small>Crossed ${pl.crossings} ${pl.crossings === 1 ? "time" : "times"}</small></td></tr>`;
  }).join("") + `</table><p class="fine">Leaders as of ${AS_OF}.</p>`;
}
function drawPanelBody() {
  const el = $("panel");
  if (S.phase === "event") { el.innerHTML = `<h3>${S.event.icon} World event</h3><p class="hint">Something just happened in the world. Read the card below.</p>`; return; }
  if (S.phase === "over") { el.innerHTML = `<h3>Game over</h3><p>${pname(S.winner)} rules the world.</p>`; return; }
  if (!isHuman()) {
    el.innerHTML = `<h3>${pname(S.turn)} is playing…</h3><p class="hint">Watch the board. Their moves show up in the log.</p>
      ${S.phase === "attack" && sel != null && tgt != null ? vsHTML(sel, tgt) : ""}${battleHTML()}`;
    return;
  }
  if (S.phase === "reinforce") {
    const info = G.reinforceInfo(S, map, S.turn);
    el.innerHTML = `<h3>Place new armies</h3>
      <div class="big">${S.reinforcements}</div>
      <p class="hint">${info.base} for your land${info.bonus ? ` + ${info.bonus} region bonus (${info.regions.join(", ")})` : ""}${info.home ? ` + ${info.home} for holding ${T[me().home].name}` : ""}${info.blocked.length ? ` · no bonus from ${info.blocked.join(", ")} (drought)` : ""}${info.halved ? " · halved this round" : ""}${info.penalty ? ` · −${info.penalty} from an event` : ""}</p>
      <p>Click your glowing countries to add armies. Hover over any country to pop it up and see it clearly.</p>
      <p class="hint" style="margin-top:12px">Armies per click:</p>
      <div class="seg">${[1, 3, "all"].map(a => `<button data-amt="${a}" class="${amount === a ? "on" : ""}">${a === "all" ? "All" : "+" + a}</button>`).join("")}</div>`;
  } else if (S.phase === "attack") {
    let body;
    if (sel == null) body = `<p>Click one of your glowing countries to attack <b>from</b>. It needs at least 2 armies.</p>`;
    else if (tgt == null) body = `<p>Attacking from ${tname(sel)} (${S.armies[sel]} armies). Click a glowing enemy country, or pick one here:</p>` + targetList(sel);
    else body = vsHTML(sel, tgt) + (attackCrosses(S, map, sel, tgt) ? `<div class="warn">🚩 Attacking ${T[tgt].name} crosses your secret red line.</div>`
        : captureWouldCross(S, S.turn, tgt) ? `<div class="warn">🚩 Taking another player's country this turn crosses your secret red line.</div>` : "") + `<div class="btns"><button class="danger" data-act="roll" ${S.armies[sel] < 2 ? "disabled" : ""}>Roll dice</button>
        <button data-act="blitz" ${S.armies[sel] < 2 ? "disabled" : ""} title="Keep rolling until you win or run out">Keep rolling</button></div>`;
    el.innerHTML = `<h3>Attack</h3>${body}${battleHTML()}<div class="btns"><button class="primary" data-act="endAttack">Done attacking →</button></div>`;
  } else if (S.phase === "occupy") {
    const { from, to, min, max } = S.pending;
    moveN = Math.max(min, Math.min(max, moveN));
    el.innerHTML = `<h3>You captured ${T[to].name}!</h3><p>How many armies move in from ${tname(from)}?</p>
      <div class="big" id="mv">${moveN}</div>
      ${max > min ? `<input type="range" id="slider" min="${min}" max="${max}" value="${moveN}">` : ""}
      ${battleHTML()}
      <div class="btns"><button class="primary" data-act="occupy">Move in</button></div>`;
  } else if (S.phase === "fortify") {
    let body;
    if (sel == null) body = `<p>You can move armies once, between your own connected countries. Click where to move <b>from</b>, or end your turn.</p>`;
    else if (tgt == null) body = `<p>Moving from ${tname(sel)}. Click a glowing country to move <b>to</b>.</p>`;
    else body = `<p>${tname(sel)} → ${tname(tgt)}</p><div class="big" id="mv">${moveN}</div>
        ${S.armies[sel] - 1 > 1 ? `<input type="range" id="slider" min="1" max="${S.armies[sel] - 1}" value="${moveN}">` : ""}
        <div class="btns"><button class="primary" data-act="fortify">Move armies</button></div>`;
    el.innerHTML = `<h3>Move armies</h3>${body}<div class="btns"><button data-act="endTurn">End turn</button></div>`;
  }
}

function newsHTML() {
  const fx = S.effects.filter(e => S.round <= e.until && e.label);
  if (!fx.length) return "";
  return `<div class="news"><h4>WORLD NEWS</h4>${fx.map(e => `<div>${e.label}<span>${e.type === "reinfPenalty" ? "next turn" : e.until === S.round ? "this round" : "until round " + e.until}</span></div>`).join("")}</div>`;
}

function drawLegend() {
  const counts = S.players.map((_, i) => S.owner.filter(o => o === i).length);
  const total = S.players.map((_, i) => S.armies.reduce((s, a, t) => s + (S.owner[t] === i ? a : 0), 0));
  $("legend").innerHTML = `<h4>PLAYERS · COUNTRIES · ARMIES</h4>` + S.players.map((p, i) =>
    `<div class="pl ${p.alive ? "" : "out"}"><span class="dot" style="background:${p.color};color:${p.color};width:10px;height:10px"></span><span class="nm">${p.name}<small title="${p.leader.name}, ${p.leader.title} of ${ofName(T[p.home].name)}. ${p.leader.bio}">${T[p.home].flag} ${p.leader.name}</small></span><span>${counts[i]} · ${total[i]}</span></div>`).join("") +
    `<div class="pl"><span class="dot" style="background:${G.NEUTRAL_COLOR};color:${G.NEUTRAL_COLOR};width:10px;height:10px"></span>Neutral<span>${S.owner.filter(o => o < 0).length}</span></div>` +
    `<details class="rd" ${regionsOpen ? "open" : ""}><summary><h4 class="rh">REGION BONUSES</h4></summary><div class="regions">` + map.regions.map(is => {
    const o = G.regionOwner(S, map, is.id), have = is.territories.filter(t => S.owner[t] === S.turn).length;
    return `<div class="is"><span>${o >= 0 ? `<span class="dot" style="background:${P(o).color};color:${P(o).color};width:9px;height:9px"></span> ` : ""}${is.name}</span><span class="cnt">${have}/${is.territories.length}</span><span class="bonus">+${is.bonus}</span></div>`;
  }).join("") + `</div></details>`;
}
let regionsOpen = false;
$("legend").addEventListener("toggle", e => { if (e.target.classList.contains("rd")) regionsOpen = e.target.open; }, true);
function drawLog() {
  $("log").innerHTML = `<h4>WAR LOG</h4>` + S.log.slice(-3).reverse().map(l =>
    `<div>${l.p >= 0 ? `<span class="dot" style="background:${P(l.p).color}"></span>${P(l.p).name} ` : ""}${l.msg}</div>`).join("");
}

/* ---------- continents: the camera shows one at a time ---------- */
function homeContinent(p) {
  const sum = map.continents.map(c => c.territories.reduce((s, t) => s + (S.owner[t] === p ? S.armies[t] : 0), 0));
  return sum.indexOf(Math.max(...sum));
}
function viewContinent(i) {
  view = i;
  if (i < 0) board.showWorld(); else board.flyTo(map.continents[i].box);
  board.focusSet = i < 0 ? null : new Set(map.continents[i].territories);
  drawConts();
}
function drawConts() {
  const mineIn = c => S ? c.territories.filter(t => S.owner[t] === S.turn).length : 0;
  $("conts").innerHTML = `<button data-c="-1" class="${view === -1 ? "on" : ""}">🌍 World</button>` +
    map.continents.map((c, i) => `<button data-c="${i}" class="${view === i ? "on" : ""}">${c.name}${S ? ` <span>${mineIn(c)}</span>` : ""}</button>`).join("");
}
$("conts").addEventListener("click", e => { const b = e.target.closest("button[data-c]"); if (b) viewContinent(+b.dataset.c); });
document.addEventListener("keydown", e => { // number keys 0-7 jump between continents
  if (e.target.tagName === "INPUT" || !S) return;
  const n = "01234567".indexOf(e.key); if (n >= 0) viewContinent(n - 1);
});

/* ---------- player input ---------- */
board.onHover = (t, e) => {
  const tip = $("tip");
  if (t == null) { tip.hidden = true; return; }
  const is = map.regions[T[t].region];
  tip.innerHTML = `<b>${T[t].flag} ${T[t].name}</b><small>${is.name}${T[t].capital ? " · capital " + T[t].capital : ""}</small>` +
    (S ? `${pname(S.owner[t])} · ${S.armies[t]} ${S.armies[t] === 1 ? "army" : "armies"}` : "") +
    (S ? S.players.map(pl => pl.home === t ? `<small>🏠 Home of ${pl.leader.name}, ${pl.leader.title}</small><small class="bio">${pl.leader.bio}</small>` : "").join("") : "");
  tip.style.left = e.clientX + "px"; tip.style.top = e.clientY + "px"; tip.hidden = false;
};

board.onClick = t => {
  if (!isHuman() || busy) return;
  const mine = t != null && S.owner[t] === S.turn;
  if (t == null) { sel = tgt = null; refresh(); return; }
  if (S.phase === "reinforce") {
    if (!mine) return toast("Place armies on <b>your own</b> countries (the glowing ones).");
    G.place(S, map, t, amount === "all" ? S.reinforcements : amount);
    if (S.phase === "attack") toast("All armies placed. Time to attack!");
  } else if (S.phase === "attack") {
    battle = null;
    if (mine) {
      if (G.canAttackFrom(S, map, t)) { sel = t; tgt = null; }
      else { sel = tgt = null; toast(active(S, "ceasefire").length ? "🕊️ Ceasefire: nobody can attack this round." : S.armies[t] < 2 ? "You need at least 2 armies to attack from there." : "No enemies you can reach from there."); }
    } else if (sel != null && T[sel].adj.includes(t)) {
      const why = G.routeBlocked(S, map, sel, t);
      if (why) toast(why === "ceasefire" ? "🕊️ Ceasefire: nobody can attack this round." : "🌊 That sea route is closed by a world event.");
      else tgt = t;
    }
    else {
      const from = T[t].adj.filter(a => G.canAttackFrom(S, map, a) && S.owner[a] === S.turn).sort((a, b) => S.armies[b] - S.armies[a])[0];
      if (from != null) { sel = from; tgt = t; } else toast("None of your countries next to that one can attack.");
    }
  } else if (S.phase === "fortify") {
    if (!mine) return;
    if (sel != null && t !== sel && G.connected(S, map, sel).has(t)) { tgt = t; moveN = S.armies[sel] - 1; }
    else if (S.armies[t] > 1 && G.connected(S, map, t).size) { sel = t; tgt = null; }
    else toast("Pick a country with 2+ armies that connects to your other land.");
  }
  refresh();
};

async function doAttack(keepGoing) {
  busy = true;
  while (true) {
    const r = G.attack(S, map, sel, tgt);
    if (!r) break;
    battle = r;
    if (r.aLoss) board.flash(r.from, "#ff3b3b");
    if (r.captured) board.capture(r.to, r.from, pcolor(r.defender));
    else if (r.dLoss) board.flash(r.to, "#ff3b3b");
    if (r.captured) moveN = S.pending ? S.pending.max : 1;
    refresh();
    if (!keepGoing || r.captured || S.armies[sel] < 2) break;
    await sleep(380);
  }
  busy = false; refresh();
}

$("panel").addEventListener("input", e => {
  if (e.target.id === "slider") { moveN = +e.target.value; $("mv").textContent = moveN; }
});
$("panel").addEventListener("click", async e => {
  const b = e.target.closest("button"); if (!b || busy || !isHuman()) return;
  if (b.dataset.t != null) { // picked a target from the list
    tgt = +b.dataset.t; battle = null;
    if (T[tgt].continent !== view) { board.showCountries([sel, tgt]); view = T[tgt].continent; board.focusSet = new Set(map.continents[view].territories); }
    return refresh();
  }
  if (b.dataset.amt) { amount = b.dataset.amt === "all" ? "all" : +b.dataset.amt; return refresh(); }
  switch (b.dataset.act) {
    case "card": cardOpen = !cardOpen; return refresh();
    case "roll": return doAttack(false);
    case "blitz": return doAttack(true);
    case "endAttack": G.endAttack(S); sel = tgt = battle = null; break;
    case "occupy": {
      const to = S.pending.to; G.occupy(S, map, moveN); battle = null;
      sel = G.canAttackFrom(S, map, to) ? to : null; tgt = null; break;
    }
    case "fortify": G.fortify(S, map, sel, tgt, moveN); sel = tgt = null; cardOpen = false; break;
    case "endTurn": G.endTurn(S, map); sel = tgt = null; cardOpen = false; break;
  }
  refresh(); maybeCpu();
});

/* ---------- world events ---------- */
let evShownFor = null, evTimer = null;
const allCpu = () => S.players.every(p => p.type === "cpu");
function showEvent() {
  const ev = S.event; if (!ev) return;
  const key = S.round + ":" + ev.id;
  if (evShownFor !== key) { evShownFor = key; board.eventFx(ev); }
  const who = ev.decider != null ? S.players[ev.decider] : null;
  let actions = "";
  if (!ev.done) {
    if (who.type === "human") actions = `<p class="ask">${pname(ev.decider)}, what do you do?</p><div class="opts">` +
      ev.options.map(o => `<button data-ev="${o.key}"><b>${o.label}</b><small>${o.desc}</small></button>`).join("") + `</div>`;
    else {
      actions = `<p class="ask">${pname(ev.decider)} is deciding…</p>`;
      clearTimeout(evTimer);
      evTimer = setTimeout(() => { decideEvent(S, map, aiDecide(S, map)); refresh(); }, 1800 / speed);
    }
  } else {
    actions = (ev.result ? `<p class="outcome">${ev.result}</p>` : "") + `<button class="primary" data-ev="ok">Continue</button>`;
    if (allCpu()) { clearTimeout(evTimer); evTimer = setTimeout(continueEvent, 4500 / speed); }
  }
  const card = $("eventCard");
  card.className = "glass" + (ev.good ? " good" : "");
  card.innerHTML = `<div class="ev-top"><div class="ev-icon">${ev.icon}</div><div><p class="kicker">WORLD EVENT · ROUND ${S.round}</p><h2>${ev.title}</h2></div></div>
    <p>${ev.text}</p>${actions}`;
  card.hidden = false;
}
function continueEvent() {
  clearTimeout(evTimer);
  if (!S.event || !S.event.done) return;
  G.finishEvent(S, map);
  $("eventCard").hidden = true;
  refresh(); maybeCpu();
  if (me().type === "human") toast(`${me().name}, it's your turn!`);
}
$("eventCard").addEventListener("click", e => {
  const b = e.target.closest("button[data-ev]"); if (!b) return;
  if (b.dataset.ev === "ok") return continueEvent();
  decideEvent(S, map, b.dataset.ev); refresh();
});

/* ---------- computer players ---------- */
const allCpuQuick = () => speed >= 4; // at top speed, keep the camera still
function maybeCpu() { if (S && S.phase !== "over" && S.phase !== "event" && me().type === "cpu") runCpu(); }
async function runCpu() {
  if (cpuRunning) return; cpuRunning = true;
  sel = tgt = battle = null; refresh();
  await sleep(700);
  while (S.phase !== "over" && S.phase !== "event" && me().type === "cpu") {
    const a = aiAction(S, map); if (!a) break;
    let wait = 450;
    const where = a.t ?? a.to;
    if (where != null && T[where].continent !== view && !allCpuQuick()) viewContinent(T[where].continent);
    if (a.type === "place") { G.place(S, map, a.t, a.n); board.flash(a.t, "#ffffff"); wait = 650; }
    else if (a.type === "attack") {
      sel = a.from; tgt = a.to;
      const r = G.attack(S, map, a.from, a.to); battle = r;
      if (r.aLoss) board.flash(r.from, "#ff3b3b");
      if (r.captured) board.capture(r.to, r.from, pcolor(r.defender));
      else if (r.dLoss) board.flash(r.to, "#ff3b3b");
      wait = r.captured ? 900 : 420;
    }
    else if (a.type === "occupy") { G.occupy(S, map, a.n); sel = tgt = null; wait = 300; }
    else if (a.type === "endAttack") { G.endAttack(S); sel = tgt = battle = null; wait = 300; }
    else if (a.type === "fortify") { sel = a.from; tgt = a.to; refresh(); await sleep(500); G.fortify(S, map, a.from, a.to, a.n); sel = tgt = null; battle = null; }
    else if (a.type === "endTurn") { G.endTurn(S, map); sel = tgt = battle = null; }
    refresh();
    await sleep(wait);
  }
  cpuRunning = false; sel = tgt = battle = null; refresh();
  if (S.phase !== "over" && S.phase !== "event" && me().type === "human") toast(`${me().name}, it's your turn!`);
}

window.game = { get S() { return S; }, board, map, G, refresh }; // handy for testing in the browser console

// show the empty board behind the start screen
refresh();

// open index.html#watch to watch three computers play each other
if (location.hash === "#watch") {
  seats.forEach((s, i) => { s.type = i < 3 ? "cpu" : "off"; s.name = "Computer " + (i + 1); });
  $("startBtn").click();
}
