# Saturday Runbook — first boot → family video call

Work top to bottom. Each block has a **goal**, the **commands**, and an
**if it fails** branch. Don't debug past a time-box — take the branch.

> On build day, open [`build-day.html`](build-day.html) in a browser instead:
> the same procedure with tickable boxes that remember where you got to, and a
> copy button on every command. This file stays the source of truth — edit it
> first, then carry the change across.

---

## Friday night (at home, ~30 min)

- [ ] Flash microSD with **Raspberry Pi Imager** → Raspberry Pi OS **64-bit with desktop** (Bookworm).
      In the imager's ⚙️ settings: hostname `robot`, enable SSH with your public key, set Wi-Fi SSID/password, set locale.
- [ ] Install **Tailscale** on iPhone and MacBook; sign in to the same tailnet on both.
- [ ] In the Tailscale **admin console** (login.tailscale.com → DNS): enable **MagicDNS** and **HTTPS Certificates**.
- [ ] Confirm in hand: **5V/5A USB-C PSU**, **Active Cooler** (fitted), camera ribbon, speakerphone.

## 09:00 — Boot & access  *(goal: SSH + VS Code into the Pi)*

```bash
# from the MacBook
ssh beltomi@robot.local
sudo apt update && sudo apt full-upgrade -y
```
Connect VS Code → Remote-SSH → `robot.local`. Clone this repo onto the Pi.

**If `robot.local` doesn't resolve:** check your router's DHCP leases for the Pi's IP and SSH to it directly. If the Pi never joined Wi-Fi, re-flash with imager settings double-checked (fastest fix, 10 min).

## 09:30 — Tailscale on the Pi

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up          # follow the login URL
tailscale status           # iPhone + MacBook + robot all listed?
```
From the MacBook: `ssh beltomi@robot` over the tailnet now works from anywhere.

## 10:00 — Hardware smoke test  *(goal: prove every part before writing/running app code)*

```bash
./setup/smoke-test.sh
```
- Camera preview appears on the 7" display → camera, cable, display all good in one shot.
- You hear your 3s recording through the speakerphone → audio path good.
- `throttled=0x0` → power supply good.

Then the **#1 risk check** (needs the Pi's desktop — use the attached display or VNC):
open Chromium on the Pi → `https://webrtc.github.io/samples/src/content/getusermedia/gum/` → does video show?

**If Chromium shows no camera (time-box: 10 min of fiddling, then):**
```bash
./setup/camera-fallback.sh install    # virtual webcam via v4l2loopback — done, move on
```

## 11:00 — Install the app

```bash
./setup/setup.sh
```
This installs Node deps, the signaling service (systemd), the Chromium kiosk autostart, disables screen blanking, and runs `tailscale serve --bg 3000` (HTTPS with a real certificate, tailnet-only).

**Run it as `beltomi`, not with `sudo`.** The script reads the account from `whoami` and bakes it into the systemd unit and the kiosk autostart; under sudo that becomes `root` and the kiosk silently fails to launch at 13:30. It calls `sudo` itself where it needs to.

Verify: `systemctl status telepresence-signal` is active; `tailscale serve status` shows 443 → 3000.

## 11:30 — First call, Pi side manual  *(goal: two-way video before lunch)*

On the Pi's Chromium: `http://localhost:3000/?role=robot` — it should say "Waiting for a call…".
On the iPhone (Safari): `https://robot.<tailnet>.ts.net` → tap **Join call** → grant camera/mic.

You should see the lab on your phone and your face on the 7" display.

**Papercuts to expect here (budget an hour):**
- *No audio out on the Pi:* set the default output to the speakerphone —
  right-click the volume icon on the desktop, or `wpctl status` → `wpctl set-default <sink-id>`.
- *iPhone shows video but no sound:* you tapped nothing yet — audio needs the Join gesture; rejoin.
- *Stuck on "Waiting":* both peers must be in the same room — check the signaling service logs: `journalctl -u telepresence-signal -f`.
- *Connected but black video:* camera claimed by another process — close the getUserMedia test tab.

## 13:30 — Kiosk-ify  *(goal: zero-touch from power-on)*

```bash
sudo reboot
```
Acceptance test: with **no keyboard attached**, the Pi boots straight into fullscreen "Waiting for a call…". Call it from the iPhone. This is the moment it becomes a product.

**If the kiosk doesn't launch:** check `~/.config/autostart/telepresence-kiosk.desktop` exists; run its `Exec=` line manually in a terminal on the Pi to see the error.

## 15:00 — Tune

- 10-minute call while watching `vcgencmd measure_temp` (keep under ~80°C) and `htop`.
- Echo check: have the far end talk over you. If they hear artifacts, edit `public/call.js` → set `echoCancellation: false` in the robot's constraints (hardware AEC in the speakerphone takes over) and reload.
- If video stutters, drop `MAX_VIDEO_BITRATE` to 1_000_000.

## 16:30 — The real test

- iPhone on **LTE, Wi-Fi off** → call the robot. This proves the full remote path (Tailscale NAT traversal, not your lab LAN).
- Add to Home Screen in Safari (share → Add to Home Screen) → app icon, fullscreen.

## 17:00 — Call your family. Done.

---

## Quick reference

| Thing | Command |
|---|---|
| Signaling logs | `journalctl -u telepresence-signal -f` |
| Restart signaling | `sudo systemctl restart telepresence-signal` |
| Camera detect | `rpicam-hello --list-cameras` |
| Audio devices | `wpctl status` |
| Temp / power flags | `vcgencmd measure_temp` / `vcgencmd get_throttled` |
| Tailnet HTTPS status | `tailscale serve status` |
| Break-glass fallback | Kiosk-load a VDO.Ninja room URL on both ends (10 min, works today, replace later) |
