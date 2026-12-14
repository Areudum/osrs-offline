#!/usr/bin/env node
/**
 * Writes the SideStore source for the Idle World app (apps.json in the "idle-source" release), so
 * SideStore can install it and offer each new build as an update. Its own source, apart from the
 * OSRS Offline one (ios/scripts/write-source.mjs), which its workflow rewrites on each build.
 *
 *   node write-source.mjs <out.json> <previous.json|-> <version> <build> <ipa path> <download url> <commit>
 */
import fs from "node:fs";

const [out, previous, version, build, ipa, downloadURL, commit] = process.argv.slice(2);
if (!commit) {
  console.error("usage: write-source.mjs <out.json> <previous.json|-> <version> <build> <ipa> <download url> <commit>");
  process.exit(1);
}
const REPO = "https://github.com/Areudum/osrs-offline";
let old = [];
try {
  if (previous !== "-") old = JSON.parse(fs.readFileSync(previous, "utf8")).apps?.[0]?.versions ?? [];
} catch {}

// Keep only builds whose download still exists: the workflow deletes old releases, and a source
// entry pointing at a deleted .ipa can make SideStore drop the app from the source.
async function exists(url) {
  try {
    const res = await fetch(url, { method: "HEAD", redirect: "follow" });
    return res.status !== 404;
  } catch {
    return true;
  }
}
const kept = [];
for (const v of old) {
  if (v.version === version) continue;
  if (await exists(v.downloadURL)) kept.push(v);
  else console.log(`source: dropping ${v.version}, its download is gone`);
}
kept.sort((a, b) => Number(b.buildVersion) - Number(a.buildVersion));

const entry = {
  version,
  buildVersion: String(build),
  date: new Date().toISOString(),
  size: fs.statSync(ipa).size,
  downloadURL,
  localizedDescription: `Built from ${commit.slice(0, 7)}. Your save is kept when you update.`,
  minOSVersion: "16.4",
  commit,
};

const source = {
  name: "Idle World",
  identifier: "app.osrsoffline.idleworld.source",
  subtitle: "The Idle World, on your phone",
  website: REPO,
  apps: [
    {
      name: "Idle World",
      bundleIdentifier: "app.osrsoffline.idleworld",
      developerName: "osrs-offline",
      subtitle: "Idle, fully offline",
      localizedDescription:
        "The Idle World with everything inside the app: no internet needed, not even on the first launch. " +
        "A copy of the save is in the Files app (On My iPhone > Idle World).",
      iconURL: "https://raw.githubusercontent.com/Areudum/osrs-offline/claude/idle-world/ios-idle/App/Assets.xcassets/AppIcon.appiconset/icon-1024.png",
      tintColor: "#ff981f",
      category: "games",
      versions: [entry, ...kept].slice(0, 3),
      appPermissions: { entitlements: [], privacy: {} },
    },
  ],
  news: [],
};
fs.writeFileSync(out, JSON.stringify(source, null, 2) + "\n");
console.log(`source: ${source.apps[0].versions.map((v) => v.version).join(", ")}`);
