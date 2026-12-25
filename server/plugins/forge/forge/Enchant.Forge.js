/**
 * The forge window's Enchant tab (Idle World): your forged weapons of tier III and up, and a page for
 * each with the enchantments and the Twin-soul gem. A full weapon asks which one to replace first. What
 * they do and how they're kept is plugins/tradegoods (Enchantments.TradeGoods.js).
 */
const { tint } = require("../../interface/designKit");
const IdleWorld = require("../../idleworld/IdleWorld");
const Enchantments = require("../../tradegoods/tradegoods/Enchantments.TradeGoods");

const { DATA, KINDS, listOf, slotsOf, nameOf } = Enchantments;
const TAB = "Enchant";
const TONE = { tide: 0x7fd0ff, ember: 0xff9a4a, frost: 0xb9e8ff };
const WHERE = { bag: "In your bag", worn: "Worn", bank: "In your bank" };

const active = () => IdleWorld.active();
const coloured = (kind) => tint(TONE[kind], nameOf(kind));
/** "Tide and Frost", or what it could still hold. */
const words = (item) => {
  const list = listOf(item);
  return list.length ? list.map(coloured).join(" and ") : tint("muted", slotsOf(item) > 1 ? "Room for two" : "Not enchanted");
};
/** The picked weapon where it is now, or null once it's gone. */
const found = (player, item) => Enchantments.weapons(player).find((entry) => entry.item === item) ?? null;
const itemName = (item) => item.getDefinition().getName();

function drawList(pen, ctx, look) {
  const list = Enchantments.weapons(ctx.player);
  if (!list.length) {
    pen.empty("Forge a weapon to tier III first. Then you can put a Tide, Ember or Frost enchantment on it here.");
    return;
  }
  pen.pages(list, ctx.view, { ...look, most: 39 }, (cell, { item, where }) => {
    cell.panel(0, 0, cell.width, cell.height, listOf(item).length ? "done" : "card");
    cell.item(item.getId(), 7, 18);
    cell.text(itemName(item), 50, 3, cell.width - 58, 32, { font: "bold", color: "orange", lines: 2 });
    cell.text(words(item), 50, 35, cell.width - 58, 15);
    cell.text(WHERE[where], 50, 50, cell.width - 58, 14, { font: "small", color: "muted" });
    cell.hit(0, 0, cell.width, cell.height, () => ctx.show({ ...ctx.view, weapon: item, asking: null, said: null }), { go: true });
  });
}

function drawWeapon(pen, ctx) {
  const { player, view } = ctx;
  const entry = found(player, view.weapon);
  if (!entry) {
    pen.empty("That weapon isn't here any more.");
    return;
  }
  const { item, where } = entry;
  const list = listOf(item);
  const full = list.length >= slotsOf(item);
  const reach = where !== "bank";
  pen.card({}, (c) => {
    c.slot(0, 0, 60, 60, { item: item.getId() });
    const text = c.at(72, 2);
    text.line(itemName(item), { font: "bold", color: "orange", lines: 2, gap: 3 });
    text.line(words(item), { gap: 3 });
    text.line(reach ? `Holds ${slotsOf(item) > 1 ? "two" : "one"}` : "Take it out of your bank first", { color: reach ? "muted" : "red" });
    c.y = Math.max(60, text.y);
  });
  const done = (reason, good) => {
    Object.assign(view, { asking: null, said: { good: !reason, words: reason ?? good } });
    player.sendMessage(reason ?? good);
  };
  const put = (kind, replaced) => () => done(Enchantments.put(player, item, kind, replaced), `Your ${itemName(item)} now has the ${nameOf(kind)} enchantment.`);
  if (view.asking) {
    pen.card({ look: "on" }, (c) => {
      c.line(`Put ${nameOf(view.asking)} in place of ${list.length > 1 ? "which one" : nameOf(list[0])}? The old one is lost.`, { lines: 3, gap: 8 });
      c.buttons([...list.map((kind) => ({ words: `Replace ${nameOf(kind)}`, tone: "danger", fn: put(view.asking, kind) })), { words: "Keep", fn: () => { view.asking = null; } }]);
    });
  }
  if (view.said) pen.card({ look: view.said.good ? "done" : "card" }, (c) => c.line(view.said.words, { color: view.said.good ? "lime" : "red", lines: 3 }));
  const carried = (id) => player.getInventory().getAmount(id);
  const rows = [
    ...KINDS.map((kind) => ({
      icon: DATA.kinds[kind].item, name: `${nameOf(kind)} enchantment`, about: DATA.kinds[kind].effect, on: list.includes(kind),
      // A full weapon asks first, but only with the enchantment at hand.
      fn: full && carried(DATA.kinds[kind].item) > 0 ? () => Object.assign(view, { asking: kind, said: null }) : put(kind),
    })),
    { icon: DATA.gem, name: "Twin-soul gem", about: "This weapon can hold two enchantments.", on: slotsOf(item) > 1,
      fn: () => done(Enchantments.setGem(player, item), `Your ${itemName(item)} can now hold two enchantments.`) },
  ];
  pen.heading("Enchantments", "Carry these");
  pen.grid(rows, { minWidth: 300, height: 58, gap: 5 }, (cell, row) => {
    const have = carried(row.icon);
    cell.panel(0, 0, cell.width, cell.height, row.on ? "done" : "card");
    cell.item(row.icon, 7, 13, { faint: !row.on && have < 1 });
    cell.text(row.name, 50, 5, cell.width - 140, 16, { font: "bold", color: "orange" });
    cell.text(row.about, 50, 23, cell.width - 140, 30, { lines: 2, valign: "top" });
    if (row.on) cell.text("On it", cell.width - 84, 0, 76, cell.height, { align: "centre", color: "lime" });
    else {
      cell.button("Put on", cell.width - 84, 6, 76, 28, reach ? row.fn : null, { tone: "primary", dim: have < 1 });
      cell.text(`You have ${have}`, cell.width - 84, 37, 76, 15, { font: "small", align: "centre", color: have > 0 ? "lime" : "muted" });
    }
  });
}

module.exports = { TAB, active, drawList, drawWeapon };
