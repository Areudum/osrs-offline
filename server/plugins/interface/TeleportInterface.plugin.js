/**
 * ::teleports, a free server teleport list (clicking a spell itself still enforces its rune
 * and level requirements). Destinations come from data/teleports.json and are grouped into
 * tabs; the list is searchable, and a player can keep favourites and see their last few
 * teleports. The Wilderness asks first, unless the player chose not to be asked again.
 */
const Layout = require("./teleportinterface/Layout.TeleportInterface");
const Destinations = require("./teleportinterface/Destinations.TeleportInterface");
const Skilling = require("./teleportinterface/Skilling.TeleportInterface");
const Monster = require("./teleportinterface/Monster.TeleportInterface");

const { GROUP_ID, COMPONENT, uid } = Layout;
const { TAB, TAB_ORDER, TAB_LABELS } = Destinations;
const TAB_ATTRIBUTE = "teleports:tab";
const SELECTED_ATTRIBUTE = "teleports:selected";
const FAVOURITES_ATTRIBUTE = "teleports:favourites";
const RECENT_ATTRIBUTE = "teleports:recent";
const SKIP_WILDERNESS_WARNING_ATTRIBUTE = "teleports:skip-wilderness-warning";
// The skill picked on the skill cards (SkillingTeleports.plugin.js): the Skilling tab lists only its spots.
const SKILL_ATTRIBUTE = "teleports:skill";
const RECENT_LIMIT = 5;
const DATA_PART_BYTES = 40000;
const OP = { SELECT: 1, TELEPORT: 2, FAVOURITE: 3 };
const SEARCH_MAX_LENGTH = 40;
const TAB_UIDS = TAB_ORDER.map((_, index) => uid(COMPONENT.TAB_START + index));
const ROW_UIDS = Array.from({ length: Layout.ROW_SLOTS }, (_, slot) => uid(COMPONENT.ROW_LABEL_START + slot));
const WINDOW = Layout.createWindow(TAB_ORDER.map((tab) => TAB_LABELS[tab]));

let core;
let pluginApi;

const favourites = (player) => [...(player.getAttribute(FAVOURITES_ATTRIBUTE) ?? [])];
const recent = (player) => [...(player.getAttribute(RECENT_ATTRIBUTE) ?? [])];
const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;

function selectedTab(player) {
  const tab = player.getAttribute(TAB_ATTRIBUTE);
  return TAB_ORDER.includes(tab) ? tab : TAB.TRAINING;
}

/** Rows in order, in parts that each fit a widget text packet with room to spare. */
function splitRows(rows) {
  const parts = [[]];
  let bytes = 2;
  for (const row of rows) {
    const size = Buffer.byteLength(JSON.stringify(row), "latin1") + 1;
    if (bytes + size > DATA_PART_BYTES && parts.at(-1).length > 0) {
      parts.push([]);
      bytes = 2;
    }
    parts.at(-1).push(row);
    bytes += size;
  }
  if (parts.length > Layout.DATA_PART_COMPONENTS.length) {
    throw new Error(`[teleports] ${rows.length} rows need ${parts.length} data parts; Layout declares ${Layout.DATA_PART_COMPONENTS.length}`);
  }
  return parts;
}

/**
 * Every destination's row (with its panel text) and each tab's layout. The client switches
 * tabs from these itself; `active` is sent only on open, so a refresh never moves the tab.
 */
function sendRows(player, active = undefined) {
  const favouriteKeys = favourites(player);
  const sender = player.getPacketSender();
  const parts = splitRows(Destinations.catalog((entry) => panelText(player, entry, favouriteKeys), (entry) => Skilling.questLock(player, entry)));
  Layout.DATA_PART_COMPONENTS.forEach((component, index) => sender.sendString(JSON.stringify(parts[index] ?? []), uid(component)));
  const layout = { tabs: tabsOf(player) };
  if (active !== undefined) layout.active = TAB_ORDER.indexOf(active);
  sender.sendString(JSON.stringify(layout), uid(COMPONENT.LAYOUT));
}

/** Each tab's rows in order; the Skilling tab has only the picked skill's. */
function tabsOf(player) {
  const tabs = Destinations.layouts(favourites(player), recent(player));
  const skill = player.getAttribute(SKILL_ATTRIBUTE);
  if (skill) tabs[TAB_ORDER.indexOf(TAB.SKILLING)] = onlySection(tabs[TAB_ORDER.indexOf(TAB.SKILLING)], skill);
  return tabs;
}

