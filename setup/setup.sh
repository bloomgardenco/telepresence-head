#!/usr/bin/env bash
# One-shot setup for the telepresence head. Run ON THE PI, as the default
# user (not root), from the repo root:
#
#   ./setup/setup.sh
#
# Safe to re-run; every step is idempotent.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
USER_NAME="$(whoami)"

echo "== 1/6 Node.js =="
# Bookworm's own nodejs package is 18.x, which is past end of life. Take it
# from NodeSource instead, whose package bundles npm — installing Debian's
# separate npm alongside it conflicts.
sudo apt-get update
node_major="$(node -v 2>/dev/null | sed -n 's/^v\([0-9]*\).*/\1/p' || true)"
if [ -z "$node_major" ] || [ "$node_major" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
echo "  node $(node -v), npm $(npm -v)"

echo "== 2/6 Tailscale =="
if ! command -v tailscale >/dev/null; then
  curl -fsSL https://tailscale.com/install.sh | sh
fi
if ! tailscale status >/dev/null 2>&1; then
  echo ">>> Tailscale needs a one-time login. Follow the URL it prints:"
  sudo tailscale up
fi

echo "== 3/6 npm dependencies =="
(cd "$REPO_DIR/server" && npm install --omit=dev)

echo "== 4/6 signaling service (systemd) =="
sed "s|__REPO__|$REPO_DIR|g; s|__USER__|$USER_NAME|g" \
  "$REPO_DIR/setup/systemd/telepresence-signal.service" |
  sudo tee /etc/systemd/system/telepresence-signal.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now telepresence-signal.service

echo "== 5/6 Chromium kiosk autostart =="
# XDG autostart works on both the X11 and Wayland (labwc/wayfire) desktops,
# unlike a systemd unit which would need the compositor's environment.
mkdir -p "$HOME/.config/autostart"
cp "$REPO_DIR/setup/kiosk.desktop" "$HOME/.config/autostart/telepresence-kiosk.desktop"

echo "== 6/6 screen blanking off + HTTPS via tailscale serve =="
sudo raspi-config nonint do_blanking 1 || echo "(raspi-config blanking step skipped — set manually if the screen sleeps)"
sudo tailscale serve --bg 3000

echo
echo "Done. Verify:"
echo "  systemctl status telepresence-signal   (should be active)"
echo "  tailscale serve status                 (should show :443 -> 3000)"
echo
echo "iPhone URL:  https://$(tailscale status --json 2>/dev/null | grep -o '\"DNSName\":\"[^\"]*' | head -1 | cut -d'\"' -f4 | sed 's/\.$//')"
echo "Reboot now to test the kiosk comes up on its own:  sudo reboot"
