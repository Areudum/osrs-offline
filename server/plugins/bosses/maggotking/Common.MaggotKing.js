"use strict";

const fs = require("node:fs");
const path = require("node:path");

const data = JSON.parse(fs.readFileSync(path.join(__dirname, "data", "maggot-king.json"), "utf8"));
let api = null;
let core = null;

function init(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
}

/** No boss prerequisites: open unless part-way through the quest (QuestRuntime quest:boss-unlocked). */
function bossUnlocked(player) {
  const request = { player, key: data.questKey, unlocked: true };
  api.emitCustomEvent("quest:boss-unlocked", request);
  return request.unlocked === true;
}

const loc = ([x, y, z = 0]) => new core.Location(x, y, z);

module.exports = { init, data, loc, bossUnlocked, api: () => api, core: () => core };
