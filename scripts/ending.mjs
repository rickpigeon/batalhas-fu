/**
 * Batalhas FU: the screen everybody sees when the GM ends a battle.
 *
 *   vitoria   JRPG victory: big title, the party with HP/MP and EXP, the defeated foes, the spoils
 *   derrota   the party fell: a cold, dark screen with the party greyed out
 *   fuga      the party escaped: wind lines, the foes left behind
 *   faixa     a short "Fim da batalha" band, nobody has to click
 *   auto      vitória when every foe is down, derrota when the whole party is down, otherwise the band
 *
 * Two looks, both for any battle: "janelas" (side view: one JRPG window per member, like the field layout)
 * and "cartas" (table: the party's cards are dealt face down and flip). By default the look follows the
 * battle's layout, so a table battle ends with its own cards and a field battle with the windows.
 *
 * The GM builds one plain payload (names, pictures, numbers) and sends it through the socket, so players
 * never read the foes' sheets. The GM's "Continuar" closes it on every screen; then the battle is torn down.
 */
import {
  BIOMES, ELEMENTS, ENDINGS, ENDING_LOOKS, FRIENDLY, MODULE_ID, SOCKET, bool, escapeHTML, num, pick, str, uid
} from "./constants.mjs";
import { battleFlags, getBattle, isBattleScene } from "./store.mjs";
import { combatInfo, combatOfScene, factionOfToken, isFU, portraitOf, statsOf } from "./fu-data.mjs";
import { canSeeHud } from "./overlay.mjs";
import { climateOf } from "./climate.mjs";
import { BACKS } from "./intro.mjs";

/* ---------------------------------------------------------------------------------------------- */
/* Options (what the GM picks in "Encerrar a batalha")                                              */
/* ---------------------------------------------------------------------------------------------- */

export const DEFAULT_ENDING = {
  kind: "auto", look: "batalha", blitz: false, xp: "", zenit: "", items: "", note: "", apply: false, fanfare: true, wait: true
};

export function normalizeEnding(raw = {}) {
  const o = raw && typeof raw === "object" ? raw : {};
  const count = v => (v === "" || v === null || v === undefined ? "" : String(Math.round(num(v, 0, 0, 999999))));
  return {
    kind: pick(o.kind, ENDINGS, DEFAULT_ENDING.kind),
    look: pick(o.look, ENDING_LOOKS, DEFAULT_ENDING.look),
    blitz: bool(o.blitz, false),
    xp: count(o.xp),
    zenit: count(o.zenit),
    items: str(o.items, "", 600),
    note: str(o.note, "", 160),
    apply: bool(o.apply, false),
    fanfare: bool(o.fanfare, true),
    wait: bool(o.wait, true)
  };
}

const KEY = `${MODULE_ID}.encerramento`;
export function loadEndingOptions() {
  try {
    return normalizeEnding(JSON.parse(localStorage.getItem(KEY) ?? "{}"));
  } catch ( err ) {
    return normalizeEnding({});
  }
}
export function saveEndingOptions(o) {
  try {
    localStorage.setItem(KEY, JSON.stringify(normalizeEnding(o)));
  } catch ( err ) { /* convenience only */ }
}

/**
 * Optional rule Blitz (Livro Básico p. 230): after a battle in which every foe fled or fell, each
 * participant gets 5 EXP minus the rounds already elapsed (won in the 1st round = 5, in the 6th = 0).
 */
export const blitzXP = round => (round >= 1 ? Math.max(0, Math.min(5, 6 - round)) : 0);

/* ---------------------------------------------------------------------------------------------- */
/* Payload (GM)                                                                                     */
/* ---------------------------------------------------------------------------------------------- */

const TITLES = { vitoria: "Vitória!", derrota: "Derrota", fuga: "Fuga!", faixa: "Fim da batalha" };

