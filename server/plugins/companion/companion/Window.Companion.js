/**
 * The companion's window (GROUP 30093), on the design kit: Home (who they are, their sets, what they do
 * while you're skilling, the last trip, the daily raid), Gear (a set's slots and what your bank has for
 * each, with the power it adds), Bosses (which set is best where, kills an hour together, where they go
 * alone) and Abilities (the road to 99). Until one has joined: how to get one.
 */
const State = require("./State.Companion");
const Gear = require("./Gear.Companion");
const Fight = require("./Fight.Companion");
const Solo = require("./Solo.Companion");
const Raid = require("./Raid.Companion");
const Visible = require("./Visible.Companion");
const BossAway = require("../../idleworld/BossAway.IdleWorld");
const { createKitWindow, COLOR, FONT, BUTTON, textWidth, tint, fmt } = require("../../interface/designKit");

const GROUP_ID = 30093;
const TABS = [{ key: "home", label: "Home" }, { key: "gear", label: "Gear" }, { key: "bosses", label: "Bosses" }, { key: "abilities", label: "Abilities" }];
/** The skill icons of the three styles, 25 px. */
const ICON = { melee: 197, ranged: 200, magic: 202 };
const STYLE_NAME = { melee: "Melee", ranged: "Ranged", magic: "Magic" };
const RAID_ITEM = 20851; // Olmlet
const STAND = 808;
const PAGE = { bosses: 6, items: 5 };
/** The equipment tab's places for the slots, by column and row. */
const GRID = { Head: [1, 0], Cape: [0, 1], Neck: [1, 1], Ammo: [2, 1], Weapon: [0, 2], Body: [1, 2], Shield: [2, 2], Legs: [1, 3], Gloves: [0, 4], Boots: [1, 4], Ring: [2, 4] };

let api;
let core;

const percent = (part) => `${Math.round(part * 100)}%`;
const real = (player) => State.isReal(player);

/** The companion as a model: their looks, a set's gear, and how its weapon is held. */
function personOf(companion, style) {
  const worn = [];
  for (const [slot, id] of Visible.outfit(companion, style)) worn[slot] = id;
  const weapon = worn[Gear.weaponSlot()];
  return { look: State.lookOf(companion), worn, animation: (weapon > 0 && core.ItemDefinition.forId(weapon)?.getStandAnim?.()) || STAND };
}

// ---------------------------------------------------------------- home

/** The boss Home talks about: the one being fought, the one picked, else the hardest one beaten where the player can hit. */
function homeBoss(player, companion) {
  const { target } = State.stateOf(player);
  const now = Fight.fightingAt(player);
  const names = [now, companion.trip?.job === "boss" ? companion.trip.boss : null, target, companion.last?.boss];
  const known = names.map((boss) => Solo.bosses().find((entry) => entry.boss === boss)).find((entry) => entry && State.isBeaten(player, entry.boss));
  if (known && ratesOf(player, companion, known).joint > 0) return known;
  return [...Solo.bosses()].filter(({ boss, raid }) => !raid && State.isBeaten(player, boss)).sort((a, b) => b.tier - a.tier)
    .find((entry) => ratesOf(player, companion, entry).joint > 0) ?? null;
}

/** What they are doing: [words, colour]. */
function rightNow(player, companion) {
  if (Fight.fighting(player)) return ["Fighting beside you", "lime"];
  if (companion.trip) return [`Away: ${State.shown(companion.trip.boss)}`, "yellow"];
  if (!Gear.armedStyles(companion).length) return ["Needs a weapon", "red"];
  return ["Ready to fight", "lime"];
}

