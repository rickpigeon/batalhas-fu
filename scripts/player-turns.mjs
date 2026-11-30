/**
 * Batalhas FU: players start and end ("pass") the turns of their characters.
 *
 * World setting "jogadoresTurnos":
 *   nao       only the GM drives the turns (as before 1.4)
 *   proprio   a player drives the combatants whose actor they own
 *   grupo     a player drives any party combatant (friendly), owned or not
 *
 * A player never writes to the combat: the click becomes a query to the active GM
 * (CONFIG.queries["batalhas-fu.turno"]), the GM checks the request again against the live combat and then
 * calls the system's own startTurn/endTurn (FUCombat), exactly like the GM's turn bar does.
 */
import { FRIENDLY, MODULE_ID, MODULE_TITLE, TURN_MODES, pick } from "./constants.mjs";
import { setting } from "./store.mjs";
import { combatInfo, combatOfScene, endTurnOf, startTurnOf } from "./fu-data.mjs";
import { reportError } from "./errors.mjs";

export const TURN_QUERY = `${MODULE_ID}.turno`;

export const turnMode = () => pick(setting("jogadoresTurnos", "proprio"), TURN_MODES, "proprio");

/** Can this user drive this combatant's turns? `c` is an entry of combatInfo(). */
export function canDrive(user, c, mode = turnMode()) {
  if ( !user || !c ) return false;
  if ( user.isGM ) return true;
  if ( mode === "nao" || c.hidden ) return false;
  let owner = false;
  try {
    owner = Boolean(c.actor?.testUserPermission?.(user, "OWNER"));
  } catch ( err ) { /* no actor */ }
  return owner || (mode === "grupo" && c.faction === FRIENDLY);
}

/**
 * What this (non-GM) user can do right now, or null when nothing is theirs.
 * @returns {{end: object|null, start: object[]}|null}  end: the acting combatant they drive;
 *          start: their combatants that may begin a turn now (their side's turn, turns left, standing)
 */
export function turnChoices(info, user = game.user) {
  if ( !info?.started || !user || user.isGM ) return null;
  const mode = turnMode();
  if ( mode === "nao" ) return null;
  const mine = info.combatants.filter(c => canDrive(user, c, mode));
  if ( !mine.length ) return null;
  if ( info.actingId ) return { end: mine.find(c => c.id === info.actingId) ?? null, start: [] };
  const start = mine.filter(c => c.left > 0 && !c.defeated && (!info.faction || c.faction === info.faction));
  return { end: null, start };
}

const REASONS = {
  gone: "o combate não existe mais.",
  notStarted: "o combate ainda não começou.",
  notYours: "esse combatente não é seu (veja a configuração \"Jogadores começam e passam os turnos\").",
  notActing: "esse turno já foi encerrado.",
  busy: "alguém já está agindo; espere o turno acabar.",
  noTurns: "esse personagem não tem mais turnos nesta rodada.",
  otherSide: "agora é a vez dos inimigos.",
  noGM: "nenhum mestre está conectado para mudar o turno.",
  error: "não deu para mudar o turno (veja o console do mestre)."
};

const fail = reason => ({ ok: false, reason });

/** GM side: check the request against the live combat, then drive the system's combat. */
export async function handleTurnQuery(data = {}) {
  if ( !game.user?.isGM ) return fail("error");
  try {
    const user = game.users.get(data.userId);
    const combat = game.combats?.get(data.combatId);
    if ( !user || !combat ) return fail("gone");
    const info = combatInfo(combat);
    if ( !info?.started ) return fail("notStarted");
    const c = info.combatants.find(x => x.id === data.combatantId);
    if ( !c || !canDrive(user, c) ) return fail("notYours");
    if ( data.action === "end" ) {
      if ( info.actingId !== c.id ) return fail("notActing");
      await endTurnOf(combat, c.id);
      return { ok: true };
    }
    if ( data.action === "start" ) {
      if ( info.actingId ) return fail("busy");
      if ( c.left <= 0 || c.defeated ) return fail("noTurns");
      if ( info.faction && c.faction !== info.faction ) return fail("otherSide");
      await startTurnOf(combat, c.id);
      return { ok: true };
    }
    return fail("error");
  } catch ( err ) {
    console.error(`${MODULE_ID} | turno`, err);
    return fail("error");
  }
}

let pending = false;

/** Player side: ask the active GM to start or end a turn ("start" | "end"). */
export async function requestTurn(action, combatantId, combat = combatOfScene(canvas?.scene)) {
  if ( pending || !combat || !combatantId ) return null;
  pending = true;
  try {
    const payload = { action, combatId: combat.id, combatantId, userId: game.user.id };
    let res;
    if ( game.user.isGM ) res = await handleTurnQuery(payload);
    else {
      const gm = game.users.activeGM;
      if ( !gm ) res = fail("noGM");
      else res = await gm.query(TURN_QUERY, payload, { timeout: 10000 });
    }
    if ( !res?.ok ) ui.notifications.warn(`${MODULE_TITLE}: ${REASONS[res?.reason] ?? REASONS.error}`);
    return res;
  } catch ( err ) {
    reportError(err, "turno");
    return null;
  } finally {
    pending = false;
  }
}

/** Keybinding: start the only available turn, or pass the turn being played. */
export function passMyTurn() {
  const combat = combatOfScene(canvas?.scene);
  const info = combatInfo(combat);
  if ( !info?.started ) return false;
  if ( game.user.isGM ) {
    if ( info.actingId ) endTurnOf(combat, info.actingId);
    return Boolean(info.actingId);
  }
  const ch = turnChoices(info);
  if ( ch?.end ) {
    requestTurn("end", ch.end.id, combat);
    return true;
  }
  if ( ch?.start.length === 1 ) {
    requestTurn("start", ch.start[0].id, combat);
    return true;
  }
  if ( ch?.start.length > 1 ) {
    ui.notifications.info(`${MODULE_TITLE}: clique na barra de turnos no retrato de quem vai agir.`);
    return true;
  }
  return false;
}
