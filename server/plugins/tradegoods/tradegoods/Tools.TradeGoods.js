"use strict";
/**
 * The tools that work by being owned, and the Core prism.
 *
 * - Everburning coal: a bar takes half the coal, at a furnace, by Superheat Item and in the Blast
 *   Furnace ("smithing:coal"). Away pays what the run used, so it follows.
 * - Moonstone lens: a Runecraft lap away takes its time less a fifth more speed
 *   ("idle-world:runecraft-lap"); live, crafting runes refills your run energy, so the way back is
 *   always run, and the autopilot waits less between loads.
 * - Core prism: five boss cores of a tier become one of the next.
 */
const Common = require("./Common.TradeGoods");

const { coal: COAL, lens: LENS, prism: PRISM } = Common.DATA;

function coal(request) {
  if (Common.owns(request.player, COAL.owned)) request.amount *= COAL.share;
}

function lap(request) {
  if (Common.owns(request.player, LENS.owned)) request.seconds /= 1 + LENS.faster;
}
function experience({ player, skill }) {
  if (skill !== Common.state.core.Skill.RUNECRAFTING || !Common.owns(player, LENS.owned)) return;
  if (player.getRunEnergy() >= 100) return;
  player.setRunEnergy(100);
  player.getPacketSender().sendRunEnergy?.();
}

/** Turns up to `times` lots of cores of a tier into the next one's; returns how many were made. */
function combine(player, tier, times) {
  const [from, to] = [PRISM.cores[tier], PRISM.cores[tier + 1]];
  if (!to || !Common.owns(player, PRISM.owned)) return 0;
  const made = Math.min(times, Math.floor(player.getInventory().getAmount(from) / PRISM.takes));
  if (!(made > 0)) return 0;
  player.getInventory().delete(from, made * PRISM.takes);
  Common.give(player, to, made);
  return made;
}

function prism(event) {
  const { player } = event;
  if (!Common.works(player)) return;
  event.handled = true;
  if (!Common.owns(player, PRISM.owned)) return;
  const held = (id) => player.getInventory().getAmount(id);
  const options = [];
  PRISM.cores.slice(0, -1).forEach((from, tier) => {
    const most = Math.floor(held(from) / PRISM.takes);
    if (!(most > 0)) return;
    const words = (times) => `${times * PRISM.takes} ${Common.itemName(from)} into ${times} ${Common.itemName(PRISM.cores[tier + 1])}`;
    const turn = (times) => () => {
      const made = combine(player, tier, times);
      player.getPacketSender().sendInterfaceRemoval();
      if (made > 0) player.sendMessage(`<col=8fd1ff>The prism turns ${words(made)}.</col>`);
    };
    options.push([words(1), turn(1)]);
    if (most > 1) options.push([words(most), turn(most)]);
  });
  if (!options.length) {
    player.sendMessage(`Carry ${PRISM.takes} boss cores of the same tier to combine them.`);
    return;
  }
  Common.state.api.sendMultiChatboxPrompt(player, "Combine cores", ...options.flat(), "Cancel.", () => player.getPacketSender().sendInterfaceRemoval());
}

function attach(api) {
  api.onCustomEvent("smithing:coal", coal);
  api.onCustomEvent("idle-world:runecraft-lap", lap);
  api.onExperienceGained(experience);
  api.onItemAction(PRISM.name, { Combine: prism });
}

module.exports = { attach, combine };