function setCards(pen, ctx, companion, picked, choose) {
  pen.grid(State.STYLES, { columns: 3, height: 116 }, (cell, style) => {
    const on = style === picked;
    cell.panel(0, 0, cell.width, 116, on ? "on" : "card");
    const words = textWidth(STYLE_NAME[style], FONT.bold.id);
    const start = Math.round((cell.width - words - 24) / 2);
    cell.sprite(ICON[style], start, 7, 20, 20);
    cell.text(STYLE_NAME[style], start + 24, 7, words + 4, 20, { font: "bold" });
    const weapon = companion.sets[style][Gear.weaponSlot()];
    if (weapon) cell.item(weapon, Math.round((cell.width - 54) / 2), 28, { size: 1.5 });
    else cell.text("No weapon", 4, 32, cell.width - 8, 40, { align: "centre", color: "muted" });
    const power = Gear.powerOf(companion, style);
    cell.bar(8, 78, cell.width - 16, 10, power, { tone: "gold" });
    cell.text(`${percent(power)} power`, 4, 92, cell.width - 8, 18, { align: "centre", color: "yellow" });
    cell.hit(0, 0, cell.width, 116, () => choose(style), { go: picked === null });
  });
}

function home(pen, ctx) {
  const { player } = ctx;
  const state = State.stateOf(player);
  const { companion } = state;
  const level = State.levelOf(companion);

  // Who they are.
  const tall = 226;
  const face = Math.round(Math.min(190, pen.width * 0.42));
  pen.panel(0, pen.y, pen.width, tall);
  pen.well(1, pen.y + 1, pen.width - 2, tall - 2);
  pen.person(personOf(companion, Visible.styleOf(companion)), 4, pen.y + 4, face, tall - 8, { bare: true });
  const side = pen.at(face + 12, pen.y + 14, pen.width - face - 24);
  side.line(`Level ${level}`, { font: "bold", color: "orange", gap: 4 });
  side.progress(State.progressOf(companion), { gap: 3 });
  const next = State.nextUnlock(level);
  side.line(next ? `Next at ${next.level}: ${next.name}` : "Every ability unlocked", { color: "muted", gap: 12 });
  const [doing, color] = rightNow(player, companion);
  side.line("Right now", { color: "muted" });
  side.line(doing, { font: "bold", color, lines: 2, gap: 10 });
  const boss = homeBoss(player, companion);
  if (boss) {
    const { joint, alone } = ratesOf(player, companion, boss);
    side.line(`Together at ${State.shown(boss.boss)}`, { color: "muted", lines: 2 });
    side.line(`${tint("yellow", joint.toFixed(joint < 10 ? 1 : 0))} kills an hour`, { font: "bold" });
    side.line(`${alone.toFixed(alone < 10 ? 1 : 0)} alone`, { color: "muted" });
  } else side.line("Beat a boss yourself and they join you there.", { color: "muted", lines: 3 });
  pen.y += tall + 6;

  if (state.owed.length) pen.card({ look: "on" }, (c) => c.line(Gear.owedLine(player), { color: "yellow", lines: 4 }));
  setCards(pen, ctx, companion, null, (style) => ctx.show({ tab: "gear", style }));

  // What they do alone.
  pen.card({}, (c) => {
    const job = Solo.jobOf(player);
    const reason = !companion.trip && job ? Solo.staysFor(player) : null;
    c.heading("While you're skilling", job ? null : Solo.jobs(companion).length ? "They stay home" : null, { gap: 6 });
    const { solo, slayerSolo } = State.DATA.abilities;
    const pick = (key) => () => Solo.setJob(player, job === key ? null : key);
    c.buttons([
      { words: level >= solo ? "Go bossing" : `Bossing (level ${solo})`, fn: level >= solo ? pick("boss") : null, tone: job === "boss" ? "primary" : "normal" },
      { words: level >= slayerSolo ? "Slayer task" : `Slayer task (level ${slayerSolo})`, fn: level >= slayerSolo ? pick("slayer") : null, tone: job === "slayer" ? "primary" : "normal" },
    ]);
    if (reason) c.line(`Last time they stayed: ${reason}`, { color: "yellow", lines: 2 });
    else c.y -= 6;
  });

  const { trip, last } = companion;
  const told = trip?.kills ? { boss: trip.boss, kills: trip.kills, best: Solo.bestOf(trip.made ?? {}, 4), now: true } : last;
  if (told) {
    pen.card({}, (c) => {
      c.heading(`${told.now ? "This trip" : "Last trip"}: ${State.shown(told.boss)}, ${fmt(told.kills)} kill${told.kills === 1 ? "" : "s"}`);
      const best = told.best ?? [];
      best.forEach(([id, amount], index) => c.item(id, index * 42, c.y, { amount }));
      if (best.length) c.text("All in your bank", best.length * 42 + 6, c.y, c.width - best.length * 42 - 6, 32, { color: "muted" });
      if (best.length) c.y += 34;
      if (!told.now && told.why) c.line(told.why, { color: "muted", lines: 2 });
    });
  }

  const shut = Raid.closed(player);
  pen.card({ height: 56, fn: shut ? null : () => ctx.show({ tab: "home", page: "raid" }), go: true, look: shut ? "card" : "on" }, (c) => {
    c.item(RAID_ITEM, c.width - 36, 2, { faint: !!shut });
    const inner = c.at(0, 0, c.width - 46);
    inner.line("Daily raid", { font: "bold", color: "orange", gap: 3 });
    inner.line(shut ?? (Raid.left(player) > 1 ? "Two chests are waiting today" : "Today's chest is waiting"), { color: shut ? "muted" : "lime" });
  });

  pen.card({}, (c) => {
    c.buttons([
      { words: `Fight alone: ${state.alone ? "on" : "off"}`, fn: () => { state.alone = !state.alone; }, tone: state.alone ? "primary" : "normal" },
      { words: `Join idling: ${state.idles ? "on" : "off"}`, fn: () => { state.idles = !state.idles; }, tone: state.idles ? "primary" : "normal" },
    ]);
    c.line(state.alone ? "They stay out of boss fights you do yourself until you hold the gold medal there." : "They join every boss fight. Kills together can't earn a medal.", { color: "muted", lines: 2 });
    c.line(state.idles ? "They come along when you idle a boss." : "They stay home when you idle a boss.", { color: "muted" });
    c.space(4).buttons([{ words: "Change name", fn: () => rename(player) }]);
  });
}

