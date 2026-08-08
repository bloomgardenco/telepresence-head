#!/usr/bin/env bash
# Hardware smoke test — run FIRST on Saturday, before any software work.
# Proves camera + display + cable + speakerphone + power in ~2 minutes.
set -uo pipefail

pass=0; fail=0
ok()   { echo "  ✅ $1"; pass=$((pass+1)); }
bad()  { echo "  ❌ $1"; fail=$((fail+1)); }

echo "== Camera (CSI ribbon + Camera Module 3) =="
if rpicam-hello --list-cameras 2>/dev/null | grep -qi imx708; then
  ok "Camera Module 3 (imx708) detected"
  echo "  → 5s live preview on the HDMI display:"
  rpicam-hello -t 5000 >/dev/null 2>&1 && ok "preview rendered" || bad "preview failed (check display / KMS)"
else
  bad "imx708 NOT detected — reseat the ribbon (22-pin end in the Pi, contacts toward the board's contact side) and check both connector latches"
fi

echo "== USB speakerphone =="
if arecord -l 2>/dev/null | grep -qi usb; then
  ok "USB capture device present"
  echo "  → recording 3s… say something"
  arecord -D plughw:$(arecord -l | grep -i usb | head -1 | sed 's/card \([0-9]*\).*/\1/'),0 -f S16_LE -r 16000 -d 3 /tmp/smoke.wav >/dev/null 2>&1 \
    && ok "recorded" || bad "record failed"
  echo "  → playing it back through the speakerphone…"
  aplay -D plughw:$(aplay -l | grep -i usb | head -1 | sed 's/card \([0-9]*\).*/\1/'),0 /tmp/smoke.wav >/dev/null 2>&1 \
    && ok "playback done — did you hear yourself?" || bad "playback failed"
else
  bad "no USB audio device — check the speakerphone cable / try another port"
fi

echo "== Power & thermals =="
temp=$(vcgencmd measure_temp 2>/dev/null | grep -o '[0-9.]*')
[ -n "$temp" ] && ok "SoC temp: ${temp}°C" || bad "vcgencmd unavailable"
throttled=$(vcgencmd get_throttled 2>/dev/null | cut -d= -f2)
if [ "$throttled" = "0x0" ]; then
  ok "no undervoltage/throttling flags"
else
  bad "throttled=$throttled — undervoltage or thermal event. Use the 5V/5A PSU and the Active Cooler."
fi

echo "== Chromium sees the camera? (the #1 risk) =="
echo "  Manual step: open Chromium on the Pi → https://webrtc.github.io/samples/src/content/getusermedia/gum/"
echo "  If no camera appears there, run:  ./setup/camera-fallback.sh"

echo
echo "== Result: $pass passed, $fail failed =="
[ $fail -eq 0 ]