/** One headed section of a tab's layout ({ header } then its ids): the picked skill's spots. */
function onlySection(layout, header) {
  const start = layout.findIndex((item) => item?.header === header);
  if (start < 0) return layout;
  const end = layout.findIndex((item, index) => index > start && item?.header !== undefined);
  return layout.slice(start, end < 0 ? layout.length : end);
}

function killCountLine(player, entry) {
  if (!entry.kc) return "";
  const request = { player, monster: entry.kc };
  pluginApi.emitCustomEvent("combat-achievements:count", request);
  return `Kill count: <col=ffffff>${Number(request.total) || 0}</col>`;
}

function wildernessLine(entry) {
  const level = Destinations.wildernessLevel(entry);
  if (level <= 0) return "";
  const [x, y, z] = entry.tile;
  return `<col=ff5f5f>Level ${level} Wilderness${core.Wilderness.isMulti(x, y, z) ? ", multi-combat" : ""}</col>`;
}

/**
 * What the details panel shows for a destination. It travels with the rows, so the client
 * fills the panel the moment a row is clicked (Layout's list.select) instead of a tick later.
 */
function panelText(player, entry, favouriteKeys) {
  const description = Skilling.describe(entry);
  // The Wilderness and kill-count lines fill from the top, so a missing one leaves no gap.
  const [info = "", info2 = ""] = [Skilling.questLine(player, entry), Skilling.unlockLine(player, entry), wildernessLine(entry), killCountLine(player, entry)].filter(Boolean);
  // A monster or boss shows its numbers beside its model; its rarest drops take the lower area.
  const monster = Destinations.monsterOf(entry);
  return {
    title: entry.name,
    subtitle: monster ? `Combat level: <col=ffffff>${monster.level}</col>` : entry.group ?? TAB_LABELS[entry.tabs[0]],
    info: monster ? `Hitpoints: <col=ffffff>${Number(monster.hitpoints).toLocaleString("en-US")}</col>` : info,
    // Its kill count (or Wilderness line), then the destination's own note in muted text.
    info2: monster ? [info, info2, description ? `<col=b8ab94>${description}</col>` : ""].filter(Boolean).join("<br>") : info2,
    description: monster ? "" : description,
    favourite: favouriteKeys.includes(entry.key) ? "Unfavourite" : "Favourite",
  };
}

/** The details as the window opens, before a row is tapped: the last place, else the tab's first. */
function showFirst(player, tab, query) {
  const skill = player.getAttribute(SKILL_ATTRIBUTE);
  const ids = tabsOf(player)[TAB_ORDER.indexOf(tab)].filter((item) => Number.isInteger(item));
  const last = Destinations.byKey(recent(player)[0]);
  const entry = (!query && !(tab === TAB.SKILLING && skill) && last) || Destinations.byId(ids[0]);
  const sender = player.getPacketSender();
  for (const component of Layout.BUTTON_COMPONENTS) sender.sendInterfaceDisplayState(uid(component), !entry);
  const panel = entry ? panelText(player, entry, favourites(player)) : { title: "Nothing here yet", description: "Hold (right-click) a place to keep it here." };
  for (const [name, component] of Object.entries({ title: COMPONENT.PANEL_TITLE, subtitle: COMPONENT.PANEL_SUBTITLE, info: COMPONENT.PANEL_WILDERNESS,
    info2: COMPONENT.PANEL_KILLS, description: COMPONENT.PANEL_DESCRIPTION, favourite: COMPONENT.FAVOURITE_LABEL })) sender.sendString(panel[name] ?? "", uid(component));
  const icon = entry && Destinations.iconId(entry);
  if (icon > 0) sender.sendItemOnInterface(uid(COMPONENT.PANEL_ICON), icon, 0, 1);
  else sender.clearItemOnInterface(uid(COMPONENT.PANEL_ICON));
  if (entry) select(player, entry);
  else Monster.hide(player);
}