function defaultSub(kind, foes) {
  if ( kind === "vitoria" ) return foes.length && foes.every(f => f.defeated) ? "Todos os inimigos foram derrotados" : "A batalha foi vencida";
  if ( kind === "derrota" ) return "O grupo caiu, mas a história continua";
  if ( kind === "fuga" ) return "O grupo escapou da batalha";
  return "";
}

/** Combatants of the battle; without a combat (deleted), the tokens marked by the module. */
function entriesOf(scene, combat) {
  const info = combatInfo(combat);
  if ( info ) return { info, list: info.combatants };
  const tokens = scene?.tokens?.contents ?? Array.from(scene?.tokens ?? []);
  const list = tokens.filter(t => t.getFlag?.(MODULE_ID, "side") ?? t.flags?.[MODULE_ID]?.side).map(t => ({
    id: t.id, name: t.name, img: portraitOf(t.actor, t), tokenId: t.id, actor: t.actor, token: t,
    faction: factionOfToken(t), defeated: statsOf(t.actor, t).ko, hidden: Boolean(t.hidden), total: 1, left: 0
  }));
  return { info: null, list };
}

function memberOf(c) {
  const st = statsOf(c.actor, c.token);
  const sys = c.actor?.system;
  const isChar = isFU() && c.actor?.type === "character";
  const exp = isChar ? Number(sys?.resources?.exp?.value) : NaN;
  const level = Number(sys?.level?.value);
  return {
    name: c.name,
    img: c.img,
    card: c.token?.texture?.src ?? c.img,
    uuid: c.actor?.uuid ?? null,
    isChar,
    hp: st.hp, mp: st.mp, ip: st.ip, ko: st.ko, crisis: st.crisis,
    exp: Number.isFinite(exp) ? exp : null,
    level: Number.isFinite(level) && level > 0 ? level : null
  };
}

/**
 * Everything the screen shows, as plain data (sent to every client).
 * @param {object} raw     ending options (normalizeEnding)
 * @param {object} where   { scene } (default: the running battle, or the battle scene being viewed)
 * @returns {object|null}  null when there is no battle scene
 */
export function buildEnding(raw = {}, where = {}) {
  const o = normalizeEnding(raw);
  const state = getBattle();
  const scene = where.scene ?? (state.active ? game.scenes.get(state.sceneId) : null) ?? (isBattleScene(canvas?.scene) ? canvas.scene : null);
  if ( !scene ) return null;
  const flags = battleFlags(scene) ?? {};
  const combat = (state.active && state.sceneId === scene.id ? game.combats.get(state.combatId) : null) ?? combatOfScene(scene);
  const { info, list } = entriesOf(scene, combat);
  const round = info?.started ? info.round : 0;
  const party = list.filter(c => c.faction === FRIENDLY && !c.hidden).map(memberOf);
  const foes = list.filter(c => c.faction !== FRIENDLY && !c.hidden).map(c => ({
    name: c.name, img: c.img, card: c.token?.texture?.src ?? c.img, defeated: Boolean(c.defeated)
  }));
  let kind = o.kind;
  if ( kind === "auto" ) {
    if ( foes.length && foes.every(f => f.defeated) ) kind = "vitoria";
    else if ( party.length && party.every(m => m.ko) ) kind = "derrota";
    else kind = "faixa";
  }
  const blitz = kind === "vitoria" && o.blitz;
  const xp = blitz ? blitzXP(round) : o.xp === "" ? null : Number(o.xp);
  const zenit = o.zenit === "" ? null : Number(o.zenit);
  const items = o.items.split(/[;\n,]/).map(s => s.trim()).filter(Boolean).slice(0, 8);
  const look = o.look === "batalha" ? (flags.layout === "mesa" ? "cartas" : "janelas") : o.look;
  const mana = climateOf(scene, flags).mana[0] ?? flags.mana;
  const back = BACKS[flags.biome] ?? BACKS.planicie;
  const biome = BIOMES[flags.biome]?.label ?? "";
  return {
    id: uid("e"),
    kind,
    look,
    title: TITLES[kind] ?? TITLES.faixa,
    sub: o.note || defaultSub(kind, foes),
    meta: [round ? `Rodada ${round}` : "", biome].filter(Boolean).join(" · "),
    accent: ELEMENTS[mana]?.color ?? back[1],
    back,
    party,
    foes,
    xp,
    zenit,
    items,
    blitz,
    fanfare: o.fanfare,
    wait: o.wait,
    cardImages: flags.layout === "mesa"
  };
}

