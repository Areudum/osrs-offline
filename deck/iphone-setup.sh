#!/usr/bin/env bash
# One-time iPhone setup from the Steam Deck: installs SideStore on the iPhone with iloader, so the
# iPhone app (ios/README.md) can be installed. In Desktop Mode, Konsole:
#   curl -fsSL https://raw.githubusercontent.com/Areudum/osrs-offline/main/deck/iphone-setup.sh | bash
#
# 1. usbmuxd (the service that lets Linux talk to an iPhone over USB). If SteamOS does not have it,
#    it is installed with pacman: that briefly unlocks SteamOS's read-only system and needs your
#    Deck password (set one with `passwd` first if you never did; this script does not set it). A SteamOS update removes it
#    again; that is fine, it is only needed for this setup.
# 2. iloader (github.com/nab138/iloader, the official SideStore installer) as an AppImage in
#    ~/Applications, then opens it.
set -euo pipefail

say()  { printf '\n\033[1;33m==> %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31mSomething went wrong: %s\033[0m\nSend a photo of this screen to Claude.\n' "$*"; read -rp "Press Enter to close..." _ </dev/tty || true; exit 1; }
trap 'fail "step failed (line $LINENO)"' ERR

say "1/3  iPhone connection service (usbmuxd)"
if command -v usbmuxd >/dev/null 2>&1 || [ -x /usr/bin/usbmuxd ] || [ -x /usr/sbin/usbmuxd ]; then
  echo "Already installed."
else
  echo "Not installed: installing it. Type your Deck password when asked (nothing shows while typing)."
  # Only ask sudo: setting a password here broke when one already existed ("failed preliminary check").
  if ! sudo -v </dev/tty; then
    fail "sudo needs your Deck password. If you never set one, run the command  passwd  first (it asks for a new password twice), then run this setup again"
  fi
  sudo steamos-readonly disable </dev/tty
  sudo pacman-key --init </dev/tty
  sudo pacman-key --populate archlinux holo </dev/tty
  sudo pacman -Sy --noconfirm --needed usbmuxd libimobiledevice </dev/tty || { sudo steamos-readonly enable; fail "pacman could not install usbmuxd"; }
  sudo steamos-readonly enable </dev/tty
fi
# usbmuxd starts by itself when an iPhone is plugged in; only nudge it if sudo needs no password.
sudo -n systemctl start usbmuxd 2>/dev/null || true

say "2/3  iloader (SideStore installer)"
mkdir -p "$HOME/Applications"
APP="$HOME/Applications/iloader.AppImage"
URL=$(curl -fsSL https://api.github.com/repos/nab138/iloader/releases/latest \
  | grep -o '"browser_download_url": *"[^"]*\.AppImage"' | grep -iv "aarch64\|arm64" | head -1 | sed 's/.*"\(http[^"]*\)"/\1/')
[ -n "$URL" ] || fail "could not find iloader's Linux download on GitHub"
echo "Downloading $URL"
curl -fL --progress-bar "$URL" -o "$APP"
chmod +x "$APP"

say "3/3  Opening iloader"
cat <<'EOF'
In iloader:
  1. Plug the iPhone into the Deck with a USB-C cable, unlock it, tap "Trust" and enter its passcode.
  2. Sign in with your Apple ID (it goes to Apple only).
  3. Choose "Install SideStore".
On the iPhone afterwards:
  4. Settings > General > VPN & Device Management: trust your Apple ID.
  5. Settings > Privacy & Security > Developer Mode: on (the iPhone restarts).
  6. Open SideStore, Sources > +, add:
     https://github.com/Areudum/osrs-offline/releases/download/ios-source/apps.json
     then install OSRS Offline.
EOF
# iloader's window is a WebKitGTK view. On the Deck it drew an empty grey box ("Could not create
# EGL display: EGL_BAD_PARAMETER"): the AppImage's bundled libraries need the system's Wayland
# client library loaded first, and WebKit's dmabuf renderer off. Tested on a Steam Deck.
export WEBKIT_DISABLE_DMABUF_RENDERER=1
[ -f /usr/lib/libwayland-client.so ] && export LD_PRELOAD=/usr/lib/libwayland-client.so
"$APP" >/dev/null 2>&1 || "$APP" --appimage-extract-and-run >/dev/null 2>&1 || fail "iloader did not start"
