// Run after `yarn build`: node --test tests/journal-progress.test.cjs
// Every Achievement Diary is complete for every character (all tasks, every tier claimed, the elite
// reward banked), once; the diary tab lists our own progress instead. Real engine, every plugin loaded.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Journal = require("../plugins/journalprogress/JournalProgress.plugin");
const Diaries = require("../plugins/achievements/diaries/Data.AchievementDiaries");
const Progress = require("../plugins/achievements/diaries/Progress.AchievementDiaries");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(9990); p.setUsername("journal"); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(4384, 5018, 0));
  p.sendMessage = () => {};
  t.after(() => p.setRegistered(false));
  return p;
}
const banked = (p, id) => (p.getBanks?.() ?? []).reduce((sum, tab) => sum + (tab?.getAmount?.(id) ?? 0), 0);

test("every diary tier is complete and claimed, and the elite rewards are banked once", (t) => {
  const p = player(t);
  Journal._test.completeDiaries(p);
  for (const diary of Diaries.DIARIES) {
    for (const tier of Diaries.TIERS) {
      assert.ok(Progress.isTierComplete(p, diary, tier), `${diary.name} ${tier}`);
      assert.ok(Progress.claimedTiers(p, diary).has(tier), `${diary.name} ${tier} claimed`);
    }
  }
  const varrockArmour4 = Diaries.DIARIES.find((diary) => diary.key === "varrock").tiers.elite.rewardItems[0];
  assert.equal(banked(p, varrockArmour4), 1);
  Journal._test.completeDiaries(p);
  assert.equal(banked(p, varrockArmour4), 1, "only once");
});

test("the diary tab lists achievement tiers, tasks and collections, each clickable", (t) => {
  const p = player(t);
  const rows = Journal._test.rows(p);
  const text = rows.map(([line]) => line.replace(/<[^>]+>/g, "")).join(" | ");
  for (const label of ["Starter", "Heroic", "Daily tasks", "Weekly tasks", "Collection log", "Boss mastery"]) assert.ok(text.includes(label), `${label} in ${text}`);
  assert.ok(rows.filter(([, action]) => action).length >= 11);
  const bars = Journal._test.bars(p);
  assert.ok(bars.every((bar) => bar.total >= 1 && bar.done + bar.started <= bar.total), "each bar fits its squares");
});

test("next up lists a goal per system, each with an action", (t) => {
  const p = player(t);
  const goals = Journal._test.goals(p);
  const titles = goals.map((goal) => goal.title).join(" | ");
  for (const label of ["Slayer:", "Collection log"]) assert.ok(titles.includes(label), `${label} in ${titles}`);
  assert.ok(goals.every((goal) => goal.detail && typeof goal.action === "function"));
});
