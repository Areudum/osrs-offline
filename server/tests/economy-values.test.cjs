// node --test tests/economy-values.test.cjs (no build needed: data only)
// One value scale (plugins/economy): reward tables rise with effort. Collection log milestones and
// achievement tiers each pay more than the step before, Boss Token Store prices sit near a boss
// token's value, and task board rewards grow from daily to weekly.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const Values = require("../plugins/economy/Values");

const worth = (stacks) => stacks.reduce((sum, [id, amount]) => {
  const unit = Values.unitValue(id);
  assert.ok(unit > 0, `item ${id} has a value`);
  return sum + unit * amount;
}, 0);

test("collection log milestones each pay more than the last", () => {
  const { milestones } = require("../plugins/clogrewards/data/clog-rewards.json");
  let previous = 0;
  for (const milestone of milestones) {
    const value = worth(milestone.rewards);
    assert.ok(value > previous, `${milestone.slots} slots: ${value} > ${previous}`);
    assert.ok(previous === 0 || value <= previous * 3.5, `${milestone.slots} slots: no spike (${value} vs ${previous})`);
    previous = value;
  }
});

test("achievement tiers each pay more than the last", () => {
  const { rewards } = require("../plugins/achievements/data/achievements.json");
  let previous = 0;
  rewards.forEach((tier, index) => {
    const value = worth(tier.items);
    assert.ok(value > previous, `tier ${index}: ${value} > ${previous}`);
    previous = value;
  });
});

test("Boss Token Store tradeables cost about a boss token's worth each", () => {
  const prices = require("../../server/data/definitions/item-prices.json").data;
  const hub = require("../plugins/world/data/edgeville-hub.json");
  const store = hub.shops.find((shop) => shop.role === "store-boss");
  const byName = new Map();
  for (const item of require("../data/definitions/item-gameplay.json")) if (!byName.has(item.name)) byName.set(item.name, item.id);
  const ids = Object.fromEntries(store.items.map((entry) => [String(entry), /^\d+$/.test(String(entry)) ? Number(entry) : byName.get(entry)]));
  const token = Values.unitValue(50014);
  for (const [name, id] of Object.entries(ids)) {
    const quote = prices[String(id)];
    if (!quote || !store.prices[name]) continue;
    const ge = Math.max(quote.high || 0, quote.low || 0);
    const perToken = ge / store.prices[name];
    assert.ok(perToken > token * 0.6 && perToken < token * 1.6, `${name}: ${Math.round(perToken)} gp a token (a token is ${token})`);
  }
});

test("a weekly task pays more than a daily one of the same kind", () => {
  const data = require("../plugins/taskboard/data/task-board.json");
  for (const kind of Object.keys(data.tokens)) {
    const pay = (period) => worth([[data.tokens[kind], data.periods[period].reward], [data.periods[period].key, 1], [995, data.periods[period].coins[kind]]]);
    assert.ok(pay("weekly") > pay("daily") * 2, kind);
  }
});

test("the token stores no longer sell the junk: bags, rock cakes, key halves", () => {
  const hub = require("../plugins/world/data/edgeville-hub.json");
  const all = hub.shops.filter((shop) => shop.role.startsWith("store-")).flatMap((shop) => shop.items.map(String));
  for (const junk of ["Dwarven rock cake", "Coal bag", "Log basket", "Loop half of key", "Crystal key", "Overload (+)(4)", "Molch pearl"]) {
    assert.ok(!all.includes(junk), junk);
  }
});
