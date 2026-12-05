#!/usr/bin/env bash
# Refresh (or update) the iPhone app from the Steam Deck: downloads the newest OSRSOffline.ipa and
# opens iloader with the settings the Deck needs. A free Apple ID's apps stop opening after 7 days;
# installing again with iloader's "Import IPA" signs it for another 7 (saves are kept).
#
# Run it once from Konsole to add "Refresh iPhone app" to the Desktop Mode menu and the desktop:
#   bash ~/osrs-offline/tsps/deck/iphone-refresh.sh
# (needs deck/iphone-setup.sh to have run once: usbmuxd and iloader).
set -uo pipefail

say()  { printf '\n\033[1;33m==> %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31m%s\033[0m\n' "$*"; read -rp "Press Enter to close..." _ </dev/tty || true; exit 1; }

SELF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
APP="$HOME/Applications/iloader.AppImage"
IPA="$HOME/Downloads/OSRSOffline.ipa"
SOURCE="https://github.com/Areudum/osrs-offline/releases/download/ios-source/apps.json"

# The menu entry (Desktop Mode menu and desktop icon), pointing at this script in the game's
# checkout, which updates itself with the game.
ENTRY="$HOME/.local/share/applications/osrs-offline-iphone.desktop"
if [ ! -f "$ENTRY" ] || ! grep -qF "$SELF" "$ENTRY"; then
  mkdir -p "$(dirname "$ENTRY")"
  cat > "$ENTRY" <<DESK
[Desktop Entry]
Type=Application
Name=Refresh iPhone app
Comment=Download the newest OSRS Offline iPhone app and open iloader to install it
Exec=konsole -e bash "$SELF"
Icon=phone
Terminal=false
Categories=Game;
DESK
  cp "$ENTRY" "$HOME/Desktop/Refresh iPhone app.desktop" 2>/dev/null && chmod +x "$HOME/Desktop/Refresh iPhone app.desktop" || true
  echo "Added \"Refresh iPhone app\" to the menu and the desktop."
fi

[ -x "$APP" ] || fail "iloader isn't installed yet: run the iPhone setup first (deck/README.md, iphone-setup.sh)."

say "1/2  Downloading the newest iPhone app"
INFO=$(curl -fsSL "$SOURCE" 2>/dev/null | python3 -c "import json,sys;v=json.load(sys.stdin)['apps'][0]['versions'][0];print(v['version'],v['downloadURL'])" 2>/dev/null)
VERSION="${INFO%% *}"
URL="${INFO#* }"
mkdir -p "$HOME/Downloads"
if [ -n "$INFO" ] && curl -fL --progress-bar "$URL" -o "$IPA.part"; then
  mv "$IPA.part" "$IPA"
  echo "Version $VERSION saved as $IPA"
elif [ -f "$IPA" ]; then
  rm -f "$IPA.part"
  echo "No internet (or GitHub didn't answer): using the copy already in Downloads."
else
  fail "Couldn't download the app, and there's no earlier copy in Downloads. Connect to the internet and try again."
fi

say "2/2  Opening iloader"
cat <<EOF
1. Plug in the iPhone, unlock it (tap "Trust" if it asks).
2. In iloader, sign in with the same Apple ID as last time.
3. Choose "Import IPA" and pick:  $IPA
4. Wait for "Operation completed", then open the app on the iPhone. Your save is kept.
EOF
# usbmuxd starts by itself when an iPhone is plugged in; only nudge it if sudo needs no password.
sudo -n systemctl start usbmuxd 2>/dev/null || true
# The Deck's fixes for iloader's empty grey window (see iphone-setup.sh).
export WEBKIT_DISABLE_DMABUF_RENDERER=1
[ -f /usr/lib/libwayland-client.so ] && export LD_PRELOAD=/usr/lib/libwayland-client.so
"$APP" >/dev/null 2>&1 || "$APP" --appimage-extract-and-run >/dev/null 2>&1 || fail "iloader did not start."
