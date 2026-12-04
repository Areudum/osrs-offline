#!/usr/bin/env bash
# Packs the built game into the iPhone app's Node folder:
#   ios/build/nodejs-project/main.js            (ios/bootstrap/main.js)
#   ios/build/nodejs-project/game/server        dist, plugins, data (no saves), caches, node_modules
#   ios/build/nodejs-project/game/client        build/ and scripts/serve-build.mjs
# Run after the server build (server/dist), the client build (client/build, PUBLIC_URL=/) and
# `yarn --cwd server ensure-cache`. Leaves out what the phone cannot or need not load: dev tools,
# native add-ons (any Mach-O file in the app would also need signing) and saves.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="${1:-$ROOT/ios/build/nodejs-project}"
GAME="$OUT/game"

for need in server/dist/Server.js client/build/index.html server/caches/caches.json; do
  [ -e "$ROOT/$need" ] || { echo "missing $need: build the server and client, and fetch the cache first" >&2; exit 1; }
done

rm -rf "$OUT"
mkdir -p "$GAME/server" "$GAME/client/scripts"
cp "$ROOT/ios/bootstrap/main.js" "$OUT/main.js"
printf '{ "name": "osrs-offline-pocket", "private": true, "main": "main.js" }\n' > "$OUT/package.json"

S="$GAME/server"
cp "$ROOT/server/package.json" "$ROOT/server/target.txt" "$S/"
# The game version (save sync stamps uploads with it): the commit and its time, in ms.
git -C "$ROOT" log -1 --format='{ "commit": "%H", "time": %ct000 }' > "$S/build-info.json"
cp -R "$ROOT/server/dist" "$ROOT/server/plugins" "$ROOT/server/caches" "$S/"
mkdir -p "$S/scripts" && cp -R "$ROOT/server/scripts/model-extractor" "$S/scripts/" # the cache editor plugin loads it
mkdir -p "$S/data"
for entry in "$ROOT"/server/data/*; do
  [ "$(basename "$entry")" = "saves" ] || cp -R "$entry" "$S/data/"
done
cp -R "$ROOT/server/node_modules" "$S/"
# Dev-only packages (server/package.json devDependencies) and things the phone never loads.
for dev in typescript @types ts-node nodemon treemap node-datachannel node-gyp .cache .bin; do
  rm -rf "$S/node_modules/$dev"
done
find "$S" \( -name "*.node" -o -name "*.map" -o -name "*.d.ts" -o -name "*.tsbuildinfo" \) -type f -delete
# Any remaining executable binaries (Mach-O or ELF prebuilds) would break signing on the phone.
find "$S/node_modules" -type f -perm -u+x | while read -r file; do
  if head -c 4 "$file" | od -An -tx1 | grep -qiE "cf fa ed fe|ca fe ba be|7f 45 4c 46"; then rm -f "$file"; fi
done

C="$GAME/client"
cp -R "$ROOT/client/build" "$C/build"
rm -rf "$C/build/caches"
cp "$ROOT/client/scripts/serve-build.mjs" "$C/scripts/"

du -sh "$OUT" "$S/caches" "$S/data" "$S/node_modules" "$S/plugins" "$S/dist" "$C/build" | sed 's/^/  /'
