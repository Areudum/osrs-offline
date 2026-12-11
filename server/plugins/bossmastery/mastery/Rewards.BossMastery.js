/**
 * Mastery star rewards in the Idle World (custom, IDLE_WORLD=1 only; data/idle-stars.json):
 * - at `trophy.star` stars a boss gives its trophy, once: a golden statue of the boss's pet (a
 *   golden statuette for a boss with no pet), an item of its own to keep or show off;
 * - at `shinyStar` stars the boss's pet turns shiny for good (ShinyPets.plugin.js), whether you
 *   have the pet yet or not; a boss with no pet gives a Shiny pet dye instead.
 * Both come from "boss-mastery:star" { player, boss, star, kills }, which Kills.BossMastery.js
 * emits for each star crossed (away kills too); at login, stars reached before these rewards
 * existed pay theirs.
 *
 * "boss-mastery:trophy-of" { boss } -> itemId: the boss's trophy item (the Boss log).
 */
const Data = require("./Data.BossMastery");
const Kills = require("./Kills.BossMastery");

const TROPHY = Data.STARS.trophy;
const SHINY_STAR = Data.STARS.shinyStar;
const SHINY_DYE = 50026;
const GIVEN_ATTRIBUTE = "boss-mastery:star-rewards"; // { boss: [star, ...] }: given once each
const GOLD_OUTLINE = 0xffc020;

const trophies = new Map(TROPHY.bosses.map(([boss, pet], index) => [boss, { id: TROPHY.baseId + index, pet }]));

let api;
let core;

/** "The Mimic" for "Mimic, The"; "Dagannoth Prime" for "DK: Prime". */
function displayName(boss) {
  const swapped = /^(.*), The$/.exec(boss);
  if (swapped) return `The ${swapped[1]}`;
  return boss.replace(/^DK: /, "Dagannoth ").replace(/^(CM|HM|XM|EM): (.*)$/, (_, mode, rest) =>
    `${rest} (${{ CM: "Challenge Mode", HM: "Hard Mode", XM: "Expert Mode", EM: "Entry Mode" }[mode]})`);
}

/** The "custom-items" rows for the trophies: the boss's pet drawn in gold (Gilded.plugin.js's look). */
function trophyRows() {
  const rows = [];
  for (const [boss, trophy] of trophies) {
    rows.push({
      id: trophy.id,
      baseItemId: trophy.pet ?? TROPHY.fallbackItem,
      objType: {
        name: `${displayName(boss)} trophy`,
        examine: `A golden trophy for ${TROPHY.star} mastery stars against ${displayName(boss)}.`,
        gilded: true, iconOutline: GOLD_OUTLINE,
        inventoryActions: [null, null, null, null, "Drop"],
      },
      itemDef: { tradeable: false, value: 1 },
    });
  }
  return rows;
}

const trophyOf = (boss) => trophies.get(boss)?.id ?? null;

function given(player, boss) {
  const all = player.getAttribute(GIVEN_ATTRIBUTE);
  return Array.isArray(all?.[boss]) ? all[boss] : [];
}

function markGiven(player, boss, star) {
  const all = player.getAttribute(GIVEN_ATTRIBUTE);
  const next = all && typeof all === "object" ? { ...all } : {};
  next[boss] = [...given(player, boss), star];
  player.setAttribute(GIVEN_ATTRIBUTE, next);
}

function give(player, itemId) {
  const inventory = player.getInventory();
  if (inventory.getFreeSlots() > 0) inventory.adds(itemId, 1);
  else player.getBank(core.Bank.getTabForItem(player, itemId)).add(new core.Item(itemId, 1), true);
}

/** The boss's pet item id, if it has one. */
function petOf(boss) {
  const request = { name: boss, itemId: null };
  api.emitCustomEvent("pet-perks:boss-pet", request);
  return Number.isInteger(request.itemId) ? request.itemId : trophies.get(boss)?.pet ?? null;
}

function giveTrophy(player, boss) {
  const itemId = trophyOf(boss);
  if (itemId === null) return false;
  give(player, itemId);
  player.sendMessage(`<col=ff981f>${displayName(boss)}: you earn its trophy for ${TROPHY.star} mastery stars.</col>`);
  return true;
}

function giveShiny(player, boss) {
  const pet = petOf(boss);
  const request = { player, itemId: pet, done: false };
  if (pet !== null) api.emitCustomEvent("shiny-pets:make-shiny", request);
  if (request.done) {
    player.sendMessage(`<col=ffd700>${displayName(boss)}: ${SHINY_STAR} mastery stars make its pet shiny for good!</col>`);
  } else {
    give(player, SHINY_DYE);
    player.sendMessage(`<col=ffd700>${displayName(boss)}: ${SHINY_STAR} mastery stars earn you a free Shiny pet dye.</col>`);
  }
  return true;
}

/** "boss-mastery:star" { player, boss, star }: pays that star's reward, once. */
function starReached({ player, boss, star }) {
  if (!player || !trophies.has(boss) || given(player, boss).includes(star)) return;
  let paid = false;
  if (star === TROPHY.star) paid = giveTrophy(player, boss);
  else if (star === SHINY_STAR) paid = giveShiny(player, boss);
  if (paid) markGiven(player, boss, star);
}

/** At login: stars reached before the rewards existed (or before a save was moved) pay theirs. */
function catchUp(player) {
  for (const boss of trophies.keys()) {
    const stars = Data.reached(Kills.killsOf(player, boss), boss);
    for (const star of [TROPHY.star, SHINY_STAR]) if (stars >= star) starReached({ player, boss, star });
  }
}

const isRealPlayer = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.persistAttribute(GIVEN_ATTRIBUTE, {});
  pluginApi.registerDefinitionSource("custom-items", { name: "boss-mastery-trophies", load: trophyRows });
  pluginApi.onCustomEvent("boss-mastery:star", starReached);
  pluginApi.onPlayerLogin(({ player }) => isRealPlayer(player) && catchUp(player));
  pluginApi.onCustomEvent("boss-mastery:trophy-of", (request) => { request.itemId = trophyOf(request?.boss); });
}

module.exports = { attach, trophyOf, trophyRows, displayName, GIVEN_ATTRIBUTE, _test: { starReached, catchUp } };
