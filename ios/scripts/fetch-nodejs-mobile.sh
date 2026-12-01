#!/usr/bin/env bash
# Downloads nodejs-mobile's iOS framework (Node 18.20.4) into ios/Frameworks/NodeMobile.xcframework.
set -euo pipefail
VERSION="${NODEJS_MOBILE_VERSION:-18.20.4}"
DIR="$(cd "$(dirname "$0")/.." && pwd)/Frameworks"
[ -d "$DIR/NodeMobile.xcframework" ] && { echo "NodeMobile.xcframework already there"; exit 0; }
mkdir -p "$DIR"
TMP="$(mktemp -d)"
curl -fsSL --retry 4 -o "$TMP/nodejs-mobile.zip" \
  "https://github.com/nodejs-mobile/nodejs-mobile/releases/download/v$VERSION/nodejs-mobile-v$VERSION-ios.zip"
unzip -q "$TMP/nodejs-mobile.zip" -d "$TMP/unzipped"
FOUND="$(find "$TMP/unzipped" -type d -name "NodeMobile.xcframework" | head -1)"
[ -n "$FOUND" ] || { echo "NodeMobile.xcframework not found in the download" >&2; find "$TMP/unzipped" -maxdepth 3 >&2; exit 1; }
mv "$FOUND" "$DIR/"
rm -rf "$TMP"
echo "NodeMobile.xcframework $VERSION -> $DIR"
