/**
 * The Farm manager's window (Idle World, custom, design kit): his garden, a bed a card.
 *
 * - The garden: a card per kind of patch (data/farm-manager.json) with the crop on its soil, what
 *   grows, how long the seeds last and a bar to the next harvest. Above it the Farming level, the
 *   next harvest and the XP a day; below it the last harvest, Compost, and Collect while the bank had
 *   no room for a harvest.
 * - A bed (tap a card): its patches with their crops and times, what it brings a day, Take back for
 *   the unused seeds, and the seeds you own and can plant. Tap a seed, then 10, 50 or All.
 * - Compost is the same view, with the three composts for patches and seeds.
 */
const { createKitWindow, SPRITE, COLOR, tint, fmt } = require("../../interface/designKit");
const Data = require("../../skills/farming/Data.Farming");
const Farm = require("./Farm.FarmManager");

const GROUP_ID = 30092;
const COMPOST = "compost"; // the bed that isn't a group
const COLUMNS = 3;
const CHOICES = 32;
/** The ground: a bed's soil and its furrows, and the line on a card that grows, waits for seeds or is locked. */
const SOIL = { face: 0x33231a, furrow: 0x48321f, bed: 0x4a3626, off: 0x26221d };

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const cropName = (crop) => crop.name.replace(/\b[a-z]/g, (letter, at) => (at ? letter : letter.toUpperCase()));
const progressOf = (patch, now) => clamp((now - patch.at) / Math.max(1, patch.ready - patch.at), 0, 1);
/** A growing patch's picture: the seed, a sapling where it has one, then what it grows into. */
function stageIcon(crop, progress) {
  if (progress >= 0.66) return Farm.iconOf(crop);
  return progress >= 0.33 && crop.sapling ? crop.sapling : crop.seed;
}


/** A patch of soil with its furrows. */
function soil(pen, x, y, width, height, locked = false) {
  pen.box(x, y, width, height, locked ? SOIL.off : SOIL.face);
  for (let row = 0; row < 3; row++) pen.box(x + 2, y + Math.round(height * (row + 0.75) / 3.5), width - 4, 2, SOIL.furrow);
}

function drawCard(cell, seen, now) {
  const { group } = seen;
  const locked = seen.open === 0;
  cell.panel(0, 0, cell.width, cell.height, locked ? "off" : seen.growing && !seen.dry ? "done" : "card");
  const barHeight = 16;
  const size = Math.min(50, cell.height - barHeight - 19);
  const ground = cell.width < 145 ? 40 : 48;
  soil(cell, 6, 7, ground, size, locked);
  const x = ground + 13;
  const wide = cell.width - x - 5;
  cell.text(group.name, x, 6, wide, 17, { font: wide < 80 ? "small" : "bold", color: locked ? "muted" : "orange" });
  if (locked) {
    cell.sprite(SPRITE.lock, 6 + (ground - 24) / 2, 7 + (size - 24) / 2, 24, 24);
    cell.text(`Level ${seen.nextLevel}`, x, 24, wide, 15, { color: "muted" });
    return;
  }
  const next = seen.patches.map((entry) => entry.planted).filter(Boolean).sort((a, b) => a.ready - b.ready)[0];
  const crop = next ? Farm.cropOf(next.crop) : seen.crop;
  cell.item(crop ? Farm.iconOf(crop) : Data.itemId(group.icon), 6 + (ground - 36) / 2, 7 + (size - 32) / 2);
  cell.text(crop ? cropName(crop) : plural(seen.open, "patch", "patches"), x, 22, wide, 14, { font: "small" });
  const [stock, color] = seen.dry ? ["Out of seeds", "red"] : !seen.crop && next ? ["Last crop", "muted"] : seen.crop ? [`Lasts ${Farm.duration(seen.lastsMs).replace(/^(\d{2,}d) .*/, "$1")}`, "muted"] : [null, null];
  if (stock) cell.text(stock, x, 35, wide, 14, { font: "small", color });
  const y = cell.height - barHeight - 6;
  if (next) cell.bar(7, y, cell.width - 14, barHeight, progressOf(next, now), { words: Farm.duration(next.ready - now) });
  else cell.text("Tap to plant", 7, y, cell.width - 14, barHeight, { font: "small", color: "lime", align: "centre" });
}

