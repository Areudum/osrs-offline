/**
 * Bonuses (custom, not OSRS): every bonus the player has, from every system, in one window, with
 * how close each stat is to its cap (data/bonuses.json; the caps themselves are applied where the
 * bonus lands, Caps.Bonuses.js). The numbers come from the same hooks the game uses, asked for
 * this player now, so the window always matches what a kill or a skill really gets:
 * - Drop rate: "npc-drops:chance" rules tagged { bonus } (talents, sacrifice, feats, pet perks,
 *   boss mastery, achievement tiers), plus the boosts that apply only somewhere ("luck:report").
 * - Mystery boxes, loot keys: "mystery-box:chance" and "loot-chest:key-chance" with `bonuses`.
 * - Double drop: the achievement shop's Double Drop.
 * - Tokens: "rewards:token-multiplier" requests' `bonuses` per kind.
 * The Idle World has no caps: every bonus adds (Caps.Bonuses), each row shows the total with each
 * source, and a Combat tab adds damage, damage taken and supply savings ("combat:damage-bonus",
 * "combat:damage-reduction", "bonuses:supplies" { player, entries: [{ name, percent, pool }] }).
 * ::bonuses (and ::luck) open it; so does the hub menu's Bonuses panel.
 */
const { createProgressWindow } = require("../interface/progressWindow");
const Caps = require("./Caps.Bonuses");
const IdleWorld = require("../idleworld/IdleWorld");

const GROUP_ID = 30060;
const ICONS = { drop: 2572, box: 51005, key: 50029, double: 51004, boss: 50048, pvm: 50058, skilling: 50068, damage: 4151, reduction: 1201, supplies: 2434 };
const KIND_NAMES = { boss: "Boss tokens", pvm: "PvM tokens", skilling: "Skilling tokens" };

let api;
const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const pct = (multiplier) => Math.round((multiplier - 1) * 1000) / 10;
const round = (value) => Math.round(value * 10) / 10;

/** Ask a hook safely: a system that needs a monster to answer simply adds nothing. */
function ask(event, request) {
  try {
    api.emitCustomEvent(event, request);
  } catch {
    // a handler that needs a kill's context
  }
  return request;
}

/** "Name +x%, Name +y%" for a list of { name, multiplier }, merging repeats of a name. */
function sourcesLine(entries, sign = "+") {
  const byName = new Map();
  for (const { name, multiplier } of entries) byName.set(name, Caps.combine([byName.get(name) ?? 1, multiplier]));
  return [...byName].map(([name, multiplier]) => `${name} ${sign}${round(pct(multiplier))}%`).join(", ");
}

/** A row: the stat, its sources, a bar of have / cap (the Idle World: the total, added up, no cap). */
function row(name, entries, cap, icon, note = "") {
  const total = Caps.combine(entries.map((entry) => entry.multiplier));
  const raw = pct(total);
  const sources = sourcesLine(entries) || "Nothing yet";
  if (Caps.additive()) {
    // No cap: the bar fills toward +100% and the text says the total.
    return {
      name,
      about: `${sources}${note ? `  -  ${note}` : ""}`,
      have: Math.max(0, raw), need: Math.max(100, raw), done: false,
      barText: `+${round(raw)}% (all added together)`,
      rewards: [[icon, 1]],
    };
  }
  const have = Math.min(raw, cap);
  return {
    name,
    about: `${sources}${note ? `  -  ${note}` : ""}`,
    have, need: cap, done: raw >= cap,
    barText: raw > cap ? `+${round(have)}% (capped; +${round(raw)}% before the cap)` : `+${round(have)}% of +${cap}%`,
    rewards: [[icon, 1]],
  };
}

function dropRow(player) {
  const request = ask("npc-drops:chance", { player, npc: null, npcId: null, source: null, rules: [] });
  // Whole-table boosts only; the ones for some items (pets, unlogged items, on task) are the notes.
  const whole = (rule) => !Caps.additive() || rule.pattern?.source === ".";
  const entries = request.rules.filter((rule) => rule.bonus && rule.multiplier > 0 && whole(rule)).map((rule) => ({ name: rule.bonus, multiplier: rule.multiplier }));
  const luck = ask("luck:report", { player, sources: [] });
  const conditional = luck.sources.filter((source) => source.when && source.when !== "all drops")
    .map((source) => `${source.name} +${source.percent}% ${source.when}`);
  return row("Drop rate", entries, Caps.CAPS.dropRate, ICONS.drop, conditional.join("; "));
}

function chanceRow(player, name, event, base, extra, cap, icon) {
  const request = ask(event, { player, npc: null, chance: base, ...extra });
  const entries = Array.isArray(request.bonuses) ? request.bonuses : [];
  return row(name, entries, cap, icon);
}