function open(player, query = "", skill = null) {
  // The last skill picked stays, so the Skilling tab reopens on it.
  if (skill) player.setAttribute(SKILL_ATTRIBUTE, skill);
  WINDOW.open(player);
  player.setAttribute(SELECTED_ATTRIBUTE, undefined);
  const tab = query ? TAB.ALL : selectedTab(player);
  player.setAttribute(TAB_ATTRIBUTE, tab);
  sendRows(player, tab);
  player.getPacketSender().sendString(query.slice(0, SEARCH_MAX_LENGTH), uid(COMPONENT.SEARCH_INPUT));
  showFirst(player, tab, query);
}

function rememberTeleport(player, entry) {
  const keys = recent(player).filter((key) => key !== entry.key);
  keys.unshift(entry.key);
  player.setAttribute(RECENT_ATTRIBUTE, keys.slice(0, RECENT_LIMIT));
}

/** Messages for a destination's admission check ("entrana:check-items": the monks' and the balloon's rule). */
const ADMISSION_REFUSED = { "entrana:check-items": "You cannot take weapons, armour or other forbidden items to Entrana." };
const ADMISSION_UNANSWERED = "You can't go there right now.";

function go(player, entry, tile) {
  const destination = Destinations.location(tile);
  if (!core.TeleportHandler.checkReqs(player, destination)) return;
  // A destination with its own entry rule asks it first: Entrana takes no weapons or armour by any route. With
  // nothing to answer (the rule's plugin is off, as on a free-to-play world) the player can't be checked, so the
  // destination is refused rather than let anything through.
  if (entry.admission) {
    const request = { player, allowed: false, reason: null, handled: false };
    pluginApi.emitCustomEvent(entry.admission, request);
    if (!request.handled) {
      player.getPacketSender().sendMessage(ADMISSION_UNANSWERED);
      return;
    }
    if (request.allowed === false) {
      player.getPacketSender().sendMessage(ADMISSION_REFUSED[entry.admission] ?? ADMISSION_UNANSWERED);
      return;
    }
  }
  // A destination's own plugin can prepare the arrival (Count Draynor's crypt instance).
  if (entry.arrival) pluginApi.emitCustomEvent(entry.arrival, { player });
  rememberTeleport(player, entry);
  core.TeleportHandler.teleport(player, destination, core.TeleportType[entry.type], false);
  if (entry.enter) enterOnArrival(player, entry.enter, destination);
}

/** An NPC that starts the fight (the Whisperer's Odd Figure): walk up and use its option. */
function useNpc(player, enter, used) {
  const npc = core.World.getNpcsNear(player.getLocation(), 20, player.getPrivateArea?.() ?? null)
    .find((candidate) => candidate.getId?.() === enter.npc) ?? null;
  if (!npc) return used();
  const actions = (npc.getCurrentDefinition?.() ?? npc.getDefinition?.())?.getActions?.() ?? [];
  const index = actions.findIndex((action) => (action ?? "").toLowerCase() === enter.option.toLowerCase());
  if (index < 0) return used();
  const at = npc.getLocation();
  player.setMobileInteraction?.(npc);
  player.getMovementQueue().walkToEntity(npc, () => {
    used();
    pluginApi.emitNpcInteraction({
      player, npc, npcId: npc.getId(), npcIndex: npc.getIndex(), clickType: index + 1, option: actions[index].toLowerCase(),
      location: { x: at.getX(), y: at.getY(), z: at.getZ() }, handled: false,
    });
  });
}

const ARRIVAL_MIN_TICKS = 3;
const ARRIVAL_WAIT_TICKS = 12;
// How long walking up to the entrance may take, and how long the entrance takes to move the player.
const ENTRANCE_WALK_TICKS = 30;
const ENTRANCE_MOVE_TICKS = 4;

const entering = new Map(); // player -> the arrival still on its way in

/** "teleports:entering" { player } -> pending: is a teleport still bringing them through its entrance? */
function isEntering(request) {
  if (request?.player && entering.has(request.player)) request.pending = true;
}

/**
 * A boss behind a door, gate or crevice: once the teleport lands, its entrance is used as if the
 * player clicked it (walk up, then the entrance's own option), so the teleport ends at the boss.
 * Whatever the entrance asks (enter the lair?) is still asked. Gives up if the player went
 * elsewhere or the entrance isn't there.
 */