function rename(player) {
  const companion = State.companionOf(player);
  player.setEnteredSyntaxAction({
    execute(words) {
      const name = State.rename(player, words);
      if (!name) player.sendMessage("A name has 2 to 12 letters, digits, spaces or hyphens.");
      if (kit.isOpen(player)) kit.redraw(player);
    },
  });
  player.getPacketSender().sendEnterInputPrompt(`A new name for ${companion.name}:`);
}

function raid(pen, ctx) {
  const { player } = ctx;
  const shut = Raid.closed(player);
  pen.card({}, (c) => {
    c.heading("Daily raid");
    c.line("You two clear a raid you've completed. The chest goes straight to your bank.", { color: "muted", lines: 3 });
  });
  for (const { raid: name, tier } of Raid.raids(player)) {
    pen.card({ height: 56 }, (c) => {
      c.text(State.shown(name), 0, 0, c.width - 116, 18, { font: "bold", color: "orange" });
      c.text(`${tier} difficulty`, 0, 19, c.width - 116, 16, { color: "muted" });
      c.button("Raid", c.width - 108, 0, 108, 36, shut ? null : () => { ctx.view.told = Raid.run(player, name); }, { tone: "primary" });
    });
  }
  const { told } = ctx.view;
  if (told?.loot) {
    pen.card({ look: "done" }, (c) => {
      c.heading("The chest", "In your bank");
      c.grid(told.loot, { minWidth: 38, height: 34 }, (cell, [id, amount]) => cell.item(id, Math.round((cell.width - 36) / 2), 0, { amount }));
    });
  } else if (told?.why ?? shut) pen.card({}, (c) => c.line(told?.why ?? shut, { color: "yellow", lines: 2 }));
}

// ---------------------------------------------------------------- gear

const stylesText = (styles) => (styles.length === 3 ? "Works for every set" : styles.length ? `${styles.map((style, index) => (index ? style : STYLE_NAME[style])).join(" and ")}${styles.length === 1 ? " only" : ""}` : "No use for any set");

/** Below this room a tapped slot opens as a page of its own: under the set it would be out of sight. */
const SHORT = 560;

