// Run after `yarn build`: node --test tests/idle-agility-badge.test.cjs
// The Idle World's "safe to leave" badge for agility courses (plugins/idle/Idle.plugin.js awayStatus,
// plugins/idleworld/GatherAway.IdleWorld.js targetFor): a lap by hand through the course's own
// obstacle handlers, then the autopilot lapping, must show "running laps", also when the autopilot
// last gathered something else (a tree) before this course.
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { MovementQueue } = require("../dist/game/model/movement/MovementQueue");
const Idle = require("../plugins/idle/Idle.plugin");

let core;
let COURSES;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  core.RegionManager.init();
  PM.emitServerStartup({});
  COURSES = require("../plugins/skills/agility/courses/Courses.Agility").COURSES;
});
after(() => {
  delete globalThis.__idleWorldStatus;
  PM.emitServerShutdown({});
});

let next = 9950;
function player(t, at) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`agilitybadge${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(at[0], at[1], at[2] ?? 0));
  p.needsPlacement = false;
  p.sendMessage = () => {};
  p.getSkillManager().setMaxLevel(core.Skill.AGILITY, 60);
  p.getSkillManager().setCurrentLevel(core.Skill.AGILITY, 60);
  t.after(() => {
    PM.emitPlayerLogout({ player: p, username: p.getUsername() });
    p.setRegistered(false);
    core.TaskManager.cancelTasks(p.getIndex());
    core.TaskManager.cancelTasks(p);
  });
  return p;
}

const xp = (p) => p.getSkillManager().getExperience(core.Skill.AGILITY);
const where = (location) => ({ x: location.getX(), y: location.getY(), z: location.getZ() });

function tick(p) {
  core.TaskManager.processWalkTo(p.getIndex());
  p.getMovementQueue().process();
  core.TaskManager.process();
  PM.emitPlayerProcess({ player: p });
}

/** The nearest object of `obstacle` to the player, on the player's plane. */
function objectOf(p, obstacle) {
  const ids = Array.isArray(obstacle.object) ? obstacle.object : [obstacle.object];
  const here = p.getLocation();
  core.RegionManager.loadMapFiles(here.getX(), here.getY());
  let best = null;
  for (let dx = -14; dx <= 14; dx++) {
    for (let dy = -14; dy <= 14; dy++) {
      for (const object of core.MapObjects.getObjectsAt(new core.Location(here.getX() + dx, here.getY() + dy, here.getZ()), null) ?? []) {
        if (!ids.includes(object.getId())) continue;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        if (!best || d < best.d) best = { object, d };
      }
    }
  }
  return best?.object ?? null;
}

/**
 * The AFK zone's obstacles are map placements the test's map doesn't load: placed at their own
 * `at` tiles (each AFK zone obstacle has one) for the test.
 */
function placeObstacles(t, obstacles) {
  for (const obstacle of obstacles) {
    const [x, y, z = 0] = obstacle.at;
    const object = new core.GameObject(obstacle.object, new core.Location(x, y, z), 10, 0, null);
    core.ObjectManager.register(object, true);
    t.after(() => core.ObjectManager.deregister(object, true));
  }
}

/** Clicks an obstacle by hand and plays ticks until it pays Agility XP. */
function handClick(p, object) {
  const before = xp(p);
  PM.emitObjectInteraction({ player: p, object, objectId: object.getId(), clickType: 1, location: where(object.getLocation()), handled: false });
  for (let n = 0; n < 80 && xp(p) === before; n++) tick(p);
  assert.ok(xp(p) > before, `obstacle ${object.getId()} paid no XP`);
  for (let n = 0; n < 3; n++) tick(p);
}

/** The autopilot last gathered a willow and was stopped: its target is still the tree. */
function staleTreeTarget(p) {
  const here = where(p.getLocation());
  const resume = { player: p, run: { kind: "object", objectName: "Willow tree", name: "Willow tree", anchor: here } };
  PM.emitCustomEvent("autopilot:resume", resume);
  assert.equal(resume.resumed, true);
  PM.emitCustomEvent("autopilot:stop", { player: p, why: null });
  const request = { player: p, target: null };
  PM.emitCustomEvent("autopilot:gather-target", request);
  assert.equal(request.target?.objectName, "Willow tree");
}

function lapsShowBadge(t, key, { staleTarget, placed = false }) {
  const course = COURSES.find((entry) => entry.key === key);
  const obstacles = course.obstacles.filter((obstacle) => obstacle.index != null).sort((a, b) => a.index - b.index);
  if (placed) placeObstacles(t, obstacles);
  const p = player(t, obstacles[0].route ?? obstacles[0].at);
  const badges = [];
  globalThis.__idleWorldStatus = (status) => badges.push(status);
  // The test has no pathing over rooftops: the autopilot's clicks arrive at once (the obstacles
  // still move the player themselves).
  t.mock.method(MovementQueue.prototype, "walkToObject", (object, action) => action.execute());
  if (staleTarget) staleTreeTarget(p);
  const first = objectOf(p, obstacles[0]);
  assert.ok(first, `${key}: first obstacle`);
  handClick(p, first);
  for (const obstacle of obstacles.slice(1)) {
    const object = objectOf(p, obstacle);
    assert.ok(object, `${key}: obstacle ${obstacle.index}`);
    handClick(p, object);
  }
  // Clicking the first obstacle again closes the lap: the autopilot laps from here.
  handClick(p, objectOf(p, obstacles[0]));
  const start = xp(p);
  for (let n = 0; n < 300; n++) {
    tick(p);
    if (n % 25 === 0) Idle._test.updateBadge(p);
  }
  Idle._test.updateBadge(p);
  assert.ok(xp(p) - start > 0, `${key}: the autopilot laps`);
  assert.equal(Idle._test.awayStatus(p), "running laps", key);
  assert.deepEqual(badges.at(-1), { safe: true, activity: "running laps" }, key);
}

for (const key of ["canifis", "falador", "gnome", "afk-zone"]) {
  const placed = key === "afk-zone";
  test(`${key}: laps by hand then by the autopilot show the safe-to-leave badge`, (t) => lapsShowBadge(t, key, { staleTarget: false, placed }));
  test(`${key}: the badge shows after the autopilot last gathered a tree`, (t) => lapsShowBadge(t, key, { staleTarget: true, placed }));
}
