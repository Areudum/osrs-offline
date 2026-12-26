// node --test web/idle/tests/save-sync.test.cjs
// The Idle World's save sync (web/idle/host/save-sync.js) against a fake GitHub (fake-github.cjs):
// pull on open, the lease and its handover, uploads, conflicts, and playing offline.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createFakeGitHub, createDevice, createClock, FAKE_KEY } = require("./fake-github.cjs");
const Sync = require("../host/save-sync");

const MINUTE = 60_000;
const NAME = "zezima";
const save = (total, extra = {}) => ({ username: NAME, skills: { maxLevel: [total - 1, 1], experience: [1000 * total, 0] }, attributes: { "login:tokens": [{ hash: "a".repeat(64), lastUsed: 1 }], ...extra } });

function setup() {
  const clock = createClock();
  const github = createFakeGitHub();
  const phone = createDevice({ label: "iPhone", github, clock, saves: { [NAME]: save(100) } });
  const browser = createDevice({ label: "Browser", github, clock });
  for (const d of [phone, browser]) {
    d.start();
    d.sync.configure({ repo: github.repo, token: FAKE_KEY });
  }
  return { clock, github, phone, browser };
}
const remoteSave = (github) => github.json(`idle-world/${NAME}.json`);
const lease = (github) => github.json(`idle-world/${NAME}.active.json`);

test("the first device uploads its character and takes the lease; the second pulls it", async () => {
  const { github, phone, browser } = setup();
  assert.equal((await phone.sync.open()).result, "uploaded");
  assert.equal(remoteSave(github).totalLevel, 100);
  assert.equal(remoteSave(github).device, "iPhone");
  assert.equal(lease(github).deviceLabel, "iPhone");
  assert.equal(lease(github).state, "playing");

  await phone.sync.hidden();
  assert.equal(lease(github).state, "away", "put away: not playing");
  const opened = await browser.sync.open();
  assert.equal(opened.result, "downloaded");
  assert.equal(browser.save(NAME).skills.maxLevel[0], 99);
  assert.equal(lease(github).deviceLabel, "Browser");
  assert.deepEqual(browser.imports, [{ key: NAME, from: "iPhone" }]);
});

test("a device's remembered logins stay its own", async () => {
  const { github, phone, browser } = setup();
  browser.setSave(NAME, save(100, { "login:tokens": [{ hash: "b".repeat(64), lastUsed: 2 }] }));
  await phone.sync.open();
  assert.equal(remoteSave(github).save.attributes["login:tokens"][0].hash, "a".repeat(64), "uploaded as is (only hashes)");
  // Same progress, different tokens: in sync, nothing to choose.
  assert.equal((await browser.sync.open()).result, "same");
  phone.setSave(NAME, save(120));
  await phone.sync.push();
  await phone.sync.hidden();
  assert.equal((await browser.start().open()).result, "downloaded");
  assert.equal(browser.save(NAME).attributes["login:tokens"][0].hash, "b".repeat(64), "the browser keeps its own token");
});

test("unchanged saves aren't uploaded again; changed ones every two minutes while playing", async () => {
  const { clock, github, phone } = setup();
  await phone.sync.open();
  const commits = github.commits;
  clock.advance(3 * MINUTE);
  assert.equal(await phone.sync.tick(), "unchanged");
  assert.equal(github.commits, commits);
  phone.setSave(NAME, save(101));
  clock.advance(30_000);
  assert.equal(await phone.sync.tick(), "mine", "not due yet");
  clock.advance(2 * MINUTE);
  assert.equal(await phone.sync.tick(), "uploaded");
  assert.equal(remoteSave(github).totalLevel, 101);
  assert.equal(phone.sync.describe().ok, true);
  assert.match(phone.sync.describe().line, /Last synced/);
});

