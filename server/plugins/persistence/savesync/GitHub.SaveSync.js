/**
 * The GitHub side of save sync: one file per character, saves/<name>.json, in a private repo,
 * read and written through the contents API. Every write is a commit, so the repo's history
 * keeps each older save as a backup.
 *
 * Node's http/https only: the iPhone app's Node has no fetch (no WebAssembly without a JIT).
 * `config` is { repo: "owner/name", token, branch?, api? } (api: another base URL, for tests).
 */
const http = require("http");
const https = require("https");

const TIMEOUT_MS = 15000;

function request(config, method, pathname, body) {
  const base = new URL(config.api || process.env.SAVE_SYNC_API || "https://api.github.com");
  const url = new URL(pathname.replace(/^\//, ""), base.href.endsWith("/") ? base.href : `${base.href}/`);
  const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
  const client = url.protocol === "http:" ? http : https;
  return new Promise((resolve, reject) => {
    const req = client.request(url, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "osrs-offline-save-sync",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(config.token ? { Authorization: `Bearer ${config.token}` } : {}),
        ...(payload ? { "Content-Type": "application/json", "Content-Length": payload.length } : {}),
      },
      timeout: TIMEOUT_MS,
    }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch {}
        resolve({ status: res.statusCode ?? 0, json });
      });
    });
    req.on("timeout", () => req.destroy(new Error("GitHub did not answer in time")));
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const filePath = (key) => `saves/${encodeURIComponent(key)}.json`;
const contentsPath = (config, key) => `/repos/${config.repo}/contents/${filePath(key)}`;
const branchQuery = (config) => (config.branch ? `?ref=${encodeURIComponent(config.branch)}` : "");

function explain(status, json) {
  if (status === 401) return "GitHub refused the access key (wrong or expired)";
  if (status === 403) return "the access key may not write to that repo";
  if (status === 404) return "repo not found (check the name, and that the key can see it)";
  return `GitHub answered ${status}${json?.message ? `: ${json.message}` : ""}`;
}

/** The character's file: { sha, doc } or null when there is none yet. */
async function read(config, key) {
  const { status, json } = await request(config, "GET", contentsPath(config, key) + branchQuery(config));
  if (status === 404) {
    // No file yet ("Not Found", or "This repository is empty." for a new repo with no commit) or
    // no repo: tell them apart by asking for the repo.
    const repo = await request(config, "GET", `/repos/${config.repo}`);
    if (repo.status === 200) return null;
    throw new Error(explain(repo.status, repo.json));
  }
  if (status !== 200) throw new Error(explain(status, json));
  const text = Buffer.from(String(json.content ?? ""), "base64").toString("utf8");
  return { sha: json.sha, doc: JSON.parse(text) };
}

/**
 * Writes the character's file. `sha` is the version this write replaces (null for a new file);
 * GitHub refuses it if the file changed since (another device synced): returns { conflict: true }.
 */
async function write(config, key, doc, sha, message) {
  const body = {
    message,
    content: Buffer.from(JSON.stringify(doc, null, 1)).toString("base64"),
    ...(sha ? { sha } : {}),
    ...(config.branch ? { branch: config.branch } : {}),
  };
  const { status, json } = await request(config, "PUT", contentsPath(config, key), body);
  if (status === 409 || (status === 422 && sha)) return { conflict: true };
  if (status !== 200 && status !== 201) throw new Error(explain(status, json));
  return { sha: json?.content?.sha };
}

module.exports = { read, write, request };
