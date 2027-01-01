#!/usr/bin/env node
/**
 * Works out the gear guide's Upgrades tab: per style the pieces worth trying (candidates), and per
 * level the way from the cheapest set to the best one, each step the most damage for its cost
 * (server/plugins/gearguide/Upgrades.GearGuide.js, which the game also runs on the player's own gear).
 *   node tools/gear-guide/build-upgrades.cjs [--style melee] [--out file] [--show]
 * Run after build-loadouts.cjs; writes upgrades.json. Same inputs, same output.
 */
const fs = require("node:fs");
const path = require("node:path");
const { start, setLevel, allItems, front, rough, RULES, WORN, SERVER, player } = require("./build-loadouts.cjs");
const arg = (name) => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? null : process.argv[at + 1]; };
const { General } = JSON.parse(fs.readFileSync(path.join(__dirname, "sets/sets.json"), "utf8"));
const extras = require("./extras.json");
/** What earning a piece that isn't sold counts as, by the budget it is within reach from. */
const EFFORT = { 0: 1e6, 2: 25e6, 4: 300e6 };

function candidatesOf(style) {
  const items = allItems().filter((item) => !RULES.notFor[item.id]?.includes(style) && !RULES.onlyTogether.includes(item.id) && !RULES.always.includes(item.id));
  const byId = new Map(allItems().map((item) => [item.id, item]));
  const costOf = (id) => byId.get(id).price || EFFORT[byId.get(id).budget] || EFFORT[0];
  const list = new Map();
  const add = (gear) => {
    const ids = Object.values(gear);
    if (!ids.every((id) => byId.has(id))) return;
    list.set(ids.join(), { gear, cost: ids.reduce((sum, id) => sum + costOf(id), 0) });
  };
  for (const slot of WORN) for (const level of RULES.levels) {
    const wearable = items.filter((item) => item.key === slot && rough[style](item) > 0 && item.requirements.every((needed) => needed <= level) && level >= (RULES.reach[item.id]?.level ?? 0));
    for (const item of front(wearable, style, 6)) add({ [slot]: item.id });
  }
  const weapon = (id, ammo) => add({ weapon: id, ...(ammo ? { ammo } : {}) });
  for (const level of RULES.levels) {
    for (const set of General[style][level].filter(Boolean)) {
      for (const [slot, id] of Object.entries(set.gear)) if (slot !== "weapon" && slot !== "ammo") add({ [slot]: id });
      weapon(set.gear.weapon, set.gear.ammo);
      if (set.gear.ammo) add({ ammo: set.gear.ammo });
      for (const { id, ammo, share } of set.others) if (share >= 85) weapon(id, ammo);
    }
  }
  // Void is as fast as a set of pieces at best, and gives up its defence: no step leads there.
  for (const outfit of RULES.outfits) if (outfit.style === style && !/void/i.test(outfit.name)) add(outfit.gear);
  return [...list.values()];
}

async function main() {
  await start();
  const Upgrades = require(path.join(SERVER, "plugins/gearguide/Upgrades.GearGuide"));
  const Measure = require(path.join(SERVER, "plugins/gearguide/Measure.GearGuide"));
  const Guide = require(path.join(SERVER, "plugins/gearguide/Guide.GearGuide"));
  const wayFrom = (gear, candidates, measure, style = null) => {
    const way = [];
    for (let on = gear; way.length < 12;) {
      const [step] = Upgrades.gains(player(), style, on, candidates, measure);
      if (!step) break;
      way.push(step);
      on = Upgrades.wearing(on, step.candidate);
    }
    return way;
  };
  const result = {};
  for (const style of arg("style") ? [arg("style")] : ["melee", "ranged", "magic"]) {
    const candidates = candidatesOf(style);
    const paths = {};
    for (const level of RULES.levels) {
      setLevel(level);
      const wearable = candidates.filter(({ gear }) => Object.values(gear).every((id) => Guide.requirements(player(), id).every(({ met }) => met) && level >= (RULES.reach[id]?.level ?? 0)));
      let gear = General[style][level].find(Boolean).gear;
      const best = Measure.measure(player(), style, General[style][level].findLast(Boolean).gear);
      const cache = new Map();
      const measure = (set) => { const key = Guide.SLOTS.map((slot) => set[slot.key] ?? 0).join(); if (!cache.has(key)) cache.set(key, Measure.measure(player(), style, set)); return cache.get(key); };
      const from = Math.round((100 * measure(gear)) / best);
      // A piece the way itself soon replaces is only a step when it is cheap next to what replaces it.
      let way = wayFrom(gear, wearable, measure);
      for (let wasted; (wasted = way.find((step, at) => way.slice(at + 1).some((later) => step.candidate.cost > later.candidate.cost * 0.2 && Object.keys(step.candidate.gear).some((slot) => later.candidate.gear[slot])))) !== undefined;) {
        wearable.splice(wearable.indexOf(wasted.candidate), 1);
        way = wayFrom(gear, wearable, measure);
      }
      const steps = [];
      for (const step of way) {
        const pieces = step.candidate.gear;
        steps.push({ gear: pieces, replaces: Object.keys(pieces).map((slot) => gear[slot]).filter((id) => id && !Object.values(pieces).includes(id)), gain: Math.round(step.gain * 100), share: Math.min(100, Math.round((100 * step.dealt) / best)) });
        gear = Upgrades.wearing(gear, step.candidate);
      }
      paths[level] = { from, steps };
      if (process.argv.includes("--show")) process.stderr.write(`OUT ${style} ${level} from ${from}%\n${steps.map(({ gear: on, replaces, gain, share }) => `OUT    ${Object.values(on).map(Guide.nameOf).join(" + ")} (for ${replaces.map(Guide.nameOf).join(", ") || "nothing"}) +${gain}% -> ${share}%, ${Object.values(on).reduce((sum, id) => sum + Guide.price(id), 0) / 1e6}M\n`).join("")}`);
    }
    result[style] = { candidates, paths };
  }
  const out = arg("out");
  if (out) fs.writeFileSync(out, JSON.stringify(result));
  process.exit(0);
}
main().catch((error) => { console.error(error); process.exit(1); });
