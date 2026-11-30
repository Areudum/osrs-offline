/**
 * The reward items: talent point orbs (Absorb) and XP lamps (Rub, then pick a skill; each skill in
 * the menu shows the XP you'd really get, with your XP rate and bonuses). XP tokens (half-hour
 * boosts) are gone: your XP rate does their job. Any still held become lamps of the same store
 * value at login (TOKEN_LAMP_XP), and a boost already running finishes.
 */
const DATA = require("../data/rewards.json");
const CUSTOM_ITEMS = require("../../../data/definitions/custom-items.json");

const BOOST_ATTRIBUTE = "rewards:xp-boosts"; // { skilling: { until, boost }, combat: { until, boost } }
const COMBAT_SKILLS = ["ATTACK", "STRENGTH", "DEFENCE", "RANGED", "MAGIC", "HITPOINTS", "PRAYER"];
const MENU_OPTIONS = 5;
// Old XP token ids -> the lamp XP they're worth (their store price over a 1k lamp's, 500 a 1k).
const TOKEN_LAMP_XP = { 50010: 16000, 50011: 28000, 50012: 16000, 50013: 28000 };
// Lamp ids by XP, largest first, for paying an amount of lamp XP in as few lamps as possible.
const LAMPS_BY_XP = () => Object.entries(DATA.lamps).map(([id, xp]) => [Number(id), xp]).sort((a, b) => b[1] - a[1]);

let api;
let core;
const lampXp = new WeakSet(); // players getting a lamp's XP right now (no skilling tokens for it)

const isCombat = (skill) => COMBAT_SKILLS.some((name) => core.Skill[name] === skill);

function usedOption(event, wanted) {
  return event.option ? event.option === wanted : event.clickType === 1;
}

function absorbOrb(event, tree) {
  const { player, itemId } = event;
  const request = { player, tree, points: 1, source: "orb", handled: false };
  api.emitCustomEvent("talents:add-points", request);
  if (request.capped) {
    player.sendMessage(`You've absorbed the most orbs this tree can take (${request.cap}). Levels and prestige give the rest.`);
    return;
  }
  if (!request.handled) {
    player.sendMessage("Nothing happens.");
    return;
  }
  player.getInventory().delete(itemId, 1);
  player.sendMessage(`<col=ff981f>You absorb the orb: +1 ${tree === "pvm" ? "PvM" : tree === "skilling" ? "Skilling" : "Utility"} talent point.</col>`);
}

/**
 * The XP a lamp of `amount` really gives in `skill`: the world's rate and every bonus that answers
 * "xp:preview" (your XP rate, talents, sacrifice, feats, pet perks, a running boost), rounded to
 * tenths as the skill manager does.
 */
function lampXpFor(player, skill, amount) {
  const request = { player, skill, experience: amount, multiplier: 1 };
  api.emitCustomEvent("xp:preview", request);
  const world = Number(core.GameConstants?.EXPERIENCE_MULTIPLIER) || 1;
  return Math.floor(amount * world * request.multiplier * 10 + 1e-6) / 10;
}

const short = (xp) => xp >= 1e6 ? `${+(xp / 1e6).toFixed(xp % 1e6 ? 2 : 0)}M` : xp >= 1e3 ? `${+(xp / 1e3).toFixed(xp % 1e3 ? 1 : 0)}k` : String(Math.floor(xp));
const baseName = (id) => CUSTOM_ITEMS.find?.((item) => item.id === id)?.objType?.name ?? `${short(DATA.lamps[id])} XP lamp`;

/** A lamp's name for this player: "10k XP lamp (200k XP)", a range when skills' bonuses differ. */
function lampName(player, id) {
  const skills = core.Skill.values().filter((skill) => skill !== core.Skill.SAILING || core.WorldDefinition?.isMembersWorld?.());
  const amounts = skills.map((skill) => Math.floor(lampXpFor(player, skill, DATA.lamps[id])));
  const low = Math.min(...amounts);
  const high = Math.max(...amounts);
  return `${baseName(id)} (${low === high ? short(low) : `${short(low)}-${short(high)}`} XP)`;
}

/**
 * Sends this player's lamp names (with the XP they give at their rate and bonuses) to their client,
 * so the store, bank and inventory show it ("customItemNames", client GamemodeContentStore).
 */
function sendLampNames(player) {
  if (player?.isPlayer?.() !== true || player.isPlayerBot?.() === true) return;
  const rows = Object.keys(DATA.lamps).map((id) => ({ id: Number(id), name: lampName(player, Number(id)) }));
  player.getPacketSender?.()?.sendContentData?.("server", [{ key: "customItemNames", rows }]);
}

