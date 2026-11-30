/**
 * Batalhas FU: the GM panel (ApplicationV2 without templates, shell built once).
 *
 *   Nova batalha   layout, biome, time of day / table, mana, variation, token size, party, foes, options
 *   Batalha atual  replay the opening, manual banners, reinforcements, end the battle
 *   Fundos         custom background image per layout and biome (or the generated one)
 *   Efeitos        try every animation on the selected/targeted tokens, see which modules are active
 */
import {
  ARRANGEMENTS, BIOMES, CARD_DESIGNS, CARD_MODES, CARD_STYLES, COUNTER_POS, ELEMENTS, INTROS, LAYOUTS, MANA_ELEMENTS, MATS, MODULE_ID,
  MODULE_TITLE, TABLES, TIMES, escapeHTML, isGM
} from "./constants.mjs";
import {
  battleFlags, customBackground, getBattle, isBattleScene, loadLastSetup, normalizeSetup, saveLastSetup, setCustomBackground, setting
} from "./store.mjs";
import { backgroundSVG } from "./backgrounds.mjs";
import { tableCardSize, tableSlots } from "./layout.mjs";
import { addToBattle, battleScene, endBattle, replayIntro, setCardDisplay, startBattle } from "./battle.mjs";
import { cardPreview } from "./cards.mjs";
import { WEATHER, biomeLayer } from "./climate.mjs";
import { ClimateApp } from "./climate-app.mjs";
import { backends, playEvent } from "./fx.mjs";
import { browse } from "./files.mjs";
import { HUD } from "./hud.mjs";
import { SOCKET } from "./constants.mjs";
import { guard, reportError } from "./errors.mjs";
import {
  addTags, allTags, favorites, foldText, libraryFolder, loadLibrary, removeTag, splitTags, tagsOf, toggleFavorite
} from "./library.mjs";
import { describe, getLog, logEvent, onLog } from "./log.mjs";
import { damageHookActive } from "./fu-bridge.mjs";
import { TurnControlApp } from "./turn-app.mjs";
import { ENDINGS, ENDING_LOOKS } from "./constants.mjs";
import { blitzXP, loadEndingOptions, normalizeEnding, previewEnding, saveEndingOptions } from "./ending.mjs";
import { combatInfo } from "./fu-data.mjs";

const { ApplicationV2 } = foundry.applications.api;
const APP_ID = `${MODULE_ID}-painel`;
const DEFAULT_IMG = "icons/svg/mystery-man.svg";

