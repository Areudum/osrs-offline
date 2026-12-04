// Save sync (plugins/persistence/SaveSync.plugin.js) between two devices through a fake GitHub
// contents API: first upload, download on the other device, edits both ways, a conflict when
// both changed, keeping the device's remembered logins, and the access key never uploaded.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const PLUGIN = path.resolve(__dirname, "../plugins/persistence/SaveSync.plugin.js");
const HELPER = path.resolve(__dirname, "../plugins/persistence/savesync/GitHub.SaveSync.js");

function fakeGitHub() {
  const files = new Map(); // path -> { sha, content }
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const send = (status, json) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(json)); };
      if (req.headers.authorization !== "Bearer secret-key") return send(401, { message: "Bad credentials" });
      const url = new URL(req.url, "http://x");
      const m = url.pathname.match(/^\/repos\/me\/saves\/contents\/(.+)$/);
      if (url.pathname === "/repos/me/saves") return send(200, { full_name: "me/saves", private: true });
      if (!m) return send(404, { message: "Not Found" });
      const file = decodeURIComponent(m[1]);
      if (req.method === "GET") {
        const entry = files.get(file);
        // A new repo with no commit answers "This repository is empty." (GitHub), not "Not Found".
        if (!entry) return send(404, { message: files.size === 0 ? "This repository is empty." : "Not Found" });
        return send(200, { sha: entry.sha, content: entry.content });
      }
      if (req.method === "PUT") {
        const input = JSON.parse(body);
        const entry = files.get(file);
        if ((entry?.sha ?? null) !== (input.sha ?? null)) return send(409, { message: "does not match" });
        const sha = crypto.createHash("sha1").update(input.content + Date.now() + Math.random()).digest("hex");
        files.set(file, { sha, content: input.content });
        return send(entry ? 200 : 201, { content: { sha } });
      }
      send(405, {});
    });
  });
  return { server, files };
}

/** One device: its own copy of the plugin, save folder and in-memory persistence. */
function device(api, label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `savesync-${label}-`));
  fs.writeFileSync(path.join(dir, "sync.json"), JSON.stringify({ repo: "me/saves", token: "secret-key", api }));
  const saves = new Map();
  const persistence = {
    load: (name) => (saves.has(name) ? JSON.parse(saves.get(name)) : null),
    saveOffline: (name, save) => saves.set(name, JSON.stringify(save)),
    flush: async () => {},
  };
  process.env.SAVE_SYNC_DIR = dir;
  delete require.cache[PLUGIN];
  delete require.cache[HELPER];
  const plugin = require(PLUGIN);
  const fakeApi = {
    core: { GameConstants: { PLAYER_PERSISTENCE: persistence, BEFORE_CHARACTER_LOAD: [] }, World: { getPlayers: () => [] } },
    registerCommand() {}, onPlayerLogin() {}, onPlayerLogout() {}, onCustomEvent() {}, sendMultiChatboxPrompt() {},
  };
  plugin.register(fakeApi);
  delete process.env.SAVE_SYNC_DIR;
  return { plugin, saves, persistence, dir };
}

const character = (level, tokens) => ({
  displayName: "Ruben",
  skills: { maxLevel: Array(24).fill(level), experience: Array(24).fill(level * 100) },
  attributes: { "login:tokens": tokens, "talents:points": level },
});

