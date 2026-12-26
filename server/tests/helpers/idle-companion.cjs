// What the companion's tests share (idle-companion*.test.cjs): the Idle World's plugins, a player with
// beaten bosses, medals and a bank, and a companion of any level.
process.env.IDLE_WORLD = "1";
process.env.DISABLE_PLAYER_BOTS = "1";
const path = require("node:path");
const SERVER = path.resolve(__dirname, "../..");
require("../../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../../dist/plugins/PluginManager");
const { Player } = require("../../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../../dist/net/PlayerSession");
const { NpcDefinitionLoader } = require("../../dist/game/definition/loader/impl/NpcDefinitionLoader");

const PLUGINS = path.join(SERVER, "plugins");
const at = { PM, GRAARDOR: 2215, BOSS: "General Graardor" };
/** The reference gear: whip, helm of neitiznot, fighter torso, dragon legs, dragon defender, fury. */
at.MELEE = { WEAPON_SLOT: 4151, HEAD_SLOT: 10828, BODY_SLOT: 10551, LEG_SLOT: 4087, SHIELD_SLOT: 12954, AMULET_SLOT: 6585 };

at.start = async () => {
  await CachePipeline.initialize(SERVER);
  PM.loadFromDirectory(PLUGINS);
  at.core = PM.getCoreApi();
  PM.emitServerStartup({});
  // Piety, Rigour and Augury are learnt.
  const emit = PM.emitCustomEvent;
  PM.emitCustomEvent = function (name, payload) {
    if (name === "prayer:unlocks-bypass") payload.bypass = true;
    return emit.apply(this, arguments);
  };
  new NpcDefinitionLoader().load();
  for (const unit of ["State", "Power", "Gear", "Fight", "Solo", "Raid", "Migration", "Visible", "Window"]) at[unit] = require(`${PLUGINS}/companion/companion/${unit}.Companion`);
  // Every quest counts as done, unless a test asks for the real answer.
  const { ask } = at.State;
  at.questsDone = true;
  at.State.ask = (name, request) => (name === "quest:can-equip" && at.questsDone ? request : ask(name, request));
  at.Plugin = require(`${PLUGINS}/companion/Companion.plugin`);
  at.BossAway = require(`${PLUGINS}/idleworld/BossAway.IdleWorld`);
  at.Medals = require(`${PLUGINS}/idleworld/Medals.IdleWorld`);
  at.GearLock = require(`${PLUGINS}/bossmastery/mastery/GearLock.BossMastery`);
  at.Idle = require(`${PLUGINS}/idle/Idle.plugin`)._test;
  at.Recap = require(`${PLUGINS}/idle/Recap.Idle`);
};
at.stop = () => PM.emitServerShutdown({});

let next = 9700;
at.player = (t, { level = 90, gear = at.MELEE } = {}) => {
  const { core } = at;
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`friend${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  p.said = [];
  p.sendMessage = (line) => { p.said.push(String(line).replace(/<[^>]*>/g, "")); };
  const xp = core.SkillManager.getExperienceForLevel(level);
  for (const skill of core.Skill.values()) p.getSkillManager().setExperience(skill, xp).setMaxLevel(skill, level).setCurrentLevel(skill, level, true);
  at.dress(p, gear);
  t.after(() => p.setRegistered(false));
  return p;
};
at.dress = (p, gear) => {
  const { core } = at;
  for (const [slot, id] of Object.entries(gear)) p.getEquipment().setItem(core.Equipment[slot], new core.Item(id, slot === "AMMUNITION_SLOT" ? 1000 : 1));
  core.WeaponInterfaceManager.assign(p);
  core.BonusManager.update(p);
};
/** Boss log bosses beaten by hand. */
at.beat = (p, ...bosses) => p.setAttribute("gear-locks:beaten", { ...(p.getAttribute("gear-locks:beaten") ?? {}), ...Object.fromEntries(bosses.map((boss) => [boss, 1])) });
/** A medal, by its own time. */
at.medal = (p, boss, medal) => p.setAttribute(at.Medals.BEST_ATTRIBUTE, { ...(p.getAttribute(at.Medals.BEST_ATTRIBUTE) ?? {}), [boss]: at.Medals.timesOf(boss)[medal] });
/** The companion at a level, in this gear: { SLOT_NAME: id } for its weapon's set, or { melee: {...}, ranged: {...} } (not taken from the bank). */
at.companion = (p, level, gear = at.MELEE, name = "Brannock") => {
  const { State, Gear } = at;
  const one = { ...State.fresh("brannock", name), xp: State.xpFor(level) };
  const sets = State.STYLES.some((style) => gear[style]) ? gear : { [gear.WEAPON_SLOT ? Gear.weaponStyle(gear.WEAPON_SLOT) : "melee"]: gear };
  for (const [style, wear] of Object.entries(sets)) {
    for (const [slot, id] of Object.entries(wear)) {
      one.sets[style][at.core.Equipment[slot]] = id;
      one.items[id] ??= { id, amount: 1, meta: null };
    }
  }
  State.stateOf(p).companion = one;
  return one;
};
at.bank = (p, id, amount = 1) => p.getBank(0).add(new at.core.Item(id, amount), true);
at.banked = (p, id) => at.Gear.amountIn(p, id);
/** How many of an item there are, everywhere: the player's, the companion's, and what waits for bank room. */
at.everywhere = (p, id) => {
  const state = at.State.stateOf(p);
  const kept = [state.companion, ...state.leaving].filter(Boolean).flatMap((one) => Object.values(one.items)).concat(state.owed);
  return at.banked(p, id) + p.getInventory().getAmount(id) + p.getEquipment().getAmount(id) + kept.filter((stored) => stored.id === id).reduce((sum, stored) => sum + stored.amount, 0);
};
module.exports = at;