/** The garden: every kind of patch as a card. */
function drawGarden(pen, { player, show }) {
  const now = Date.now();
  const help = Farm.helpers(player);
  const groups = Farm.GROUPS.map((group) => Farm.view(player, group.key, now, help));
  const next = Math.min(...groups.map((seen) => seen.nextAt ?? Infinity));
  const stats = [
    ["Farming level", String(help.level)],
    ["Next harvest", Number.isFinite(next) ? Farm.duration(next - now) : "None yet"],
    ["XP a day", fmt(groups.reduce((sum, seen) => sum + seen.xpPerDay, 0))],
  ];
  pen.grid(stats, { columns: 3, height: 40, gap: 6 }, (cell, [words, value]) => {
    cell.panel(0, 0, cell.width, cell.height);
    cell.text(value, 4, 4, cell.width - 8, 18, { font: "bold", color: "yellow", align: "centre" });
    cell.text(words, 4, 22, cell.width - 8, 14, { font: "small", color: "muted", align: "centre" });
  });
  const rows = Math.ceil(groups.length / COLUMNS);
  const height = clamp(Math.floor((pen.height - pen.y + 6) / rows) - 6, 70, 106);
  pen.grid(groups, { columns: COLUMNS, height, gap: 6 }, (cell, seen) => {
    drawCard(cell, seen, now);
    cell.hit(0, 0, cell.width, cell.height, () => show({ bed: seen.group.key }), { go: true });
  });
}

const COMPOST_TIERS = [3, 2, 1];
const plural = (count, word, more = `${word}s`) => `${fmt(count)} ${count === 1 ? word : more}`;
const unit = (crop) => (crop.produce > 0 ? Farm.itemName(crop.produce).replace(/^Grimy /, "").toLowerCase() : "");

/** What a bed's view holds: { title, note, plots, lines, take, head, choices, empty }. */
function bedOf(player, key, now) {
  const seen = Farm.view(player, key, now);
  const { group, crop, shown } = seen;
  const plots = seen.patches.map(({ level, open, planted }) => {
    if (!open) return { locked: true, text: `Lv ${level}` };
    if (!planted) return { text: "Empty" };
    const progress = progressOf(planted, now);
    return { itemId: stageIcon(Farm.cropOf(planted.crop), progress), progress, text: Farm.duration(planted.ready - now) };
  });
  const lines = [];
  const stock = [seen.saplings && plural(seen.saplings, "sapling"), (seen.seeds || !seen.saplings) && plural(seen.seeds, "seed")].filter(Boolean).join(" and ");
  // Another crop still in the ground: it finishes first.
  const before = seen.patches.map(({ planted }) => planted && Farm.cropOf(planted.crop)).find((entry) => entry && entry !== crop);
  if (crop) {
    lines.push(`${tint("yellow", cropName(crop))}: ${stock} left`);
    lines.push(seen.dry ? tint("red", seen.growing ? "Out of seeds: this is the last crop." : "Out of seeds: the patches are empty.") : `Lasts ${Farm.duration(seen.lastsMs)}${before ? `, after the ${before.name.toLowerCase()} growing now` : ""}`);
  } else lines.push(seen.growing ? `${tint("yellow", cropName(shown))}: last crop, then empty` : !seen.open ? `Opens at Farming level ${seen.nextLevel}.` : "Pick a seed to plant.");
  if (shown && seen.growing) {
    const items = (seen.mean.items * seen.growing * Farm.DAY) / seen.mean.ms;
    lines.push(`A day: ${items ? `${fmt(items)} ${unit(shown)}, ` : ""}${fmt(seen.xpPerDay)} XP`);
  }
  const choices = Farm.choices(player, key).slice(0, CHOICES);
  return {
    title: group.name, note: `${seen.open} of ${group.levels.length} open`, plots, lines, take: seen.seeds + seen.saplings > 0,
    head: "Your seeds", choices, empty: `You have no seeds for ${group.name.toLowerCase()} that you can plant.`,
    cell: (seed) => ({ name: cropName(seed.crop), itemId: seed.sapling ? seed.itemId : Farm.iconOf(seed.crop), count: plural(seed.amount, seed.sapling ? "sapling" : "seed") }),
    current: crop, picked: (seed) => ({
      name: Farm.itemName(seed.itemId),
      note: crop && crop !== seed.crop ? `Replaces ${crop.name.toLowerCase()}, seeds return` : `You have ${fmt(seed.amount)}`,
    }),
  };
}