/** Add the EXP and the zenit of the screen to the characters' sheets (GM). Returns how many changed. */
export async function applyRewards(p) {
  const xp = Number(p?.xp) || 0, zenit = Number(p?.zenit) || 0;
  /* only what the screen shows: the victory and escape screens list the spoils */
  if ( (!xp && !zenit) || !["vitoria", "fuga"].includes(p.kind) ) return 0;
  let changed = 0;
  for ( const m of p.party ) {
    if ( !m.isChar || !m.uuid ) continue;
    const actor = await fromUuid(m.uuid);
    const r = actor?.system?.resources;
    if ( !r ) continue;
    const update = {};
    if ( xp ) update["system.resources.exp.value"] = (Number(r.exp?.value) || 0) + xp;
    if ( zenit ) update["system.resources.zenit.value"] = (Number(r.zenit?.value) || 0) + zenit;
    await actor.update(update);
    changed++;
  }
  return changed;
}

/* ---------------------------------------------------------------------------------------------- */
/* Markup                                                                                           */
/* ---------------------------------------------------------------------------------------------- */

const pct = (v, m) => (m > 0 ? Math.max(0, Math.min(100, (v / m) * 100)) : 0);

function bar(cls, label, r) {
  if ( !r ) return "";
  return `<div class="bfu-e-bar ${cls}"><span>${label}</span><i style="--to:${pct(r.value, r.max).toFixed(1)}%"></i>`
    + `<em>${r.value}<small>/${r.max}</small></em></div>`;
}

/** EXP of a character: the bar fills from the EXP before to the EXP after this battle (10 = one level). */
function expBar(m, p) {
  const gain = p.kind === "derrota" ? 0 : Number(p.xp) || 0;
  if ( m.exp === null ) return gain ? `<div class="bfu-e-gain">EXP <b data-count="${gain}" data-plus="1">+0</b></div>` : "";
  const after = m.exp + gain;
  const ready = after >= 10;
  return `<div class="bfu-e-bar exp${ready ? " ready" : ""}"><span>EXP</span>`
    + `<i style="--from:${pct(m.exp, 10).toFixed(1)}%;--to:${pct(after, 10).toFixed(1)}%"></i>`
    + `<em>${gain ? `<b data-count="${gain}" data-plus="1">+0</b> ` : ""}${after}<small>/10</small></em></div>`
    + (ready ? `<div class="bfu-e-lv" title="Com 10 EXP ou mais, o personagem sobe 1 nível no fim da sessão.">Nível pronto!</div>` : "");
}

function chips(m) {
  const chip = (cls, icon, r) => (r ? `<span class="${cls}"><i class="fa-solid ${icon}"></i>${r.value}<small>/${r.max}</small></span>` : "");
  return `<div class="bfu-e-chips">${chip("hp", "fa-heart", m.hp)}${chip("mp", "fa-brain", m.mp)}</div>`;
}

