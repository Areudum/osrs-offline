/**
 * Gear unlocks' skilling outfits (Idle World only): training a skill finds its outfit a piece at a
 * time, always the first piece of the set (in data order) the player doesn't own, until they own
 * them all. About one piece every `outfitMinutes` of training, whatever the method: the chance is
 * by time, not by action, so a fast action (a pickpocket) and a slow one (a runecrafting trip)
 * find pieces at the same pace.
 * - Live: each XP drop of the skill counts the time since its previous drop, at most
 *   `outfitGapSeconds` (so standing still never counts), as a chance of that time over
 *   `outfitMinutes`. Lamp, quest and other one-off XP doesn't count.
 * - Away: "idle:paid-out" counts every minute of the run for each outfit skill it trained, rolled
 *   minute by minute; the pieces go to the bank and onto the Welcome back recap.
 */
const Common = require("./Common.GearUnlocks");
const RewardScope = require("../../idle/RewardScope.Idle");

const MINUTE_MS = 60_000;
const COLOUR = "a35400";
const lastXp = new WeakMap(); // player -> Map(skill name -> Date.now() of its last XP drop)
/** Tests force the roll: (skillName) -> true finds a piece. */
let forced = null;

const outfitOf = (skillName) => Common.outfitEntries().find((outfit) => outfit.skill === skillName) ?? null;
const chancePerMs = () => 1 / (Common.DATA.outfitMinutes * MINUTE_MS);

/** The first piece of the outfit the player doesn't own, or null when the set is complete. */
function nextPiece(player, outfit) {
  return outfit.pieces.find((piece) => Number.isInteger(piece.id) && !Common.owns(player, piece.name)) ?? null;
}

/** The pieces owned of an outfit, for the window: [owned, total]. */
function progress(player, outfit) {
  return [outfit.pieces.filter((piece) => Common.owns(player, piece.name)).length, outfit.pieces.length];
}

/** Gives the next missing piece; returns it, or null when the set is complete. */
function award(player, outfit) {
  const piece = nextPiece(player, outfit);
  if (!piece) return null;
  Common.giveItem(player, piece.id);
  Common.api.emitCustomEvent("collection-log:obtain", { player, itemId: piece.id, amount: 1 });
  return piece;
}

function rolls(skillName, ms) {
  if (forced) return forced(skillName) === true;
  return Math.random() < ms * chancePerMs();
}

/** onExperienceGained: live training. */
function experienceGained({ player, skill, experience }) {
  if (!Common.isRealPlayer(player) || !(experience > 0) || RewardScope.active()) return;
  const name = skill?.getName?.();
  const outfit = name ? outfitOf(name) : null;
  if (!outfit) return;
  const lamp = { player, lamp: false };
  Common.api.emitCustomEvent("rewards:lamp-xp", lamp);
  if (lamp.lamp) return;
  const now = Date.now();
  const times = lastXp.get(player) ?? new Map();
  lastXp.set(player, times);
  const since = times.has(name) ? now - times.get(name) : 0;
  times.set(name, now);
  const counted = Math.max(0, Math.min(since, Common.DATA.outfitGapSeconds * 1000));
  if (!(counted > 0) || !nextPiece(player, outfit) || !rolls(name, counted)) return;
  const piece = award(player, outfit);
  if (piece) player.sendMessage(`<col=${COLOUR}>Gear unlock: you find a ${piece.name} while training ${name}! It's in your bank.</col>`);
}

/** The pieces `minutes` of training `skillName` finds while away. */
function awayPieces(player, skillName, minutes) {
  const outfit = outfitOf(skillName);
  const found = [];
  if (!outfit) return found;
  for (let minute = 0; minute < Math.floor(minutes) && nextPiece(player, outfit); minute++) {
    if (!rolls(skillName, MINUTE_MS)) continue;
    const piece = award(player, outfit);
    if (piece) found.push(piece);
  }
  return found;
}

/** "idle:paid-out" { player, minutes, result }: an away run's time, for each outfit skill it trained. */
function paidOut({ player, minutes, result }) {
  if (!Common.isRealPlayer(player) || !(minutes > 0) || !result) return;
  const trained = new Set((result.levels ?? []).filter(([, amount]) => amount > 0).map(([name]) => name));
  const lines = [];
  for (const skillName of trained) {
    for (const piece of awayPieces(player, skillName, minutes)) {
      lines.push(`Gear unlock: ${piece.name} (${skillName}), in your bank.`);
      if (result.made instanceof Map) result.made.set(piece.id, (result.made.get(piece.id) ?? 0) + 1);
    }
  }
  if (lines.length) result.extras = [...(result.extras ?? []), ...lines];
}

function attach(pluginApi) {
  pluginApi.onExperienceGained(experienceGained);
  pluginApi.onCustomEvent("idle:paid-out", paidOut);
}

module.exports = { attach, nextPiece, progress, award, awayPieces, paidOut, experienceGained, outfitOf, force: (fn) => { forced = fn; } };
