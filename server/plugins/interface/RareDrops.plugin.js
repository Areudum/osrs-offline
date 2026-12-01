/**
 * Rare drop announcements (custom): a kill's drop of 1 in RARE or rarer gets its own chat line
 * with the table odds, "Rare drop: Dragon warhammer (1/5,000) from Lizardman shaman!", coloured
 * on the rarity scale (rarity.js: Rare blue from 1/400, Epic purple from 1/2,000, Legendary
 * orange from 1/10,000), and 1 in EPIC or rarer also the popup banner in that colour with the
 * Combat Achievement jingle. The odds are the drop table's own (NpcDrops.plugin.js sets each rolled drop's unlisted
 * `chance`), before drop-rate bonuses. Pets keep their own OSRS message and aren't repeated here.
 * Once per account it also turns on OSRS's own loot drop notifications ("Valuable drop: ..."),
 * off by default, at a 100,000 coin threshold; the Settings rows change or turn them off.
 */
const { celebrate } = require("./celebrate");
const Rarity = require("./rarity");

const RARE = 1 / 400;
const EPIC = 1 / 2000;
const LOOT_ON = 5399; // ValueWarnings.plugin.js: loot drop notifications
const LOOT_VALUE = 5400;
const LOOT_DEFAULTS_ATTRIBUTE = "rare-drops:loot-notifications-set";
const LOOT_THRESHOLD = 100_000;

let api;
let petIds = null;

const fmt = (value) => Math.round(value).toLocaleString("en-US");

function isPet(itemId) {
  if (!petIds) {
    const request = { pets: [] };
    api.emitCustomEvent("pets:definitions", request);
    petIds = new Set((request.pets ?? []).flatMap((pet) => [pet.itemId, pet.familyItemId]).filter(Number.isInteger));
  }
  return petIds.has(itemId);
}

/** The announcement for one drop, or null when it isn't rare: { line, popup }. */
function announcement(drop, npcName, itemName) {
  const chance = Number(drop?.chance);
  if (!(chance > 0) || chance > RARE) return null;
  const epic = chance <= EPIC;
  const rarity = Rarity.byChance(chance);
  const odds = `1/${fmt(1 / chance)}`;
  const amount = drop.amount > 1 ? `${fmt(drop.amount)} x ` : "";
  const from = npcName ? ` from ${npcName}` : "";
  return {
    rarity: rarity.key,
    line: `<col=${rarity.colour}>${rarity.name} drop: ${amount}${itemName} (${odds})${from}!</col>`,
    popup: epic ? { title: `${rarity.name} drop!`, text: `${amount}${itemName}<br>${odds}${from}`, big: true, colour: rarity.rgb } : null,
  };
}

function generated({ player, npc, drops }) {
  if (player?.isPlayer?.() !== true || player.isPlayerBot?.() === true || !Array.isArray(drops)) return;
  const npcName = npc?.getDefinition?.()?.getName?.() ?? "";
  for (const drop of drops) {
    if (!drop || isPet(drop.itemId)) continue;
    const name = api.core.ItemDefinition.forId(drop.itemId)?.getName?.() ?? "an item";
    const found = announcement(drop, npcName, name);
    if (!found) continue;
    player.sendMessage(found.line);
    if (found.popup) celebrate(api, player, found.popup);
  }
}

/** Turns on valuable drop notifications once, unless the player already set them up. */
function lootDefaults({ player }) {
  if (player?.isPlayer?.() !== true || player.isPlayerBot?.() === true || player.getAttribute(LOOT_DEFAULTS_ATTRIBUTE) === true) return;
  api.getTaskManager().submit(new api.core.CountdownTask(player, 3, () => {
    const sender = player.getPacketSender();
    if (Number(sender.getVarbit(LOOT_ON)) === 0 && Number(sender.getVarbit(LOOT_VALUE)) === 0) {
      sender.sendVarbit(LOOT_ON, 1);
      sender.sendVarbit(LOOT_VALUE, LOOT_THRESHOLD);
    }
    player.setAttribute(LOOT_DEFAULTS_ATTRIBUTE, true);
  }));
}

module.exports = {
  name: "RareDrops",
  description: "Announces drops of 1 in 400 or rarer with their odds; 1 in 2,000 or rarer also gets the popup banner.",
  _test: { announcement, RARE, EPIC },
  register(pluginApi) {
    api = pluginApi;
    pluginApi.onCustomEvent("npc-drops:generated", generated);
    pluginApi.persistAttribute(LOOT_DEFAULTS_ATTRIBUTE, false);
    pluginApi.onPlayerLogin(lootDefaults);
  },
};
