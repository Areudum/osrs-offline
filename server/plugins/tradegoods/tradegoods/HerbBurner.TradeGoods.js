"use strict";
/**
 * The Herb burner's window: the herbs in the bag and bank, by kind, a tap to pick the ones to burn,
 * then Burn. A herb gives a share of the XP of the first potion it makes (data/trade-goods.json), clean
 * or grimy, noted or not, once your Herblore is high enough to clean it. The XP is a one-off: idle mode
 * doesn't take it for a run to repeat while you're away.
 */
const { createKitWindow } = require("../../interface/designKit");
const RewardScope = require("../../idle/RewardScope.Idle");
const HERBLORE = require("../../skills/data/herblore.json");
const Common = require("./Common.TradeGoods");

const DATA = Common.DATA.burner;
const GROUP_ID = 30088;

let herbs = null;
/** Every herb: { clean, name, level, xp (one burned), ids: [clean, grimy and their notes] }. */
function all() {
  if (herbs) return herbs;
  const { CacheDefinitions, ItemDefinition } = Common.state.core;
  herbs = HERBLORE.herbs.map((herb) => {
    const potion = firstPotion(herb.clean);
    const plain = [CacheDefinitions.getObjId(herb.clean), CacheDefinitions.getObjId(herb.grimy)];
    const notes = plain.map((id) => ItemDefinition.forId(id)?.getNoteId?.() ?? -1).filter((id) => id > 0 && !plain.includes(id));
    return { clean: plain[0], name: Common.itemName(plain[0]), level: herb.level, xp: potion * DATA.xpShare, ids: [...plain, ...notes] };
  });
  return herbs;
}
/** The XP of the lowest-level potion a clean herb makes. */
function firstPotion(clean) {
  const base = HERBLORE.recipes.find((recipe) => recipe.ingredients.some(([id]) => id === clean) && recipe.ingredients.some(([id]) => id === "vial_water"));
  const made = HERBLORE.recipes.filter((recipe) => recipe.xp > 0 && !recipe.questKey && recipe.ingredients.some(([id]) => id === base?.product));
  return made.sort((a, b) => a.level - b.level)[0]?.xp ?? 0;
}

const amountOf = (player, herb) => herb.ids.reduce((sum, id) => sum + Common.held(player, id), 0);
const levelOf = (player) => player.getSkillManager().getMaxLevel(Common.state.core.Skill.HERBLORE);
/** The herbs a player has: { ...herb, amount, open (their level burns it) }. */
function held(player) {
  const level = levelOf(player);
  return all().map((herb) => ({ ...herb, amount: amountOf(player, herb), open: level >= herb.level })).filter((herb) => herb.amount > 0);
}

/** Burns every herb of these kinds (clean ids) from bag and bank; returns { burned, xp }. */
function burn(player, picked) {
  const done = { burned: 0, xp: 0 };
  if (!Common.owns(player, DATA.owned)) return done;
  for (const herb of held(player)) {
    if (!picked.includes(herb.clean) || !herb.open) continue;
    const taken = herb.ids.reduce((sum, id) => sum + Common.take(player, id, Common.held(player, id)), 0);
    done.burned += taken;
    done.xp += taken * herb.xp;
  }
  if (done.xp > 0) RewardScope.run(player, () => player.getSkillManager().addExperiences(Common.state.core.Skill.HERBLORE, done.xp));
  return done;
}

const WINDOW = createKitWindow({
  groupId: GROUP_ID,
  title: "Herb burner",
  footHeight: 38,
  draw(pen, { player, view }) {
    const list = held(player);
    const picked = (view.picked ??= []);
    if (view.said) pen.card({ look: "done" }, (c) => c.line(view.said, { color: "lime", lines: 2 }));
    if (!list.length) {
      pen.empty("You have no herbs in your bag or bank.");
      return;
    }
    pen.line("Tap the herbs to burn. All of that kind go, from bag and bank.", { color: "muted", lines: 2, gap: 6 });
    pen.grid(list, { minWidth: 210, height: 46, gap: 5 }, (cell, herb) => {
      const on = picked.includes(herb.clean);
      cell.panel(0, 0, cell.width, cell.height, !herb.open ? "off" : on ? "on" : "card");
      cell.item(herb.clean, 7, 7, { faint: !herb.open });
      cell.text(herb.name, 50, 5, cell.width - 58, 16, { font: "bold", color: herb.open ? "orange" : "muted" });
      cell.text(herb.open ? `${Common.fmt(herb.amount)} for ${Common.fmt(herb.amount * herb.xp)} XP` : `Needs level ${herb.level} Herblore`, 50, 24, cell.width - 58, 16, { color: herb.open ? "text" : "muted" });
      if (herb.open) cell.hit(0, 0, cell.width, cell.height, () => { view.said = null; view.picked = on ? picked.filter((id) => id !== herb.clean) : [...picked, herb.clean]; });
    });
  },
  foot(pen, { player, view }) {
    const chosen = held(player).filter((herb) => herb.open && (view.picked ?? []).includes(herb.clean));
    const amount = chosen.reduce((sum, herb) => sum + herb.amount, 0);
    const xp = chosen.reduce((sum, herb) => sum + herb.amount * herb.xp, 0);
    pen.button(amount > 0 ? `Burn ${Common.fmt(amount)} for ${Common.fmt(xp)} XP` : "Pick herbs to burn", 0, 0, pen.width, 38, amount > 0 ? () => {
      const done = burn(player, view.picked);
      view.picked = [];
      view.said = `Burned ${Common.fmt(done.burned)} herbs for ${Common.fmt(done.xp)} Herblore XP.`;
    } : null, { tone: "primary" });
  },
});

function open(player) {
  WINDOW.open(player, { picked: [], said: null });
}
function clicked(event) {
  if (!Common.works(event.player)) return;
  event.handled = true;
  if (Common.owns(event.player, DATA.owned)) open(event.player);
}

function attach(api) {
  WINDOW.attach(api);
  api.onItemAction(DATA.name, { Burn: clicked });
  api.onCustomEvent("herb-burner:open", ({ player }) => { if (Common.works(player)) open(player); });
}

module.exports = { attach, open, held, burn, WINDOW };
