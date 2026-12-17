/**
 * Boss gear locks (Idle World, custom): a Boss log boss's gear (GearLocks.BossMastery.js) can be
 * bought, owned, banked and sold freely, but not worn or wielded until you have killed that boss
 * yourself once. An item several bosses give unlocks from any of them.
 *
 * What beats a boss: a kill counted in its Boss log (Combat Achievements' "kill-added") while you
 * play, with or without the autopilot. A Boss trial's winning kill doesn't count (the trial unlocks
 * idling, not gear: "boss-trial:kill-is-trial"), nor do kills made away ("kill-added" with
 * `idle`). The Boss log's own counting makes a raid one completion, Barrows one full set of six (or
 * a looted chest), the Fight Caves, the Inferno and the Colosseum one clear, and each Dagannoth
 * King his own kill.
 *
 * Existing saves: at the first login every boss with a kill in the Boss log counts as beaten. Gear
 * still locked that is worn at login goes to the bank, with a chat line naming it.
 *
 * The first kill: a popup like a finished task ("Bandos gear unlocked!" and the items, with the
 * jingle) and a chat line.
 *
 *   "gear-locks:is-locked" { player, itemId } -> locked, boss (the name to show), bosses
 *   "gear-locks:sync" { player, locked: [{ itemId, boss }] }   sent at login and each unlock
 *   "gear-locks:boss" { player, boss } -> items, beaten, display   a boss's gear, for the windows
 *   "gear-locks:summary" { player } -> bosses [{ boss, display, items, beaten }], beaten, total
 *   "gear-locks:beaten" { player, boss } -> beaten
 * The normal game (not the Idle World) is unchanged: nothing is locked there.
 */
const Data = require("./Data.BossMastery");
const GearLocks = require("./GearLocks.BossMastery");
const IdleWorld = require("../../idleworld/IdleWorld");
const { celebrate } = require("../../interface/celebrate");
const OVERRIDES = require("../data/boss-gear.json");

const BEATEN_ATTRIBUTE = "gear-locks:beaten"; // { boss log name: time first beaten }
const MIGRATED_ATTRIBUTE = "gear-locks:migrated";
const POPUP_ITEMS = 4;

let api;
let core;

const isRealPlayer = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const itemName = (id) => core.ItemDefinition.forId(Number(id))?.getName?.() ?? `item ${id}`;

/** A Boss log name as players read it: "The Nightmare", "Dagannoth Prime". */
function display(boss) {
  if (Data.DATA.npcs?.[boss]) return Data.DATA.npcs[boss];
  return String(boss).replace(/^(.*), The$/, "The $1");
}

/** The boss to name for an item several bosses give: a plain one before a raid mode, else the first. */
function firstBoss(bosses) {
  const order = Data.TIERS.flatMap((tier) => tier.bosses);
  return [...bosses].sort((a, b) => (/^[A-Z]{2}: /.test(a) - /^[A-Z]{2}: /.test(b)) || order.indexOf(a) - order.indexOf(b))[0];
}

const beatenMap = (player) => ({ ...(player.getAttribute(BEATEN_ATTRIBUTE) ?? {}) });
const isBeaten = (player, boss) => Boolean(beatenMap(player)[boss]);

/** The bosses still keeping this item from you (empty: you may wear it). */
function lockingBosses(player, itemId) {
  if (!IdleWorld.active() || !isRealPlayer(player)) return [];
  const bosses = GearLocks.bossesOf(itemId);
  if (!bosses.length || bosses.some((boss) => isBeaten(player, boss))) return [];
  return bosses;
}

/** null, or the boss to name for a locked item. */
function lockedBy(player, itemId) {
  const bosses = lockingBosses(player, itemId);
  return bosses.length ? firstBoss(bosses) : null;
}

/** The chat line for a blocked item: "You need to defeat General Graardor once to wear this." */
function lockedMessage(player, itemId, slot = null) {
  const bosses = lockingBosses(player, itemId);
  if (!bosses.length) return null;
  const verb = slot === core.Equipment.WEAPON_SLOT ? "wield" : "wear";
  const others = new Set(bosses.map(display)).size - 1;
  const who = others > 0 ? `${display(firstBoss(bosses))} (or another boss that drops it)` : display(firstBoss(bosses));
  return `You need to defeat ${who} once to ${verb} this. Boss log > Teleport.`;
}

/** onCanEquip: a locked item stays where it is. */
function canEquip(event) {
  const { player, item, slot } = event;
  const message = lockedMessage(player, item.getId(), slot);
  if (!message) return;
  event.allow = false;
  player.sendMessage(`<col=ef1020>${message}</col>`);
}

/** Every item id still locked for this player, with the boss to name. */
function lockedList(player) {
  const beaten = beatenMap(player);
  const locked = [];
  for (const [itemId, bosses] of GearLocks.allLocked()) {
    if ([...bosses].some((boss) => beaten[boss])) continue;
    locked.push({ itemId, boss: display(firstBoss(bosses)) });
  }
  return locked;
}

function sync(player) {
  api.emitCustomEvent("gear-locks:sync", { player, locked: lockedList(player) });
}

/** Into the bank tab it belongs in. */
function bankIt(player, item) {
  player.getBank(core.Bank.getTabForItem(player, item.getId())).add(new core.Item(item.getId(), item.getAmount()), true);
}