function gear(pen, ctx) {
  const { player, view, room } = ctx;
  const companion = State.companionOf(player);
  view.style ??= Visible.styleOf(companion);
  const short = room < SHORT;
  const { style } = view;
  const set = companion.sets[style];
  view.slot ??= Gear.weaponSlot();
  setCards(pen, ctx, companion, style, (picked) => Object.assign(view, { style: picked, note: null, page: 0, sure: false }));

  // The set as worn, and on them.
  const cell = { width: 46, height: 40, gap: 6 };
  const side = cell.width * 3 + cell.gap * 2;
  const tall = cell.height * 5 + cell.gap * 4 + 20;
  pen.panel(0, pen.y, pen.width, tall);
  for (const { slot, name } of Gear.SLOTS()) {
    const [column, row] = GRID[name];
    const [x, y] = [10 + column * (cell.width + cell.gap), pen.y + 10 + row * (cell.height + cell.gap)];
    if (!set[slot]) pen.text(name, x + 1, y, cell.width - 2, cell.height, { font: "small", align: "centre", color: "muted" });
    pen.slot(x, y, cell.width, cell.height, {
      item: set[slot] ?? null, on: !short && view.slot === slot, go: short,
      fn: () => (short ? ctx.show({ tab: "gear", style, slot, open: true }) : Object.assign(view, { slot, note: null, page: 0 })),
    });
  }
  pen.person(personOf(companion, style), side + 22, pen.y + 10, pen.width - side - 32, tall - 20);
  pen.y += tall + 6;

  powerCard(pen, companion, style);
  if (!short) slotCard(pen, ctx, companion);
  else if (view.note) pen.card({ look: "on" }, (c) => c.line(view.note, { color: "yellow", lines: 2 }));
}

function powerCard(pen, companion, style) {
  const power = Gear.powerOf(companion, style);
  pen.card({}, (c) => {
    c.heading(`${STYLE_NAME[style]} power`, percent(power), { rightColor: "yellow" });
    c.progress(power, { tone: "gold" });
    c.line("Each piece you give them adds power.", { color: "muted" });
  });
}

/** What a slot wears, and what the bank has for it. */
function slotCard(pen, { player, view }, companion) {
  const { style } = view;
  const { name } = Gear.SLOTS().find(({ slot }) => slot === view.slot);
  const worn = companion.sets[style][view.slot];
  const options = Gear.optionsFor(player, companion, style, view.slot);
  const pages = Math.max(1, Math.ceil(options.length / PAGE.items));
  const page = Math.min(view.page ?? 0, pages - 1);
  pen.card({}, (c) => {
    if (companion.trip) c.line(`${companion.name} is away: gear stays on until they are back.`, { color: "yellow", lines: 2, gap: 6 });
    if (view.note) c.line(view.note, { color: "yellow", lines: 2, gap: 6 });
    if (worn) {
      c.item(worn, 0, c.y);
      c.text(Gear.itemName(worn), 46, c.y, c.width - 160, 16, { font: "bold" });
      c.text(`Adds ${percent(Gear.Power.partOf(worn, style))}`, 46, c.y + 16, c.width - 160, 16, { color: "muted" });
      c.button("Take off", c.width - 106, c.y - 1, 106, 34, () => { view.note = Gear.takeOff(player, companion, style, view.slot); });
      c.y += 42;
    }
    const top = c.y;
    c.heading(`${name}: in your bank`, null, { gap: pages > 1 ? 16 : 6 });
    c.pager(page, pages, (to) => { view.page = to; }, { y: top - 6, height: 30 });
    if (!options.length) c.line(worn ? "Nothing else for this slot." : "Nothing for this slot yet.", { color: "muted" });
    for (const { id, gain, styles, own } of options.slice(page * PAGE.items, (page + 1) * PAGE.items)) {
      const change = Math.round(gain * 100);
      const words = Math.abs(gain) <= 0.0005 ? "0%" : change === 0 && gain > 0 ? `+${Math.max(0.1, gain * 100).toFixed(1)}%` : `${change < 0 ? "" : "+"}${change}%`;
      c.item(id, 0, c.y + 2);
      c.text(Gear.itemName(id), 46, c.y + 2, c.width - 100, 16);
      c.text(own ? "Already theirs, from another set" : gain > 0.0005 && !styles.length ? "Adds a little" : stylesText(styles), 46, c.y + 18, c.width - 100, 16, { color: "muted" });
      c.text(words, c.width - 52, c.y, 52, 36, { align: "right", font: gain > 0.0005 ? "bold" : "body", color: gain > 0.0005 ? "lime" : gain < -0.0005 ? "red" : "muted" });
      c.hit(0, c.y, c.width, 37, () => { view.note = Gear.give(player, companion, style, id); });
      c.y += 38;
    }
  });
}