test("a character follows the player between two devices, and both-changed asks instead of overwriting", async () => {
  const { server, files } = fakeGitHub();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const api = `http://127.0.0.1:${server.address().port}`;
  try {
    const deck = device(api, "deck");
    const phone = device(api, "phone");

    deck.saves.set("ruben", JSON.stringify(character(10, "deck-token")));
    assert.equal(await deck.plugin._test.syncOne("ruben"), "uploaded", "first upload");
    const uploaded = JSON.parse(Buffer.from(files.get("saves/ruben.json").content, "base64").toString());
    assert.equal(uploaded.totalLevel, 240);
    assert.ok(!JSON.stringify(uploaded).includes("secret-key"), "the access key is never uploaded");

    assert.equal(await phone.plugin._test.syncOne("ruben"), "downloaded", "the phone gets the Deck's character");
    const onPhone = JSON.parse(phone.saves.get("ruben"));
    assert.equal(onPhone.skills.maxLevel[0], 10);
    assert.equal(onPhone.attributes["login:tokens"], undefined, "the Deck's remembered logins stay on the Deck");

    phone.saves.set("ruben", JSON.stringify({ ...character(20), attributes: { ...character(20).attributes, "login:tokens": "phone-token" } }));
    assert.equal(await phone.plugin._test.syncOne("ruben"), "uploaded", "phone progress goes up");
    assert.equal(await deck.plugin._test.syncOne("ruben"), "downloaded", "and comes down on the Deck");
    const onDeck = JSON.parse(deck.saves.get("ruben"));
    assert.equal(onDeck.skills.maxLevel[0], 20);
    assert.equal(onDeck.attributes["login:tokens"], "deck-token", "the Deck keeps its own remembered logins");

    assert.equal(await deck.plugin._test.syncOne("ruben"), "none", "nothing to do when both match");

    // Played on both without syncing in between.
    deck.saves.set("ruben", JSON.stringify(character(25, "deck-token")));
    phone.saves.set("ruben", JSON.stringify(character(30, "phone-token")));
    assert.equal(await phone.plugin._test.syncOne("ruben"), "uploaded");
    assert.equal(await deck.plugin._test.syncOne("ruben"), "conflict", "the Deck is asked, not overwritten");
    assert.equal(JSON.parse(deck.saves.get("ruben")).skills.maxLevel[0], 25, "the Deck's save is untouched");
    assert.ok(deck.plugin._test.conflicts.has("ruben"));

    // The phone, logged in, while a newer save arrives from elsewhere: never overwritten underneath.
    const other = device(api, "other");
    other.saves.set("ruben", JSON.stringify(character(40)));
    assert.equal(await other.plugin._test.syncOne("ruben"), "conflict", "a third copy that never synced is asked too");
    assert.equal(await phone.plugin._test.syncOne("ruben", { online: true }), "none", "phone already has the latest");
  } finally {
    server.close();
  }
});

test("a wrong access key is reported, not thrown", async () => {
  const { server } = fakeGitHub();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const api = `http://127.0.0.1:${server.address().port}`;
  try {
    const deck = device(api, "badkey");
    fs.writeFileSync(path.join(deck.dir, "sync.json"), JSON.stringify({ repo: "me/saves", token: "wrong", api }));
    deck.saves.set("ruben", JSON.stringify(character(5)));
    assert.equal(await deck.plugin._test.syncOne("ruben"), "error");
  } finally {
    server.close();
  }
});

test("a save from a newer version is flagged; the same or an older one isn't", () => {
  const { plugin } = device("http://127.0.0.1:9", "version");
  const { setBuild, isFromNewerVersion } = plugin._test;
  setBuild({ commit: "aaa", time: 1000 });
  assert.equal(isFromNewerVersion({ commit: "bbb", time: 2000 }), true, "newer");
  assert.equal(isFromNewerVersion({ commit: "aaa", time: 1000 }), false, "the same version");
  assert.equal(isFromNewerVersion({ commit: "ccc", time: 500 }), false, "older");
  assert.equal(isFromNewerVersion(undefined), false, "an unstamped save (before stamps)");
  setBuild(null);
  assert.equal(isFromNewerVersion({ commit: "bbb", time: 2000 }), false, "this version unknown: no guess");
});

test("this checkout's version is read from git when there is no build-info.json", () => {
  const { plugin } = device("http://127.0.0.1:9", "gitversion");
  const info = plugin._test.buildInfo();
  assert.ok(info === null || (/^[0-9a-f]{40}$/.test(info.commit) && info.time > 1.6e12), JSON.stringify(info));
});