function compostOf(player) {
  const farm = Farm.farmOf(player);
  const used = COMPOST_TIERS.find((tier) => farm.bin[tier] > 0);
  const choices = COMPOST_TIERS.map((tier) => ({ itemId: Data.itemId(Farm.COMPOSTS[tier]), tier })).map((entry) => ({ ...entry, amount: Farm.amountIn(player, entry.itemId) })).filter(({ amount }) => amount > 0);
  return {
    title: "Compost", note: "Best first",
    plots: COMPOST_TIERS.map((tier) => ({ itemId: Data.itemId(Farm.COMPOSTS[tier]), text: `${["", "Plain", "Super", "Ultra"][tier]}: ${fmt(farm.bin[tier])}`, dim: !farm.bin[tier] })),
    lines: [
      used ? `Using ${tint("yellow", Farm.COMPOSTS[used].toLowerCase())}, one a patch` : "No compost: crops grow fine without.",
      "Adds to herbs, allotments, hops, seaweed and celastrus.",
    ],
    take: farm.bin.some((amount) => amount > 0), head: "Your compost", choices, empty: "You have no compost in your bank.",
    cell: (entry) => ({ name: Farm.COMPOSTS[entry.tier], itemId: entry.itemId, count: `${fmt(entry.amount)} in your bank` }),
    current: null, picked: (entry) => ({ name: Farm.COMPOSTS[entry.tier], note: `You have ${fmt(entry.amount)}` }),
  };
}

const viewOf = (player, key, now) => (key === COMPOST ? compostOf(player) : bedOf(player, key, now));
/**
 * The picked seed: the one tapped, else what grows here now, else (an empty bed) the best. Once the
 * last of it is handed over nothing is picked: another tap on Add must not swap the crop.
 */
function pickedOf(view, bed) {
  if (view.seed) return bed.choices.find((entry) => entry.itemId === view.seed) ?? null;
  return (bed.current ? bed.choices.find((entry) => entry.crop === bed.current) : bed.choices[0]) ?? null;
}

/** A bed's own view, or the compost's. */
function drawBed(pen, { player, view }) {
  const bed = viewOf(player, view.bed, Date.now());
  const picked = pickedOf(view, bed);
  pen.line(bed.note, { color: "muted", align: "centre", gap: 6 });
  // The patches, in the middle of their bed.
  const count = bed.plots.length;
  const wide = Math.min(76, Math.floor((pen.width - 20 - (count - 1) * 4) / count));
  const left = Math.floor((pen.width - count * wide - (count - 1) * 4) / 2);
  pen.framed(0, pen.y, pen.width, 88, SOIL.bed, COLOR.line, { kind: "card" });
  bed.plots.forEach((entry, index) => {
    const cell = pen.at(left + index * (wide + 4), pen.y + 8, wide, 72);
    soil(cell, 0, 0, wide, 48, entry.locked);
    if (entry.locked) cell.sprite(SPRITE.lock, (wide - 24) / 2, 12, 24, 24);
    if (entry.itemId) cell.item(entry.itemId, (wide - 36) / 2, 8, { faint: entry.dim });
    if (entry.progress !== undefined) cell.bar(0, 48, wide, 7, entry.progress);
    cell.text(entry.text, 0, 57, wide, 15, { font: "small", align: "centre", color: entry.locked || entry.dim || !entry.itemId ? "muted" : "text" });
  });
  pen.space(88 + 6);
  pen.card({}, (c) => {
    const button = bed.take ? 96 : 0;
    const words = c.at(0, 0, c.width - button);
    bed.lines.forEach((line) => words.line(line, { lines: 2, gap: 2 }));
    if (bed.take) c.button("Take back", c.width - 88, Math.max(0, (words.y - 2 - 34) / 2), 88, 34, () => takeBack(player, view), { font: "body" });
    return Math.max(words.y - 2, bed.take ? 34 : 0);
  });
  pen.heading(bed.head);
  if (!bed.choices.length) pen.empty(bed.empty);
  pen.grid(bed.choices, { minWidth: 152, height: 46, gap: 5 }, (cell, entry) => {
    const { name, itemId, count: have } = bed.cell(entry);
    cell.panel(0, 0, cell.width, cell.height, entry === picked ? "on" : "card");
    cell.item(itemId, 6, 7);
    cell.text(name, 46, 6, cell.width - 50, 18, { font: "bold", color: "orange" });
    cell.text(have, 46, 25, cell.width - 50, 14, { font: "small", color: "muted" });
    cell.hit(0, 0, cell.width, cell.height, () => { view.seed = entry.itemId; });
  });
}