function enterOnArrival(player, enter, destination) {
  const { Task, TaskManager } = core;
  const arrival = { used: false };
  let waited = 0;
  let walking = -1; // ticks since it went for the entrance
  let moving = 0; // ticks since the entrance was used
  entering.set(player, arrival);
  TaskManager.submit(new (class extends Task {
    constructor() {
      // Not keyed to the player: the teleport itself cancels the player's tasks.
      super(1, null, false);
    }
    stop() {
      if (entering.get(player) === arrival) entering.delete(player);
      super.stop();
    }
    execute() {
      if (!player.isRegistered?.()) return this.stop();
      if (walking >= 0) {
        if (arrival.used ? ++moving >= ENTRANCE_MOVE_TICKS : ++walking > ENTRANCE_WALK_TICKS) this.stop();
        return;
      }
      if (++waited > ARRIVAL_WAIT_TICKS) return this.stop();
      // The teleport's cast takes a few ticks; it may land a step off the tile.
      if (waited < ARRIVAL_MIN_TICKS) return;
      const here = player.getLocation();
      if (here.getZ() !== destination.getZ() || Math.abs(here.getX() - destination.getX()) > 2 || Math.abs(here.getY() - destination.getY()) > 2) return;
      // The landing still holds the player for a tick or two; a walk asked then is dropped.
      if (player.getMovementQueue().getMobility?.()?.canMove?.() === false) return;
      walking = 0;
      useEntrance(player, enter, () => { arrival.used = true; });
    }
  })());
}

/**
 * Which slot has the entrance's option. Until a private room or a quick option is unlocked the same
 * entrance reads plainer: "Open" for "Open (normal)", "Board" for "Quick-Board".
 */
function optionIndex(actions, option) {
  const wanted = option.toLowerCase();
  const names = actions.map((action) => (action ?? "").toLowerCase());
  for (const name of [wanted, wanted.replace(/ \(normal\)$/, ""), wanted.replace(/^quick-/, "")]) {
    const index = names.indexOf(name);
    if (index >= 0) return index;
  }
  return -1;
}

/** `used` is called once the entrance is used, or when there's nothing to use. */
function useEntrance(player, enter, used) {
  // A lair with no door to click (or a quest door): its plugin brings the player in.
  if (enter.event) {
    used();
    pluginApi.emitCustomEvent(enter.event, { player });
    return;
  }
  if (enter.npc) return useNpc(player, enter, used);
  const at = Destinations.location([enter.x, enter.y, enter.z ?? player.getLocation().getZ()]);
  const object = core.MapObjects.get(enter.id, at, player.getPrivateArea?.() ?? null) ?? core.MapObjects.get(enter.id, at);
  if (!object) return used();
  // A multi-loc's options are its current form's (the Kings' ladder), as the player sees it.
  const definition = core.ObjectDefinition.forPlayer?.(object.getId(), player) ?? object.getDefinition?.();
  const actions = definition?.getInteractions?.() ?? [];
  // A loc that shows this player no options (Vardorvis's rocks) is used by its first slot.
  const index = enter.clickType ? enter.clickType - 1 : optionIndex(actions, enter.option);
  if (index < 0) return used();
  const where = (location) => ({ x: location.getX(), y: location.getY(), z: location.getZ() });
  player.getMovementQueue().walkToObject(object, {
    execute: () => {
      used();
      pluginApi.emitObjectInteraction({
        // The form this player sees: a multi-loc's handlers go by its name and options.
        player, object, definition, objectId: object.getId(), clickType: index + 1, option: (actions[index] ?? enter.option ?? "").toLowerCase(),
        location: where(object.getLocation()), sourceLocation: where(player.getLocation()), handled: false,
      });
    },
  });
}

/** Where a destination lands now: its tile, or what its owning plugin answers for a live one. */
function tileOf(player, entry) {
  if (!entry.live) return entry.tile;
  const request = { player, key: entry.key };
  pluginApi.emitCustomEvent(entry.live, request);
  return request.tile === undefined ? entry.tile : request.tile;
}

function confirmWilderness(player, entry, tile, level) {
  const { DialogueChainBuilder, OptionDialogue } = core;
  player.getDialogueManager().startDialogues(new DialogueChainBuilder().add(
    new OptionDialogue(0, {
      executeOption(option) {
        player.getPacketSender().sendInterfaceRemoval();
        if (Number(option) === 3) player.setAttribute(SKIP_WILDERNESS_WARNING_ATTRIBUTE, true);
        if (Number(option) === 1 || Number(option) === 3) go(player, entry, tile);
      },
    }, "Yes.", "No.", "Yes, and don't ask again.").setTitle(`Teleport into level ${level} Wilderness?`),
  ));
}

