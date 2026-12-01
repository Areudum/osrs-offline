#!/usr/bin/env node
/**
 * Writes the SideStore/AltStore source (apps.json) listing the newest app builds, so SideStore
 * can install the app and offer each new build as an update.
 *
 *   node write-source.mjs <out.json> <previous.json|-> <version> <build> <ipa path> <download url> <commit>
 *
 * Keeps the last few versions from the previous source (SideStore shows the first as the latest).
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

const entry = {
  version,
  buildVersion: String(build),
  date: new Date().toISOString(),
  size: fs.statSync(ipa).size,
  downloadURL,
  localizedDescription: `Built from ${commit.slice(0, 7)}. Saves are kept when you update.`,
  minOSVersion: "16.0",
  commit,
};

const source = {
  name: "OSRS Offline",
  identifier: "app.osrsoffline.source",
  subtitle: "The offline game, on your phone",
  website: REPO,
  apps: [
    {
      name: "OSRS Offline",
      bundleIdentifier: "app.osrsoffline.pocket",
      developerName: "osrs-offline",
      subtitle: "Single-player, fully offline",
      localizedDescription:
        "The whole game runs inside the app: the server and the client, no internet needed. " +
        "Saves and logs are in the Files app (On My iPhone > OSRS Offline).",
      iconURL: "https://raw.githubusercontent.com/Areudum/osrs-offline/main/ios/App/Assets.xcassets/AppIcon.appiconset/icon-1024.png",
      tintColor: "#ff981f",
      category: "games",
      versions: [entry, ...old.filter((v) => v.version !== version)].slice(0, 3),
      appPermissions: { entitlements: [], privacy: {} },
    },
  ],
  news: [],
};
fs.writeFileSync(out, JSON.stringify(source, null, 2) + "\n");
console.log(`source: ${source.apps[0].versions.map((v) => v.version).join(", ")}`);