test("lease takeover: the device left in the background finds it taken and pauses, without paying its time away", async () => {
  const { clock, github, phone, browser } = setup();
  await phone.sync.open();
  await phone.sync.hidden();
  clock.advance(20 * MINUTE);
  await browser.sync.open();
  browser.setSave(NAME, save(130));
  clock.advance(2 * MINUTE);
  await browser.sync.tick();
  clock.advance(10 * MINUTE);
  // The phone comes back: the page asks before telling its world to pay the time away.
  assert.equal(await phone.sync.visible(), false);
  assert.equal(phone.pauses.length, 1);
  assert.equal(phone.pauses[0].device, "Browser");
  assert.equal(phone.pauses[0].handedOver, false);
  assert.equal(phone.sync.paused, true);
  assert.equal(await phone.sync.tick(), "lost");
  assert.equal(await phone.sync.hidden(), "off", "a paused device uploads nothing");
  assert.equal(remoteSave(github).totalLevel, 130);
  // "Play here": the page reloads, pulls the browser's save and takes the lease back.
  assert.equal((await phone.start().open()).result, "downloaded");
  assert.equal(phone.save(NAME).skills.maxLevel[0], 129);
  assert.equal(lease(github).deviceLabel, "iPhone");
  assert.equal(await browser.sync.tick(), "lost");
});

test("handover: opening while the other device is playing asks it to save, then takes its save", async () => {
  const { clock, github, phone, browser } = setup();
  await phone.sync.open();
  phone.setSave(NAME, save(140)); // played on since the last upload
  clock.advance(MINUTE);
  await browser.start({
    // While the browser waits, the phone's next lease check finds the request and hands over.
    onSleep: async () => { if (!phone.pauses.length) await phone.sync.tick(); },
  });
  browser.sync.configure({ repo: github.repo, token: FAKE_KEY });
  const opened = await browser.sync.open({ waiting: () => new Promise(() => {}) });
  assert.equal(opened.result, "downloaded");
  assert.equal(browser.save(NAME).skills.maxLevel[0], 139, "the phone's last minutes came along");
  assert.deepEqual(phone.flushes.at(-1), true, "the phone saved as if put away before handing over");
  assert.equal(phone.pauses[0].handedOver, true);
  assert.equal(lease(github).deviceLabel, "Browser");
  assert.equal(lease(github).state, "playing");
  assert.equal(lease(github).handoverFrom, undefined);
});

test("handover: the player can stop waiting for a device that doesn't answer", async () => {
  const { clock, phone, browser } = setup();
  await phone.sync.open();
  clock.advance(MINUTE);
  let sleeps = 0;
  browser.start({ onSleep: () => { sleeps += 1; } });
  const opened = await browser.sync.open({ waiting: () => Promise.resolve() });
  assert.equal(opened.result, "downloaded");
  assert.ok(sleeps <= 1, "didn't wait out the whole minute");
  // The phone, still open, gives way at its next check; nothing of its own is uploaded.
  assert.equal(await phone.sync.tick(), "lost");
});

test("a lease left by a device that stopped long ago isn't waited for", async () => {
  const { clock, phone, browser } = setup();
  await phone.sync.open();
  clock.advance(30 * MINUTE); // the phone's page was closed by iOS while playing
  let sleeps = 0;
  browser.start({ onSleep: () => { sleeps += 1; } });
  assert.equal((await browser.sync.open({ waiting: () => new Promise(() => {}) })).result, "downloaded");
  assert.equal(sleeps, 0);
});

test("both changed without a connection: nothing is overwritten, the player chooses", async () => {
  const { clock, github, phone, browser } = setup();
  await phone.sync.open();
  await phone.sync.hidden();
  await browser.sync.open();
  // The browser plays on and uploads; the phone plays on a plane.
  browser.setSave(NAME, save(150));
  clock.advance(3 * MINUTE);
  await browser.sync.tick();
  await browser.sync.hidden();
  github.offline = true;
  const offline = await phone.start().open();
  assert.equal(offline.result, "offline", "plays on its own save");
  assert.equal(phone.sync.describe().ok, false);
  assert.match(phone.sync.describe().line, /offline/);
  phone.setSave(NAME, save(160));
  await phone.sync.tick();
  github.offline = false;
  // Back online while playing: the save is not uploaded over the browser's, and it isn't paused.
  assert.equal(await phone.sync.tick(), "conflict");
  assert.equal(phone.pauses.length, 0);
  assert.equal(remoteSave(github).totalLevel, 150);
  assert.match(phone.sync.describe().line, /choose/);
  // Next open: the choice, with each side's total level and save time.
  const opened = await phone.start().open();
  assert.equal(opened.result, "conflict");
  assert.equal(opened.local.totalLevel, 160);
  assert.equal(opened.local.device, "iPhone");
  assert.equal(opened.remote.totalLevel, 150);
  assert.equal(opened.remote.device, "Browser");
  assert.ok(opened.remote.savedAt > 0);
  assert.equal(remoteSave(github).totalLevel, 150, "asking changes nothing");
  assert.equal((await phone.sync.choose("local")).result, "uploaded");
  assert.equal(remoteSave(github).totalLevel, 160, "kept the phone's; the browser's stays in history");
  assert.equal(lease(github).deviceLabel, "iPhone");
});

