import { MODULE_ID, MODULE_TITLE, SOCKET, isActiveGM, isGM } from "./constants.mjs";
import { getBattle, isBattleScene, registerSettings, setting } from "./store.mjs";
import { HUD } from "./hud.mjs";
import { maybePlayIntro } from "./intro.mjs";
import { applyReactions, backends, hideTurnMarker, playEvent, setTurnMarker } from "./fx.mjs";
import { playDomFx } from "./fx-dom.mjs";
import { listenSystem, markCovered, primeWatcher, watchStats } from "./fu-bridge.mjs";
import { combatInfo, combatOfScene } from "./fu-data.mjs";
import { BattlePanel, PanelLauncher } from "./panel-app.mjs";
import { TurnControlApp, autoOpenTurns } from "./turn-app.mjs";
import { logEvent, receiveLog } from "./log.mjs";
import { addToBattle, endBattle, repaintBackground, replayIntro, setCardDisplay, setClimate, startBattle } from "./battle.mjs";
import { ClimateApp } from "./climate-app.mjs";
import { reportError, watchUncaught } from "./errors.mjs";
import { TURN_QUERY, handleRemoteTurnQuery, passMyTurn } from "./player-turns.mjs";
import { buildEnding, closeEnding, playEndingForAll, previewEnding, receiveEnding } from "./ending.mjs";

Hooks.once("init", () => {
  watchUncaught();
  registerSettings();
  CONFIG.queries ??= {};
  CONFIG.queries[TURN_QUERY] = handleRemoteTurnQuery;
  game.keybindings.register(MODULE_ID, "passarVez", {
    name: "Começar ou passar a vez (batalha)",
    hint: "Na vez do grupo, começa o turno do seu personagem (se só um puder agir); durante o turno dele, passa a vez. Para o mestre, encerra o turno de quem está agindo.",
    editable: [],
    onDown: () => {
      try {
        return passMyTurn();
      } catch ( err ) {
        reportError(err, "atalho de turno");
        return false;
      }
    }
  });
  game.settings.registerMenu(MODULE_ID, "painel", {
    name: "Painel de batalhas",
    label: "Abrir o Batalhas FU",
    hint: "Monte batalhas com fundo por bioma, tokens em fileira ou cartas na mesa, abertura animada e efeitos.",
    icon: "bfu-ic bfu-ic-swords",
    type: PanelLauncher,
    restricted: true
  });
  game.keybindings.register(MODULE_ID, "painel", {
    name: `Abrir o ${MODULE_TITLE}`,
    editable: [],
    restricted: true,
    onDown: () => {
      if ( !isGM() ) return false;
      BattlePanel.open();
      return true;
    }
  });
});

Hooks.once("ready", () => {
  listenSystem();
  game.socket?.on(SOCKET, msg => {
    try {
      if ( !msg ) return;
      if ( msg.scope === "gm" ) {
        if ( !isActiveGM() ) return;
        markCovered(msg.event);
        applyReactions(msg.event);
        return;
      }
      if ( msg.scope === "log" ) {
        if ( game.user.isGM ) receiveLog(msg.entry);
        return;
      }
      if ( msg.scope === "dom" ) return playDomFx(msg);
      if ( msg.scope === "banner" ) return HUD.banner(msg.kind, msg.title, msg.sub ?? "");
      if ( msg.scope === "ending" ) return receiveEnding(msg);
    } catch ( err ) {
      reportError(err, "socket");
    }
  });
  const module = game.modules.get(MODULE_ID);
  if ( module ) {
    module.api = {
      open: tab => BattlePanel.open(tab),
      turns: () => TurnControlApp.open(),
      start: opts => startBattle(opts),
      add: (refs, side = "foes") => addToBattle(refs, side),
      end: opts => endBattle(opts),
      encerramento: opts => playEndingForAll(buildEnding(opts)),
      previaEncerramento: opts => previewEnding(opts),
      fecharEncerramento: () => closeEnding(),
      passarVez: () => passMyTurn(),
      intro: kind => replayIntro(kind),
      play: event => playEvent(event),
      climaJanela: () => ClimateApp.open(),
      clima: climate => setClimate(climate),
      cartas: opts => setCardDisplay(opts),
      repintar: mana => repaintBackground(mana),
      state: () => getBattle(),
      backends: () => backends()
    };
  }
  if ( isGM() && getBattle().active && !game.scenes.get(getBattle().sceneId) ) {
    ui.notifications.warn(`${MODULE_TITLE}: a cena da batalha em andamento foi apagada. Abra o painel e encerre a batalha.`);
  }
});