function slotPage(pen, ctx) {
  const companion = State.companionOf(ctx.player);
  powerCard(pen, companion, ctx.view.style);
  slotCard(pen, ctx, companion);
}

function gearFoot(pen, ctx) {
  const { player, view } = ctx;
  const companion = State.companionOf(player);
  const act = (fn) => () => Object.assign(view, { note: fn(), sure: false });
  pen.buttons([
    { words: "Best from bank", tone: "primary", fn: act(() => Gear.bestFromBank(player, companion, view.style ?? Visible.styleOf(companion))) },
    { words: view.sure ? "Sure? All three sets" : "All to bank", tone: view.sure ? "danger" : "normal", fn: view.sure ? act(() => Gear.strip(player, companion)) : () => { view.sure = true; } },
  ]);
}

// ---------------------------------------------------------------- bosses

const modelOf = (boss) => require("../../bossmastery/mastery/BossLog.BossMastery").modelOf(boss);

const rates = new WeakMap(); // player -> Map(key -> { at, value })
const RATE_MS = 10_000;
/** Kept while nothing changes: the window redraws every few seconds. */
function kept(player, key, work) {
  if (!rates.has(player)) rates.set(player, new Map());
  const known = rates.get(player);
  const now = Date.now();
  const hit = known.get(key);
  if (hit && now - hit.at < RATE_MS) return hit.value;
  const value = work();
  if (known.size > 200) known.clear();
  known.set(key, { at: now, value });
  return value;
}
const gearKey = (companion) => `${State.levelOf(companion)}${JSON.stringify(companion.sets)}`;

/** Kills an hour at a boss, together and alone. */
function ratesOf(player, companion, { boss, npcId }) {
  return kept(player, `rate|${boss}|${gearKey(companion)}`, () => {
    const alone = BossAway.estimate(player, npcId, { team: null }).killsPerHour || 0;
    return { alone, joint: BossAway.estimate(player, npcId, { team: Fight.teamBeside(player, companion, boss) }).killsPerHour || 0 };
  });
}

/**
 * How each set does at a boss: [{ style, armed, part (against the best, 0 to 1), cannot, best }], and
 * `helps`: the style that would do more than the best set, were its gear as good.
 */
function stylesAt(player, companion, { boss, npcId }) {
  return kept(player, `styles|${boss}|${gearKey(companion)}`, () => {
    const members = BossAway.setOf(boss)?.members ?? [{ npcId, weight: 1 }];
    const list = State.STYLES.map((style) => {
      let ticks = 0;
      let missed = 0;
      for (const member of members) {
        const fight = Gear.armed(companion, style) ? Gear.fightOf(player, companion, style, member.npcId, member.estimateFor?.(player) ?? null) : null;
        if (fight?.killsPerHour > 0) ticks += fight.fightTicks * member.weight;
        else missed += 1;
      }
      const hits = members.length - missed;
      // A set that can't reach some of a raid's monsters does its part at the others.
      const speed = hits > 0 ? (hits / members.length) / (ticks / hits) : 0;
      return { style, armed: Gear.armed(companion, style), speed, damage: speed * Gear.powerOf(companion, style), cannot: Gear.armed(companion, style) && hits === 0 };
    });
    const most = Math.max(...list.map(({ damage }) => damage));
    const best = list.find(({ damage }) => damage > 0 && damage === most) ?? null;
    const quick = [...list].sort((a, b) => b.speed - a.speed)[0];
    return {
      list: list.map((entry) => ({ ...entry, part: most > 0 ? entry.damage / most : 0, best: entry === best })),
      helps: best && quick !== best && quick.speed > best.speed * 1.15 ? quick.style : null, able: !!best,
    };
  });
}

