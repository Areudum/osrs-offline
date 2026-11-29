/**
 * The reward items: talent point orbs (Absorb), XP lamps (Rub, then pick a skill) and XP tokens
 * (Read: a skilling or combat XP boost for half an hour, kept across logouts).
 */
const DATA = require("../data/rewards.json");

const BOOST_ATTRIBUTE = "rewards:xp-boosts"; // { skilling: { until, boost }, combat: { until, boost } }
const COMBAT_SKILLS = ["ATTACK", "STRENGTH", "DEFENCE", "RANGED", "MAGIC", "HITPOINTS", "PRAYER"];
const MENU_OPTIONS = 5;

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

function skillMenu(player, title, onPick, page = 0) {
  const skills = core.Skill.values().filter((skill) => skill !== core.Skill.SAILING || core.WorldDefinition?.isMembersWorld?.());
  const perPage = MENU_OPTIONS - 1;
  const start = page * perPage;
  const pairs = [];
  for (const skill of skills.slice(start, start + perPage)) pairs.push(skill.getName(), () => onPick(skill));
  if (start + perPage < skills.length) pairs.push("More...", () => skillMenu(player, title, onPick, page + 1));
  else pairs.push("Back to start", () => skillMenu(player, title, onPick, 0));
  api.sendMultiChatboxPrompt(player, title, ...pairs);
}

function rubLamp(event, amount) {
  const { player, itemId } = event;
  skillMenu(player, `Choose a skill: ${amount.toLocaleString()} XP x your XP rate`, (skill) => {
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
  });
}

function boosts(player) {
  const saved = player.getAttribute(BOOST_ATTRIBUTE);
  return saved && typeof saved === "object" ? { ...saved } : {};
}

function readToken(event, token) {
  const { player, itemId } = event;
  const saved = boosts(player);
  const now = Date.now();
  const current = saved[token.kind];
  const active = current && current.until > now;
  const until = (active ? current.until : now) + token.minutes * 60_000;
  saved[token.kind] = { until, boost: active ? Math.max(current.boost, token.boost) : token.boost };
  player.setAttribute(BOOST_ATTRIBUTE, saved);
  player.getInventory().delete(itemId, 1);
  const minutes = Math.round((until - now) / 60_000);
  player.sendMessage(`<col=ff981f>+${saved[token.kind].boost}% ${token.kind} XP for the next ${minutes} minutes.</col>`);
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
  } else if (DATA.xpTokens[id] && usedOption(event, "Read")) {
    event.handled = true;
    readToken(event, DATA.xpTokens[id]);
  }
}

/** Active XP tokens multiply matching XP. */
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
  // "rewards:lamp-xp" { player } -> lamp: whether the XP landing now is from one of our lamps.
  pluginApi.onCustomEvent("rewards:lamp-xp", (request) => { if (request?.player && lampXp.has(request.player)) request.lamp = true; });
}

module.exports = { attach, isLampXp: (player) => lampXp.has(player), isCombat: (skill) => isCombat(skill) };
