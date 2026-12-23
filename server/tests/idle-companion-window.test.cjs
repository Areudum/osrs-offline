// Run after `yarn build`: node --test tests/idle-companion-window.test.cjs
// The companion's window (plugins/companion/companion/Window.Companion.js) on a phone and a desktop: every view
// fits, no words are cut or over each other, and the clicks do what they say.
const assert = require("node:assert/strict");
const { before, after, test } = require("node:test");
const at = require("./helpers/idle-companion.cjs");
const { textsOf, press, plain } = require("./helpers/kit-window.cjs");

const { player, beat, medal, companion, bank, banked, BOSS } = at;
const SIZES = [{ width: 440, height: 334 }, { width: 440, height: 780 }, { width: 512, height: 334 }, { width: 512, height: 900 }, { width: 640, height: 700 }];
const KODAI = { WEAPON_SLOT: 21006, HEAD_SLOT: 21018, BODY_SLOT: 21021, LEG_SLOT: 21024 };
const BOW = { WEAPON_SLOT: 11235, AMMUNITION_SLOT: 11212, BODY_SLOT: 2503 };
const BOSSES = [BOSS, "Vorkath", "Zulrah", "Kree'arra", "Cerberus", "Commander Zilyana", "Barrows", "Obor", "Theatre of Blood", "Tombs of Amascut", "Alchemical Hydra", "Phantom Muspah", "Dagannoth Kings"];
let core;
let State;
let W;
before(async () => {
  await at.start();
  ({ core, State } = at);
  W = at.Window._test.kit;
});
after(at.stop);

function opened(t, setup) {
  const p = player(t);
  setup?.(p);
  at.Window.open({ player: p });
  assert.ok(W.isOpen(p));
  return p;
}
const words = (p) => textsOf(W, p).join("\n");

/** Everything inside the window, nothing cut or dropped, no words over other words or pictures. */
function tidy(p, name, size) {
  const scene = W.sceneOf(p, size);
  const where = `${name} at ${size.width}x${size.height}`;
  assert.deepEqual([scene.cut, [...scene.dropped]], [[], []], where);
  const view = scene.parts.get(6).place;
  const solid = [];
  for (const [id, part] of scene.parts) {
    const [x, y, width] = part.place;
    // A line that may wrap keeps room for it; what's drawn has to fit.
    const height = part.words && part.valign === 0 ? part.lines * part.line : part.place[3];
    if (part.where === "view") assert.ok(x >= 0 && x + width <= view[2] + 1 && y >= 0 && y + height <= Math.max(view[3], scene.contentHeight) + 1, `${where}: ${part.kind} ${part.words ?? id} at ${part.place} in ${view}`);
    if (part.words) {
      const left = part.align === 2 ? x + width - part.drawn : part.align === 1 ? x + (width - part.drawn) / 2 : x;
      const tall = part.lines * part.line;
      const top = part.valign === 0 ? y : y + (height - tall) / 2;
      solid.push([part.where, left, top + 2, part.drawn, tall - 4, plain(part.words)]);
    } else if (part.item !== undefined || part.sprite !== undefined) solid.push([part.where, x + 3, y + 3, width - 6, height - 6, `${part.kind} ${part.item ?? part.sprite}`]);
  }
  for (let a = 0; a < solid.length; a++) {
    for (let b = a + 1; b < solid.length; b++) {
      const [wa, ax, ay, aw, ah, an] = solid[a];
      const [wb, bx, by, bw, bh, bn] = solid[b];
      assert.ok(wa !== wb || ax + aw <= bx || bx + bw <= ax || ay + ah <= by || by + bh <= ay, `${where}: "${an}" over "${bn}"`);
    }
  }
}

