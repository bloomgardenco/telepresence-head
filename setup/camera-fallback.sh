#!/usr/bin/env bash
# FALLBACK for risk #1: Chromium can't see the CSI camera via getUserMedia.
#
# Creates a virtual V4L2 webcam (/dev/video10) and feeds it from the real
# camera via rpicam-vid. Chromium then treats it as an ordinary USB webcam.
# Only needed if the getUserMedia test page shows no camera — recent
# Raspberry Pi OS Chromium builds usually see libcamera devices directly.
#
# Run:            ./setup/camera-fallback.sh          (starts the feed)
# Make permanent: ./setup/camera-fallback.sh install  (systemd unit + module at boot)
set -euo pipefail

WIDTH=1280 HEIGHT=720 FPS=30 DEV=/dev/video10

start_feed() {
  sudo modprobe v4l2loopback video_nr=10 card_label="PiCam" exclusive_caps=1
  echo "Feeding $DEV at ${WIDTH}x${HEIGHT}@${FPS} — leave this running (Ctrl-C stops it)."
  rpicam-vid -t 0 --width $WIDTH --height $HEIGHT --framerate $FPS \
    --codec yuv420 --nopreview -o - |
  ffmpeg -loglevel error -f rawvideo -pix_fmt yuv420p -s ${WIDTH}x${HEIGHT} -r $FPS -i - \
    -f v4l2 -pix_fmt yuv420p "$DEV"
}

install_unit() {
  sudo apt-get install -y v4l2loopback-dkms ffmpeg
  echo v4l2loopback | sudo tee /etc/modules-load.d/v4l2loopback.conf >/dev/null
  echo "options v4l2loopback video_nr=10 card_label=PiCam exclusive_caps=1" |
    sudo tee /etc/modprobe.d/v4l2loopback.conf >/dev/null
  SCRIPT="$(cd "$(dirname "$0")" && pwd)/camera-fallback.sh"
  sudo tee /etc/systemd/system/telepresence-camera.service >/dev/null <<EOF
[Unit]
Description=Virtual webcam feed from CSI camera
After=multi-user.target

[Service]
ExecStart=$SCRIPT
Restart=always
RestartSec=3
User=$(whoami)

[Install]
WantedBy=multi-user.target
EOF
  sudo systemctl daemon-reload
  sudo systemctl enable --now telepresence-camera.service
  echo "Installed. Chromium should now list a camera named 'PiCam'."
}

if [ "${1:-}" = "install" ]; then
  install_unit
else
  sudo apt-get install -y v4l2loopback-dkms ffmpeg
  start_feed
fi
