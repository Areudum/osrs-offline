/**
 * Sacrifice boons in the away maths (custom, not OSRS). The idle payout (plugins/idle) asks at
 * its drop-roll point:
 * - "idle:away-kills" { player, killed, kills }: before the run's kills roll their loot. Twin Kill
 *   adds kills (loot and kill count), Soul Harvest counts boss kills, and Hot Streak and Pity set
 *   the run's drop rules (the drop rolls ask "npc-drops:chance" with no NPC while away).
 * - "idle:away-loot" { player, loot: Map(itemId -> amount), scale }: the rolled loot before it's
 *   banked (each amount is multiplied by `scale`). Gilded Drops, Hoard, the auto-offer list and
 *   Sweep work on it.
 * - "idle:away-gather-rate" { player, rate }: an away gathering rate, for Tier Up and Lucky Nests.
 * - "idle:paid-out" { player, result }: the Welcome back recap gets what Sacrifice did.
 */
const Favour = require("./Favour.Sacrifice");
const Hunt = require("./Hunt.Sacrifice");
const Souls = require("./Souls.Sacrifice");

let api;
let core;
let gildedOf = () => null;
const runs = new WeakMap(); // player -> what Sacrifice did on the payout being worked out

function runOf(player) {
  if (!runs.has(player)) runs.set(player, { favour: 0, offered: 0, swept: 0, twins: 0, souls: new Map(), gilded: [], hoard: null, tierUps: 0, finds: 0 });
  return runs.get(player);
}

const lower = (text) => String(text ?? "").toLowerCase();
const npcNameOf = (npcId) => Hunt.npcName(null, Number(npcId));

/** "idle:away-kills": twin kills, souls, and the run's Hot Streak and Pity rules. */
function awayKills(event) {
  const { player } = event;
  if (!Favour.isReal(player) || !event.killed) return;
  const run = runOf(player);
  const chance = Hunt.twinChance(player);
  const hot = new Map();
  const pity = new Map();
  for (const [id, count] of Object.entries(event.killed)) {
    const npcId = Number(id);
    const name = npcNameOf(npcId);
    let kills = Math.floor(Number(count) || 0);
    const twins = Hunt.twinsOf(kills, chance);
    if (twins > 0) {
      event.killed[id] = kills + twins;
      event.kills += twins;
      run.twins += twins;
      // Twin kills count for the kill count as any kill does (the collection log's count by name).
      if (name) api.emitCustomEvent("collection-log:count", { player, category: name, amount: twins });
      kills += twins;
    }
    const souls = Souls.harvest(player, npcId, name, kills);
    if (souls > 0) run.souls.set(name, (run.souls.get(name) ?? 0) + souls);
    if (Favour.has(player, "hot-streak") && name) hot.set(lower(name), Hunt.hotStreakAverage(kills));
    for (const [itemName, multiplier] of Hunt.pityAverage(player, npcId, kills)) pity.set(itemName, multiplier);
  }
  run.killed = { ...event.killed };
  Hunt.beginAwayRolls(player, { hot, pity });
}

/** The most valuable item in the loot (by its GE value), or null. */
function mostValuable(loot) {
  let best = null;
  for (const [id, amount] of loot) {
    if (!(amount > 0)) continue;
    const value = Favour.geValue(id);
    if (!best || value > best.value) best = { id, value };
  }
  return best && best.value > 0 ? best : null;
}

/** "idle:away-loot": gild, hoard, auto-offer and sweep the run's loot before it's banked. */
function awayLoot(event) {
  const { player, loot } = event;
  if (!Favour.isReal(player) || !(loot instanceof Map)) return;
  Hunt.endAwayRolls(player);
  const scale = Number(event.scale) > 0 ? Number(event.scale) : 1;
  const run = runOf(player);
  const whole = (amount) => Math.floor(amount * scale + 1e-9);
  // Pity: each unique of the monsters killed counts up, or back to 0 if it came.
  if (Favour.has(player, "pity")) {
    const dropped = new Set(loot.keys());
    for (const [id, kills] of Object.entries(run.killed ?? {})) Hunt.countPity(player, Number(id), dropped, Math.floor(kills));
  }
  // Gilded Drops: each gear drop worth 50k or more has a 1 in 200 chance to come gilded.
  if (Favour.has(player, "gilded-drops")) {
    const entry = Favour.boon("gilded-drops");
    for (const [id, amount] of [...loot]) {
      const gilded = gildedOf(id);
      if (gilded === null || Favour.geValue(id) < entry.minimumValue) continue;
      let count = 0;
      for (let i = 0; i < whole(amount); i++) if (Math.random() < 1 / entry.chance) count++;
      if (count <= 0) continue;
      loot.set(id, amount - count / scale);
      loot.set(gilded, (loot.get(gilded) ?? 0) + count / scale);
      run.gilded.push(gilded);
    }
  }
  // Hoard: a coin flip to double the most valuable drop.
  if (Favour.has(player, "hoard")) {
    const best = mostValuable(loot);
    if (best) {
      const won = Math.random() < Favour.boon("hoard").values[0];
      if (won) loot.set(best.id, (whole(loot.get(best.id)) + 1) / scale + 1e-9);
      run.hoard = { itemId: best.id, won };
    }
  }
  // The auto-offer list: straight to the altar.
  const list = new Set(Favour.autoOfferList(player));
  const offered = [];
  for (const [id, amount] of [...loot]) {
    if (!list.has(Favour.baseIdOf(id)) || whole(amount) <= 0) continue;
    offered.push({ id, amount: whole(amount) });
    loot.delete(id);
  }
  if (offered.length) {
    const { favour } = Favour.burn(player, offered, "auto-offer");
    run.favour += favour;
    run.offered += offered.reduce((sum, stack) => sum + stack.amount, 0);
  }
  // Sweep: cheap gear to the altar tray.
  if (Favour.has(player, "sweep")) {
    const swept = [];
    const skip = new Set((player.getAttribute("autopilot:skip") ?? []).map(Number));
    for (const [id, amount] of [...loot]) {
      if (whole(amount) <= 0 || skip.has(id) || !Favour.sweepable(player, id)) continue;
      swept.push({ id: Favour.baseIdOf(id), amount: whole(amount) });
      loot.delete(id);
    }
    if (swept.length) {
      Favour.addToTray(player, swept);
      run.swept += swept.reduce((sum, stack) => sum + stack.amount, 0);
    }
  }
}

