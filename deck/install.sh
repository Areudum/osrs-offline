#!/usr/bin/env bash
# OSRS Offline - Steam Deck installer / migrator. Safe to run again at any time.
#   curl -fsSL https://raw.githubusercontent.com/Areudum/osrs-offline/main/deck/install.sh | bash
# Installs into ~/osrs-offline (no sudo). An existing install is switched to this
# repository; your character saves (git-ignored) are never deleted.
set -euo pipefail

BASE="$HOME/osrs-offline"
GAME="$BASE/tsps"
NODE_VER="v22.16.0"
REPO="https://github.com/Areudum/osrs-offline.git"
YARN=(npm exec --yes --package @yarnpkg/cli-dist@4.12.0 -- yarn)

say()  { printf '\n\033[1;33m==> %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31mSomething went wrong: %s\033[0m\nSend a photo of this screen to Claude.\n' "$*"; read -rp "Press Enter to close..." _ </dev/tty || true; exit 1; }
trap 'fail "step failed (line $LINENO)"' ERR
command -v git >/dev/null || fail "git is missing on this system"

mkdir -p "$BASE"
say "1/6  Node.js (portable)"
if [ ! -x "$BASE/node/bin/node" ]; then
  curl -fL --progress-bar "https://nodejs.org/dist/$NODE_VER/node-$NODE_VER-linux-x64.tar.xz" -o "$BASE/node.tar.xz"
  mkdir -p "$BASE/node" && tar -xJf "$BASE/node.tar.xz" -C "$BASE/node" --strip-components=1 && rm "$BASE/node.tar.xz"
fi
export PATH="$BASE/node/bin:$PATH"

say "2/6  Getting the game from your GitHub ($REPO)"
if [ -d "$GAME" ]; then
  # Backup of saves, just in case (they are git-ignored, so git never touches them).
  if [ -d "$GAME/server/data/saves" ]; then
    mkdir -p "$BASE/save-backups"
    tar -czf "$BASE/save-backups/saves-$(date +%Y%m%d-%H%M%S).tgz" -C "$GAME/server/data" saves
  fi
  cd "$GAME"
  [ -d .git ] || git init -q
  git remote remove origin 2>/dev/null || true
  git remote add origin "$REPO"
  git fetch --depth 50 origin main
  # Files the old installer dropped in by hand now come from the repository.
  rm -f server/plugins/world/EdgevilleHub.plugin.js server/plugins/world/data/edgeville-hub.json \
        server/data/definitions/world.local.json
  git checkout -q -B main origin/main
  git reset -q --hard origin/main
else
  git clone --depth 50 "$REPO" "$GAME"
  cd "$GAME"
fi

say "3/6  Game libraries"
npm run setup

say "4/6  OSRS game cache (one time)"
"${YARN[@]}" --cwd server ensure-cache

say "5/6  Fast-start build (5-15 minutes)"
if "${YARN[@]}" --cwd server build && PUBLIC_URL=/ "${YARN[@]}" --cwd client build; then
  rm -f "$BASE/.use-dev-mode" "$BASE/.needs-build"
else
  echo "(fast build failed - the slower-starting mode will be used, which still works)"
  touch "$BASE/.use-dev-mode"
fi

say "6/6  Browser and Steam shortcut"
if ! flatpak info org.chromium.Chromium >/dev/null 2>&1; then
  flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
  flatpak install --user -y flathub org.chromium.Chromium
fi
chmod +x "$GAME/deck/play.sh"
rm -f "$BASE/play.sh"   # the launcher now lives in the repository and updates itself
mkdir -p "$HOME/.local/share/applications"
cat > "$HOME/.local/share/applications/osrs-offline.desktop" <<DESK
[Desktop Entry]
Type=Application
Name=OSRS Offline
Comment=Offline single-player OSRS (updates itself from GitHub)
Exec=$GAME/deck/play.sh
Icon=applications-games
Terminal=false
Categories=Game;
DESK
cp "$HOME/.local/share/applications/osrs-offline.desktop" "$HOME/Desktop/OSRS Offline.desktop" 2>/dev/null && chmod +x "$HOME/Desktop/OSRS Offline.desktop" || true
# keep a tiny stub where Steam's old shortcut pointed, so an existing Steam entry keeps working
printf '#!/usr/bin/env bash\nexec "%s" "$@"\n' "$GAME/deck/play.sh" > "$BASE/play.sh" && chmod +x "$BASE/play.sh"

trap - ERR
printf '\n\033[1;32mAll done!\033[0m\n'
cat <<'NEXT'
If "OSRS Offline" is already in your Steam library: nothing else to do.
Otherwise: Steam > Games > Add a Non-Steam Game > tick "OSRS Offline" > Add Selected Programs.
From now on, updates download automatically when you start the game (if you're online).
NEXT
read -rp "Press Enter to close..." _ </dev/tty || true