function doubleRow(player) {
  const Shop = require("../achievements/achievements/Shop.Achievements");
  const percent = Shop.effect(player, "doubleDrop");
  const entries = percent > 0 ? [{ name: "Double Drop", multiplier: 1 + percent / 100 }] : [];
  if (Caps.additive()) {
    // "bonuses:double-drop" { player, entries: [{ name, percent }] }: other chances of a doubled drop (Sharp Eye).
    const more = ask("bonuses:double-drop", { player, entries: [] }).entries.filter((entry) => entry.percent > 0);
    entries.push(...more.map((entry) => ({ name: entry.name, multiplier: 1 + entry.percent / 100 })));
    const r = row("Double drop", entries, 0, ICONS.double, "the chance a kill's whole drop comes twice");
    r.barText = `${round(entries.reduce((sum, entry) => sum + pct(entry.multiplier), 0))}% (all added together)`;
    return r;
  }
  const r = row("Double drop", entries, Caps.CAPS.doubleDrop, ICONS.double, "the chance a kill's whole drop comes twice");
  r.barText = percent > Caps.CAPS.doubleDrop ? `${Caps.CAPS.doubleDrop}% (capped)` : `${percent}% of ${Caps.CAPS.doubleDrop}%`;
  return r;
}

function tokenRow(player, kind) {
  const request = ask("rewards:token-multiplier", { player, kind, npc: null, multiplier: 1 });
  const entries = Array.isArray(request.bonuses) ? request.bonuses : [];
  const note = kind === "boss" ? "boss pets add more against their own boss; a boss's tier and variant are on top" : "";
  return row(KIND_NAMES[kind], entries, Caps.CAPS.tokens, ICONS[kind], note);
}

/** The Idle World's Combat tab: damage dealt, damage taken and supplies saved, each added up. */
function damageRow(player) {
  const request = ask("combat:damage-bonus", { player, target: null, style: null, away: false, bonuses: [] });
  const entries = request.bonuses.filter((entry) => entry.percent > 0).map((entry) => ({ name: entry.name, multiplier: 1 + entry.percent / 100 }));
  return row("Damage", entries, 0, ICONS.damage, "on top of your gear's max hit; some only on a task or against big monsters");
}

function reductionRow(player) {
  const request = ask("combat:damage-reduction", { player, reductions: [] });
  const entries = request.reductions.filter((entry) => entry.percent > 0).map((entry) => ({ name: entry.name, multiplier: 1 + entry.percent / 100 }));
  const r = row("Damage taken", entries, 0, ICONS.reduction);
  const total = round(entries.reduce((sum, entry) => sum + pct(entry.multiplier), 0));
  r.about = `${sourcesLine(entries, "-") || "Nothing yet"}`;
  r.barText = `${total > 0 ? "-" : ""}${total}% damage taken (all added together)`;
  return r;
}

function suppliesRow(player) {
  const request = ask("bonuses:supplies", { player, entries: [] });
  const entries = request.entries.filter((entry) => entry.percent > 0);
  const r = row("Idle supplies saved", entries.map((entry) => ({ name: entry.name, multiplier: 1 + entry.percent / 100 })), 0, ICONS.supplies);
  // Each cut is to its own pool (food, potions...), so the bar names them rather than a total;
  // the note on boss mastery stars goes on the line above, where it fits.
  r.about = entries.map((entry) => `${entry.name} -${round(entry.percent)}% ${entry.pool}`).join(", ") || "Nothing yet  -  boss mastery stars cut more per boss";
  r.barText = entries.length ? "Idle boss supplies: cuts above" : "No cut to idle boss supplies";
  return r;
}

// The Idle World has no tokens: its tabs are Drops and Combat.
const TABS = IdleWorld.active() ? ["Drops", "Combat"] : ["Drops", "Tokens"];
/** The tab's contents: "drops", "tokens" or "combat". */
const kindOf = (tab) => (IdleWorld.active() ? ["drops", "combat"] : ["drops", "tokens"])[tab] ?? "drops";

const WINDOW = createProgressWindow(GROUP_ID, {
  title: "Bonuses",
  tabs: TABS,
  footer: null,
  rows: (player, tab) => (kindOf(tab) === "drops"
    ? [
      dropRow(player),
      chanceRow(player, "Mystery boxes", "mystery-box:chance", 100, {}, Caps.CAPS.boxChance, ICONS.box),
      chanceRow(player, "Loot keys", "loot-chest:key-chance", 100, { tier: 1 }, Caps.CAPS.keyChance, ICONS.key),
      doubleRow(player),
    ]
    : kindOf(tab) === "combat" ? [damageRow(player), reductionRow(player), suppliesRow(player)]
      : ["boss", "pvm", "skilling"].map((kind) => tokenRow(player, kind))),
  summary: (_player, tab) => {
    if (Caps.additive()) return { drops: "Every bonus to your drops: they all add together, with no cap.", tokens: "Every bonus to your tokens: they all add together, with no cap.", combat: "Your combat bonuses, added together, with no cap." }[kindOf(tab)];
    return tab === 0 ? "Every bonus to your drops, and the most they can add together." : "Every bonus to your tokens, and the most they can add together.";
  },
});

function open({ player }) {
  if (isReal(player)) WINDOW.open(player);
  return true;
}

module.exports = {
  name: "Bonuses",
  description: "Every bonus from every system in one window, with the caps that hold them (::bonuses).",
  GROUP_ID,
  _test: { dropRow, tokenRow, chanceRow, doubleRow, damageRow, reductionRow, suppliesRow, row },
  register(pluginApi) {
    api = pluginApi;
    WINDOW.attach(pluginApi);
    pluginApi.registerCommand("bonuses", open, undefined, "Show every bonus you have and its cap");
    pluginApi.onCustomEvent("bonuses:open", open);
  },
};
