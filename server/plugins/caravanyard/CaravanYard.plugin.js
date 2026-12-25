"use strict";

/**
 * The caravan yard west of the hub's gate (custom, Idle World only): the place where the three
 * kingdoms of docs/trading.md trade. This plugin owns the ground, the scenery and the people and
 * turns clicks into `trading:open`; what trading does with them is plugins/trading.
 * - Scenery.CaravanYard.js: its models, locs and animations. Ground.CaravanYard.js: the map.
 * - Yard.CaravanYard.js: show(state), and LANDINGS for teleports.
 * - A sky of its own while you're in the yard, so the end of the map isn't black.
 */
const IdleWorld = require("../idleworld/IdleWorld");
const Scenery = require("./Scenery.CaravanYard");
const Ground = require("./Ground.CaravanYard");
const Yard = require("./Yard.CaravanYard");
const { people: PEOPLE } = require("./data/people.json");
const { area: AREA } = require("./data/layout.json");

const SKY_MARGIN = 14; // tiles round the yard from which you can see past the map's end

let api;
let core;
const underSky = new WeakSet();

const npcRows = () => PEOPLE.map(({ id, baseId, name, view, says }) => ({
  kind: "npc", id, baseId,
  fields: { name, combatLevel: -1, actions: [says ? "Talk-to" : null, null, view === "caravans" ? "Manage" : view ? "Trade" : null, null, null] },
}));

const open = (player, view, index) => api.emitCustomEvent("trading:open", index === undefined ? { player, view } : { player, view, index });

function talk(player, person) {
  if (!person.says) return;
  const chain = new core.DialogueChainBuilder();
  person.says.forEach((line, i) => chain.add(new core.NpcDialogue(i, person.id, line)));
  player.getDialogueManager().startDialogues(chain);
}

function hookPeople() {
  const names = new Map(PEOPLE.map((person) => [person.name, person]));
  for (const [name, person] of names) {
    const actions = {};
    if (person.says) actions["Talk-to"] = ({ player }) => talk(player, person);
    if (person.view) actions[person.view === "caravans" ? "Manage" : "Trade"] = ({ player }) => open(player, person.view);
    if (Object.keys(actions).length) api.onNpcInteraction(name, actions);
  }
}

/** Which window each piece's option opens. */
const CLICKS = {
  tideStall: "tide", sunStall: "sun", forge: "sun", spices: "sun", moonStall: "moon",
  hideout: "smuggler", smugglerWagon: "smuggler", newsBoard: "news", engine: "machines", covered: "machines",
  ...Object.fromEntries([...Object.keys(Yard.PLINTHS), ...Object.keys(Yard.PADDOCKS)].map((key) => [key, "machines"])),
};

function openBay({ player, location }) {
  const index = Yard.bayAt(location.x, location.y);
  if (index < 0) return false;
  open(player, "caravans", index);
  return true;
}

function readSignpost({ player }) {
  player.getPacketSender().sendMessage("West: the Tidewardens' landing. North-east: the moon mages. South-east: the desert forge.");
}

/** Other places have a Signpost or a Handcart too: a handler that only answers for the yard's own piece. */
const onPiece = (key, handler) => {
  const { id, fields: { name, actions } } = Scenery.PIECES[key];
  api.onObjectInteraction(name, { [actions.find(Boolean)]: (event) => (event.objectId === id ? handler(event) : false) });
};

function hookScenery() {
  for (const [key, view] of Object.entries(CLICKS)) onPiece(key, ({ player }) => open(player, view));
  for (const key of ["emptyBay", ...Yard.TIERS]) onPiece(key, openBay);
  onPiece("signpost", readSignpost);
}

function spawnPeople() {
  for (const { id, x, y, face, wander = 0 } of PEOPLE) {
    if (!api.spawnNpc({ id, x, y, z: 0, wanderRadius: wander, ...(Number.isInteger(face) ? { face } : {}) })) api.log?.(`could not spawn ${id}`);
  }
}

function buildYard() {
  Ground.lay(core);
  Ground.clearMeadow(core);
  Yard.open(core);
  spawnPeople();
}

const seesYard = (at) => at.getZ() === 0 && at.getX() >= AREA.minX - SKY_MARGIN && at.getX() <= AREA.maxX + SKY_MARGIN && at.getY() >= AREA.minY - SKY_MARGIN && at.getY() <= AREA.maxY + SKY_MARGIN;

/** The painted sky comes up as you near the yard and goes as you leave. */
function keepSky({ player }) {
  if (player.isPlayerBot?.()) return;
  const wanted = seesYard(player.getLocation());
  if (wanted === underSky.has(player)) return;
  player.getPacketSender().sendCameraSkybox(wanted ? Scenery.MODELS.sky.model : -1);
  if (wanted) underSky.add(player); else underSky.delete(player);
}

module.exports = {
  name: "CaravanYard",
  description: "The trading yard west of the hub's gate: its ground, scenery, people and clicks (Idle World).",
  _test: { npcRows, CLICKS, seesYard, PEOPLE },
  register(pluginApi) {
    if (!IdleWorld.active()) return;
    api = pluginApi;
    core = api.core;
    Scenery.registerSources(api);
    Scenery.define(core, npcRows());
    hookScenery();
    hookPeople();
    api.onServerStartup(buildYard);
    api.onPlayerProcess(keepSky);
  },
};