function skillMenu(player, title, label, onPick, page = 0) {
  const skills = core.Skill.values().filter((skill) => skill !== core.Skill.SAILING || core.WorldDefinition?.isMembersWorld?.());
  const perPage = MENU_OPTIONS - 1;
  const start = page * perPage;
  const pairs = [];
  for (const skill of skills.slice(start, start + perPage)) pairs.push(label(skill), () => onPick(skill));
  if (start + perPage < skills.length) pairs.push("More...", () => skillMenu(player, title, label, onPick, page + 1));
  else pairs.push("Back to start", () => skillMenu(player, title, label, onPick, 0));
  api.sendMultiChatboxPrompt(player, title, ...pairs);
}

function rubLamp(event, amount) {
  const { player, itemId } = event;
  const label = (skill) => `${skill.getName()}: +${Math.floor(lampXpFor(player, skill, amount)).toLocaleString("en-US")} XP`;
  skillMenu(player, "Choose a skill (XP with your rate and bonuses)", label, (skill) => {
    const inventory = player.getInventory();
    if (inventory.getAmount(itemId) <= 0) return;
    inventory.delete(itemId, 1);
    // With the XP rate and boosts applied, as the lamp's text says ("times your XP rate").
    const before = player.getSkillManager().getExperience(skill);
    lampXp.add(player);
    try {
      player.getSkillManager().addExperiences(skill, amount);
    } finally {
      lampXp.delete(player);
    }
    const gained = player.getSkillManager().getExperience(skill) - before;
    player.sendMessage(`<col=ff981f>The lamp gives you ${Math.round(gained).toLocaleString()} ${skill.getName()} XP.</col>`);
    sendLampNames(player);
  });
}

function boosts(player) {
  const saved = player.getAttribute(BOOST_ATTRIBUTE);
  return saved && typeof saved === "object" ? { ...saved } : {};
}

/** Lamps worth `xp`, fewest first: [[lampId, count]]. */
function lampsFor(xp) {
  const lamps = [];
  let left = xp;
  for (const [id, each] of LAMPS_BY_XP()) {
    const count = Math.floor(left / each);
    if (count > 0) lamps.push([id, count]);
    left -= count * each;
  }
  return lamps;
}

/** XP tokens still held (inventory and bank) become lamps of the same store value, in the bank. */
function convertXpTokens(player) {
  let xp = 0;
  for (const [id, worth] of Object.entries(TOKEN_LAMP_XP)) {
    for (const container of [player.getInventory(), ...(player.getBanks?.() ?? [])]) {
      const have = container?.getAmount?.(Number(id)) ?? 0;
      if (have > 0) {
        container.delete(Number(id), have);
        xp += have * worth;
      }
    }
  }
  if (xp <= 0) return [];
  const lamps = lampsFor(xp);
  for (const [id, count] of lamps) player.getBank(core.Bank.getTabForItem(player, id)).add(new core.Item(id, count), true);
  player.sendMessage(`<col=ff981f>XP tokens are gone: yours became ${xp.toLocaleString("en-US")} XP of lamps, in your bank.</col>`);
  return lamps;
}

/** Each answer claims the click, so nothing after it (the base genie lamp's own Rub) undoes the menu. */
function itemAction(event) {
  if (event.handled) return;
  const id = String(event.itemId);
  if (DATA.orbs[id] && usedOption(event, "Absorb")) {
    event.handled = true;
    absorbOrb(event, DATA.orbs[id]);
  } else if (DATA.lamps[id] && usedOption(event, "Rub")) {
    event.handled = true;
    rubLamp(event, DATA.lamps[id]);
  }
}

/** A boost from an XP token read before they were removed runs out on its own. */
function boostXp(event) {
  const player = event.player;
  if (player?.isPlayer?.() !== true || player.isPlayerBot?.() === true) return;
  const boost = boosts(player)[isCombat(event.skill) ? "combat" : "skilling"];
  if (boost && boost.until > Date.now()) event.multiplier *= 1 + boost.boost / 100;
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.persistAttribute(BOOST_ATTRIBUTE, {});
  pluginApi.onItemAction(itemAction);
  pluginApi.onCanGainExperience(boostXp);
  pluginApi.onCustomEvent("xp:preview", boostXp);
  pluginApi.onPlayerLogin(({ player }) => {
    if (player?.isPlayerBot?.() === true) return;
    convertXpTokens(player);
    // After the login's custom item registry has reached the client.
    api.getTaskManager().submit(new core.CountdownTask(player, 2, () => sendLampNames(player)));
  });
  // Rates and bonuses change: shown again whenever a shop opens or the XP rate changes.
  pluginApi.onCustomEvent("shop:opened", ({ player }) => sendLampNames(player));
  pluginApi.onCustomEvent("xp:rate-changed", ({ player }) => sendLampNames(player));
  // "rewards:lamp-xp" { player } -> lamp: whether the XP landing now is from one of our lamps.
  pluginApi.onCustomEvent("rewards:lamp-xp", (request) => { if (request?.player && lampXp.has(request.player)) request.lamp = true; });
}

module.exports = { attach, lampXpFor, lampName, sendLampNames, lampsFor, convertXpTokens, TOKEN_LAMP_XP, isLampXp: (player) => lampXp.has(player), isCombat: (skill) => isCombat(skill) };
