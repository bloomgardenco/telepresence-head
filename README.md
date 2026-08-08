# telepresence-head

Phase 1 of a Raspberry Pi telepresence robot: a **stationary telepresence
head** — two-way video call between an iPhone (remote) and a Pi 5 with a 7"
display, Camera Module 3, and a USB speakerphone (robot side).

**Architecture:** plain peer-to-peer WebRTC between two browser clients —
Chromium in kiosk mode on the Pi, Safari (PWA) on the iPhone — with a ~90-line
Node WebSocket signaling server on the Pi. Both devices sit on a private
[Tailscale](https://tailscale.com) tailnet, which solves NAT traversal, gives
the Pi a stable name, and provides real HTTPS via `tailscale serve`. No SFU,
no TURN, no cloud, no accounts, no recurring cost.

```
iPhone (Safari PWA)  ── Tailscale/WireGuard ──  Pi 5 (Chromium kiosk)
        │                                              │
        └───────── ws signaling + static page ─────────┘
                   (Node, on the Pi, port 3000)

  media: direct P2P WebRTC (SRTP)     control: WebRTC DataChannel (JSON)
```

Robot commands (pan/tilt in phase 2, tracking in phase 3) ride the WebRTC
**DataChannel** as versioned JSON (`{"v":1,"cmd":"pan","deg":-10}`) — the
control plane exists from day one, so later phases add handlers, not
architecture.

## Layout

| Path | What |
|---|---|
| `server/` | Node signaling + static file server (dep: `ws`) |
| `public/` | The single call page, both roles (`?role=robot` / `?role=remote`), plus the PWA manifest and icons |
| `setup/setup.sh` | One-shot idempotent install on the Pi |
| `setup/smoke-test.sh` | Hardware check — run first on build day |
| `setup/camera-fallback.sh` | v4l2loopback virtual webcam, if Chromium can't see the CSI camera |
| `setup/systemd/`, `setup/kiosk.desktop` | Boot-to-call plumbing |
| `docs/RUNBOOK.md` | **The build-day script. Start here.** |
| `docs/build-day.html` | The same day as a checkable worksheet — open it in a browser and work down it |

## Quick start

1. Flash Raspberry Pi OS **Bookworm 64-bit with desktop** (hostname, SSH key, Wi-Fi set in Raspberry Pi Imager).
2. Put the Pi, your iPhone, and your laptop on one Tailscale tailnet; enable MagicDNS + HTTPS certificates in the admin console.
3. On the Pi: clone this repo, `./setup/smoke-test.sh`, then `./setup/setup.sh`, then reboot.
4. iPhone Safari → `https://robot.<tailnet>.ts.net` → **Join call** → Add to Home Screen.

Full detail, failure branches, and time-boxes: [`docs/RUNBOOK.md`](docs/RUNBOOK.md).

## Design notes

- **Pi 5 has no hardware video encoder** — capture is capped at 720p30 and
  ~1.5 Mbps to keep software encode cool. Fit the Active Cooler and use the
  5V/5A PSU.
- The Pi loads the page from `http://localhost:3000` (a secure context, so
  `getUserMedia` works); the iPhone needs real HTTPS, which `tailscale serve`
  provides with a Let's Encrypt cert on the tailnet name.
- The remote peer always creates the offer; the robot answers. Signaling
  messages are applied through a serial queue, and ICE candidates that arrive
  ahead of their description are buffered rather than dropped. The kiosk
  recovers by reloading itself; the iPhone shows a Reconnect button (iOS
  needs a fresh gesture for audio anyway).
- `public/icon.svg` is the icon source; the PNGs beside it are renders of it
  at 180/192/512 px. iOS needs the PNG `apple-touch-icon` — it will not use
  an SVG, and with no icon at all it puts a screenshot on the home screen.
- Later phases (servos, face/voice tracking, navigation) live in a Python
  "body server" on the Pi that consumes DataChannel commands — see the
  architecture discussion in the project notes.