function foesHTML(p) {
  if ( !p.foes.length ) return "";
  const shown = p.foes.slice(0, 12);
  const down = p.foes.filter(f => f.defeated).length;
  const head = p.kind === "vitoria" ? `Inimigos derrotados <b>${down}/${p.foes.length}</b>`
    : p.kind === "fuga" ? "Ficaram para trás" : "Inimigos";
  const list = shown.map((f, i) => `<span class="bfu-e-foe${f.defeated ? " down" : ""}" style="--i:${i}" title="${escapeHTML(f.name)}">`
    + `<img src="${escapeHTML(f.img)}" alt=""></span>`).join("");
  const more = p.foes.length > shown.length ? `<em>+${p.foes.length - shown.length}</em>` : "";
  return `<div class="bfu-e-win bfu-e-foes"><h5>${head}</h5><div class="bfu-e-foelist">${list}${more}</div></div>`;
}

function lootHTML(p) {
  if ( p.kind === "derrota" ) return "";
  const rows = [];
  if ( p.xp !== null && p.xp !== undefined ) rows.push(`<div class="bfu-e-loot-row exp"><span>EXP</span><b data-count="${p.xp}">0</b></div>`);
  if ( p.zenit ) rows.push(`<div class="bfu-e-loot-row zenit"><span>Zenit</span><b data-count="${p.zenit}">0</b></div>`);
  const items = p.items.map((t, i) => `<li style="--i:${i}"><i class="fa-solid fa-gem"></i>${escapeHTML(t)}</li>`).join("");
  if ( !rows.length && !items ) return "";
  const note = p.blitz ? `<small class="bfu-e-note">EXP pela regra Blitz (Livro Básico p. 230): 5 menos as rodadas já transcorridas.</small>` : "";
  return `<div class="bfu-e-win bfu-e-loot"><h5>Espólios</h5>${rows.join("")}${items ? `<ul>${items}</ul>` : ""}${note}</div>`;
}

const bottomHTML = p => {
  const inner = foesHTML(p) + lootHTML(p);
  return inner ? `<section class="bfu-e-bottom">${inner}</section>` : "";
};

/** Side-view look: one JRPG window per member. */
function windowsHTML(p) {
  const members = p.party.map((m, i) => `
    <div class="bfu-e-win bfu-e-member${m.ko ? " ko" : ""}${m.crisis ? " crisis" : ""}" style="--i:${i}">
      <div class="bfu-e-portrait"><img src="${escapeHTML(m.img)}" alt=""></div>
      <div class="bfu-e-mbody">
        <div class="bfu-e-mname"><b>${escapeHTML(m.name)}</b>${m.level ? `<span>Nv ${m.level}</span>` : ""}</div>
        ${bar("hp", "PV", m.hp)}${bar("mp", "PM", m.mp)}${expBar(m, p)}
        ${m.ko ? `<div class="bfu-e-tag">Nocaute</div>` : ""}
      </div>
    </div>`).join("");
  return `<section class="bfu-e-party">${members}</section>${bottomHTML(p)}`;
}

/** Table look: the party's cards, dealt face down and flipped. */
function cardsHTML(p) {
  const n = p.party.length;
  const cards = p.party.map((m, i) => {
    const rot = n > 1 ? (i - (n - 1) / 2) * Math.min(7, 28 / n) : 0;
    const lift = n > 1 ? Math.abs(i - (n - 1) / 2) * Math.min(14, 56 / n) : 0;
    const face = p.cardImages
      ? `<img class="bfu-e-cardimg" src="${escapeHTML(m.card)}" alt="">`
      : `<div class="bfu-e-cardframe"><img src="${escapeHTML(m.img)}" alt=""><b>${escapeHTML(m.name)}</b></div>`;
    return `<div class="bfu-e-card${m.ko ? " ko" : ""}" style="--i:${i};--r:${rot.toFixed(1)}deg;--y:${lift.toFixed(0)}px">
      <div class="bfu-e-flip"><div class="bfu-e-face">${face}</div><div class="bfu-e-back"></div></div>
      <div class="bfu-e-cstats"><b class="bfu-e-cname"><em>${escapeHTML(m.name)}</em>${m.level ? `<span>Nv ${m.level}</span>` : ""}</b>${chips(m)}${expBar(m, p)}
        ${m.ko ? `<div class="bfu-e-tag">Nocaute</div>` : ""}</div>
    </div>`;
  }).join("");
  return `<section class="bfu-e-hand" style="--n:${Math.max(1, n)}">${cards}</section>${bottomHTML(p)}`;
}