function bosses(pen, ctx) {
  const { player, view } = ctx;
  const state = State.stateOf(player);
  const { companion } = state;
  const all = [...Solo.bosses()].filter(({ boss }) => State.isBeaten(player, boss)).sort((a, b) => Number(a.raid) - Number(b.raid) || b.tier - a.tier);
  const pages = Math.max(1, Math.ceil(all.length / PAGE.bosses));
  const page = Math.min(view.page ?? 0, pages - 1);
  const { solo } = State.DATA.abilities;
  const free = State.levelOf(companion) >= solo;
  const start = pen.y;
  const used = pen.pager(page, pages, (to) => ctx.show({ tab: "bosses", page: to }), { y: start, height: 32 });
  pen.text(free ? "They wear the best set for each boss. Tap where they should go alone." : "They wear the best set for each boss.", 0, start, pen.width - (used ? used + 8 : 0), 32, { color: "muted", lines: 2 });
  pen.y = start + 38;
  if (!all.length) pen.empty("Beat a boss yourself and it shows here.");
  pen.grid(all.slice(page * PAGE.bosses, (page + 1) * PAGE.bosses), { minWidth: 400, maxColumns: 2, height: 144 }, (cell, entry) => {
    const { boss } = entry;
    const closed = Solo.closed(player, boss);
    const picked = free && state.target === boss && !closed;
    cell.panel(0, 0, cell.width, 144, picked ? "on" : "card");
    const well = 116;
    cell.npc(modelOf(boss), 10, 10, well, 124);
    const c = cell.at(well + 20, 8, cell.width - well - 30);
    c.line(State.shown(boss), { font: "bold", color: "orange", gap: 4 });
    const { list, helps, able } = stylesAt(player, companion, entry);
    for (const { style, armed, part, cannot, best } of list) {
      c.sprite(ICON[style], 0, c.y, 18, 18);
      c.bar(24, c.y + 4, c.width - 24 - 56, 10, part, { tone: best ? "gold" : "green" });
      c.text(cannot ? "No hit" : best ? "Best" : armed ? "" : "No set", c.width - 52, c.y, 52, 18, { align: "right", font: best ? "bold" : "body", color: cannot ? "red" : best ? "yellow" : "muted" });
      c.y += 20;
    }
    c.y += 3;
    const { joint, alone } = ratesOf(player, companion, entry);
    const hint = helps && [`Better ${helps} gear helps`, `Try ${helps} gear`].find((words) => textWidth(words, FONT.body.id) < c.width - 150);
    if (joint <= 0) c.line(alone <= 0 ? "Your own gear can't hit it" : "Not together yet", { color: "muted", gap: 1 });
    else c.line(`${tint("yellow", joint.toFixed(joint < 10 ? 1 : 0))} an hour together`, { right: hint || null, rightColor: "yellow", gap: 1 });
    const status = !able ? ["Their gear can't hit this boss", "red"] : closed ? [closed, "muted"] : !free ? [`Alone from level ${solo}`, "muted"] : picked ? ["They go here alone", "yellow"] : ["Can go alone", "lime"];
    c.line(status[0], { color: status[1] });
    if (!closed && free) cell.hit(0, 0, cell.width, 144, () => Solo.setTarget(player, picked ? null : boss));
  });
}

// ---------------------------------------------------------------- abilities

function abilities(pen, ctx) {
  const companion = State.companionOf(ctx.player);
  const level = State.levelOf(companion);
  const next = State.nextUnlock(level);
  pen.card({}, (c) => {
    c.heading(`Level ${level}`, next ? `Next: ${next.level}` : "All unlocked");
    c.progress(State.progressOf(companion), { gap: 0 });
  });
  const box = { width: 54, height: 30 };
  const row = 42;
  State.LADDER.forEach((rung, index) => {
    const have = rung.level <= level;
    const now = rung === next;
    const y = pen.y;
    const middle = Math.round((row - box.height) / 2);
    if (index < State.LADDER.length - 1) pen.box(Math.round(box.width / 2) - 2, y + middle + box.height, 4, row - box.height, State.LADDER[index + 1].level <= level ? COLOR.green : COLOR.line);
    if (now) pen.panel(box.width + 8, y + 1, pen.width - box.width - 8, row - 2, "on");
    const [face, line] = have ? [COLOR.primary, COLOR.primaryLine] : now ? [COLOR.next, COLOR.nextLine] : [COLOR.buttonOff, COLOR.slotLine];
    pen.framed(0, y + middle, box.width, box.height, face, line);
    pen.text(String(rung.level), 0, y + middle, box.width, box.height, { font: "bold", align: "centre", color: have || now ? "white" : "muted" });
    const x = box.width + 18;
    pen.text(rung.name, x, y + 4, pen.width - x - 6, 18, { font: "bold", color: now ? "yellow" : have ? "text" : "muted" });
    pen.text(rung.text, x, y + 21, pen.width - x - 6, 16, { color: now ? "text" : "muted" });
    pen.y += row;
  });
}