function full(p) {
  beat(p, ...BOSSES);
  for (const boss of [BOSS, "Zulrah", "Kree'arra", "Theatre of Blood", "Vorkath"]) medal(p, boss, "silver");
  for (const id of [4151, 4587, 12954, 6585, 1127, 1163, 7462, 22981, 11840, 2434, 385, 11785, 12002]) bank(p, id, id === 385 || id === 2434 ? 1000 : 1);
  bank(p, 11212, 1000);
  for (const rune of ["AIR", "BLOOD", "SOUL", "FIRE", "WATER", "DEATH", "CHAOS", "WRATH"]) bank(p, core.ItemIdentifiers[`${rune}_RUNE`], 1e6);
}

test("every view fits a phone upright and sideways and a desktop", (t) => {
  const p = opened(t, (one) => { full(one); companion(one, 72, { melee: at.MELEE, ranged: BOW, magic: KODAI }, "Merewen Long"); });
  const state = State.stateOf(p);
  state.companion.last = { boss: "Commander Zilyana", kills: 1041, why: "Out of prayer potions.", best: [[995, 1_500_000], [385, 12], [2434, 3]] };
  const E = core.Equipment;
  const views = { home: { tab: "home" }, bosses: { tab: "bosses" }, "bosses 2": { tab: "bosses", page: 1 }, "bosses 3": { tab: "bosses", page: 2 }, abilities: { tab: "abilities" }, raid: { tab: "home", page: "raid" } };
  for (const style of State.STYLES) for (const slot of [E.WEAPON_SLOT, E.HANDS_SLOT, E.HEAD_SLOT, E.AMMUNITION_SLOT, E.RING_SLOT]) {
    views[`gear ${style} ${slot}`] = { tab: "gear", style, slot };
    views[`slot ${style} ${slot}`] = { tab: "gear", style, slot, open: true };
  }
  views["gear note"] = { tab: "gear", style: "melee", slot: E.WEAPON_SLOT, note: "There's no Neitiznot faceguard in your bank.", sure: true };
  const check = (name) => {
    for (const [view, shown] of Object.entries(views)) {
      W.show(p, { ...shown });
      for (const size of SIZES) tidy(p, `${name} ${view}`, size);
    }
  };
  check("72");
  state.companion.xp = State.xpFor(99);
  state.owed.push({ id: 4151, amount: 1, meta: null }, { id: 6585, amount: 1, meta: null });
  state.companion.trip = { job: "boss", boss: "Commander Zilyana", npcId: 2205, kills: 12, made: { 995: 100_000 }, msPerKill: 1e6, startedAt: Date.now(), settledAt: Date.now(), progress: 0, level: 99 };
  check("99, away, a full bank");
  state.companion.trip = null;
  state.companion.sets = { melee: {}, ranged: {}, magic: {} };
  state.companion.items = {};
  state.companion.xp = 0;
  state.companion.last = null;
  check("just joined");
});

test("before one joins it says how to get one", (t) => {
  const p = opened(t);
  for (const size of SIZES) tidy(p, "nobody yet", size);
  assert.match(words(p), /Beat a tier II boss yourself/);
  assert.match(words(p), /General Graardor/);
  beat(p, BOSS);
  State.join(p);
  at.Window.refresh(p);
  assert.match(words(p), /^Brannock$/m);
  assert.match(words(p), /Needs a weapon/);
});