function footGarden(pen, { player, show }) {
  const farm = Farm.farmOf(player);
  const held = Farm.heldCount(farm);
  pen.button("Compost", pen.width - 96, 0, 96, 38, () => show({ bed: COMPOST }), { go: true });
  if (held) pen.button("Collect", pen.width - 198, 0, 96, 38, () => {
    Farm.settle(player);
    if (Farm.heldCount(Farm.farmOf(player))) player.sendMessage("Your bank has no room for all of it yet.");
  }, { tone: "primary" });
  const line = held ? `Bank full: ${fmt(held)} items wait here.` : farm.last ? `Last: ${farm.last.text}` : "Tap a patch and give me seeds.";
  pen.text(line, 0, 0, pen.width - (held ? 206 : 104), 38, { font: "small", color: held ? "red" : "muted", lines: 2, cut: true });
}

function footBed(pen, { player, view }) {
  const bed = viewOf(player, view.bed, Date.now());
  const picked = pickedOf(view, bed);
  if (!picked) {
    if (bed.choices.length) pen.text(view.bed === COMPOST ? "All handed over. Tap another to add it." : "Tap a seed to plant it instead.", 0, 0, pen.width, 38, { color: "muted" });
    return;
  }
  const { name, note } = bed.picked(picked);
  const room = pen.width - 3 * 70 - 10;
  pen.text(name, 0, 2, room, 18, { font: "bold", color: "orange" });
  pen.text(note, 0, 20, room, 15, { font: "small", color: "muted" });
  [["Add 10", 10], ["Add 50", 50], ["Add all", Infinity]].forEach(([words, amount], index) => (
    pen.button(words, pen.width - (3 - index) * 70 + 4, 0, 66, 38, () => give(player, view, amount), { tone: index === 2 ? "primary" : "normal", font: "body" })));
}

function give(player, view, amount) {
  const picked = pickedOf(view, viewOf(player, view.bed, Date.now()));
  if (!picked) return;
  view.seed = picked.itemId;
  if (view.bed === COMPOST) {
    if (!Farm.moveCompost(player, picked.tier, amount)) player.sendMessage("You have none left.");
    return;
  }
  const { reason } = Farm.addSeeds(player, view.bed, picked.itemId, amount);
  if (reason) player.sendMessage(reason);
}

function takeBack(player, view) {
  if (view.bed === COMPOST) for (const tier of COMPOST_TIERS) Farm.moveCompost(player, tier, -Infinity);
  else Farm.takeBack(player, view.bed);
}

const WINDOW = createKitWindow({
  groupId: GROUP_ID,
  title: (player, { view }) => (!view.bed ? "Farm manager" : view.bed === COMPOST ? "Compost" : Farm.GROUPS.find((group) => group.key === view.bed).name),
  desktop: { maxWidth: 720, maxHeight: 640 },
  pools: { view: { card: 74, box: 120, sprite: 16, item: 48, text: 96, hit: 36, go: 18, well: 0, model: 0, shade: 0, over: 0 }, fixed: { item: 0 } },
  back: (player, { view, show }) => (view.bed ? () => show({}) : null),
  draw: (pen, ctx) => (ctx.view.bed ? drawBed : drawGarden)(pen, ctx),
  footHeight: (player, { view }) => (!view.bed || viewOf(player, view.bed, Date.now()).choices.length ? 38 : 0),
  foot: (pen, ctx) => (ctx.view.bed ? footBed : footGarden)(pen, ctx),
});

function open({ player }) {
  Farm.settle(player);
  WINDOW.open(player);
  return true;
}

/** While it's open, the times and bars move on. */
function refresh(player) {
  if (WINDOW.isOpen(player)) WINDOW.redraw(player);
}

function attach(api) {
  WINDOW.attach(api);
  api.registerCommand("farm", open, undefined, "Open the Farm manager: patches that grow and harvest themselves");
  api.onCustomEvent("farm-manager:open", open);
}

module.exports = { attach, open, refresh, GROUP_ID, WINDOW, CHOICES };