test("both changed: keeping the other device's save brings it in", async () => {
  const { clock, github, phone, browser } = setup();
  await phone.sync.open();
  await phone.sync.hidden();
  await browser.sync.open();
  browser.setSave(NAME, save(150));
  clock.advance(3 * MINUTE);
  await browser.sync.tick();
  github.offline = true;
  phone.setSave(NAME, save(160));
  await phone.start().open();
  await phone.sync.tick();
  github.offline = false;
  const opened = await phone.start().open();
  assert.equal(opened.result, "conflict");
  assert.equal((await phone.sync.choose("remote")).result, "downloaded");
  assert.equal(phone.save(NAME).skills.maxLevel[0], 149);
  assert.equal(remoteSave(github).totalLevel, 150);
});

test("offline at open: plays on, and once back online takes the lease and uploads", async () => {
  const { clock, github, phone } = setup();
  await phone.sync.open();
  await phone.sync.hidden();
  github.offline = true;
  assert.equal((await phone.start().open()).result, "offline");
  phone.setSave(NAME, save(105));
  assert.equal(await phone.sync.visible(), true, "offline: the world pays its time away as usual");
  github.offline = false;
  clock.advance(3 * MINUTE);
  assert.equal(await phone.sync.tick(), "uploaded");
  assert.equal(remoteSave(github).totalLevel, 105);
  assert.equal(lease(github).state, "playing");
});

test("a save from the other device that differs but this device's is unchanged: no question", async () => {
  const { clock, phone, browser } = setup();
  await phone.sync.open();
  await phone.sync.hidden();
  await browser.sync.open();
  browser.setSave(NAME, save(111));
  clock.advance(3 * MINUTE);
  await browser.sync.tick();
  await browser.sync.hidden();
  assert.equal((await phone.start().open()).result, "downloaded");
});

test("a device that lost the lease with a few unsynced minutes leaves them behind, without a question", async () => {
  const { clock, github, phone, browser } = setup();
  await phone.sync.open();
  await phone.sync.hidden();
  // A desktop tab in the background keeps ticking: its save changes after the upload.
  phone.setSave(NAME, save(102));
  clock.advance(10 * MINUTE);
  await browser.sync.open();
  assert.equal(await phone.sync.tick({ visible: false }), "lost");
  // Play here: the browser's save wins (it paid that time as time away), nothing to choose.
  assert.equal((await phone.start().open()).result, "downloaded");
  assert.equal(phone.save(NAME).skills.maxLevel[0], 99);
  assert.equal(remoteSave(github).totalLevel, 100);
});

test("uploads going to the background use keepalive when the request fits 64 KB", async () => {
  const { clock, github, phone } = setup();
  await phone.sync.open();
  phone.setSave(NAME, save(101));
  await phone.sync.hidden();
  const put = github.requests.filter((r) => r.method === "PUT" && r.path.endsWith(`${NAME}.json`)).at(-1);
  assert.equal(put.keepalive, true);
  // A save too big for keepalive still goes, as a normal request.
  phone.setSave(NAME, save(102, { filler: "x".repeat(70_000) }));
  clock.advance(MINUTE);
  await phone.sync.visible();
  await phone.sync.hidden();
  const big = github.requests.filter((r) => r.method === "PUT" && r.path.endsWith(`${NAME}.json`)).at(-1);
  assert.equal(big.keepalive, false);
  assert.ok(big.size > Sync.KEEPALIVE_MAX);
  assert.equal(remoteSave(github).totalLevel, 102);
  assert.equal(phone.flushes.at(-1), true, "saved as put away first");
});

test("the key goes only to GitHub's Authorization header, never into a save or the repo", async () => {
  const { github, phone, browser } = setup();
  await phone.sync.open();
  await phone.sync.hidden();
  await browser.sync.open();
  for (const r of github.requests) assert.equal(r.auth, `Bearer ${FAKE_KEY}`);
  for (const [, file] of github.files) assert.ok(!Buffer.from(file.content, "base64").toString().includes(FAKE_KEY));
  for (const d of [phone, browser]) for (const [, f] of d.characters) assert.ok(!f.text.includes(FAKE_KEY));
  assert.ok(!JSON.stringify(phone.sync.describe()).includes(FAKE_KEY));
});

