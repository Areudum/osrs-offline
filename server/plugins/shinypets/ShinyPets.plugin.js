/**
 * Shiny pets (custom, the Boss Token Store's cosmetic chase): a Shiny pet dye used on a pet item,
 * or on the pet following you, makes that pet shiny for good. A shiny pet follows you named
 * "Shiny <pet>" and gives off sparkles every few seconds. Saved per character as the pets' item ids.
 *
 * "shiny-pets:make-shiny" { player, itemId } -> done: makes that pet shiny without a dye (the Idle
 * World's fourth boss mastery star, plugins/bossmastery Rewards.BossMastery.js).
 */
const DYE_ID = 50026;
const ATTRIBUTE = "shiny-pets:pets"; // [pet item id]
const SPARKLE = 4406; // vfx_tfa_small_chest_sparkles
const SPARKLE_TICKS = 4;

let api;
let core;
let byItem = null; // pet item id -> pet
let byNpc = null; // follower npc id -> pet

function pets() {
  if (byItem) return;
  const request = { pets: [] };
  api.emitCustomEvent("pets:definitions", request);
  byItem = new Map();
  byNpc = new Map();
  for (const pet of request.pets ?? []) {
    if (Number.isInteger(pet.itemId) && !byItem.has(pet.itemId)) byItem.set(pet.itemId, pet);
    if (Number.isInteger(pet.petId) && !byNpc.has(pet.petId)) byNpc.set(pet.petId, pet);
  }
}

const shinyList = (player) => (Array.isArray(player.getAttribute(ATTRIBUTE)) ? player.getAttribute(ATTRIBUTE) : []);
const isShiny = (player, itemId) => shinyList(player).includes(itemId);
const nameOf = (itemId) => core.ItemDefinition.forId(itemId)?.getName?.() ?? "pet";

/** Uses one dye on the pet whose item is `itemId`; true when it took. */
function dye(player, itemId) {
  pets();
  if (!byItem.has(itemId)) {
    player.sendMessage("The dye only works on pets.");
    return false;
  }
  if (isShiny(player, itemId)) {
    player.sendMessage(`Your ${nameOf(itemId)} is already shiny.`);
    return false;
  }
  player.getInventory().delete(DYE_ID, 1);
  player.setAttribute(ATTRIBUTE, [...shinyList(player), itemId]);
  player.sendMessage(`<col=ffd700>Your ${nameOf(itemId)} is now shiny!</col>`);
  return true;
}

/** "shiny-pets:make-shiny": a pet made shiny for free. done stays false for a non-pet or one already shiny. */
function makeShiny(request) {
  pets();
  const { player, itemId } = request ?? {};
  if (!player || !byItem.has(itemId) || isShiny(player, itemId)) return;
  player.setAttribute(ATTRIBUTE, [...shinyList(player), itemId]);
  request.done = true;
}

function itemOnItem(event) {
  const { player, usedItemId, usedWithItemId } = event;
  if (usedItemId !== DYE_ID && usedWithItemId !== DYE_ID) return;
  dye(player, usedItemId === DYE_ID ? usedWithItemId : usedItemId);
  event.handled = true;
}

function currentPet(player) {
  const request = { player, pet: null };
  api.emitCustomEvent("pets:current", request);
  return request.pet;
}

function itemOnNpc(event) {
  const { player, target } = event;
  const itemId = event.itemId ?? event.item?.getId?.();
  if (itemId !== DYE_ID) return;
  pets();
  const follower = currentPet(player);
  const pet = follower && follower === target ? byNpc.get(target.getId()) : null;
  if (!pet) {
    player.sendMessage("Use the dye on your own pet, or on its item.");
  } else if (dye(player, pet.itemId)) {
    named.delete(target);
  }
  event.handled = true;
}

const named = new WeakSet(); // followers already given their shiny name

/** Every few ticks: each shiny follower sparkles (and carries its shiny name). */
function tick() {
  pets();
  for (const player of api.getWorld().getPlayers()) {
    if (!player || shinyList(player).length === 0) continue;
    const follower = currentPet(player);
    const pet = follower ? byNpc.get(follower.getId()) : null;
    if (!pet || !isShiny(player, pet.itemId)) continue;
    if (!named.has(follower)) {
      follower.setTypeCustomisation?.({ name: `Shiny ${follower.getDefinition?.()?.getName?.() ?? nameOf(pet.itemId)}` });
      named.add(follower);
    }
    follower.performGraphic(new core.Graphic(SPARKLE));
  }
}

module.exports = {
  name: "ShinyPets",
  description: "Shiny pets: a Shiny pet dye (Boss Token Store) makes a pet shiny: renamed and sparkling while it follows you.",
  _test: { dye, isShiny, tick, makeShiny, DYE_ID },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    pluginApi.persistAttribute(ATTRIBUTE, []);
    pluginApi.onItemOnItem(itemOnItem);
    pluginApi.onItemOnNpc(itemOnNpc);
    pluginApi.onCustomEvent("shiny-pets:make-shiny", makeShiny);
    pluginApi.onServerStartup(() => {
      const task = new core.Task(SPARKLE_TICKS);
      task.execute = tick;
      api.getTaskManager().submit(task);
    });
  },
};