function teleport(player, entry) {
  player.getPacketSender().sendInterfaceRemoval();
  const lock = Skilling.questLock(player, entry);
  if (lock) {
    player.sendMessage(`<col=ff7070>${entry.name} needs ${lock.quest}.</col> ${lock.sold ? "Buy it at the Quest Broker in the hub." : "That quest isn't in the game yet."}`);
    return;
  }
  // A skilling teleport is bought once with coins before its first use.
  if (!Skilling.isUnlocked(player, entry)) {
    Skilling.offerUnlock(player, entry, () => teleport(player, entry));
    return;
  }
  const tile = tileOf(player, entry);
  if (!tile) {
    player.getPacketSender().sendMessage(entry.unavailable ?? "You can't teleport there right now.");
    return;
  }
  const level = entry.live ? Destinations.levelAt(tile) : Destinations.wildernessLevel(entry);
  if (level > 0 && !player.getAttribute(SKIP_WILDERNESS_WARNING_ATTRIBUTE)) confirmWilderness(player, entry, tile, level);
  else go(player, entry, tile);
}

function toggleFavourite(player, entry) {
  const keys = favourites(player);
  const kept = keys.filter((key) => key !== entry.key);
  player.setAttribute(FAVOURITES_ATTRIBUTE, kept.length === keys.length ? [...keys, entry.key] : kept);
  // Fresh rows carry the new Favourite label and Saved tab; the client keeps its tab, scroll
  // and selection.
  sendRows(player);
}

/** The client has already drawn the panel; the panel's buttons act on this selection. */
function select(player, entry) {
  player.setAttribute(SELECTED_ATTRIBUTE, entry.key);
  // The client drew the text; the model and drops come from here.
  const monster = Destinations.monsterOf(entry);
  if (monster) Monster.show(player, entry, monster);
  else Monster.hide(player);
}

/** Drops: the monster examine window for the selected monster. */
function clickDropsButton({ player, opId }) {
  const entry = selected(player);
  const monster = entry && Destinations.monsterOf(entry);
  if (!monster) return true;
  // Right-click: simulate kills of its table (DropSimulator.plugin.js).
  if (opId === 2 || opId === 3) pluginApi.emitCustomEvent("drop-simulator:open", { player, npcId: monster.id, kills: opId === 2 ? 100 : 1000 });
  else pluginApi.emitCustomEvent("monster-examine:open-definition", { player, npcId: monster.id, fromGroupId: GROUP_ID });
  return true;
}

function openTeleports({ player, parts = [], tab = null, skill = null }) {
  // The Skilling tab starts at the skill cards, unless a skill was picked there.
  if (tab === TAB.SKILLING && !skill && parts.length < 2) {
    pluginApi.emitCustomEvent("skilling-teleports:open", { player });
    return true;
  }
  // A menu entry can open a tab of its own (the hub menu's "Skilling teleports").
  if (tab && TAB_ORDER.includes(tab)) player.setAttribute(TAB_ATTRIBUTE, tab);
  // ::teleports go <key>: the same teleport as its row's button (for testing a destination).
  if (parts[1]?.toLowerCase() === "go" && parts[2]) {
    const entry = Destinations.byKey(parts[2]);
    if (entry) teleport(player, entry);
    else player.getPacketSender().sendMessage(`No teleport called ${parts[2]}.`);
    return true;
  }
  if (parts[1]?.toLowerCase() === "last") {
    const entry = Destinations.byKey(recent(player)[0]);
    if (entry) teleport(player, entry);
    else player.getPacketSender().sendMessage("You haven't teleported with ::teleports yet.");
    return true;
  }
  open(player, parts.slice(1).join(" "), skill);
  return true;
}

/** The client has already switched; this tab is where ::teleports reopens. */
function clickTab({ player, buttonId }) {
  if (!isOpen(player)) return false;
  const tab = TAB_ORDER[TAB_UIDS.indexOf(buttonId)];
  player.setAttribute(TAB_ATTRIBUTE, tab);
  // Skilling: pick a skill on its cards first (and again, to change skill).
  if (tab === TAB.SKILLING) {
    player.getPacketSender().closeInterface(GROUP_ID);
    pluginApi.emitCustomEvent("skilling-teleports:open", { player });
  }
  return true;
}