test("a wrong key or repo says what's wrong; a key about to expire is flagged", async () => {
  const { clock, github, phone } = setup();
  phone.sync.configure({ repo: github.repo, token: "github_pat_WRONG_wrong_wrong_000000" });
  assert.equal((await phone.sync.open()).result, "error");
  assert.match(phone.sync.describe().line, /refused the access key/);
  phone.sync.configure({ repo: "someone/nothing-here", token: FAKE_KEY });
  const test = await phone.sync.test();
  assert.equal(test.ok, false);
  phone.sync.configure({ repo: `https://github.com/${github.repo}.git`, token: FAKE_KEY });
  assert.equal(phone.sync.repo(), github.repo);
  github.expiry = new Date(clock.now() + 3 * 86_400_000).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
  assert.equal((await phone.sync.test()).ok, true);
  assert.match(phone.sync.describe().warning, /expires/);
  assert.throws(() => phone.sync.configure({ repo: "nope", token: FAKE_KEY }), /owner\/name/);
  assert.throws(() => phone.sync.configure({ repo: github.repo, token: "short" }), /incomplete/);
  phone.sync.forget();
  assert.equal(phone.sync.configured(), false);
  assert.equal(phone.storage.get("idle-world:sync-config"), null, "the key is gone from the device");
});

test("a new device: the repo and key bring the save in, signed in, without the device's own character", async () => {
  const { github, phone, clock } = setup();
  await phone.sync.open();
  await phone.sync.hidden();
  const fresh = createDevice({ label: "Mac", github, clock });
  fresh.start();
  const saves = await fresh.sync.connect({ repo: github.repo, token: FAKE_KEY });
  assert.deepEqual(saves.map((s) => [s.key, s.username, s.totalLevel, s.device]), [[NAME, NAME, 100, "iPhone"]]);
  fresh.sync.pick(saves[0].key);
  assert.equal((await fresh.sync.open()).result, "downloaded");
  const login = await fresh.sync.signIn(NAME);
  const kept = fresh.save(NAME).attributes["login:tokens"];
  assert.equal(login.username, NAME);
  assert.equal(kept.length, 1, "only this device's login");
  assert.equal(kept[0].hash, require("node:crypto").createHash("sha256").update(login.token, "latin1").digest("hex"));
  assert.match(login.token, /^[\w-]{43}$/);
  assert.equal(lease(github).deviceLabel, "Mac");
  // Signing in is no progress: nothing to upload, nothing to ask.
  assert.equal(await fresh.sync.push(), "unchanged");
});

test("a new device with several characters in the repo gets the one picked, newest listed first", async () => {
  const { github, phone, clock } = setup();
  await phone.sync.open();
  clock.advance(MINUTE);
  const other = createDevice({ label: "Browser", github, clock, saves: { "old alt": { ...save(3), username: "Old alt" } } });
  other.start().configure({ repo: github.repo, token: FAKE_KEY });
  await other.sync.open();
  clock.advance(10 * MINUTE);
  const fresh = createDevice({ label: "Mac", github, clock });
  const saves = await fresh.start().connect({ repo: github.repo, token: FAKE_KEY });
  assert.deepEqual(saves.map((s) => s.username), ["Old alt", NAME]);
  fresh.sync.pick(NAME);
  assert.equal((await fresh.sync.open()).result, "downloaded");
  assert.deepEqual([...fresh.characters.keys()], [NAME]);
});

test("a new device with a wrong key, repo or no internet is told why and keeps nothing", async () => {
  const { github, clock } = setup();
  const fresh = createDevice({ label: "Mac", github, clock });
  const sync = fresh.start();
  await assert.rejects(sync.connect({ repo: github.repo, token: "github_pat_WRONG_WRONG_WRONG" }), /refused the access key/);
  await assert.rejects(sync.connect({ repo: "someone/else", token: FAKE_KEY }), /repo not found/);
  await assert.rejects(sync.connect({ repo: github.repo, token: "short" }), /looks incomplete/);
  github.offline = true;
  await assert.rejects(sync.connect({ repo: github.repo, token: FAKE_KEY }), (e) => e.offline === true);
  github.offline = false;
  assert.equal(sync.configured(), false);
  assert.deepEqual(await sync.connect({ repo: github.repo, token: FAKE_KEY }), [], "an empty repo: no saves");
});