function thumb(setup, w = 300) {
  const size = tableCardSize(4, 3, setup.arrangement);
  const slots = setup.layout === "mesa" ? { party: tableSlots(4, "party", size, setup.arrangement), foes: tableSlots(3, "foes", size, setup.arrangement) } : null;
  const svg = backgroundSVG({ ...setup, slots }, w / 2400);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function dragData(event) {
  try {
    const TE = foundry.applications?.ux?.TextEditor?.implementation;
    if ( TE?.getDragEventData ) return TE.getDragEventData(event);
  } catch ( err ) { /* fall back */ }
  try {
    return JSON.parse(event.dataTransfer?.getData("text/plain") || "null");
  } catch ( err ) {
    return null;
  }
}

export class BattlePanel extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: APP_ID,
    classes: ["batalhas-fu", "bfu-app"],
    window: { title: MODULE_TITLE, icon: "fa-solid fa-swords", resizable: true },
    position: { width: 1000, height: 760 }
  };

  static get instance() {
    return foundry.applications.instances.get(APP_ID) ?? null;
  }

  static open(tab = null) {
    if ( !isGM() ) {
      ui.notifications.warn(`${MODULE_TITLE}: só o mestre usa o painel de batalhas.`);
      return null;
    }
    let app = BattlePanel.instance;
    if ( !app ) {
      const width = Math.min(1040, window.innerWidth - 60), height = Math.min(800, window.innerHeight - 40);
      app = new BattlePanel({ position: { width, height, left: (window.innerWidth - width) / 2, top: Math.max(10, (window.innerHeight - height) / 2) } });
      app.pendingTab = tab;
      app.render({ force: true });
    }
    else {
      app.bringToFront?.();
      if ( tab ) app.setTab(tab);
    }
    return app;
  }

  static refresh() {
    const app = BattlePanel.instance;
    if ( app?.root ) app.renderAll();
  }

  constructor(options = {}) {
    super(options);
    this.draft = loadLastSetup();
    this.endOpts = loadEndingOptions(); /* ending screen options (Batalha atual) */
    this.party = null; /* [{ key, ref, name, img, on }] built on first render */
    this.foes = []; /* [{ key, ref, name, img, qty }] */
    this.tab = "nova";
    this.bgLayout = "campo";
    this.busy = false;
  }

  async _renderHTML() {
    this.root ??= this.buildShell();
    return this.root;
  }

  _replaceHTML(result, content) {
    if ( result.parentElement !== content ) content.replaceChildren(result);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    if ( this.bound ) return;
    this.bound = true;
    try {
      this.root.addEventListener("click", guard(ev => this.onClick(ev), "painel"));
      this.root.addEventListener("change", guard(ev => this.onChange(ev), "painel"));
      this.root.addEventListener("input", ev => {
        if ( ev.target.matches("input[type=range]") ) this.onChange(ev);
        else if ( ev.target.dataset?.end ) this.onEndOption(ev.target, false);
      });
      const drop = this.root.querySelector(".bfu-foes");
      drop.addEventListener("dragover", ev => ev.preventDefault());
      drop.addEventListener("drop", guard(ev => this.onDropFoe(ev), "soltar ator"));
      this.buildParty();
      this.setTab(this.pendingTab ?? (getBattle().active ? "atual" : "nova"));
      this.renderAll();
    } catch ( err ) {
      reportError(err, "abrir o painel");
    }
  }

  buildShell() {
    const root = document.createElement("div");
    root.className = "bfu-root";
    root.innerHTML = `
      <nav class="bfu-tabs">
        <button type="button" data-tab="nova"><i class="fa-solid fa-swords"></i> Nova batalha</button>
        <button type="button" data-tab="atual"><i class="fa-solid fa-flag"></i> Batalha atual</button>
        <button type="button" data-tab="fundos"><i class="fa-solid fa-image"></i> Fundos</button>
        <button type="button" data-tab="efeitos"><i class="fa-solid fa-wand-sparkles"></i> Efeitos</button>
      </nav>
      <section class="bfu-pane" data-pane="nova"></section>
      <section class="bfu-pane" data-pane="atual" hidden></section>
      <section class="bfu-pane" data-pane="fundos" hidden></section>
      <section class="bfu-pane" data-pane="efeitos" hidden></section>
      <footer class="bfu-status"></footer>`;
    root.querySelector('[data-pane="nova"]').innerHTML = `
      <div class="bfu-cols">
        <div class="bfu-col">
          <h3>Layout</h3><div class="bfu-layouts"></div>
          <h3>Bioma</h3><div class="bfu-biomes"></div>
          <div class="bfu-opts"></div>
        </div>
        <div class="bfu-col">
          <div class="bfu-preview"><img alt=""></div>
          <div class="bfu-two">
            <div><h3>Grupo</h3><div class="bfu-party"></div></div>
            <div><h3>Inimigos</h3><div class="bfu-foes"></div>
              <div class="bfu-btnrow">
                <button type="button" data-act="foesSelected" title="Tokens selecionados na cena atual"><i class="fa-solid fa-object-group"></i> Seleção</button>
                <button type="button" data-act="foesHostile" title="Todos os tokens hostis da cena atual"><i class="fa-solid fa-skull"></i> Hostis da cena</button>
                <button type="button" data-act="foesCombat" title="Os inimigos do combate da cena atual"><i class="fa-solid fa-swords"></i> Do combate</button>
              </div>
              <p class="bfu-hint">Arraste atores (NPCs) da barra lateral para cá. Tokens trazidos da cena mantêm os PV atuais.</p>
            </div>
          </div>
          <div class="bfu-checks"></div>
          <button type="button" class="bfu-primary bfu-start" data-act="start"><i class="fa-solid fa-play"></i> Começar batalha</button>
        </div>
      </div>`;
    return root;
  }

  setTab(tab) {
    this.tab = tab;
    for ( const b of this.root.querySelectorAll(".bfu-tabs [data-tab]") ) b.classList.toggle("active", b.dataset.tab === tab);
    for ( const p of this.root.querySelectorAll(".bfu-pane") ) p.hidden = p.dataset.pane !== tab;
    this.renderAll();
  }

  status(text) {
    const el = this.root?.querySelector(".bfu-status");
    if ( el ) el.innerHTML = text ? `<i class="fa-solid fa-spinner fa-spin"></i> ${escapeHTML(text)}` : "";
  }

  renderAll() {
    if ( this.tab === "nova" ) this.renderNew();
    if ( this.tab === "atual" ) this.renderCurrent();
    if ( this.tab === "fundos" ) this.renderBackgrounds();
    if ( this.tab === "efeitos" ) this.renderEffects();
  }

  /* ------------------------------------------------------------------------------------------ */
  /* Nova batalha                                                                                 */
  /* ------------------------------------------------------------------------------------------ */

  buildParty() {
    const actors = game.actors?.contents ?? Array.from(game.actors ?? []);
    const chars = actors.filter(a => a.type === "character");
    this.party = chars.map(a => ({ key: `a.${a.id}`, ref: { kind: "actor", id: a.id }, name: a.name, img: a.img || DEFAULT_IMG, on: Boolean(a.hasPlayerOwner) }));
    if ( this.party.length && !this.party.some(p => p.on) ) this.party.forEach(p => (p.on = true));
  }

  renderNew() {
    const d = this.draft;
    const pane = this.root.querySelector('[data-pane="nova"]');
    pane.querySelector(".bfu-layouts").innerHTML = Object.entries(LAYOUTS).map(([k, v]) => `<button type="button" class="bfu-layout${d.layout === k ? " active" : ""}" data-layout="${k}"><b>${v.label}</b><small>${v.hint}</small></button>`).join("");
    pane.querySelector(".bfu-biomes").innerHTML = Object.entries(BIOMES).map(([k, v]) => `<button type="button" class="bfu-biome${d.biome === k ? " active" : ""}" data-biome="${k}"><i class="${v.icon}"></i><span>${v.label}</span>${customBackground(d.layout, k) ? `<em title="Fundo próprio">★</em>` : ""}</button>`).join("");
    const manaOpts = [["", "Nenhuma"], ...MANA_ELEMENTS.map(k => [k, ELEMENTS[k].label])].map(([k, l]) => `<option value="${k}"${d.mana === k ? " selected" : ""}>${l}</option>`).join("");
    const opts = (table, cur) => Object.entries(table).map(([k, l]) => `<option value="${k}"${cur === k ? " selected" : ""}>${escapeHTML(l)}</option>`).join("");
    const tableItem = this.libItems?.find(x => x.src === d.tableLib);
    const tableLib = d.layout === "mesa" && d.table === "biblioteca"
      ? `<div class="bfu-libsel">${d.tableLib ? `<img src="${escapeHTML(tableItem?.thumb ?? d.tableLib)}" alt="">` : `<span class="bfu-libsel-empty"><i class="fa-solid fa-table"></i></span>`}
          <div><b>${d.tableLib ? escapeHTML(tableItem?.name ?? decodeURIComponent(d.tableLib.split("/").pop())) : "Escolha a imagem da mesa"}</b>
          <span class="bfu-inline"><button type="button" data-act="openTableLib"><i class="fa-solid fa-images"></i> Da biblioteca…</button>
          <button type="button" data-act="pickTableFile" title="Qualquer imagem do servidor"><i class="fa-solid fa-folder-open"></i></button></span></div></div>
        ${d.tableLib ? `<label>Recorte da mesa <span class="bfu-inline"><input type="range" name="tableFocus" min="0" max="1" step="0.01" value="${d.tableFocus}"><output>${Math.round(d.tableFocus * 100)}%</output></span></label>` : ""}
        <p class="bfu-hint">A imagem fica por baixo; o pano, as marcações das cartas e os objetos são pintados por cima.</p>`
      : "";
    const variant = d.layout === "mesa"
      ? `<label>Mesa <select name="table">${opts(TABLES, d.table)}</select></label>
        ${tableLib}
        <label>Pano <select name="mat">${opts(MATS, d.mat)}</select></label>
        <label>Disposição <select name="arrangement">${opts(ARRANGEMENTS, d.arrangement)}</select></label>
        <label class="bfu-check"><input type="checkbox" name="props"${d.props ? " checked" : ""}> Objetos sobre a mesa (caixa de mana, baralho, dados, velas)</label>`
      : `<label>Hora <select name="time">${opts(TIMES, d.time)}</select></label>`;
    const weatherOpts = [["", `Do bioma (${WEATHER[biomeLayer(d.biome)]?.label ?? "—"})`], ["nenhum", "Nenhum"], ...Object.entries(WEATHER).map(([k, w]) => [k, w.label])]
      .map(([k, l]) => `<option value="${k}"${d.weather === k ? " selected" : ""}>${escapeHTML(l)}</option>`).join("");
    const info = d.cardInfo;
    const cards = d.layout === "mesa" ? `
      <fieldset class="bfu-cardopts"><legend><i class="fa-solid fa-id-card"></i> Cartas</legend>
        <label>Na mesa <select name="cardMode">${opts(CARD_MODES, d.cardMode)}</select></label>
        ${d.cardMode === "gerada" ? `<div class="bfu-cardlook"><div class="bfu-cardlook-fields">
          <label>Estilo <select name="cardStyle">${opts(CARD_STYLES, d.cardStyle)}</select></label>
          <label>Desenho <select name="cardDesign">${opts(CARD_DESIGNS, d.cardDesign)}</select></label></div>
          <img class="bfu-cardprev" alt="Prévia da carta"></div>` : `<p class="bfu-hint">O token fica inteiro, do jeito que está (ótimo para tokens que já são cartas). Por cima vão só o nome e os contadores.</p>`}
        <label>Contadores <select name="counters">${opts(COUNTER_POS, d.counters)}</select></label>
        <div class="bfu-checkrow">
          <label class="bfu-check"><input type="checkbox" name="cardInfo.name"${info.name ? " checked" : ""}> Nome</label>
          <label class="bfu-check"><input type="checkbox" name="cardInfo.hp"${info.hp ? " checked" : ""}> PV</label>
          <label class="bfu-check"><input type="checkbox" name="cardInfo.mp"${info.mp ? " checked" : ""}> PM</label>
          <label class="bfu-check"><input type="checkbox" name="cardInfo.ip"${info.ip ? " checked" : ""}> PI</label>
          <label class="bfu-check"><input type="checkbox" name="cardInfo.status"${info.status ? " checked" : ""}> Condições</label>
        </div>
        ${d.cardMode === "gerada" && d.counters === "cantos" ? `<p class="bfu-hint">Na carta gerada o nome já vem desenhado; nos cantos ficam PV, PM e PI.</p>` : ""}
      </fieldset>` : "";
    const lib = d.bgMode === "biblioteca";
    const custom = customBackground(d.layout, d.biome);
    const libItem = this.libItems?.find(x => x.src === d.bgLib);
    const libBlock = lib
      ? `<div class="bfu-libsel">${d.bgLib ? `<img src="${escapeHTML(libItem?.thumb ?? d.bgLib)}" alt="">` : `<span class="bfu-libsel-empty"><i class="fa-solid fa-images"></i></span>`}
          <div><b>${d.bgLib ? escapeHTML(libItem?.name ?? decodeURIComponent(d.bgLib.split("/").pop())) : "Nenhuma imagem escolhida"}</b>
          <button type="button" data-act="openLib"><i class="fa-solid fa-images"></i> Escolher na biblioteca…</button></div></div>`
      : "";
    const focus = (lib && d.bgLib) || (!lib && custom)
      ? `<label>Altura do recorte <span class="bfu-inline"><input type="range" name="bgFocus" min="0" max="1" step="0.01" value="${d.bgFocus}"><output>${Math.round(d.bgFocus * 100)}%</output></span></label>`
      : "";
    pane.querySelector(".bfu-opts").innerHTML = `
      <div class="bfu-bgmode"><span>Fundo</span><div class="bfu-seg">
        <button type="button" data-bgmode="gerado" class="${lib ? "" : "active"}">${custom ? "Do bioma ★" : "Gerado"}</button>
        <button type="button" data-bgmode="biblioteca" class="${lib ? "active" : ""}">Biblioteca</button></div></div>
      ${libBlock}${focus}${variant}
      <label>Mana no ar <select name="mana">${manaOpts}</select></label>
      <label>Clima <select name="weather">${weatherOpts}</select></label>
      <label>Variação <span class="bfu-inline"><input type="number" name="seed" min="1" max="99999" value="${d.seed}"><button type="button" data-act="dice" title="Sortear"><i class="fa-solid fa-dice"></i></button></span></label>
      ${d.layout === "campo" ? `<label>Tamanho dos tokens <span class="bfu-inline"><input type="range" name="tokenScale" min="0.8" max="2.6" step="0.1" value="${d.tokenScale}"><output>${d.tokenScale.toFixed(1)}×</output></span></label>
      <label class="bfu-check"><input type="checkbox" name="mirrorParty"${d.mirrorParty ? " checked" : ""}> Espelhar o grupo</label>
      <label class="bfu-check"><input type="checkbox" name="mirrorFoes"${d.mirrorFoes ? " checked" : ""}> Espelhar os inimigos</label>` : ""}
      ${custom && !lib ? `<p class="bfu-hint">★ Este bioma usa um fundo próprio (aba Fundos).</p>` : ""}${cards}`;
    this.renderPreview();
    this.renderCardPreview();
    pane.querySelector(".bfu-party").innerHTML = (this.party ?? []).map(p => `<label class="bfu-who${p.on ? " on" : ""}"><input type="checkbox" data-party="${p.key}"${p.on ? " checked" : ""}><img src="${escapeHTML(p.img)}" alt=""><span>${escapeHTML(p.name)}</span></label>`).join("")
      || `<p class="bfu-hint">Nenhum personagem de jogador no mundo.</p>`;
    pane.querySelector(".bfu-foes").innerHTML = this.foes.map(f => `<div class="bfu-who on"><img src="${escapeHTML(f.img)}" alt=""><span>${escapeHTML(f.name)}${f.ref.kind === "token" ? ` <small title="Token da cena (mantém os PV)">token</small>` : ""}</span>`
      + `${f.ref.kind === "actor" ? `<input type="number" min="1" max="12" value="${f.qty}" data-qty="${f.key}" title="Quantidade">` : ""}<button type="button" class="bfu-x" data-del="${f.key}" title="Tirar"><i class="fa-solid fa-xmark"></i></button></div>`).join("")
      || `<p class="bfu-drop">Solte NPCs aqui</p>`;
    pane.querySelector(".bfu-checks").innerHTML = `
      <label class="bfu-introsel">Abertura <select name="introStyle">${[...Object.entries(INTROS), ["nenhuma", "Sem abertura"]].map(([k, l]) => `<option value="${k}"${(d.intro ? d.introStyle : "nenhuma") === k ? " selected" : ""}>${escapeHTML(l)}</option>`).join("")}</select>
        <button type="button" data-act="previewIntro" title="Ver esta abertura só na sua tela"><i class="fa-solid fa-eye"></i></button></label>
      <label class="bfu-check"><input type="checkbox" name="activate"${d.activate ? " checked" : ""}> Levar todos para a batalha</label>
      <label class="bfu-check"><input type="checkbox" name="startCombat"${d.startCombat ? " checked" : ""}> Começar o combate em seguida (o sistema pergunta quem age primeiro)</label>`;
    const start = pane.querySelector(".bfu-start");
    start.disabled = getBattle().active || this.busy;
    start.title = getBattle().active ? "Encerre a batalha atual antes" : "";
  }

  /** A small sample of the generated card with the chosen style and design. */
  renderCardPreview() {
    const img = this.root.querySelector(".bfu-cardprev");
    if ( !img ) return;
    const d = this.draft;
    const portrait = (this.party ?? []).find(p => p.on)?.img ?? DEFAULT_IMG;
    const name = (this.party ?? []).find(p => p.on)?.name ?? "Exemplo";
    const key = [d.cardStyle, d.cardDesign, d.biome, portrait].join("|");
    if ( this.cardPrev?.key === key ) {
      img.src = this.cardPrev.url;
      return;
    }
    cardPreview({ style: d.cardStyle, design: d.cardDesign, biome: d.biome }, "party", portrait, name).then(url => {
      this.cardPrev = { key, url };
      const el = this.root.querySelector(".bfu-cardprev");
      if ( el ) el.src = url;
    }).catch(err => console.warn(`${MODULE_ID} | prévia da carta`, err));
  }

  renderPreview() {
    const box = this.root.querySelector(".bfu-preview");
    const img = box.querySelector("img");
    const d = this.draft;
    const custom = customBackground(d.layout, d.biome);
    const photo = d.bgMode === "biblioteca" ? d.bgLib : custom;
    const tableImage = !photo && d.layout === "mesa" && d.table === "biblioteca" ? d.tableLib : "";
    clearTimeout(this.previewTimer);
    this.previewTimer = setTimeout(() => {
      if ( tableImage ) {
        box.style.backgroundImage = `url("${tableImage.replace(/"/g, "%22")}")`;
        box.style.backgroundSize = "cover";
        box.style.backgroundPosition = `50% ${Math.round(d.tableFocus * 100)}%`;
        img.hidden = false;
        img.src = thumb(d, 520);
      }
      else if ( photo ) {
        img.hidden = true;
        box.style.backgroundImage = `url("${photo.replace(/"/g, "%22")}")`;
        box.style.backgroundPosition = `50% ${Math.round(d.bgFocus * 100)}%`;
      }
      else {
        box.style.backgroundImage = "";
        img.hidden = false;
        img.src = d.bgMode === "biblioteca" ? "" : thumb(d, 520);
      }
    }, 60);
  }

  /* ------------------------------------------------------------------------------------------ */
  /* Background library (gallery inside the panel)                                                */
  /* ------------------------------------------------------------------------------------------ */

  async openLibrary(target) {
    this.libTarget = target;
    this.libFav = this.libFav ?? false;
    this.libQuery = "";
    this.libTags = new Set();
    this.libMark = false;
    this.libSel = new Set();
    this.libEdit = [];
    let modal = this.root.querySelector(".bfu-libmodal");
    if ( !modal ) {
      modal = document.createElement("div");
      modal.className = "bfu-libmodal";
      this.root.append(modal);
      modal.addEventListener("input", ev => {
        if ( !ev.target.matches(".bfu-libsearch") ) return;
        this.libQuery = ev.target.value.trim();
        this.renderLibraryGrid();
      });
      modal.addEventListener("keydown", guard(ev => {
        if ( ev.key !== "Enter" || !ev.target.matches(".bfu-taginput") ) return;
        ev.preventDefault();
        return this.applyTagInput();
      }, "tags"));
    }
    modal.hidden = false;
    modal.innerHTML = `<div class="bfu-libbox"><header><b><i class="fa-solid fa-images"></i> Biblioteca de fundos</b>
        <input type="search" class="bfu-libsearch" placeholder="Número, nome ou tag…" title="Separe várias palavras com espaço: todas precisam combinar">
        <button type="button" data-libfav class="${this.libFav ? "active" : ""}"><i class="fa-solid fa-star"></i> Favoritos</button>
        <button type="button" data-libmark title="Escolher várias imagens para pôr ou tirar tags de uma vez"><i class="fa-solid fa-tags"></i> Marcar várias</button>
        <button type="button" data-libclose title="Fechar"><i class="fa-solid fa-xmark"></i></button></header>
        <div class="bfu-tagbar"></div>
        <div class="bfu-libgrid"><p class="bfu-hint"><i class="fa-solid fa-spinner fa-spin"></i> Carregando…</p></div>
        <div class="bfu-tagedit" hidden></div></div>`;
    this.libItems = await loadLibrary(true);
    this.renderLibraryGrid();
  }

  renderLibraryGrid() {
    const grid = this.root.querySelector(".bfu-libgrid");
    if ( !grid ) return;
    const items = this.libItems ?? [];
    if ( !items.length ) {
      grid.innerHTML = `<div class="bfu-libempty"><i class="fa-solid fa-folder-open"></i><p>Nenhuma imagem em <code>${escapeHTML(libraryFolder())}</code>.</p>
        <p class="bfu-hint">Copie a pasta <b>batalhas-fu-fundos</b> para a pasta Data do Foundry (ou mude o caminho em Configurações › Batalhas FU › Pasta da biblioteca de fundos).</p></div>`;
      return;
    }
    const fav = favorites();
    const terms = this.libQuery.split(/[\s,]+/).map(foldText).filter(Boolean);
    const chips = this.libTags;
    const match = x => {
      const tags = tagsOf(x.src);
      if ( this.libFav && !fav.has(x.src) ) return false;
      if ( chips.has("__sem") && tags.length ) return false;
      if ( chips.has("__novas") && !x.novo ) return false;
      for ( const c of chips ) if ( !c.startsWith("__") && !tags.includes(c) ) return false;
      const folded = tags.map(foldText);
      const name = foldText(x.name);
      return terms.every(t => (/^\d+$/.test(t) ? String(x.n).includes(t) : false) || name.includes(t) || folded.some(tag => tag.includes(t)));
    };
    const list = items.filter(match);
    this.libVisible = list.map(x => x.src);
    const current = this.libTarget?.type === "setup" ? this.draft.bgLib : this.libTarget?.type === "table" ? this.draft.tableLib : customBackground(this.libTarget?.layout, this.libTarget?.biome);
    grid.classList.toggle("marking", this.libMark);
    grid.innerHTML = list.map(x => {
      const tags = tagsOf(x.src);
      const shown = tags.slice(0, 3).map(t => `<em>${escapeHTML(t)}</em>`).join("") + (tags.length > 3 ? `<em>+${tags.length - 3}</em>` : "");
      const sel = this.libSel.has(x.src) || (this.libEdit.length === 1 && this.libEdit[0] === x.src);
      return `<div class="bfu-libitem${x.src === current ? " active" : ""}${sel ? " selected" : ""}" data-lib="${escapeHTML(x.src)}" title="${escapeHTML(x.name)}${tags.length ? ` · ${escapeHTML(tags.join(", "))}` : ""}">`
        + `<img loading="lazy" src="${escapeHTML(x.thumb)}" alt=""><span>${x.n}${x.novo ? " · nova" : ""}</span>`
        + (shown ? `<div class="bfu-libtags">${shown}</div>` : "")
        + `<button type="button" class="bfu-tagbtn" data-tagbtn="${escapeHTML(x.src)}" title="Tags desta imagem"><i class="fa-solid fa-tag"></i></button>`
        + `<button type="button" class="bfu-star${fav.has(x.src) ? " on" : ""}" data-fav="${escapeHTML(x.src)}" title="Favorito"><i class="fa-solid fa-star"></i></button></div>`;
    }).join("") || `<p class="bfu-hint">Nada encontrado.</p>`;
    this.renderTagBar();
    this.renderTagEditor();
  }

  /** Quick filters: every tag in use (click to filter), untagged, new images. */
  renderTagBar() {
    const bar = this.root.querySelector(".bfu-tagbar");
    if ( !bar ) return;
    const items = this.libItems ?? [];
    const untagged = items.filter(x => !tagsOf(x.src).length).length;
    const fresh = items.filter(x => x.novo).length;
    const chip = (key, label, n) => `<button type="button" class="bfu-tagchip${this.libTags.has(key) ? " active" : ""}" data-tagchip="${escapeHTML(key)}">${escapeHTML(label)} <small>${n}</small></button>`;
    bar.innerHTML = [chip("__sem", "Sem tag", untagged), fresh ? chip("__novas", "Novas", fresh) : "", ...allTags().map(([t, n]) => chip(t, t, n))].join("")
      + (this.libTags.size ? `<button type="button" class="bfu-tagchip clear" data-tagchip="__limpar"><i class="fa-solid fa-xmark"></i> limpar filtros</button>` : "");
  }

  /** The tag editor: one image (tag button) or several (Marcar várias). */
  renderTagEditor() {
    const box = this.root.querySelector(".bfu-tagedit");
    if ( !box ) return;
    const srcs = this.libMark ? [...this.libSel] : this.libEdit;
    if ( !this.libMark && !srcs.length ) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    const count = new Map();
    for ( const src of srcs ) for ( const t of tagsOf(src) ) count.set(t, (count.get(t) ?? 0) + 1);
    const item = srcs.length === 1 ? this.libItems?.find(x => x.src === srcs[0]) : null;
    const title = this.libMark ? (srcs.length ? `${srcs.length} imagem(ns) marcada(s)` : "Clique nas imagens para marcar") : item ? `Fundo ${item.n}` : "";
    const present = [...count.entries()].sort((a, b) => b[1] - a[1]).map(([t, n]) => `<span class="bfu-tagpill">${escapeHTML(t)}${srcs.length > 1 ? ` <small>${n}/${srcs.length}</small>` : ""}<button type="button" data-tagdel="${escapeHTML(t)}" title="Tirar esta tag"><i class="fa-solid fa-xmark"></i></button></span>`).join("");
    const suggest = allTags().filter(([t]) => !count.has(t)).slice(0, 14).map(([t]) => `<button type="button" class="bfu-tagchip" data-tagadd="${escapeHTML(t)}">+ ${escapeHTML(t)}</button>`).join("");
    box.innerHTML = `<div class="bfu-tagedit-head">${item ? `<img src="${escapeHTML(item.thumb)}" alt="">` : `<i class="fa-solid fa-tags"></i>`}<b>${escapeHTML(title)}</b>
        ${this.libMark ? `<button type="button" data-selall>Marcar as visíveis</button><button type="button" data-selnone>Desmarcar</button>` : ""}
        <button type="button" data-tagclose title="Fechar"><i class="fa-solid fa-check"></i> Pronto</button></div>
      <div class="bfu-tagedit-row">${present || `<span class="bfu-hint">${srcs.length ? "Sem tags ainda." : ""}</span>`}</div>
      <div class="bfu-tagedit-row"><input type="text" class="bfu-taginput" placeholder="Nova tag (várias: separe por vírgula) e Enter"${srcs.length ? "" : " disabled"}>
        <button type="button" data-tagapply${srcs.length ? "" : " disabled"}><i class="fa-solid fa-plus"></i> Adicionar</button></div>
      ${suggest && srcs.length ? `<div class="bfu-tagedit-row suggest">${suggest}</div>` : ""}`;
  }

  editTargets() {
    return this.libMark ? [...this.libSel] : this.libEdit;
  }

  async applyTagInput() {
    const input = this.root.querySelector(".bfu-taginput");
    const tags = splitTags(input?.value);
    const srcs = this.editTargets();
    if ( !tags.length || !srcs.length ) return;
    await addTags(srcs, tags);
    this.renderLibraryGrid();
    this.root.querySelector(".bfu-taginput")?.focus();
  }

  async pickLibrary(src) {
    const target = this.libTarget;
    this.root.querySelector(".bfu-libmodal").hidden = true;
    if ( target?.type === "biome" ) {
      await setCustomBackground(target.layout, target.biome, src);
      return this.renderBackgrounds();
    }
    if ( target?.type === "table" ) this.draft = normalizeSetup({ ...this.draft, table: "biblioteca", tableLib: src });
    else this.draft = normalizeSetup({ ...this.draft, bgMode: "biblioteca", bgLib: src });
    saveLastSetup(this.draft);
    this.renderNew();
  }

  onChange(ev) {
    const el = ev.target;
    if ( el.dataset.party ) {
      const p = this.party.find(x => x.key === el.dataset.party);
      if ( p ) p.on = el.checked;
      el.closest(".bfu-who")?.classList.toggle("on", el.checked);
      return;
    }
    if ( el.dataset.qty ) {
      const f = this.foes.find(x => x.key === el.dataset.qty);
      if ( f ) f.qty = Math.max(1, Math.min(12, Number(el.value) || 1));
      return;
    }
    if ( el.dataset.bg ) return;
    if ( el.dataset.live ) return this.onLiveCards(el);
    if ( el.dataset.end ) return this.onEndOption(el, true);
    if ( this.tab !== "nova" || !el.name ) return;
    const d = { ...this.draft };
    if ( el.name.startsWith("cardInfo.") ) d.cardInfo = { ...d.cardInfo, [el.name.slice(9)]: el.checked };
    else if ( el.name === "introStyle" ) {
      d.intro = el.value !== "nenhuma";
      if ( d.intro ) d.introStyle = el.value;
    }
    else d[el.name] = el.type === "checkbox" ? el.checked : el.type === "number" || el.type === "range" ? Number(el.value) : el.value;
    /* a whole token reads best with the strip under it, a generated card with the corner badges */
    if ( el.name === "cardMode" ) d.counters = el.value === "token" ? "faixa" : "cantos";
    this.draft = normalizeSetup(d);
    saveLastSetup(this.draft);
    if ( el.name === "bgFocus" ) {
      el.nextElementSibling.textContent = `${Math.round(this.draft.bgFocus * 100)}%`;
      this.root.querySelector(".bfu-preview").style.backgroundPosition = `50% ${Math.round(this.draft.bgFocus * 100)}%`;
      return;
    }
    if ( el.name === "tableFocus" ) {
      el.nextElementSibling.textContent = `${Math.round(this.draft.tableFocus * 100)}%`;
      this.root.querySelector(".bfu-preview").style.backgroundPosition = `50% ${Math.round(this.draft.tableFocus * 100)}%`;
      return;
    }
    if ( el.type === "range" ) {
      el.nextElementSibling.textContent = `${this.draft.tokenScale.toFixed(1)}×`;
      return;
    }
    if ( el.name === "table" ) {
      this.renderNew();
      if ( el.value === "biblioteca" && !this.draft.tableLib ) this.openLibrary({ type: "table" });
      return;
    }
    if ( ["time", "mana", "seed", "mat", "arrangement", "props"].includes(el.name) ) this.renderPreview();
    if ( ["cardMode", "counters"].includes(el.name) ) this.renderNew();
    if ( ["cardStyle", "cardDesign"].includes(el.name) ) this.renderCardPreview();
  }

  /** Batalha atual: counters on the table cards, live. */
  async onLiveCards(el) {
    const flags = battleFlags(battleScene()) ?? {};
    if ( el.name === "counters" ) await setCardDisplay({ counters: el.value });
    else if ( el.name.startsWith("cardInfo.") ) await setCardDisplay({ cardInfo: { ...(flags.cardInfo ?? {}), [el.name.slice(9)]: el.checked } });
  }

  addFoe(ref, name, img) {
    const key = ref.kind === "token" ? `t.${ref.uuid}` : `a.${ref.id}`;
    const existing = this.foes.find(f => f.key === key);
    if ( existing ) {
      if ( ref.kind === "actor" ) existing.qty = Math.min(12, existing.qty + 1);
      return;
    }
    this.foes.push({ key, ref, name, img: img || DEFAULT_IMG, qty: 1 });
  }

  async onDropFoe(ev) {
    ev.preventDefault();
    const data = dragData(ev);
    if ( !data ) return;
    const doc = data.uuid ? await fromUuid(data.uuid) : null;
    if ( doc?.documentName === "Actor" ) this.addFoe({ kind: "actor", id: doc.id }, doc.name, doc.img);
    else if ( doc?.documentName === "Token" ) this.addFoe({ kind: "token", uuid: doc.uuid }, doc.name, doc.texture?.src);
    else return ui.notifications.warn(`${MODULE_TITLE}: solte um ator ou um token.`);
    this.renderNew();
  }

  foesFrom(tokens) {
    for ( const t of tokens ) this.addFoe({ kind: "token", uuid: t.document.uuid }, t.document.name, t.document.texture?.src);
    this.renderNew();
  }

  /* ------------------------------------------------------------------------------------------ */
  /* Clicks                                                                                       */
  /* ------------------------------------------------------------------------------------------ */

  async onClick(ev) {
    const t = ev.target.closest("[data-tab],[data-layout],[data-biome],[data-act],[data-del],[data-bg-pick],[data-bg-clear],[data-bg-layout],[data-fx],[data-bgmode],[data-lib],[data-fav],[data-libfav],[data-libclose],[data-bg-lib],[data-tagbtn],[data-tagchip],[data-tagdel],[data-tagadd],[data-tagapply],[data-tagclose],[data-libmark],[data-selall],[data-selnone]");
    if ( !t ) return;
    if ( t.dataset.tagbtn ) {
      ev.stopPropagation();
      this.libMark = false;
      this.libSel.clear();
      this.libEdit = [t.dataset.tagbtn];
      this.root.querySelector("[data-libmark]")?.classList.remove("active");
      this.renderLibraryGrid();
      return this.root.querySelector(".bfu-taginput")?.focus();
    }
    if ( t.dataset.tagchip ) {
      const k = t.dataset.tagchip;
      if ( k === "__limpar" ) this.libTags.clear();
      else if ( this.libTags.has(k) ) this.libTags.delete(k);
      else this.libTags.add(k);
      return this.renderLibraryGrid();
    }
    if ( t.dataset.tagdel ) {
      await removeTag(this.editTargets(), t.dataset.tagdel);
      return this.renderLibraryGrid();
    }
    if ( t.dataset.tagadd ) {
      await addTags(this.editTargets(), [t.dataset.tagadd]);
      return this.renderLibraryGrid();
    }
    if ( t.hasAttribute("data-tagapply") ) return this.applyTagInput();
    if ( t.hasAttribute("data-tagclose") ) {
      this.libEdit = [];
      this.libMark = false;
      this.libSel.clear();
      this.root.querySelector("[data-libmark]")?.classList.remove("active");
      return this.renderLibraryGrid();
    }
    if ( t.hasAttribute("data-libmark") ) {
      this.libMark = !this.libMark;
      this.libSel.clear();
      this.libEdit = [];
      t.classList.toggle("active", this.libMark);
      return this.renderLibraryGrid();
    }
    if ( t.hasAttribute("data-selall") ) {
      for ( const src of this.libVisible ?? [] ) this.libSel.add(src);
      return this.renderLibraryGrid();
    }
    if ( t.hasAttribute("data-selnone") ) {
      this.libSel.clear();
      return this.renderLibraryGrid();
    }
    if ( t.dataset.lib && this.libMark ) {
      if ( this.libSel.has(t.dataset.lib) ) this.libSel.delete(t.dataset.lib);
      else this.libSel.add(t.dataset.lib);
      return this.renderLibraryGrid();
    }
    if ( t.dataset.fav ) {
      ev.stopPropagation();
      await toggleFavorite(t.dataset.fav);
      return this.renderLibraryGrid();
    }
    if ( t.hasAttribute("data-libfav") ) {
      this.libFav = !this.libFav;
      t.classList.toggle("active", this.libFav);
      return this.renderLibraryGrid();
    }
    if ( t.hasAttribute("data-libclose") ) {
      this.root.querySelector(".bfu-libmodal").hidden = true;
      return;
    }
    if ( t.dataset.lib ) return this.pickLibrary(t.dataset.lib);
    if ( t.dataset.bgLib ) {
      const [layout, biome] = t.dataset.bgLib.split("|");
      return this.openLibrary({ type: "biome", layout, biome });
    }
    if ( t.dataset.bgmode ) {
      this.draft = normalizeSetup({ ...this.draft, bgMode: t.dataset.bgmode });
      saveLastSetup(this.draft);
      this.renderNew();
      if ( t.dataset.bgmode === "biblioteca" && !this.draft.bgLib ) return this.openLibrary({ type: "setup" });
      return;
    }
    if ( t.dataset.tab ) return this.setTab(t.dataset.tab);
    if ( t.dataset.layout ) {
      this.draft = normalizeSetup({ ...this.draft, layout: t.dataset.layout });
      saveLastSetup(this.draft);
      return this.renderNew();
    }
    if ( t.dataset.biome ) {
      this.draft = normalizeSetup({ ...this.draft, biome: t.dataset.biome });
      saveLastSetup(this.draft);
      return this.renderNew();
    }
    if ( t.dataset.del ) {
      this.foes = this.foes.filter(f => f.key !== t.dataset.del);
      return this.renderNew();
    }
    if ( t.dataset.bgLayout ) {
      this.bgLayout = t.dataset.bgLayout;
      return this.renderBackgrounds();
    }
    if ( t.dataset.bgPick ) {
      const [layout, biome] = t.dataset.bgPick.split("|");
      return browse({ type: "image", current: customBackground(layout, biome), callback: async path => {
        await setCustomBackground(layout, biome, path);
        this.renderBackgrounds();
      } });
    }
    if ( t.dataset.bgClear ) {
      const [layout, biome] = t.dataset.bgClear.split("|");
      await setCustomBackground(layout, biome, "");
      return this.renderBackgrounds();
    }
    if ( t.dataset.fx ) return this.testEffect(t.dataset.fx);
    const act = t.dataset.act;
    const sceneTokens = () => Array.from(canvas?.tokens?.placeables ?? []);
    switch ( act ) {
      case "dice":
        this.draft = normalizeSetup({ ...this.draft, seed: Math.floor(Math.random() * 99998) + 1 });
        saveLastSetup(this.draft);
        return this.renderNew();
      case "foesSelected": {
        const sel = Array.from(canvas?.tokens?.controlled ?? []);
        if ( !sel.length ) return ui.notifications.info(`${MODULE_TITLE}: selecione tokens na cena primeiro.`);
        return this.foesFrom(sel);
      }
      case "foesHostile": {
        const hostile = sceneTokens().filter(x => x.document.disposition === (CONST?.TOKEN_DISPOSITIONS?.HOSTILE ?? -1));
        if ( !hostile.length ) return ui.notifications.info(`${MODULE_TITLE}: não há tokens hostis nesta cena.`);
        return this.foesFrom(hostile);
      }
      case "foesCombat": {
        const combat = game.combats?.contents?.find(c => c.scene?.id === canvas?.scene?.id);
        const list = (combat?.combatants?.contents ?? []).map(c => c.token?.object).filter(o => o && o.document.disposition !== (CONST?.TOKEN_DISPOSITIONS?.FRIENDLY ?? 1));
        if ( !list.length ) return ui.notifications.info(`${MODULE_TITLE}: não há inimigos no combate desta cena.`);
        return this.foesFrom(list);
      }
      case "start":
        return this.start();
      case "replay": {
        const kind = this.root.querySelector(".bfu-replaykind")?.value || null;
        const played = await replayIntro(kind);
        return ui.notifications.info(`${MODULE_TITLE}: abertura "${INTROS[played] ?? played}" enviada para todos.`);
      }
      case "bannerParty":
      case "bannerFoes":
      case "bannerRound": {
        const kind = act === "bannerParty" ? "party" : act === "bannerFoes" ? "foes" : "round";
        const title = kind === "party" ? "Vez do grupo" : kind === "foes" ? "Vez dos inimigos" : `Rodada ${game.combats.get(getBattle().combatId)?.round ?? ""}`;
        game.socket?.emit(SOCKET, { scope: "banner", kind, title });
        return HUD.banner(kind, title);
      }
      case "reinforceParty":
      case "reinforceFoes": {
        const sel = Array.from(canvas?.tokens?.controlled ?? []).filter(x => !x.document.getFlag(MODULE_ID, "side"));
        const refs = sel.map(x => ({ kind: "token", uuid: x.document.uuid }));
        if ( !refs.length ) return ui.notifications.info(`${MODULE_TITLE}: selecione, numa outra cena, os tokens que vão entrar (ou arraste atores para a lista de inimigos e use "Reforços da lista").`);
        await addToBattle(refs, act === "reinforceParty" ? "party" : "foes");
        return ui.notifications.info(`${MODULE_TITLE}: ${refs.length} reforço(s) entraram na batalha.`);
      }
      case "reinforceList": {
        const refs = this.foes.flatMap(f => (f.ref.kind === "actor" ? Array(f.qty).fill(f.ref) : [f.ref]));
        if ( !refs.length ) return ui.notifications.info(`${MODULE_TITLE}: a lista de inimigos (aba Nova batalha) está vazia.`);
        await addToBattle(refs, "foes");
        this.foes = [];
        return ui.notifications.info(`${MODULE_TITLE}: ${refs.length} inimigo(s) entraram na batalha.`);
      }
      case "end":
        return this.end();
      case "previewEnding": {
        if ( this.endOpts.kind === "nenhuma" ) return ui.notifications.info(`${MODULE_TITLE}: com "Nada", a batalha encerra direto, sem tela.`);
        if ( !previewEnding(this.endOpts) ) return ui.notifications.info(`${MODULE_TITLE}: não há batalha para mostrar.`);
        return null;
      }
      case "goto": {
        const scene = game.scenes.get(getBattle().sceneId);
        return scene?.view();
      }
      case "turns":
        return TurnControlApp.open();
      case "climate":
        return ClimateApp.open();
      case "openLib":
        return this.openLibrary({ type: "setup" });
      case "openTableLib":
        return this.openLibrary({ type: "table" });
      case "pickTableFile":
        return browse({ type: "image", current: this.draft.tableLib, callback: path => {
          this.draft = normalizeSetup({ ...this.draft, table: "biblioteca", tableLib: path });
          saveLastSetup(this.draft);
          this.renderNew();
        } });
      case "previewIntro": {
        const scene = canvas?.scene;
        if ( !isBattleScene(scene) ) return ui.notifications.info(`${MODULE_TITLE}: abra uma cena de batalha para ver a abertura (ela é desenhada sobre os tokens).`);
        const { playIntro, pickIntro } = await import("./intro.mjs");
        return playIntro(scene, pickIntro(this.draft.introStyle));
      }
      case "clearLog":
        return this.renderEffects();
      default:
    }
  }

  async start() {
    if ( this.busy ) return;
    const party = (this.party ?? []).filter(p => p.on).map(p => p.ref);
    const foes = this.foes.flatMap(f => (f.ref.kind === "actor" ? Array(f.qty).fill(f.ref) : [f.ref]));
    if ( !party.length && !foes.length ) return ui.notifications.warn(`${MODULE_TITLE}: escolha o grupo e os inimigos.`);
    this.busy = true;
    this.renderNew();
    try {
      await startBattle({ setup: this.draft, party, foes, onStatus: text => this.status(text), onActivate: () => this.minimize?.() });
      this.foes = [];
      this.setTab("atual");
    } finally {
      this.busy = false;
      this.status("");
      this.renderAll();
    }
  }

  /* ------------------------------------------------------------------------------------------ */
  /* Batalha atual                                                                                */
  /* ------------------------------------------------------------------------------------------ */

  renderCurrent() {
    const pane = this.root.querySelector('[data-pane="atual"]');
    const b = getBattle();
    const scene = b.active ? game.scenes.get(b.sceneId) : null;
    if ( !b.active || !scene ) {
      pane.innerHTML = `<div class="bfu-empty"><i class="fa-solid fa-dove"></i><p>Nenhuma batalha em andamento.</p><button type="button" data-tab="nova">Montar uma batalha</button></div>`;
      return;
    }
    const combat = game.combats.get(b.combatId);
    const tokens = scene.tokens.contents ?? Array.from(scene.tokens);
    const count = side => tokens.filter(t => t.getFlag(MODULE_ID, "side") === side).length;
    pane.innerHTML = `
      <div class="bfu-current">
        <img class="bfu-current-bg" src="${escapeHTML(scene.background?.src ?? "")}" alt="">
        <div class="bfu-current-info">
          <h3>${escapeHTML(scene.name)}</h3>
          <p>${LAYOUTS[b.setup.layout]?.label} · ${BIOMES[b.setup.biome]?.label} · ${count("party")} no grupo, ${count("foes")} inimigo(s)</p>
          <p>${combat ? (combat.started ? `Combate na rodada ${combat.round}.` : "Combate pronto, ainda não começou.") : "Sem combate (foi apagado)."}</p>
          <div class="bfu-btnrow">
            <button type="button" data-act="goto"><i class="fa-solid fa-eye"></i> Ver a cena</button>
            <span class="bfu-replay"><select class="bfu-replaykind" title="Qual abertura">${Object.entries(INTROS).map(([k, l]) => `<option value="${k}"${k === b.setup.introStyle ? " selected" : ""}>${escapeHTML(l)}</option>`).join("")}</select>
            <button type="button" data-act="replay"><i class="fa-solid fa-clone"></i> Rejogar abertura</button></span>
            <button type="button" data-act="turns"><i class="fa-solid fa-hourglass-half"></i> Janela de turnos</button>
            <button type="button" data-act="climate"><i class="fa-solid fa-cloud-sun-rain"></i> Clima e mana…</button>
          </div>
          ${this.liveCardsHTML(scene)}
          <h4>Faixas manuais</h4>
          <div class="bfu-btnrow">
            <button type="button" data-act="bannerParty">Vez do grupo</button>
            <button type="button" data-act="bannerFoes">Vez dos inimigos</button>
            <button type="button" data-act="bannerRound">Rodada</button>
          </div>
          <h4>Reforços</h4>
          <div class="bfu-btnrow">
            <button type="button" data-act="reinforceFoes" title="Tokens selecionados (de outra cena) entram como inimigos"><i class="fa-solid fa-skull"></i> Seleção → inimigos</button>
            <button type="button" data-act="reinforceParty" title="Tokens selecionados (de outra cena) entram no grupo"><i class="fa-solid fa-user-plus"></i> Seleção → grupo</button>
            <button type="button" data-act="reinforceList" title="Os NPCs da lista de inimigos da aba Nova batalha"><i class="fa-solid fa-list"></i> Reforços da lista</button>
          </div>
        </div>
      </div>
      <fieldset class="bfu-end" data-kind="${this.endOpts.kind}">
        <legend>Encerrar a batalha</legend>
        ${this.endingHTML(b, combat)}
        <hr>
        <label class="bfu-check"><input type="checkbox" name="giveBack" checked> Devolver PV, PM e efeitos aos tokens de origem (NPCs não vinculados)</label>
        <label class="bfu-check"><input type="checkbox" name="back" checked> Voltar todos para a cena anterior</label>
        <label class="bfu-check"><input type="checkbox" name="deleteScene"> Apagar a cena da batalha</label>
        <button type="button" class="bfu-danger" data-act="end"><i class="fa-solid fa-flag-checkered"></i> Encerrar batalha</button>
      </fieldset>`;
  }

  /** Options of the screen shown to everybody when the battle ends (ending.mjs). */
  endingHTML(b, combat) {
    const o = this.endOpts;
    const layout = LAYOUTS[b.setup.layout]?.label ?? "";
    const round = combatInfo(combat)?.started ? combat.round : 0;
    const looks = Object.entries(ENDING_LOOKS).map(([k, l]) => `<option value="${k}"${o.look === k ? " selected" : ""}>${escapeHTML(k === "batalha" ? `${l} (${layout})` : l)}</option>`).join("");
    const kinds = Object.entries(ENDINGS).map(([k, l]) => `<option value="${k}"${o.kind === k ? " selected" : ""}>${escapeHTML(l)}</option>`).join("");
    const val = v => escapeHTML(v ?? "");
    return `<div class="bfu-end-grid">
        <label>Tela para todos <select name="kind" data-end="1">${kinds}</select></label>
        <label>Visual <select name="look" data-end="1">${looks}</select></label>
      </div>
      <div class="bfu-end-rewards">
        <label>EXP <input type="number" name="xp" min="0" step="1" data-end="1" value="${val(o.xp)}" placeholder="não mostrar"${o.blitz ? " disabled" : ""}></label>
        <label class="bfu-check" title="Livro Básico p. 230: depois de uma batalha em que todos os inimigos fugiram ou ficaram com 0 PV, cada participante ganha 5 EXP menos as rodadas já transcorridas.">
          <input type="checkbox" name="blitz" data-end="1"${o.blitz ? " checked" : ""}> Regra Blitz (LB p. 230)${round ? `: ${blitzXP(round)} EXP na rodada ${round}` : ""}</label>
        <label>Zenit <input type="number" name="zenit" min="0" step="1" data-end="1" value="${val(o.zenit)}" placeholder="não mostrar"></label>
        <label>Itens <input type="text" name="items" data-end="1" value="${val(o.items)}" placeholder="Poção; Éter; Chave de bronze"></label>
        <label>Frase <input type="text" name="note" data-end="1" value="${val(o.note)}" placeholder="a frase padrão da tela"></label>
        <label class="bfu-check"><input type="checkbox" name="apply" data-end="1"${o.apply ? " checked" : ""}> Somar a EXP e o zenit (de cada um) nas fichas dos personagens</label>
      </div>
      <div class="bfu-checkrow">
        <label class="bfu-check"><input type="checkbox" name="fanfare" data-end="1"${o.fanfare ? " checked" : ""}> Fanfarra</label>
        <label class="bfu-check"><input type="checkbox" name="wait" data-end="1"${o.wait ? " checked" : ""}> Esperar eu clicar em Continuar (desligado: some sozinha em 12 s)</label>
      </div>
      <div class="bfu-btnrow"><button type="button" data-act="previewEnding"><i class="fa-solid fa-eye"></i> Prévia da tela (só para você)</button></div>`;
  }

  onEndOption(el, commit) {
    const o = { ...this.endOpts, [el.name]: el.type === "checkbox" ? el.checked : el.value };
    this.endOpts = normalizeEnding(o);
    saveEndingOptions(this.endOpts);
    if ( !commit ) return;
    const box = el.closest(".bfu-end");
    if ( box ) box.dataset.kind = this.endOpts.kind;
    const xp = box?.querySelector('input[name="xp"]');
    if ( xp ) xp.disabled = this.endOpts.blitz;
  }

  /** Counters on the table cards, changed live during the battle. */
  liveCardsHTML(scene) {
    const f = battleFlags(scene) ?? {};
    if ( f.layout !== "mesa" ) return "";
    const i = f.cardInfo ?? {};
    const on = k => (i[k] !== false ? " checked" : "");
    const pos = f.counters === "faixa" ? "faixa" : "cantos";
    return `<h4>Cartas na mesa</h4>
      <label>Contadores <select name="counters" data-live="1">${Object.entries(COUNTER_POS).map(([k, l]) => `<option value="${k}"${pos === k ? " selected" : ""}>${l}</option>`).join("")}</select></label>
      <div class="bfu-checkrow">
        <label class="bfu-check"><input type="checkbox" data-live="1" name="cardInfo.name"${on("name")}> Nome</label>
        <label class="bfu-check"><input type="checkbox" data-live="1" name="cardInfo.hp"${on("hp")}> PV</label>
        <label class="bfu-check"><input type="checkbox" data-live="1" name="cardInfo.mp"${on("mp")}> PM</label>
        <label class="bfu-check"><input type="checkbox" data-live="1" name="cardInfo.ip"${on("ip")}> PI</label>
        <label class="bfu-check"><input type="checkbox" data-live="1" name="cardInfo.status"${on("status")}> Condições</label>
      </div>`;
  }

  async end() {
    if ( this.busy ) return;
    const pane = this.root.querySelector('[data-pane="atual"]');
    const opt = name => Boolean(pane.querySelector(`input[name="${name}"]`)?.checked);
    this.busy = true;
    try {
      const res = await endBattle({
        giveBack: opt("giveBack"), back: opt("back"), deleteScene: opt("deleteScene"), ending: this.endOpts, onStatus: text => this.status(text)
      });
      const notes = [
        res.returned ? `${res.returned} token(s) atualizados na cena de origem` : "",
        res.rewarded ? `EXP/zenit somados em ${res.rewarded} ficha(s)` : ""
      ].filter(Boolean).join("; ");
      ui.notifications.info(`${MODULE_TITLE}: batalha encerrada${notes ? ` (${notes})` : ""}.`);
    } finally {
      this.busy = false;
      this.status("");
      this.setTab("nova");
    }
  }

  /* ------------------------------------------------------------------------------------------ */
  /* Fundos                                                                                       */
  /* ------------------------------------------------------------------------------------------ */

  renderBackgrounds() {
    const pane = this.root.querySelector('[data-pane="fundos"]');
    const layout = this.bgLayout;
    const base = { ...this.draft, layout };
    pane.innerHTML = `<div class="bfu-btnrow">${Object.entries(LAYOUTS).map(([k, v]) => `<button type="button" data-bg-layout="${k}" class="${k === layout ? "active" : ""}">${v.label}</button>`).join("")}</div>
      <p class="bfu-hint">Cada bioma usa o fundo gerado pelo módulo (com a hora, a mesa, a mana e a variação escolhidas) ou uma imagem sua. Imagens próprias ficam esticadas na cena de ${2400} × ${1350} px.</p>
      <div class="bfu-bggrid">${Object.entries(BIOMES).map(([k, v]) => {
        const custom = customBackground(layout, k);
        return `<div class="bfu-bg"><img src="${escapeHTML(custom || thumb({ ...base, biome: k }, 280))}" alt=""><div class="bfu-bg-bar"><b>${v.label}</b>${custom ? "<em>imagem própria</em>" : "<em>gerado</em>"}</div>`
          + `<div class="bfu-btnrow"><button type="button" data-bg-lib="${layout}|${k}"><i class="fa-solid fa-images"></i> Da biblioteca</button><button type="button" data-bg-pick="${layout}|${k}" title="Escolher qualquer imagem do servidor"><i class="fa-solid fa-folder-open"></i></button>${custom ? `<button type="button" data-bg-clear="${layout}|${k}"><i class="fa-solid fa-rotate-left"></i> Usar o gerado</button>` : ""}</div></div>`;
      }).join("")}</div>`;
  }

  /* ------------------------------------------------------------------------------------------ */
  /* Efeitos                                                                                      */
  /* ------------------------------------------------------------------------------------------ */

  renderEffects() {
    const pane = this.root.querySelector('[data-pane="efeitos"]');
    const b = backends();
    const yes = ok => (ok ? `<b class="bfu-ok"><i class="fa-solid fa-check"></i> ativo</b>` : `<b class="bfu-no"><i class="fa-solid fa-xmark"></i> não</b>`);
    const el = this.fxElement ?? "fire";
    pane.innerHTML = `
      <div class="bfu-mods">
        <span>Sequencer ${yes(b.sequencer)}</span><span>Token Magic FX ${yes(b.tokenmagic)}</span><span>JB2A ${yes(b.jb2a)}</span>
      </div>
      <div class="bfu-mods"><span>Evento de dano do sistema ${damageHookActive() ? yes(true) : `<b class="bfu-no">indisponível</b> (números vêm das mudanças de PV)`}</span>
        <span>Cena vista ${isBattleScene(canvas?.scene) ? yes(true) : `<b class="bfu-no">não é de batalha</b>`}</span>
        <span>Animar fora das batalhas ${setting("animarFora", true) ? yes(true) : `<b class="bfu-no">desligado</b>`}</span></div>
      <p class="bfu-hint">Sem o Sequencer, as animações são desenhadas pelo próprio módulo por cima do mapa. Sem o Token Magic, os tokens não ganham brilho de turno, crise e nocaute.</p>
      <p class="bfu-hint">Teste: selecione o token que age (fonte) e mire (T) os alvos. Sem alvo, o efeito cai na própria fonte.</p>
      <label>Elemento <select data-fx-el>${Object.entries(ELEMENTS).map(([k, v]) => `<option value="${k}"${k === el ? " selected" : ""}>${v.label}</option>`).join("")}</select></label>
      <div class="bfu-fxgrid">
        <button type="button" data-fx="melee"><i class="fa-solid fa-khanda"></i> Ataque corpo a corpo</button>
        <button type="button" data-fx="ranged"><i class="fa-solid fa-bow-arrow"></i> Ataque à distância</button>
        <button type="button" data-fx="spell"><i class="fa-solid fa-hat-wizard"></i> Magia ofensiva</button>
        <button type="button" data-fx="crit"><i class="fa-solid fa-burst"></i> Crítico</button>
        <button type="button" data-fx="support"><i class="fa-solid fa-hand-sparkles"></i> Magia de suporte</button>
        <button type="button" data-fx="skill"><i class="fa-solid fa-star"></i> Habilidade</button>
        <button type="button" data-fx="item"><i class="fa-solid fa-flask"></i> Item</button>
        <button type="button" data-fx="damage"><i class="fa-solid fa-heart-crack"></i> Dano (número)</button>
        <button type="button" data-fx="weak"><i class="fa-solid fa-bolt"></i> Dano em fraqueza</button>
        <button type="button" data-fx="heal"><i class="fa-solid fa-heart"></i> Cura</button>
        <button type="button" data-fx="crisis"><i class="fa-solid fa-fire"></i> Crise</button>
        <button type="button" data-fx="defeat"><i class="fa-solid fa-skull"></i> Derrota</button>
      </div>`;
    pane.querySelector("[data-fx-el]").addEventListener("change", ev => (this.fxElement = ev.target.value));
    const logBox = document.createElement("div");
    logBox.className = "bfu-log";
    pane.append(logBox);
    const draw = () => {
      const rows = getLog().map(e => `<div class="bfu-log-row${e.kind === "erro" ? " err" : e.kind === "ignorado" ? " skip" : ""}"><time>${new Date(e.at).toLocaleTimeString()}</time>`
        + `<span>${escapeHTML(e.text ?? "")}</span><em>${escapeHTML([e.how, e.user].filter(Boolean).join(" · "))}</em></div>`).join("");
      logBox.innerHTML = `<h4>Registro dos últimos eventos</h4>${rows || `<p class="bfu-hint">Nada ainda. Role um ataque ou use os botões acima.</p>`}`;
    };
    draw();
    this.offLog?.();
    this.offLog = onLog(() => {
      if ( this.tab === "efeitos" && logBox.isConnected ) draw();
    });
  }

  async testEffect(kind) {
    const source = canvas?.tokens?.controlled?.[0];
    if ( !source ) return ui.notifications.info(`${MODULE_TITLE}: selecione um token como fonte.`);
    const targets = Array.from(game.user.targets ?? []).map(t => t.document.uuid);
    const s = source.document.uuid;
    const t = targets.length ? targets : [s];
    const element = this.fxElement ?? "fire";
    const map = {
      melee: { kind: "attack", style: "melee", element: "physical" },
      ranged: { kind: "attack", style: "ranged", element: "physical" },
      spell: { kind: "attack", style: "spell", element },
      crit: { kind: "attack", style: "melee", element, crit: true },
      support: { kind: "spell", element },
      skill: { kind: "skill", element },
      item: { kind: "item" },
      damage: { kind: "damage", amount: 12, element },
      weak: { kind: "damage", amount: 24, element, affinity: "vulnerability" },
      heal: { kind: "gain", resource: "hp", amount: 15 },
      crisis: { kind: "crisis" },
      defeat: { kind: "defeat" }
    };
    const e = { ...map[kind], source: s, targets: t };
    const how = await playEvent(e);
    logEvent({ kind: e.kind, text: `${describe(e)} (teste)`, how });
  }
}

BattlePanel.prototype._onClose = async function(options) {
  this.offLog?.();
  return ApplicationV2.prototype._onClose.call(this, options);
};

/** Settings-menu entry: opens the panel. */
export class PanelLauncher extends ApplicationV2 {
  async render() {
    BattlePanel.open();
    return this;
  }
}
