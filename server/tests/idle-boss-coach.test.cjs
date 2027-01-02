// Run after `yarn build`: node --test tests/idle-boss-coach.test.cjs
// The boss coach (custom, Idle World): every boss's tiles and lesson data, the tiles boss scripts
// light up before an attack lands, and "Learn this boss" from its first step to its last.
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Tiles = require("../plugins/bosscoach/Tiles");
const Data = require("../plugins/bosscoach/coach/Data.BossCoach");
const Markers = require("../plugins/bosscoach/coach/Markers.BossCoach");
const Lesson = require("../plugins/bosscoach/coach/Lesson.BossCoach");
const PrayerHint = require("../plugins/idleworld/PrayerHint.IdleWorld");
const { textWidth } = require("../plugins/interface/designKit");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9700;
function player(t, at = [3299, 9866, 0]) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`coach${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(...at));
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, 99).setCurrentLevel(skill, 99, true);
  p.messages = [];
  p.sendMessage = (message) => p.messages.push(String(message).replace(/<[^>]+>/g, ""));
  p.near = [];
  p.getLocalNpcs = () => p.near;
  p.sent = [];
  const encode = core.encodePluginMessage;
  p.getSession().sendClientPacket = (packet) => { p.sent.push(packet); return encode; };
  t.after(() => p.setRegistered(false));
  return p;
}
const ask = (name, request) => { PM.emitCustomEvent(name, request); return request; };
const line = (p) => (PrayerHint.statusOf(p) ?? "").replace(/<[^>]+>/g, "");
function npcAt(id, tile) {
  const npc = new core.NPC(id, new core.Location(...tile));
  npc.setRegistered?.(true);
  return npc;
}
/** One game tick of the coach for this player. */
function tick(p, times = 1) {
  for (let i = 0; i < times; i++) {
    Markers._test.process();
    Markers.refresh(p);
    Lesson._test.playerTick({ player: p });
  }
}

// ---------------------------------------------------------------- data

const KEYS = (() => {
  const found = new Set();
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(at);
      else if (entry.name.endsWith(".js")) {
        const text = fs.readFileSync(at, "utf8");
        if (/bosscoach\/Tiles/.test(text)) for (const [, key] of text.matchAll(/\bkey: "([a-z0-9-]+)"/g)) found.add(key);
      }
    }
  };
  for (const dir of ["bosses", "minigames", "slayer", "npc", "combat", "quests"]) if (fs.existsSync(path.resolve(__dirname, "../plugins", dir))) walk(path.resolve(__dirname, "../plugins", dir));
  return found;
})();

test("every boss in the Boss log has a lesson", () => {
  const request = ask("boss-mastery:bosses", { bosses: [] });
  const missing = request.bosses.filter((boss) => Data.stepsOf(boss) === 0);
  assert.deepEqual(missing, []);
  assert.deepEqual([...Data.BOSSES.keys()].filter((boss) => !request.bosses.includes(boss)), [], "only Boss log names");
});

test("every step has one goal and fits its line; every part's NPCs, tiles and attacks exist", () => {
  const room = PrayerHint.STATUS.width - PrayerHint.STATUS.pad * 2;
  const problems = [];
  for (const [boss, { parts }] of Data.BOSSES) {
    parts.forEach((part, index) => {
      const where = `${boss}${part.name ? ` / ${part.name}` : ""}`;
      if (parts.length > 1 && !part.name) problems.push(`${where} part ${index}: no name`);
      if (!part.npcs?.length) problems.push(`${where}: no npcs`);
      for (const id of [...part.npcs, ...part.steps.flatMap((step) => step.kill ?? [])]) if (!core.NpcDefinition.forId(id)?.getName?.()) problems.push(`${where}: no NPC ${id}`);
      if (part.steps.length < 1 || part.steps.length > 6) problems.push(`${where}: ${part.steps.length} steps`);
      const stand = new Set((part.fixed?.stand ?? []).map(String));
      for (const tile of part.fixed?.avoid ?? []) if (stand.has(String(tile))) problems.push(`${where}: ${tile} is both stand and avoid`);
      for (const kind of Object.keys(part.fixed ?? {})) if (!Data.KINDS.includes(kind)) problems.push(`${where}: fixed.${kind}`);
      const standing = [...(part.fixed?.stand ?? []), ...(part.fixed?.next ?? []), ...part.steps.flatMap((step) => (Array.isArray(step.stand) ? step.stand : []))];
      for (const tile of [...standing, ...(part.fixed?.avoid ?? [])]) if (tile.length !== 3 || !tile.every(Number.isInteger)) problems.push(`${where}: bad tile ${JSON.stringify(tile)}`);
      for (const [x, y] of standing) core.RegionManager.loadMapFiles(x, y);
      for (const tile of standing) if (core.RegionManager.blocked(new core.Location(...tile), null)) problems.push(`${where}: nobody can stand on ${tile}`);
      part.steps.forEach((step, at) => {
        const goals = Data.GOALS.filter((goal) => step[goal] !== undefined);
        if (goals.length !== 1) problems.push(`${where} step ${at + 1}: goals ${goals}`);
        const times = step.times ?? 1;
        const text = `${at + 1}/${part.steps.length} ${step.text}${times > 1 ? ` (${times}/${times})` : ""}`;
        if (textWidth(text, 494) > room) problems.push(`${where} step ${at + 1}: too long: ${text}`);
        if (!step.more || step.more.length > 170) problems.push(`${where} step ${at + 1}: its sentence is ${step.more ? "too long" : "missing"}`);
        for (const key of [step.dodge, step.reach]) if (key !== undefined && !KEYS.has(key)) problems.push(`${where} step ${at + 1}: no boss script marks "${key}"`);
        if (step.stand === "fixed" && !part.fixed?.stand?.length) problems.push(`${where} step ${at + 1}: no fixed stand tiles`);
      });
    });
    const { bring } = Data.BOSSES.get(boss);
    if (bring !== undefined && (!bring || bring.length > 170)) problems.push(`${boss}: bring is ${bring ? "too long" : "empty"}`);
    for (const part of parts) for (const step of part.steps) if (step.needs !== undefined && !Lesson.NEEDS[step.needs]) problems.push(`${boss}: nothing checks "${step.needs}"`);
  }
  for (const [boss, text] of Object.entries(Data.STARTS)) {
    if (boss.startsWith("$")) continue;
    if (!Data.BOSSES.has(boss)) problems.push(`starts: no boss ${boss}`);
    for (const each of [text].flat()) if (textWidth(each, 494) > room) problems.push(`starts: too long: ${each}`);
  }
  assert.deepEqual(problems, []);
});

// ---------------------------------------------------------------- live tiles

test("a danger shows until it lands, and only a player still on it was hit", (t) => {
  const p = player(t);
  const seen = [];
  Markers.onLanded((who, marker, hit) => { if (who === p) seen.push([marker.key, hit]); });
  Tiles.danger({ players: [p], key: "test-rock", tiles: [[3299, 9866, 0], { x: 3300, y: 9866 }], ticks: 2 });
  assert.equal(p.sent.length, 1);
  Markers._test.process();
  assert.deepEqual(seen, []);
  Markers._test.process();
  assert.deepEqual(seen, [["test-rock", true]]);
  Tiles.danger({ players: [p], key: "test-rock", tiles: Tiles.square([3299, 9866, 0]), ticks: 1 });
  p.setLocation(new core.Location(3302, 9866, 0));
  Markers._test.process();
  assert.deepEqual(seen.at(-1), ["test-rock", false]);
  Tiles.danger({ players: [p], key: "test-rock", tiles: [[1, 1, 0]], ticks: 9 });
  Tiles.clear({ key: "test-rock", players: [p] });
  assert.equal(Markers._test.live().length, 0);
});

test("the game's arrow points at a safe tile that's far away, then at the next one, and goes when there's none", (t) => {
  const p = player(t);
  const arrow = [];
  p.getPacketSender().sendPositionalHint = (at) => arrow.push(`${at.getX()},${at.getY()}`);
  p.getPacketSender().clearHintArrow = () => arrow.push("off");
  Tiles.safe({ players: [p], key: "near", tiles: [[3301, 9866, 0]], ticks: 2 });
  tick(p, 3);
  assert.deepEqual(arrow, [], "a tile in view needs no arrow");
  Tiles.danger({ players: [p], key: "bomb", tiles: [[3320, 9866, 0]], ticks: 3 });
  Tiles.safe({ players: [p], key: "spot", tiles: [[3309, 9866, 0]], ticks: 8 });
  Tiles.go({ players: [p], key: "next-spot", tiles: [[3309, 9876, 0]], ticks: 8 });
  tick(p, 2);
  assert.deepEqual(arrow, ["3309,9866"]);
  p.setLocation(new core.Location(3309, 9866, 0));
  tick(p, 2);
  assert.deepEqual(arrow, ["3309,9866", "3309,9876"], "on the safe tile: where to go next");
  tick(p, 6);
  assert.equal(arrow.at(-1), "off");
});

test("live tiles follow the attack hints; fixed tiles have their own switch", (t) => {
  const p = player(t);
  ask("boss-trial:toggle-hints", { player: p });
  Tiles.danger({ players: [p], key: "test-rock", tiles: [[3299, 9866, 0]], ticks: 1 });
  assert.equal(p.sent.length, 0, "no live tiles without hints");
  ask("boss-trial:toggle-hints", { player: p });
  assert.equal(ask("boss-coach:tiles", { player: p }).on, true);
  assert.equal(ask("boss-coach:tiles", { player: p, on: false }).on, false);
});

// ---------------------------------------------------------------- lessons

test("Scurrius' lesson goes step by step, and its real rocks are the ones to dodge", (t) => {
  const p = player(t);
  const scurrius = npcAt(7222, [3301, 9867, 0]);
  p.near = [scurrius];
  assert.equal(ask("boss-coach:start", { player: p, boss: "Scurrius" }).started, true);
  assert.equal(ask("boss-trial:status", { player: p, boss: "Scurrius" }).readied, true, "a lesson is fought as a trial");
  tick(p);
  assert.match(line(p), /^1\/5 /);
  // The wrong prayer isn't it; the right one twice is.
  const attacks = () => { Lesson._test.attacked(p, "melee"); };
  const P = core.PrayerHandler;
  attacks(); core.TaskManager.process?.();
  assert.match(line(p), /^1\/5 /);
  P.activatePrayerPrayerId(p, P.PROTECT_FROM_MELEE);
  for (let i = 0; i < 2; i++) { attacks(); core.TaskManager.process?.(); } // one attack told twice
  assert.match(line(p), /^1\/5 .*\(1\/2\)$/);
  tick(p, 4);
  attacks(); core.TaskManager.process?.();
  tick(p, 4);
  assert.match(line(p), /^2\/5 Step off/);
  // His own stomp marks the tile under you.
  const Fight = require("../plugins/bosses/scurrius/Fight.Scurrius");
  const Common = require("../plugins/bosses/scurrius/Common.Scurrius");
  const inRoom = Common.playersInRoom;
  Common.playersInRoom = () => [p];
  t.after(() => { Common.playersInRoom = inRoom; });
  for (let i = 0; i < 2; i++) {
    Fight._test.stomp(scurrius);
    const rocks = Markers._test.live().find((marker) => marker.key === "rocks");
    const at = p.getLocation();
    assert.ok(rocks.keys.has(`${at.getX()},${at.getY()},0`));
    const free = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [2, 0], [0, 2]].map(([dx, dy]) => [at.getX() + dx, at.getY() + dy, 0]).find((tile) => !rocks.keys.has(String(tile)));
    p.setLocation(new core.Location(...free));
    tick(p, 9);
  }
  tick(p, 4);
  assert.match(line(p), /^3\/5 /);
  // A step that doesn't come up moves on.
  tick(p, Lesson._test.PATIENCE + 2);
  assert.match(line(p), /^4\/5 /);
  Lesson._test.attacked(p, "ranged");
  ask("boss-coach:stop", { player: p });
  assert.equal(ask("boss-coach:status", { player: p, boss: "Scurrius" }).on, false);
  assert.equal(ask("boss-trial:status", { player: p, boss: "Scurrius" }).readied, false);
});

test("the boss you're at stays yours a little past the edge of the view", (t) => {
  const p = player(t, [3299, 4440, 0]);
  const bloat = npcAt(8359, [3299, 4443, 0]);
  p.near = [bloat];
  assert.equal(Markers.refresh(p)?.npc, bloat);
  p.near = [];
  bloat.setLocation(new core.Location(3299, 4460, 0));
  assert.equal(Markers.refresh(p)?.npc, bloat, "20 tiles off: still this fight");
  bloat.setLocation(new core.Location(3299, 4473, 0));
  assert.equal(Markers.refresh(p), null, "33 tiles off: gone");
});

test("steps that need a Shadow spell are passed over without one, and stay with one", (t) => {
  const runs = (p, list) => { for (const [id, amount] of list) p.getInventory().addItem(new core.Item(id, amount)); };
  const learn = (p) => {
    p.near = [npcAt(12214, [3299, 9870, 0])];
    ask("boss-coach:start", { player: p, boss: "Leviathan, The" });
    tick(p);
    const seen = [];
    for (let i = 0; i < 8 && Lesson.lessonOf(p); i++) {
      const step = Lesson._test.stepOf(Lesson.lessonOf(p));
      if (!step) break;
      seen.push(step.text);
      Lesson._test.progress(p, 99);
      tick(p, 4);
    }
    return seen;
  };
  const without = player(t);
  const short = learn(without);
  assert.ok(short.length > 0 && !short.some((text) => /Stun|Storm/.test(text)), short.join(" | "));
  assert.equal(without.messages.filter((m) => /no Shadow spell ready/.test(m)).length, 1, "said once");
  assert.ok(without.messages.some((m) => /^Bring a Shadow spell/.test(m)));
  const ready = player(t);
  ready.setSpellbook(core.MagicSpellbook.ANCIENT);
  runs(ready, [[566, 100], [565, 100], [562, 100], [560, 100], [556, 100], [555, 100]]);
  assert.deepEqual(learn(ready), Data.BOSSES.get("Leviathan, The").parts[0].steps.map((step) => step.text));
});

test("a step that comes later in the fight waits while the boss loses health, then moves on all the same", (t) => {
  const p = player(t, [3299, 4440, 0]);
  const npc = npcAt(8359, [3299, 4443, 0]);
  const full = npc.getMaxHitpoints();
  p.near = [npc];
  ask("boss-coach:start", { player: p, boss: "Theatre of Blood" });
  tick(p);
  const { PATIENCE, PATIENCE_MAX } = Lesson._test;
  const first = line(p);
  for (let waited = 0; waited < PATIENCE_MAX - PATIENCE; waited += 100) {
    npc.setHitpoints(Math.ceil(full * (1 - (waited + 100) / PATIENCE_MAX)));
    tick(p, 100);
    assert.equal(line(p), first, `${waited + 100} ticks in, the boss still losing health`);
  }
  tick(p, PATIENCE + 2);
  assert.notEqual(line(p), first);
});

test("finishing every step marks the boss learned", (t) => {
  const p = player(t);
  p.near = [npcAt(7222, [3301, 9867, 0])];
  ask("boss-coach:start", { player: p, boss: "Scurrius" });
  tick(p);
  for (let step = 0; step < 5; step++) { Lesson._test.progress(p, 99); tick(p, 4); }
  const status = ask("boss-coach:status", { player: p, boss: "Scurrius" });
  assert.equal(status.learned, true);
  assert.equal(status.on, false);
});

test("what an attack leaves on the floor stays red until it's gone, or its boss is", (t) => {
  const p = player(t);
  const boss = npcAt(7222, [3301, 9867, 0]);
  const shown = () => Markers._test.live().filter((marker) => marker.key.startsWith("pool:") && marker.players.includes(p)).length;
  const pools = [[3299, 9866, 0], { x: 3300, y: 9866 }, [3301, 9866, 0]];
  Tiles.stays({ npc: boss, players: [p], tiles: pools });
  tick(p, 30);
  assert.equal(shown(), 3);
  Tiles.gone({ npc: boss, tiles: [pools[1]] });
  assert.equal(shown(), 2);
  Tiles.stays({ npc: boss, players: [p], tiles: [[3302, 9866, 0]], ticks: 2 });
  tick(p, 3);
  assert.equal(shown(), 2, "one with a time ends by itself");
  boss.isRegistered = () => false;
  tick(p, 1);
  assert.equal(shown(), 0);
});

test("a boss with several parts is learned one at a time: a finished part stays finished", (t) => {
  const p = player(t);
  const boss = "Moons of Peril";
  const { parts } = Data.BOSSES.get(boss);
  const at = (index) => { p.near = [npcAt(parts[index].npcs[0], [3301, 9867, 0])]; tick(p, 2); };
  const finish = (index) => { at(index); for (let step = 0; step < parts[index].steps.length; step++) { Lesson._test.progress(p, 99); tick(p, 4); } };
  ask("boss-coach:start", { player: p, boss });
  finish(0);
  assert.match(line(p), /learned! \(1\/3\)$/);
  ask("boss-coach:stop", { player: p });
  const status = ask("boss-coach:status", { player: p, boss });
  assert.deepEqual([status.parts, status.partsDone, status.learned], [3, 1, false]);
  ask("boss-coach:start", { player: p, boss });
  at(0);
  assert.doesNotMatch(line(p), /^1\//, "already learned");
  finish(1);
  finish(2);
  const after = ask("boss-coach:status", { player: p, boss });
  assert.deepEqual([after.partsDone, after.learned, after.on], [0, true, false]);
});

test("on the way to the fight the line says what to do there, and a place the attack takes you to keeps its step", (t) => {
  const p = player(t);
  ask("boss-coach:start", { player: p, boss: "Vorkath" });
  tick(p, 9);
  assert.equal(line(p), "Poke Vorkath to wake him");
  const boss = "Theatre of Blood";
  const { parts } = Data.BOSSES.get(boss);
  const part = parts.find((each) => each.name === "Sotetseg");
  ask("boss-coach:start", { player: p, boss });
  p.near = [npcAt(part.npcs[0], [3301, 9867, 0])];
  tick(p, 2);
  Lesson._test.progress(p, 99);
  tick(p, 4);
  p.near = [];
  Tiles.go({ players: [p], key: "maze-end", tiles: [[3320, 9867, 0]], ticks: 40 });
  tick(p, 20);
  assert.match(line(p), /^2\/3 Follow green to blue/);
});

test("a boss near you through its lair's wall isn't yours yet: the line says how to go in", (t) => {
  const p = player(t);
  for (const [boss, npcId, bossTile, outside, inside, start] of [
    ["Kraken", 496, [2278, 10034, 0], [2279, 10016, 0], [2280, 10022, 0], "Enter the crevice"],
    ["Sarachnis", 8713, [1840, 9904, 0], [1842, 9912, 0], [1842, 9911, 0], "Enter the crypt"],
  ]) {
    ask("boss-coach:start", { player: p, boss });
    p.near = [npcAt(npcId, bossTile)];
    p.setLocation(new core.Location(...outside));
    tick(p, 9);
    assert.equal(line(p), start);
    p.setLocation(new core.Location(...inside));
    tick(p, 2);
    assert.match(line(p), /^1\/\d/);
  }
});

test("a raid's boss behind its barrier isn't yours before you're past it, in the instance too", (t) => {
  for (const [boss, npcId, bossTile, outside, inside] of [
    ["Theatre of Blood", 8359, [3299, 4447, 0], [3310, 4458, 0], [3303, 4449, 0]],
    ["Theatre of Blood", 8338, [3169, 4386, 1], [3169, 4378, 1], [3169, 4380, 1]],
    ["Tombs of Amascut", 11719, [3549, 5406, 0], [3539, 5409, 0], [3544, 5408, 0]],
  ]) {
    const p = player(t);
    p.getPrivateArea = () => null;
    const area = { getPlayers: () => [p], getNpcs: () => [] };
    const raidBoss = npcAt(npcId, bossTile);
    ask("boss-coach:start", { player: p, boss });
    p.getPrivateArea = () => area;
    p.near = [raidBoss];
    p.setLocation(new core.Location(...outside));
    tick(p, 9);
    assert.equal(line(p), "Go on to the next boss");
    p.setLocation(new core.Location(...inside));
    tick(p, 2);
    assert.match(line(p), /^1\/\d/);
  }
});

test("with no trial, a lesson still saves you at 0 HP", (t) => {
  const p = player(t, [2272, 4050, 0]);
  const boss = [...Data.BOSSES.keys()].find((name) => ask("boss-trial:status", { player: p, boss: name }).hasTrial === false);
  if (!boss) return;
  ask("boss-coach:start", { player: p, boss });
  const event = { player: p, preventDeath: false };
  Lesson._test.saved(event);
  assert.equal(event.preventDeath, true);
  assert.notEqual(p.getLocation().getX(), 2272, "home");
});

test("a trial's lesson is safe outside the attempt too, and a finished one until you've left the boss", (t) => {
  const p = player(t);
  p.near = [npcAt(7222, [3301, 9867, 0])];
  ask("boss-coach:start", { player: p, boss: "Scurrius" });
  tick(p);
  const at = p.getLocation().clone();
  const die = () => { const event = { player: p, preventDeath: false }; Lesson._test.saved(event); return event.preventDeath; };
  assert.equal(die(), true, "no attempt running (the boss just died): still saved");
  p.setLocation(at); // back from the hub
  assert.equal(ask("boss-coach:status", { player: p, boss: "Scurrius" }).on, true, "and the lesson goes on");
  for (let step = 0; step < 5; step++) { Lesson._test.progress(p, 99); tick(p, 4); }
  assert.equal(ask("boss-coach:status", { player: p, boss: "Scurrius" }).on, false);
  tick(p, 30);
  assert.equal(Lesson._test.finished.has(p), true, "still at the boss");
  p.near = [];
  tick(p, 12);
  assert.equal(die(), false, "gone: the next fight is a real one");
});