function markup(p, { host, preview }) {
  if ( p.kind === "faixa" ) {
    return `<div class="bfu-e-veil"></div><div class="bfu-e-band"><b>${escapeHTML(p.title)}</b>`
      + `${p.sub || p.meta ? `<small>${escapeHTML(p.sub || p.meta)}</small>` : ""}</div>`;
  }
  const head = `<header class="bfu-e-head"><b class="bfu-e-title">${escapeHTML(p.title)}</b>`
    + `${p.sub ? `<small>${escapeHTML(p.sub)}</small>` : ""}${p.meta ? `<em>${escapeHTML(p.meta)}</em>` : ""}</header>`;
  const body = p.look === "cartas" ? cardsHTML(p) : windowsHTML(p);
  const foot = host
    ? `<button type="button" class="bfu-e-continue" data-e="continue">${preview ? "Fechar a prévia" : "Continuar"} <i class="fa-solid fa-caret-right"></i></button>`
    : `${p.wait ? `<span class="bfu-e-wait">Aguardando o mestre…</span>` : ""}`
      + `<button type="button" class="bfu-e-close" data-e="close" title="Fechar só na sua tela"><i class="fa-solid fa-xmark"></i></button>`;
  return `<div class="bfu-e-veil"></div><div class="bfu-e-rays"></div><div class="bfu-e-fx"></div>`
    + `<div class="bfu-e-stage">${head}<div class="bfu-e-body">${body}</div></div><footer class="bfu-e-foot">${foot}</footer>`;
}

/** Glitter (victory), ash (defeat) or wind lines (escape). */
function particles(root, kind) {
  const box = root.querySelector(".bfu-e-fx");
  if ( !box ) return;
  const n = kind === "fuga" ? 22 : 34;
  for ( let i = 0; i < n; i++ ) {
    const s = document.createElement("i");
    s.className = `bfu-e-p ${kind}`;
    s.style.left = `${Math.random() * 100}%`;
    s.style.top = `${Math.random() * 100}%`;
    s.style.setProperty("--d", `${(Math.random() * 4).toFixed(2)}s`);
    s.style.setProperty("--t", `${(2.5 + Math.random() * 3).toFixed(2)}s`);
    s.style.setProperty("--s", (0.5 + Math.random()).toFixed(2));
    box.append(s);
  }
}

const reducedMotion = () => Boolean(globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);

/** Numbers that count up (EXP, zenit). */
function countUp(root, instant) {
  for ( const el of root.querySelectorAll("[data-count]") ) {
    const target = Number(el.dataset.count) || 0;
    const plus = el.dataset.plus ? "+" : "";
    const text = v => `${plus}${Math.round(v).toLocaleString("pt-BR")}`;
    if ( instant || !target ) {
      el.textContent = text(target);
      continue;
    }
    const start = performance.now() + 1500;
    const dur = 900;
    const step = now => {
      if ( !el.isConnected ) return;
      const k = Math.max(0, Math.min(1, (now - start) / dur));
      el.textContent = text(target * (1 - ((1 - k) ** 3)));
      if ( k < 1 ) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    /* background tabs get no animation frames: land on the number anyway */
    setTimeout(() => {
      if ( el.isConnected ) el.textContent = text(target);
    }, 2600);
  }
}

/* ---------------------------------------------------------------------------------------------- */
/* Sound: a short synthesized fanfare (no audio files)                                              */
/* ---------------------------------------------------------------------------------------------- */

let audioCtx = null;
function interfaceVolume() {
  try {
    const v = Number(game.settings.get("core", "globalInterfaceVolume"));
    return Number.isFinite(v) ? v : 0.5;
  } catch ( err ) {
    return 0.5;
  }
}

const hz = midi => 440 * (2 ** ((midi - 69) / 12));

function tone(ctx, out, { f, t, d, type = "square", g = 0.15, a = 0.012, r = 0.12 }) {
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(f, t);
  amp.gain.setValueAtTime(0.0001, t);
  amp.gain.exponentialRampToValueAtTime(g, t + a);
  amp.gain.setValueAtTime(g, t + Math.max(a, d - r));
  amp.gain.exponentialRampToValueAtTime(0.0001, t + d);
  osc.connect(amp).connect(out);
  osc.start(t);
  osc.stop(t + d + 0.05);
}

function noise(ctx, out, t, d, from, to, g = 0.25) {
  const len = Math.ceil(ctx.sampleRate * d);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for ( let i = 0; i < len; i++ ) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.setValueAtTime(from, t);
  bp.frequency.exponentialRampToValueAtTime(to, t + d);
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0.0001, t);
  amp.gain.exponentialRampToValueAtTime(g, t + d * 0.3);
  amp.gain.exponentialRampToValueAtTime(0.0001, t + d);
  src.connect(bp).connect(amp).connect(out);
  src.start(t);
  src.stop(t + d);
}

