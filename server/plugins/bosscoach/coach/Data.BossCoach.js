"use strict";

/**
 * Every boss's fixed tiles and lesson, from data/*.json (one file per group of bosses, each
 * { "<Boss log name>": { parts: [part, ...] } }). A part is one fight of it: most bosses have one;
 * Barrows, the Moons and the raids have one for each brother, moon or room boss.
 *
 * or { "same": "<another Boss log name>" } for a harder mode fought the same way (its NPCs are listed
 * in that one's parts too).
 *
 * data/starts.json has one line for a boss whose fight you start yourself (a gate, a sleeping boss).
 *
 * A boss's "bring": one sentence said as the lesson starts, for what the fight can't be learned without.
 *
 * part: {
 *   "name": "Olm",               only when there are several
 *   "npcs": [7221],              this part is on while one of these NPCs is near you
 *   "lair": [minX, maxX, minY, maxY],   and you're in here (real-world tiles; not needed in an
 *                                instance): for a boss that can be seen through the wall of its lair
 *   "room": [minX, maxX, minY, maxY],   the same for a raid's boss behind a barrier: checked in the
 *                                instance too (its tiles are the real-world ones)
 *   "fixed": { "stand": [[x, y, z]], "next": [...], "avoid": [...] },   real-world tiles (an
 *                                instance's are found from the map it was copied from)
 *   "steps": [step, ...]
 * }
 * step: { "text": one short line, "more": one sentence in the chat, and ONE goal:
 *   "pray": "melee" | "ranged" | "magic"   your protection prayer is right when it attacks
 *   "dodge": "key"                          that danger lands and you aren't on it
 *   "reach": "key"                          you stand on that safe or go marker before it ends
 *   "stand": [[x, y, z], ...] | "fixed"     you stand on one of these tiles (lit blue meanwhile)
 *   "far": n | "near": n                    you're at least / at most n tiles from it
 *   "hit": "melee" | "ranged" | "magic" | "any"   you damage it with that style
 *   "kill": [npcId, ...]                    you or someone kills one of these
 *   "event": "name"                         a custom event about you ({ player })
 * "needs": "shadow spell"   without it the step can't come up, so it's passed over (NEEDS in Lesson.BossCoach.js)
 * "times": how often (default 1), "ticks": for stand/far/near, how long in a row (default 3) }
 */
const FILES = [
  require("../data/early.json"),
  require("../data/godwars.json"),
  require("../data/wilderness.json"),
  require("../data/slayer.json"),
  require("../data/varlamore.json"),
  require("../data/quests.json"),
  require("../data/desert-treasure.json"),
  require("../data/tzhaar.json"),
  require("../data/nightmare.json"),
  require("../data/raids.json"),
];
const STARTS = require("../data/starts.json");
const KINDS = ["stand", "next", "avoid"];
const GOALS = ["pray", "dodge", "reach", "stand", "far", "near", "hit", "kill", "event"];

const BOSSES = new Map();
const PARTS_BY_NPC = new Map(); // npcId -> [{ boss, part, index }]
const ALL = Object.assign({}, ...FILES);
for (const boss of Object.keys(ALL)) {
  if (boss.startsWith("$")) continue;
  const entry = ALL[boss].same ? ALL[ALL[boss].same] : ALL[boss];
  BOSSES.set(boss, entry);
  entry.parts.forEach((part, index) => {
    for (const npcId of part.npcs) {
      if (!PARTS_BY_NPC.has(npcId)) PARTS_BY_NPC.set(npcId, []);
      PARTS_BY_NPC.get(npcId).push({ boss, part, index });
    }
  });
}

const goalOf = (step) => GOALS.find((goal) => step[goal] !== undefined) ?? null;
/** What to do where the teleport leaves you, for the line until the fight is on (null: it's right there). */
const startOf = (boss, inside = false) => [STARTS[boss] ?? null].flat().at(inside ? -1 : 0);
const stepsOf = (boss) => (BOSSES.get(boss)?.parts ?? []).reduce((sum, part) => sum + part.steps.length, 0);

module.exports = { BOSSES, PARTS_BY_NPC, KINDS, GOALS, goalOf, stepsOf, startOf, STARTS };
