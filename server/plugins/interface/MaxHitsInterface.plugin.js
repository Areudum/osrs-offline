const { CombatType } = require("../../src/main/typescript/elvarg/game/content/combat/CombatType");
const { createKitWindow, skillSprite } = require("./designKit");

const GROUP_ID = 30008;

function spellName(name) {
  return name
    .toLowerCase()
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function combatSpells() {
  const { CombatSpells } = require("../../src/main/typescript/elvarg/game/content/combat/magic/CombatSpells");
  const spells = new Map();
  for (const [name, value] of Object.entries(CombatSpells)) {
    const spell = typeof value?.maximumHit === "function"
      ? value
      : typeof value?.getSpell === "function"
        ? value.getSpell()
        : null;
    if (!spell || typeof spell.spellId !== "function" || spell.maximumHit() <= 0) continue;
    spells.set(spell.spellId(), { name: spellName(name), spell });
  }
  return [...spells.values()].sort((left, right) => left.name.localeCompare(right.name));
}

let SPELLS = null;
const getCombatSpells = () => (SPELLS ??= combatSpells());
let DamageFormulas;
const formulas = () => (DamageFormulas ??= require("../../src/main/typescript/elvarg/game/content/combat/formula/DamageFormulas").DamageFormulas);

const specialType = (player) => (player.getCombatSpecial?.() ?? player.combatSpecial ?? null)?.getCombatMethod?.().type?.();

/** Every max hit with what the player wears now: { styles: [{ name, hit, special (or null) }], spells: [{ name, hit }] }. */
function maxHits(player) {
  const calc = formulas();
  const special = specialType(player);
  const spells = getCombatSpells().map(({ name, spell }) => ({ name, hit: calc.getMagicMaxhit(player, spell) }));
  return {
    styles: [
      { name: "Melee", skill: "Attack", hit: calc.calculateMaxMeleeHit(player, false), special: special === CombatType.MELEE ? calc.calculateMaxMeleeHit(player, true) : null },
      { name: "Ranged", skill: "Ranged", hit: calc.calculateMaxRangedHit(player, false), special: special === CombatType.RANGED ? calc.calculateMaxRangedHit(player, true) : null },
      { name: "Best spell", skill: "Magic", hit: Math.max(0, ...spells.map((spell) => spell.hit)), special: special === CombatType.MAGIC ? calc.calculateMaxMagicHit(player, undefined, true) : null },
    ],
    spells,
  };
}

const WINDOW = createKitWindow({
  groupId: GROUP_ID,
  title: "Max hits",
  desktop: { maxWidth: 600, maxHeight: 600 },
  pools: { view: { card: 180, box: 0, sprite: 4, item: 0, text: 190, hit: 0, go: 0, well: 0, model: 0, shade: 0, over: 0 }, fixed: { item: 0 } },
  draw(pen, { player }) {
    const { styles, spells } = maxHits(player);
    pen.grid(styles, { columns: 3, height: 92 }, (cell, { name, skill, hit, special }) => {
      cell.panel(0, 0, cell.width, cell.height);
      cell.sprite(skillSprite(skill), 10, 9, 25, 25);
      cell.text(name, 42, 8, cell.width - 48, 28, { font: "bold", color: "orange" });
      cell.text(String(hit), 6, 38, cell.width - 12, 24, { font: "bold", color: "yellow", align: "centre" });
      cell.text(special === null ? "No special attack" : `Special: ${special}`, 6, 66, cell.width - 12, 16, { font: "small", color: special === null ? "muted" : "lime", align: "centre" });
    });
    pen.line("With what you wear, your boosts, prayers and style now.", { font: "small", color: "muted", align: "centre", lines: 2 });
    pen.heading("Spells");
    pen.grid(spells, { minWidth: 150, maxColumns: 3, height: 26, gap: 4 }, (cell, { name, hit }) => {
      cell.panel(0, 0, cell.width, cell.height);
      cell.text(name, 8, 0, cell.width - 44, cell.height, { font: "small" });
      cell.text(String(hit), cell.width - 34, 0, 28, cell.height, { font: "small", color: "yellow", align: "right" });
    });
  },
});

module.exports = {
  name: "MaxHitsInterface",
  description: "Adds the ::maxhits command, a window of live melee, ranged and per-spell max hits for the player's current gear and levels.",
  WINDOW,
  register(api) {
    WINDOW.attach(api);
    for (const command of ["maxhits", "maxhit", "mh", "maxrangehit", "mrh", "maxmagehit", "mmh"]) {
      api.registerCommand(command, ({ player }) => (WINDOW.open(player), true), undefined, "Show live combat max hits");
    }
    // The window follows a change of gear, prayers or boosts.
    api.onPlayerProcess(({ player }) => { if (WINDOW.isOpen(player)) WINDOW.redraw(player); });
  },
  _test: { maxHits, getSpells: getCombatSpells },
};