test("Home: the job switch, Fight alone, and the ways on", (t) => {
  const p = opened(t, (one) => { full(one); companion(one, 85); });
  const state = State.stateOf(p);
  assert.match(words(p), /Level 85/);
  assert.match(words(p), /Next at 90: Daily raid together/);
  assert.match(words(p), /Together at/);
  press(W, p, /^Slayer task$/);
  assert.equal(state.job, "slayer");
  press(W, p, /^Go bossing$/);
  assert.equal(state.job, "boss");
  press(W, p, /^Go bossing$/);
  assert.equal(state.job, null);
  assert.match(words(p), /They stay home/);
  press(W, p, /^Fight alone: on$/);
  assert.equal(state.alone, false);
  assert.match(words(p), /can't earn a medal/);
  press(W, p, /^Ranged$/);
  assert.match(words(p), /Ranged power/);
  let prompt = null;
  p.getPacketSender().sendEnterInputPrompt = (line) => { prompt = line; };
  W.show(p, { tab: "home" });
  press(W, p, /^Change name$/);
  assert.match(prompt, /new name for Brannock/);
  p.getEnteredSyntaxAction().execute("Tazhir");
  assert.match(words(p), /^Tazhir$/m);
});

test("Gear: tap a slot, tap an item; Best from bank; everything back", (t) => {
  const p = opened(t, (one) => { full(one); companion(one, 50, {}); });
  W.show(p, { tab: "gear", style: "melee" });
  // A short window opens the slot as a page.
  assert.doesNotMatch(words(p), /in your bank/);
  press(W, p, /^Weapon$/);
  assert.match(words(p), /Weapon: in your bank/);
  const [first] = textsOf(W, p).filter((line) => /whip|scimitar/i.test(line));
  assert.equal(first, "Abyssal whip", "the best first");
  assert.match(words(p), /\+15%/);
  press(W, p, /^Dragon scimitar$/);
  const one = State.companionOf(p);
  assert.equal(one.sets.melee[core.Equipment.WEAPON_SLOT], 4587);
  assert.equal(banked(p, 4587), 0);
  press(W, p, /^Abyssal whip$/);
  assert.equal(one.sets.melee[core.Equipment.WEAPON_SLOT], 4151);
  press(W, p, /^Take off$/);
  assert.equal(banked(p, 4151), 1);
  press(W, p, /^Back$/);
  press(W, p, /^Best from bank$/);
  assert.equal(one.sets.melee[core.Equipment.WEAPON_SLOT], 4151);
  W.show(p, { tab: "gear", style: "melee", slot: core.Equipment.HANDS_SLOT, open: true });
  assert.match(words(p), /Adds \d%/);
  press(W, p, /^Back$/);
  press(W, p, /^All to bank$/);
  assert.ok(one.items[4151], "asks first");
  press(W, p, /^Sure/);
  assert.deepEqual(one.items, {});
  for (const id of [4151, 4587, 7462]) assert.equal(banked(p, id), 1);
});

test("Bosses: the best set, what can't hit, and where it goes alone", (t) => {
  const p = opened(t, (one) => { full(one); companion(one, 72, { melee: at.MELEE, ranged: BOW }); });
  const page = (boss) => {
    for (let index = 0; index < 5; index++) {
      W.show(p, { tab: "bosses", page: index });
      const lines = textsOf(W, p);
      const start = lines.indexOf(boss);
      if (start >= 0) return lines.slice(start, start + 7).join("\n");
    }
    return assert.fail(boss);
  };
  assert.match(page("Kree'arra"), /No hit\nBest\nNo set\nYour own gear can't hit it/, "the player holds a whip");
  assert.match(page(BOSS), /[\d.]+ an hour together/);
  assert.match(page(BOSS), /Best\n/);
  assert.match(page(BOSS), /Can go alone/);
  assert.match(page("Cerberus"), /Win a silver medal to send them alone/);
  page(BOSS);
  press(W, p, new RegExp(`^${BOSS}$`));
  assert.equal(State.stateOf(p).target, BOSS);
  assert.match(page(BOSS), /They go here alone/);
  press(W, p, new RegExp(`^${BOSS}$`));
  assert.equal(State.stateOf(p).target, null);
  State.companionOf(p).xp = 0;
  assert.match(page(BOSS), /Alone from level 70/);
});

test("the daily raid is a tap away from 90", (t) => {
  const p = opened(t, (one) => { full(one); companion(one, 90); });
  press(W, p, /^Daily raid$/);
  assert.match(words(p), /Theatre of Blood/);
  press(W, p, /^Raid$/);
  assert.match(words(p), /The chest/);
  for (const size of SIZES) tidy(p, "a chest", size);
  press(W, p, /^Back$/);
  assert.match(words(p), /Done today/);
});
