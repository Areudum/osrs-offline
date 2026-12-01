/**
 * The prestige window (custom, in the talent window's August style): a grid of skills on the left
 * (their skillcape icons), and for the selected skill its prestige rank, the level and XP the next
 * one needs, the levels a reset gives up and the talent progress they pay, the tree's points before
 * and after with a bar toward the next point, and Rank up. Built here, driven by Prestige.plugin.js.
 */
const { FLAG_OP1, TYPE_GRAPHIC, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("../interface/widgetGroup");

const GROUP_ID = 30048;
const MAIN_MODAL_UID = (161 << 16) | 16;
const WIDTH = 512;
const HEIGHT = 334;
const COLOR = {
  panel: 0x2e2b27, bar: 0x352f28, cell: 0x4a3b22, cellEdge: 0x7a6030, selected: 0xffd27a, orange: 0xff981f,
  gold: 0xffd27a, text: 0xe6d6b0, muted: 0xb8ab94, red: 0x8a2a24, green: 0x2f7a35,
  button: 0x5a4a2e, buttonHover: 0x6e5a36, buttonEdge: 0x8a7040,
};
// Skillcape icons by skill name (untrimmed capes).
const CAPES = {
  Attack: 9747, Strength: 9750, Defence: 9753, Ranged: 9756, Prayer: 9759, Magic: 9762, Runecraft: 9765, Runecrafting: 9765,
  Hitpoints: 9768, Agility: 9771, Herblore: 9774, Thieving: 9777, Crafting: 9780, Fletching: 9783, Slayer: 9786,
  Construction: 9789, Mining: 9792, Smithing: 9795, Fishing: 9798, Cooking: 9801, Firemaking: 9804, Woodcutting: 9807,
  Farming: 9810, Hunter: 9948,
};
const COLUMNS = 3;
const CELL = { width: 40, height: 34, gap: 2 };
const GRID = { x: 14, y: 38 };
const PANEL = { x: 148, y: 36, width: 352, height: 290 };
const BAR = { width: 160, height: 18, y: 250 };
const SLOTS = 24;

const C = {
  ROOT: 0, FRAME: 1, PANEL: 2, HIGHLIGHT: 3, TITLE: 4, SUBTITLE: 5, LINES: 6,
  BEFORE_LABEL: 7, AFTER_LABEL: 8, BEFORE_BAR: 9, BEFORE_GREEN: 10, BEFORE_RED: 11, BEFORE_TEXT: 12,
  AFTER_BAR: 13, AFTER_GREEN: 14, AFTER_RED: 15, AFTER_TEXT: 16,
  BUTTON_EDGE: 17, BUTTON: 18, BUTTON_LABEL: 19, SETS_EDGE: 20, SETS: 21, SETS_LABEL: 22,
  CELL_EDGE_START: 40, CELL_FACE_START: 70, CELL_ICON_START: 100, CELL_HIT_START: 130,
};
const uid = (component) => (GROUP_ID << 16) | component;

const text = (x, y, width, height, overrides = {}) => ({
  type: TYPE_TEXT, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  text: "", fontId: 494, textColor: COLOR.text, textShadowed: true, ...overrides,
});
const box = (x, y, width, height, overrides = {}) => ({
  type: TYPE_RECTANGLE, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  filled: true, color: COLOR.panel, opacity: 0, ...overrides,
});
const layer = (x, y, width, height) => ({ rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height });

const cellX = (slot) => GRID.x + (slot % COLUMNS) * (CELL.width + CELL.gap);
const cellY = (slot) => GRID.y + Math.floor(slot / COLUMNS) * (CELL.height + CELL.gap);

function addBar(add, root, x, ids) {
  // The bar is a layer that clips its children: green underneath, red slid right by the progress.
  const bar = add(ids.bar, root, layer(x, BAR.y, BAR.width, BAR.height));
  add(ids.green, bar, box(0, 0, BAR.width, BAR.height, { color: COLOR.green }));
  add(ids.red, bar, box(0, 0, BAR.width, BAR.height, { color: COLOR.red }));
  add(ids.text, root, text(x, BAR.y, BAR.width, BAR.height, { xTextAlignment: 1, yTextAlignment: 1 }));
}

function definition() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(C.ROOT, -1, {
    rawWidth: 0, rawHeight: 0, widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT, xPositionMode: 1, yPositionMode: 1,
  });
  add(C.FRAME, root, { widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT });
  add(C.HIGHLIGHT, root, box(-100, -100, CELL.width + 2, CELL.height + 2, { color: COLOR.selected }));
  for (let slot = 0; slot < SLOTS; slot++) {
    const x = cellX(slot);
    const y = cellY(slot);
    add(C.CELL_EDGE_START + slot, root, box(x, y, CELL.width, CELL.height, { color: COLOR.cellEdge }));
    add(C.CELL_FACE_START + slot, root, box(x + 1, y + 1, CELL.width - 2, CELL.height - 2, { color: COLOR.cell }));
    add(C.CELL_ICON_START + slot, root, {
      type: TYPE_GRAPHIC, rawX: x + 2, rawY: y + 1, rawWidth: 36, rawHeight: 32, width: 36, height: 32, itemQuantityMode: 0,
    });
    add(C.CELL_HIT_START + slot, root, text(x, y, CELL.width, CELL.height, { actions: ["Select"], flags: FLAG_OP1 }));
  }
  const { x, y, width, height } = PANEL;
  add(C.PANEL, root, box(x, y, width, height, { color: COLOR.bar }));
  add(C.TITLE, root, text(x, y + 4, width, 20, { fontId: 496, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
  add(C.SUBTITLE, root, text(x + 10, y + 22, width - 20, 14, { textColor: COLOR.muted, xTextAlignment: 1, yTextAlignment: 1 }));
  // What the next prestige pays and what the skill gives now, one line each.
  add(C.LINES, root, text(x + 12, y + 38, width - 24, 142, { textColor: COLOR.orange }));
  add(C.BEFORE_LABEL, root, text(x + 12, BAR.y - 34, BAR.width, 32, { textColor: COLOR.orange, yTextAlignment: 2 }));
  add(C.AFTER_LABEL, root, text(x + width - 12 - BAR.width, BAR.y - 34, BAR.width, 32, { textColor: COLOR.orange, yTextAlignment: 2 }));
  addBar(add, root, x + 12, { bar: C.BEFORE_BAR, green: C.BEFORE_GREEN, red: C.BEFORE_RED, text: C.BEFORE_TEXT });
  addBar(add, root, x + width - 12 - BAR.width, { bar: C.AFTER_BAR, green: C.AFTER_GREEN, red: C.AFTER_RED, text: C.AFTER_TEXT });
  const by = y + height - 34;
  const button = (edge, face, label, bx, caption) => {
    add(edge, root, box(bx, by, 150, 28, { color: COLOR.buttonEdge }));
    add(face, root, box(bx + 1, by + 1, 148, 26, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: [caption], flags: FLAG_OP1 }));
    add(label, root, text(bx, by, 150, 28, { fontId: 495, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1, text: caption }));
  };
  button(C.BUTTON_EDGE, C.BUTTON, C.BUTTON_LABEL, x + 18, "Rank up");
  button(C.SETS_EDGE, C.SETS, C.SETS_LABEL, x + width - 168, "Prestige sets");
  return { groupId: GROUP_ID, widgets };
}

const percent = (fraction) => `${(Math.max(0, Math.min(1, fraction)) * 100).toFixed(1)}%`;
const fmt = (value) => Math.floor(value).toLocaleString("en-US");

/**
 * The window, wired to the prestige rules:
 * deps { api, skills(), rankOf(player, skill), next(player, skill), ready(player, skill),
 *        preview(player, skill) -> { tree, treeLabel, gained, bonus, points, utility, progress, owedBefore },
 *        earned(player, tree), confirm(player, skill) }
 */
function create(deps) {
  const selected = new WeakMap(); // player -> skill index in deps.skills()
  const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;

  function showSkill(player, index) {
    const list = deps.skills();
    const skill = list[index];
    if (!skill) return;
    selected.set(player, index);
    const sender = player.getPacketSender();
    sender.sendInterfacePosition(uid(C.HIGHLIGHT), cellX(index) - 1, cellY(index) - 1);
    const rank = deps.rankOf(player, skill);
    const target = deps.next(player, skill);
    const view = deps.preview(player, skill);
    const name = skill.getName();
    sender.sendString(`Prestige ${name} for: ${view.treeLabel} talent points`, uid(C.TITLE));
    sender.sendString(rank > 0 ? `Prestige rank ${rank} of 7` : "Not prestiged yet", uid(C.SUBTITLE));
    const xp = player.getSkillManager().getExperience(skill);
    const W = (value) => `<col=ffffff>${value}</col>`;
    const G = (value) => `<col=ffd27a>${value}</col>`;
    const P = deps.perks;
    const lines = [];
    if (target) {
      const ready = deps.ready(player, skill);
      lines.push(`Rank ${rank + 1} needs level ${W(target.level)}: ${`<col=${ready ? "4ce04c" : "ffffff"}>${fmt(xp)}</col>`} / ${fmt(target.xp)} XP (${percent(xp / target.xp)})`);
      lines.push("");
      lines.push(`<col=ffffff>This prestige pays</col>`);
      lines.push(` - ${W(`+${view.points}`)} ${view.treeLabel} and ${W(`+${view.utility}`)} Utility talent points, ${W(`+${fmt(P.progressFor(rank + 1))}`)} progress points`);
      const [box, amount] = P.boxFor(rank + 1) ?? [];
      if (box) lines.push(` - ${W(`${amount > 1 ? `${amount} x ` : "A "}${deps.api.core.ItemDefinition.forId(box).getName().toLowerCase()}`)}, opened at once`);
    } else {
      lines.push("<col=4ce04c>Highest prestige reached: every rank's rewards are yours.</col>");
      lines.push("");
      lines.push(`<col=ffffff>This skill gives</col>`);
    }
    lines.push(` - Perk: ${G(rank > 0 ? P.describe(skill, rank) : "none yet")}${target ? `  ->  ${P.describe(skill, rank + 1)}` : ""}`);
    const climbing = P.reclimbOf(player, skill);
    const nextClimb = (rank + 1) * deps.data.reclimbXpPerRank;
    lines.push(` - Re-climb: ${climbing ? `${G(`+${climbing}% XP`)} until 99 now; ` : ""}${target ? `next rank ${W(`+${nextClimb}% XP`)} until 99` : "no further ranks"}`);
    if (deps.isCombat(skill)) {
      const all = P.combatRanks(player) * deps.data.dropRatePerCombatRank;
      lines.push(` - Drop rate: ${G(`+${all.toFixed(2)}%`)} from combat prestige${target ? `, ${W(`+${deps.data.dropRatePerCombatRank}%`)} more` : ""}`);
    }
    for (const set of deps.data.sets.filter((entry) => entry.skills.includes(P.nameOf(skill)))) {
      const now = P.setRank(player, set);
      const after = target ? P.setRankWith(player, set, skill, rank + 1) : now;
      const reached = set.tiers.find((tier) => now < tier.rank && after >= tier.rank);
      const next = set.tiers.find((tier) => now < tier.rank);
      lines.push(` - ${set.name}: rank ${G(now)}${reached ? `  ->  this prestige unlocks ${W(reached.name)}!` : next ? `  (${next.name} at ${next.rank})` : "  (complete)"}`);
    }
    sender.sendString(lines.join("<br>"), uid(C.LINES));
    const total = deps.earned(player, view.tree);
    sender.sendString(`Before:<br>Total points: <col=ffffff>${total}</col>`, uid(C.BEFORE_LABEL));
    sender.sendString(`After: (+${view.points})<br>Total points: <col=ffffff>${total + view.points}</col>`, uid(C.AFTER_LABEL));
    const before = view.owedBefore % 1;
    const after = view.progress % 1;
    sender.sendInterfacePosition(uid(C.BEFORE_RED), Math.round(before * BAR.width), 0);
    sender.sendInterfacePosition(uid(C.AFTER_RED), Math.round(after * BAR.width), 0);
    sender.sendString(percent(before), uid(C.BEFORE_TEXT));
    sender.sendString(percent(after), uid(C.AFTER_TEXT));
    const canRank = !!target && deps.ready(player, skill);
    sender.sendString(canRank ? "Rank up" : target ? "<col=8a8070>Not ready</col>" : "<col=8a8070>Maxed</col>", uid(C.BUTTON_LABEL));
  }

  function open(player, index = null) {
    player.setInterfaceId(GROUP_ID);
    player.getPacketSender().sendSubInterface(MAIN_MODAL_UID, GROUP_ID, 0, {
      postScripts: [{ scriptId: 227, args: [uid(C.FRAME), "Prestige"] }],
    });
    const list = deps.skills();
    list.forEach((skill, slot) => {
      const cape = CAPES[skill.getName()];
      if (cape) player.getPacketSender().sendItemOnInterfaces(uid(C.CELL_ICON_START + slot), cape, 1);
    });
    const first = index ?? Math.max(0, list.findIndex((skill) => deps.ready(player, skill)));
    showSkill(player, first);
  }

  function attach(api) {
    api.registerCustomInterface(definition());
    const cellUids = Array.from({ length: SLOTS }, (_, slot) => uid(C.CELL_HIT_START + slot));
    api.onInterfaceActionButton(cellUids, ({ player, buttonId }) => {
      if (!isOpen(player)) return false;
      showSkill(player, cellUids.indexOf(buttonId));
      return true;
    });
    api.onInterfaceActionButton([uid(C.SETS)], ({ player }) => {
      if (!isOpen(player)) return false;
      api.emitCustomEvent("prestige-sets:open", { player });
      return true;
    });
    api.onInterfaceActionButton([uid(C.BUTTON)], ({ player }) => {
      if (!isOpen(player)) return false;
      const skill = deps.skills()[selected.get(player) ?? 0];
      if (skill) deps.confirm(player, skill, () => open(player, selected.get(player)));
      return true;
    });
  }

  return { open, attach, showSkill, GROUP_ID };
}

module.exports = { create, GROUP_ID, CAPES };