// ---------------------------------------------------------------- before one has joined

function alone(pen, ctx) {
  const { looks } = State.DATA;
  const tall = 190;
  const face = Math.round(Math.min(170, pen.width * 0.36));
  pen.panel(0, pen.y, pen.width, tall);
  pen.well(1, pen.y + 1, pen.width - 2, tall - 2);
  pen.person({ look: looks[0].look }, 4, pen.y + 4, face, tall - 8, { bare: true });
  const side = pen.at(face + 12, pen.y + 22, pen.width - face - 26);
  side.line("A friend to fight with", { font: "bold", color: "orange", gap: 8 });
  side.line("Beat a tier II boss yourself and a companion joins you.", { lines: 4, gap: 12 });
  side.button("Open the Boss log", 0, side.y, side.width, BUTTON.height, () => api.emitCustomEvent("boss-log:open", { player: ctx.player }), { tone: "primary" });
  pen.y += tall + 6;
  pen.card({}, (c) => {
    c.heading("Tier II bosses");
    c.line(State.joinBosses().map(State.shown).join(", "), { color: "muted", lines: 10 });
  });
  pen.card({}, (c) => {
    c.heading("What they do");
    for (const words of ["Fights beside you at every boss you've beaten.", "Wears gear you give them: better gear, more damage.", "All loot goes to your bank.", "Later goes bossing alone while you're skilling."]) c.line(words, { lines: 2, gap: 4 });
  });
}

// ---------------------------------------------------------------- the window

const VIEWS = { home, gear, bosses, abilities };
const has = (player) => State.hasOne(player);

const kit = createKitWindow({
  groupId: GROUP_ID,
  title: (player) => (has(player) ? State.companionOf(player).name : "Companion"),
  tabs: (player) => (has(player) ? TABS : null),
  back: (player, { view, show }) => {
    if (view.page === "raid") return () => show({ tab: "home" });
    return view.open ? () => show({ tab: "gear", style: view.style }) : null;
  },
  draw(pen, ctx) {
    if (!has(ctx.player)) alone(pen, ctx);
    else if (ctx.view.tab === "home" && ctx.view.page === "raid") raid(pen, ctx);
    else if (ctx.view.open) slotPage(pen, ctx);
    else VIEWS[ctx.view.tab](pen, ctx);
  },
  foot: (pen, ctx) => { if (ctx.view.tab === "gear" && !ctx.view.open) gearFoot(pen, ctx); },
  footHeight: (player, ctx) => (has(player) && ctx.view.tab === "gear" && !ctx.view.open ? BUTTON.height : 0),
  onOpen: (player) => { if (has(player)) Solo.settle(player); },
  desktop: { maxWidth: 640, maxHeight: 700 },
  pools: { view: { model: 6, person: 1, box: 170, text: 130 } },
});

function open({ player }) {
  if (!real(player)) return false;
  return kit.open(player, { tab: "home" });
}
/** While it's open, trips and levels move on. */
function refresh(player) {
  if (kit.isOpen(player)) kit.redraw(player);
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  kit.attach(api);
  api.registerCommand("companion", open, undefined, "Open your companion: a friend who fights bosses with you");
  api.registerCommand("squad", open, undefined, "Open your companion (the old Squad)");
  api.onCustomEvent("companion:open", open);
}

module.exports = { attach, open, refresh, GROUP_ID, _test: { kit, stylesAt, ratesOf } };