export function fanfare(kind) {
  const vol = interfaceVolume() * 0.5;
  if ( vol < 0.01 ) return;
  try {
    const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if ( !AC ) return;
    audioCtx ??= new AC();
    if ( audioCtx.state === "suspended" ) audioCtx.resume().catch(() => null);
    const ctx = audioCtx;
    const out = ctx.createGain();
    out.gain.value = vol;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 3400;
    out.connect(lp).connect(ctx.destination);
    const t0 = ctx.currentTime + 0.06;
    if ( kind === "vitoria" ) {
      /* a quick run up the scale, a second run, then a held major chord with a shimmer on top */
      const run = [[72, 0, 0.1], [74, 0.1, 0.1], [76, 0.2, 0.1], [79, 0.3, 0.24], [77, 0.58, 0.1], [79, 0.68, 0.1], [81, 0.78, 0.1], [84, 0.9, 1.25]];
      for ( const [n, s, d] of run ) {
        tone(ctx, out, { f: hz(n), t: t0 + s, d, type: "square", g: 0.11 });
        tone(ctx, out, { f: hz(n - 12), t: t0 + s, d, type: "triangle", g: 0.12 });
      }
      for ( const n of [60, 64, 67] ) tone(ctx, out, { f: hz(n), t: t0 + 0.9, d: 1.35, type: "triangle", g: 0.08, r: 0.7 });
      for ( let i = 0; i < 6; i++ ) tone(ctx, out, { f: hz(96 + [0, 4, 7, 12, 7, 4][i]), t: t0 + 1.05 + i * 0.07, d: 0.18, type: "sine", g: 0.04 });
    }
    else if ( kind === "derrota" ) {
      for ( const [n, s, d] of [[64, 0, 0.55], [60, 0.55, 0.55], [57, 1.1, 1.6]] ) tone(ctx, out, { f: hz(n), t: t0 + s, d, type: "triangle", g: 0.16, r: 0.4 });
      tone(ctx, out, { f: hz(33), t: t0, d: 2.7, type: "sine", g: 0.18, r: 1.2 });
    }
    else if ( kind === "fuga" ) {
      noise(ctx, out, t0, 0.9, 400, 3200, 0.3);
      for ( const [n, s] of [[67, 0.35], [72, 0.45], [79, 0.55]] ) tone(ctx, out, { f: hz(n), t: t0 + s, d: 0.16, type: "square", g: 0.08 });
    }
    else {
      tone(ctx, out, { f: hz(79), t: t0, d: 0.5, type: "triangle", g: 0.12, r: 0.3 });
      tone(ctx, out, { f: hz(84), t: t0 + 0.16, d: 0.9, type: "triangle", g: 0.12, r: 0.6 });
    }
  } catch ( err ) {
    console.warn(`${MODULE_ID} | fanfarra`, err);
  }
}