Hooks.on("canvasReady", () => {
  HUD.teardown();
  HUD.last = null;
  HUD.refresh();
  if ( canvas.scene && isBattleScene(canvas.scene) ) {
    maybePlayIntro(canvas.scene);
    if ( isActiveGM() ) {
      primeWatcher();
      markActing();
    }
    if ( autoOpenTurns() && combatOfScene(canvas.scene) ) TurnControlApp.open();
  }
  TurnControlApp.refresh();
});

Hooks.on("updateScene", (scene, changed) => {
  if ( scene.id !== canvas?.scene?.id ) return;
  const flags = changed?.flags?.[MODULE_ID];
  if ( !flags ) return;
  if ( "intro" in flags ) maybePlayIntro(scene);
  if ( "battle" in flags ) HUD.refresh();
  if ( "clima" in flags ) {
    HUD.ensureAmbient();
    ClimateApp.refresh();
  }
});

let lastActing = null;
let actingTimer = null;
function markActing() {
  if ( !isActiveGM() ) return;
  clearTimeout(actingTimer);
  actingTimer = setTimeout(() => {
    if ( !isBattleScene(canvas?.scene) && !setting("animarFora", true) ) return;
    const info = combatInfo(combatOfScene(canvas?.scene));
    const acting = info?.actingId ? info.combatants.find(c => c.id === info.actingId) : null;
    const key = acting ? `${acting.id}|${acting.tokenId}` : null;
    if ( key === lastActing ) return;
    lastActing = key;
    setTurnMarker(acting?.tokenId ?? null, acting?.faction);
    if ( acting ) logEvent({ kind: "turno", text: `${acting.name} começou o turno` });
  }, 180);
}

function onCombat(doc) {
  const combat = doc?.documentName === "Combatant" ? doc.parent : doc;
  try {
    HUD.onCombat(combat);
    markActing();
    TurnControlApp.refresh();
  } catch ( err ) {
    reportError(err, "combate");
  }
}
for ( const hook of ["createCombat", "updateCombat", "createCombatant", "updateCombatant", "deleteCombatant"] ) Hooks.on(hook, onCombat);
Hooks.on("deleteCombat", combat => {
  if ( combat?.scene?.id === canvas?.scene?.id ) {
    HUD.refresh();
    TurnControlApp.refresh();
    if ( isActiveGM() ) {
      lastActing = null;
      hideTurnMarker();
    }
  }
});

function onStats() {
  TurnControlApp.refresh();
  if ( !isBattleScene(canvas?.scene) ) return;
  HUD.onStats();
  watchStats();
}
for ( const hook of ["updateActor", "updateToken", "createToken", "deleteToken", "createActiveEffect", "deleteActiveEffect", "updateActiveEffect"] ) Hooks.on(hook, onStats);

function onSetting(s) {
  const key = String(s?.key ?? "");
  if ( !key.startsWith(`${MODULE_ID}.`) ) return;
  const name = key.slice(MODULE_ID.length + 1);
  if ( ["hudJogadores", "pvInimigos", "ambiente", "jogadoresTurnos"].includes(name) ) {
    HUD.ambientKey = "";
    HUD.refresh();
  }
  if ( name === "batalha" ) BattlePanel.refresh();
}
Hooks.on("updateSetting", onSetting);
Hooks.on("createSetting", onSetting);
Hooks.on("clientSettingChanged", key => {
  if ( [`${MODULE_ID}.ambiente`, `${MODULE_ID}.hudEscala`, `${MODULE_ID}.plaquinhas`].includes(key) ) {
    HUD.ambientKey = "";
    HUD.refresh();
  }
});

Hooks.on("getSceneControlButtons", controls => {
  if ( !isGM() ) return;
  const tokens = controls?.tokens;
  if ( !tokens?.tools ) return;
  tokens.tools.batalhasFU = {
    name: "batalhasFU",
    title: MODULE_TITLE,
    icon: "bfu-ic bfu-ic-swords",
    order: Object.keys(tokens.tools).length,
    button: true,
    visible: true,
    onChange: () => BattlePanel.open()
  };
  tokens.tools.batalhasFUClima = {
    name: "batalhasFUClima",
    title: "Clima e mana da batalha",
    icon: "bfu-ic bfu-ic-cloud-sun-rain",
    order: Object.keys(tokens.tools).length,
    button: true,
    visible: true,
    onChange: () => ClimateApp.open()
  };
  tokens.tools.batalhasFUTurnos = {
    name: "batalhasFUTurnos",
    title: "Turnos da batalha",
    icon: "bfu-ic bfu-ic-hourglass",
    order: Object.keys(tokens.tools).length,
    button: true,
    visible: true,
    onChange: () => TurnControlApp.open()
  };
});