/** "idle:away-gather-rate": Tier Up turns a share of each resource into the next tier; Lucky Nests adds finds. */
function gatherRate({ player, rate }) {
  if (!Favour.isReal(player) || !Array.isArray(rate?.items)) return;
  const tierUp = Favour.valueOf(player, "tier-up");
  if (tierUp > 0) {
    const items = [];
    for (const [id, perHour] of rate.items) {
      const next = Number(Favour.DATA.tierUp[String(id)]);
      if (!Number.isInteger(next)) { items.push([id, perHour]); continue; }
      items.push([id, perHour * (1 - tierUp)], [next, perHour * tierUp]);
    }
    rate.items = items;
    rate.sacrificeTierUp = tierUp;
  }
  const lucky = Favour.valueOf(player, "lucky-nests");
  const finds = Favour.DATA.luckyFinds[rate.skill];
  if (lucky > 0 && finds) {
    const gathered = rate.items.reduce((sum, [, perHour]) => sum + perHour, 0);
    const total = finds.items.reduce((sum, [, weight]) => sum + weight, 0);
    for (const [id, weight] of finds.items) rate.items.push([id, gathered * finds.chance * lucky * (weight / total)]);
  }
}

/** "idle:paid-out": burns tray items that are due and adds Sacrifice's lines to the recap. */
function paidOut({ player, result }) {
  if (!Favour.isReal(player)) return;
  const tray = Favour.burnTray(player);
  const run = runs.get(player);
  runs.delete(player);
  Hunt.endAwayRolls(player);
  if (!result) return;
  const lines = [];
  const fmt = Favour.fmt;
  if (run?.hoard) {
    const name = Favour.nameOf(run.hoard.itemId);
    result.hoard = { itemId: run.hoard.itemId, won: run.hoard.won, name };
  }
  if (run?.favour > 0 || tray > 0) {
    const parts = [];
    if (run?.offered > 0) parts.push(`${fmt(run.offered)} auto-offered`);
    if (tray > 0) parts.push(`${fmt(tray)} from the tray`);
    lines.push(`Favour: +${fmt((run?.favour ?? 0) + tray)}${parts.length ? ` (${parts.join(", ")})` : ""}`);
  }
  if (run?.swept > 0) lines.push(`Sweep: ${fmt(run.swept)} cheap item${run.swept === 1 ? "" : "s"} went to the altar tray`);
  if (run?.twins > 0) lines.push(`Twin Kill: ${fmt(run.twins)} kill${run.twins === 1 ? "" : "s"} counted twice`);
  for (const [name, count] of run?.souls ?? []) lines.push(`Souls: +${fmt(count)} ${name} souls`);
  if (run?.gilded?.length) lines.push(`Gilded: ${run.gilded.map(Favour.nameOf).join(", ")}`);
  if (lines.length) result.extras = [...(result.extras ?? []), ...lines];
}

function attach(pluginApi, gilded) {
  api = pluginApi;
  core = pluginApi.core;
  if (gilded) gildedOf = gilded;
  pluginApi.onCustomEvent("idle:away-kills", awayKills);
  pluginApi.onCustomEvent("idle:away-loot", awayLoot);
  pluginApi.onCustomEvent("idle:away-gather-rate", gatherRate);
  pluginApi.onCustomEvent("idle:paid-out", paidOut);
}

module.exports = { attach, _test: { awayKills, awayLoot, gatherRate, paidOut, runs } };