/* ---------------------------------------------------------------------------------------------- */
/* Show / close                                                                                     */
/* ---------------------------------------------------------------------------------------------- */

let current = null;

/** Close the screen (all screens when id is null, else only that one). */
export function closeEnding(id = null, instant = false) {
  if ( !current || (id && current.id !== id) ) return;
  const { root, resolve, timers } = current;
  current = null;
  timers.forEach(clearTimeout);
  if ( instant || reducedMotion() ) {
    root.remove();
    return resolve();
  }
  root.classList.add("closing");
  root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 450, easing: "ease-in", fill: "forwards" })
    .finished.catch(() => null).finally(() => {
      root.remove();
      resolve();
    });
}

/**
 * Draw the screen on this client.
 * @param {object} p       payload from buildEnding
 * @param {object} opts    host: the GM who ended the battle (has "Continuar"); preview: only on this screen
 * @returns {Promise<void>} resolves when the screen is gone
 */
export function showEnding(p, { host = false, preview = false } = {}) {
  if ( !p || p.kind === "nenhuma" ) return Promise.resolve();
  if ( !host && !canSeeHud() ) return Promise.resolve();
  closeEnding(null, true);
  const reduced = reducedMotion();
  const root = document.createElement("div");
  root.id = "bfu-ending";
  root.className = `bfu-ending kind-${p.kind} look-${p.look}${reduced ? " reduced" : ""}${host ? " is-host" : ""}`;
  root.style.setProperty("--e-accent", p.accent ?? "#f2c45a");
  root.style.setProperty("--e-back1", p.back?.[0] ?? "#2f5a2c");
  root.style.setProperty("--e-back2", p.back?.[1] ?? "#d9c27a");
  root.innerHTML = markup(p, { host, preview });
  document.body.append(root);
  if ( !reduced && p.kind !== "faixa" ) particles(root, p.kind);
  countUp(root, reduced);
  if ( p.fanfare ) fanfare(p.kind);
  return new Promise(resolve => {
    const timers = [];
    current = { id: p.id, root, resolve, timers };
    root.addEventListener("click", ev => {
      const b = ev.target.closest("[data-e]");
      if ( b ) closeEnding(p.id);
    });
    /* the band and the "do not wait" screens close by themselves; players also have a last-resort timer */
    if ( p.kind === "faixa" ) timers.push(setTimeout(() => closeEnding(p.id), 2700));
    else if ( !p.wait ) timers.push(setTimeout(() => closeEnding(p.id), host ? 12000 : 12500));
    else if ( !host ) timers.push(setTimeout(() => closeEnding(p.id), 10 * 60 * 1000));
  });
}

/** GM: show the screen on every client and wait until it is closed ("Continuar", band, or timer). */
export async function playEndingForAll(p) {
  if ( !p || p.kind === "nenhuma" ) return;
  game.socket?.emit(SOCKET, { scope: "ending", action: "show", from: game.user.id, payload: p });
  await showEnding(p, { host: true });
  game.socket?.emit(SOCKET, { scope: "ending", action: "close", from: game.user.id, id: p.id });
}

/** Socket messages (only a GM's are obeyed). */
export function receiveEnding(msg) {
  if ( !game.users?.get(msg?.from)?.isGM ) return;
  if ( msg.action === "show" && msg.payload ) showEnding(msg.payload, { host: false });
  else if ( msg.action === "close" ) closeEnding(msg.id ?? null);
}

/** GM: the screen only on this client, to try the options. */
export function previewEnding(raw) {
  const p = buildEnding(raw);
  if ( !p ) return null;
  showEnding({ ...p, fanfare: normalizeEnding(raw).fanfare }, { host: true, preview: true });
  return p;
}