/** A list row: its slot carries the row id the client showed there. */
function clickRow({ player, slot, opId }) {
  if (!isOpen(player)) return false;
  const entry = Destinations.byId(slot);
  if (!entry) return true;
  if (opId === OP.TELEPORT) teleport(player, entry);
  else if (opId === OP.FAVOURITE) toggleFavourite(player, entry);
  else select(player, entry);
  return true;
}

function selected(player) {
  return isOpen(player) ? Destinations.byKey(player.getAttribute(SELECTED_ATTRIBUTE)) : undefined;
}

function clickTeleportButton({ player }) {
  const entry = selected(player);
  if (entry) teleport(player, entry);
  return true;
}

function clickFavouriteButton({ player }) {
  const entry = selected(player);
  if (entry) toggleFavourite(player, entry);
  return true;
}

module.exports = {
  name: "TeleportInterface",
  description: "Adds the ::teleports command, a searchable teleport list with tabs, favourites, recent teleports and a Wilderness warning.",
  register(api) {
    pluginApi = api;
    core = api.core;
    Destinations.init(api);
    Skilling.init(api);
    Monster.init(api);
    WINDOW.attach(api);
    api.persistAttribute(FAVOURITES_ATTRIBUTE, []);
    api.persistAttribute(RECENT_ATTRIBUTE, []);
    api.persistAttribute(SKIP_WILDERNESS_WARNING_ATTRIBUTE, false);
    api.registerCommand("teleports", openTeleports, undefined, "Browse teleport destinations (Ctrl+;, optional search text, or 'last')");
    api.onCustomEvent("teleports:open", openTeleports);
    // "teleports:to-boss" { player, boss, enter? } -> found: teleports to the destination whose kill count is that boss log
    // name; `enter` (as a destination's) replaces how the landing goes in (the Boss log's Jad-only Fight Cave run).
    // "teleports:boss-npc" { boss, byName? } -> npcId: the monster of the destination whose kill count is that boss log
    // name; with `byName`, else the monster of that name ("Dagannoth Prime", whose destination is the Kings').
    api.onCustomEvent("teleports:boss-npc", (request) => {
      const entry = Destinations.DESTINATIONS.find((destination) => destination.kc === request?.boss && Number.isInteger(destination.npcId));
      if (entry) request.npcId = entry.npcId;
      else if (request?.byName && request.boss && request.npcId == null) request.npcId = Destinations.monsterNamed(request.boss);
    });
    api.onCustomEvent("teleports:to-boss", (request) => {
      const entry = Destinations.DESTINATIONS.find((destination) => destination.kc === request?.boss);
      if (!entry || !request.player) return;
      request.found = true;
      teleport(request.player, request.enter ? { ...entry, enter: request.enter } : entry);
    });
    api.onCustomEvent("teleports:entering", isEntering);
    api.onCustomEvent(Skilling.LIVE_EVENT, Skilling.landing);
    api.onInterfaceActionButton(TAB_UIDS, clickTab);
    api.onInterfaceActionButton(ROW_UIDS, clickRow);
    api.onInterfaceActionButton([uid(COMPONENT.TELEPORT_BUTTON), uid(COMPONENT.TELEPORT_LABEL)], clickTeleportButton);
    api.onInterfaceActionButton([uid(COMPONENT.FAVOURITE_BUTTON), uid(COMPONENT.FAVOURITE_LABEL)], clickFavouriteButton);
    api.onInterfaceActionButton([uid(COMPONENT.DROPS_BUTTON), uid(COMPONENT.DROPS_LABEL)], clickDropsButton);
    api.onCustomEvent("teleports:selected-npc", (request) => {
      const entry = selected(request.player);
      request.npcId = (entry && Destinations.monsterOf(entry)?.id) ?? request.npcId;
    });
  },
  _test: {
    GROUP_ID, COMPONENT, TAB, TAB_UIDS, ROW_UIDS, OP, FAVOURITES_ATTRIBUTE, RECENT_ATTRIBUTE,
    SKIP_WILDERNESS_WARNING_ATTRIBUTE, SKILL_ATTRIBUTE, Destinations, uid, onlySection, enterOnArrival, optionIndex,
  },
};
