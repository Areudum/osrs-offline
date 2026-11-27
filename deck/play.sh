#!/usr/bin/env bash
# OSRS Offline launcher (Steam Deck). Steam runs this.
#  1. If online, pulls updates from GitHub (never touches your saves: they are git-ignored).
#  2. Rebuilds only if engine code changed (plugins/data load as they are).
#  3. Starts the server, opens the game full-screen, stops the server when you quit.
BASE="$HOME/osrs-offline"; GAME="$BASE/tsps"; LOG="$BASE/last-run.log"
# Run from a temporary copy so updating this very file mid-run is safe.
if [ -z "${OSRS_REEXEC:-}" ]; then
  cp "$0" /tmp/osrs-offline-play.sh && OSRS_REEXEC=1 exec bash /tmp/osrs-offline-play.sh "$@"
fi
# Only one launcher at a time: a second click (or double-click) just exits quietly,
# instead of stopping the running game's server.
exec 9>"$BASE/launcher.lock"
flock -n 9 || exit 0
export PATH="$BASE/node/bin:$PATH"
YARN=(npm exec --yes --package @yarnpkg/cli-dist@4.12.0 -- yarn)
cd "$GAME" || exit 1
: > "$LOG"

# ---------- 1. update ----------
if timeout 20 git fetch --quiet origin main >>"$LOG" 2>&1; then
  if [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
    CHANGED=$(git diff --name-only HEAD origin/main)
    echo "Updating: $(git log --oneline HEAD..origin/main | wc -l) change(s)" >>"$LOG"
    git reset --hard --quiet origin/main >>"$LOG" 2>&1
    # the launcher itself changed: run the new one (it finds nothing left to update)
    if grep -qx 'deck/play.sh' <<<"$CHANGED"; then exec bash "$GAME/deck/play.sh" "$@"; fi
    if grep -qE '(^|/)(package\.json|yarn\.lock)$' <<<"$CHANGED"; then
      npm run setup >>"$LOG" 2>&1
    fi
    if grep -qE '^(server/src/|client/)' <<<"$CHANGED"; then
      touch "$BASE/.needs-build"
    fi
  fi
else
  echo "Offline or GitHub unreachable: playing the version already installed." >>"$LOG"
fi

# ---------- 2. rebuild if needed ----------
# The upstream build is made for the website's /play/ path; offline it must be served from /.
if [ -f "$GAME/client/build/index.html" ] && grep -q '/play/static' "$GAME/client/build/index.html"; then
  touch "$BASE/.needs-build"
fi
if [ -f "$BASE/.needs-build" ] && [ ! -f "$BASE/.use-dev-mode" ]; then
  if "${YARN[@]}" --cwd server build >>"$LOG" 2>&1 && PUBLIC_URL=/ "${YARN[@]}" --cwd client build >>"$LOG" 2>&1; then
    rm -f "$BASE/.needs-build"
  else
    touch "$BASE/.use-dev-mode"; rm -f "$BASE/.needs-build"
  fi
fi

# ---------- 3. run ----------
start_server() {
  if [ "$1" = prod ]; then setsid "${YARN[@]}" start:prod >>"$LOG" 2>&1 &
  else setsid "${YARN[@]}" start >>"$LOG" 2>&1 & fi
  PID=$!; echo "$PID" > "$BASE/server.pid"
}
stop_server() { [ -n "${PID:-}" ] || return 0; kill -- -"$PID" 2>/dev/null; sleep 1; kill -9 -- -"$PID" 2>/dev/null; rm -f "$BASE/server.pid"; }
up() { curl -s -o /dev/null --max-time 2 "http://localhost:$1"; local rc=$?; [ "$rc" -ne 7 ] && [ "$rc" -ne 28 ]; }
# ready = the web client (3000) AND the game server (43594) both answer
wait_ready() { for _ in $(seq 1 "$1"); do up 3000 && up 43594 && return 0; kill -0 "$PID" 2>/dev/null || return 1; sleep 1; done; return 1; }

# a server left over from a crashed session would hold the ports: stop it first
if [ -f "$BASE/server.pid" ]; then
  OLD=$(cat "$BASE/server.pid"); kill -- -"$OLD" 2>/dev/null; sleep 2; kill -9 -- -"$OLD" 2>/dev/null; rm -f "$BASE/server.pid"
fi

MODE=prod; { [ -f "$BASE/.use-dev-mode" ] || [ ! -d "$GAME/client/build" ]; } && MODE=dev
start_server "$MODE"
trap stop_server EXIT
trap 'exit 0' INT TERM HUP
if ! wait_ready 300; then
  if [ "$MODE" = prod ]; then          # fast mode didn't work: use dev mode from now on
    stop_server; touch "$BASE/.use-dev-mode"; start_server dev; wait_ready 600 || exit 1
  else exit 1; fi
fi

# Desktop Mode (the KDE desktop): a normal window you can close with the mouse (X).
# Anything else is Gaming Mode: full screen with no browser bar, at the screen's own
# resolution (a window there is scaled up, which looked blurry). The Steam button still works.
URL="http://localhost:3000"
if [ "${KDE_FULL_SESSION:-}" = "true" ] || [[ "${XDG_CURRENT_DESKTOP:-}" == *KDE* ]]; then
  VIEW=(--new-window --start-maximized)
else
  VIEW=(--kiosk --start-fullscreen --force-device-scale-factor=1)
fi
if flatpak info org.chromium.Chromium >/dev/null 2>&1; then
  flatpak run org.chromium.Chromium "${VIEW[@]}" --no-first-run --password-store=basic --user-data-dir="$HOME/.var/app/org.chromium.Chromium/osrs-offline-profile" "$URL"
else
  flatpak run org.mozilla.firefox "$URL"
fi