/** Worn gear that is locked goes to the bank. Returns the names moved. */
function stripLocked(player) {
  const equipment = player.getEquipment();
  const moved = [];
  equipment.getItems().forEach((item, slot) => {
    const id = item?.getId?.() ?? -1;
    if (id <= 0 || !lockedBy(player, id)) return;
    bankIt(player, item);
    equipment.setItem(slot, new core.Item(-1, 0));
    if (slot === core.Equipment.WEAPON_SLOT) core.EquipPacketListener.resetWeapon(player, true);
    moved.push(itemName(id));
  });
  if (!moved.length) return moved;
  core.BonusManager.update(player);
  equipment.refreshItems();
  player.getUpdateFlag().flag(core.Flag.APPEARANCE);
  return moved;
}

function killsOf(player, boss) {
  const request = { player, monster: boss, total: null };
  api.emitCustomEvent("combat-achievements:count", request);
  return Number(request.total) || 0;
}

/** Once: every boss with a kill in the Boss log counts as beaten. */
function migrate(player) {
  if (player.getAttribute(MIGRATED_ATTRIBUTE) === true) return;
  const beaten = beatenMap(player);
  const now = Date.now();
  for (const boss of Data.TIERS.flatMap((tier) => tier.bosses)) {
    if (!beaten[boss] && killsOf(player, boss) > 0) beaten[boss] = now;
  }
  player.setAttribute(BEATEN_ATTRIBUTE, beaten);
  player.setAttribute(MIGRATED_ATTRIBUTE, true);
}

function login({ player }) {
  if (!IdleWorld.active() || !isRealPlayer(player)) return;
  migrate(player);
  const moved = stripLocked(player);
  if (moved.length) {
    player.sendMessage(`<col=ef1020>Boss gear you haven't unlocked yet went to your bank: ${moved.join(", ")}. Defeat its boss once to wear it (Boss log > Teleport).</col>`);
  }
  sync(player);
}

/** The words a popup names a boss's gear by: "Bandos gear unlocked!". */
const gearName = (boss) => OVERRIDES.gearNames?.[boss] ?? display(boss);

/** Marks `boss` beaten; announces the gear it unlocks. */
function beat(player, boss) {
  if (isBeaten(player, boss)) return false;
  const before = new Set(lockedList(player).map((entry) => entry.itemId));
  player.setAttribute(BEATEN_ATTRIBUTE, { ...beatenMap(player), [boss]: Date.now() });
  const gear = GearLocks.gearOf(boss).filter((id) => before.has(id));
  if (gear.length) {
    const names = gear.map(itemName);
    const shown = names.slice(0, POPUP_ITEMS).join(", ") + (names.length > POPUP_ITEMS ? ` and ${names.length - POPUP_ITEMS} more` : "");
    player.sendMessage(`<col=2f8f2f>${display(boss)} defeated: you can now wear its gear (${names.join(", ")}).</col>`);
    celebrate(api, player, { title: `${gearName(boss)} gear unlocked!`, text: shown, big: true });
  }
  sync(player);
  return true;
}

/** "combat-achievements:kill-added": a kill you made yourself beats the boss. */
function killAdded({ player, monster, previous, total, idle }) {
  if (!IdleWorld.active() || !isRealPlayer(player) || idle === true) return;
  if (!(total > previous) || !Data.tierOf(monster) || isBeaten(player, monster)) return;
  const trial = { player, boss: monster, trial: false };
  api.emitCustomEvent("boss-trial:kill-is-trial", trial);
  if (trial.trial) return;
  beat(player, monster);
}

function isLockedQuery(request) {
  if (!request?.player || !Number.isInteger(Number(request.itemId))) return;
  const bosses = lockingBosses(request.player, Number(request.itemId));
  request.locked = bosses.length > 0;
  request.boss = bosses.length ? display(firstBoss(bosses)) : null;
  request.bosses = bosses;
  if (bosses.length) request.message = lockedMessage(request.player, Number(request.itemId));
}

function bossQuery(request) {
  const { player, boss } = request ?? {};
  if (!boss) return;
  request.items = GearLocks.gearOf(boss);
  request.display = display(boss);
  request.beaten = Boolean(player && isBeaten(player, boss));
}

function summaryQuery(request) {
  if (!request?.player) return;
  const bosses = GearLocks.bossesWithGear().map((boss) => ({
    boss, display: display(boss), items: GearLocks.gearOf(boss), beaten: isBeaten(request.player, boss),
  }));
  Object.assign(request, { bosses, beaten: bosses.filter((entry) => entry.beaten).length, total: bosses.length });
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  GearLocks.bind(pluginApi);
  if (!IdleWorld.active()) return;
  pluginApi.persistAttribute(BEATEN_ATTRIBUTE, {});
  pluginApi.persistAttribute(MIGRATED_ATTRIBUTE, false);
  pluginApi.onCanEquip(canEquip);
  pluginApi.onPlayerLogin(login);
  pluginApi.onCustomEvent("combat-achievements:kill-added", killAdded);
  pluginApi.onCustomEvent("gear-locks:is-locked", isLockedQuery);
  pluginApi.onCustomEvent("gear-locks:boss", bossQuery);
  pluginApi.onCustomEvent("gear-locks:summary", summaryQuery);
  pluginApi.onCustomEvent("gear-locks:beaten", (request) => {
    if (request?.player && request.boss) request.beaten = isBeaten(request.player, request.boss);
  });
}

module.exports = {
  attach, lockedBy, lockedMessage, lockedList, isBeaten, beat, migrate, stripLocked, display, sync,
  BEATEN_ATTRIBUTE, MIGRATED_ATTRIBUTE, _test: { killAdded, canEquip, login },
};
