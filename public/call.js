// Telepresence call page. One file, two roles:
//   ?role=robot   — the Pi. Auto-joins on load (Chromium kiosk grants media
//                   via --use-fake-ui-for-media-stream and allows autoplay).
//   ?role=remote  — the iPhone (default). Shows a Join button first because
//                   iOS Safari requires a user gesture before autoplaying audio.
//
// Signaling: WebSocket to the same origin. The remote peer always creates
// the offer once the server says both sides are present ('ready').
//
// Control plane: a DataChannel named "control" carries versioned JSON
// commands, e.g. {"v":1,"cmd":"pan","deg":-10}. Phase 1 just logs them —
// phase 2's body server subscribes to the same messages.

const params = new URLSearchParams(location.search);
const ROLE = params.get('role') === 'robot' ? 'robot' : 'remote';
const ROOM = params.get('room') || 'family';

const remoteVideo = document.getElementById('remote');
const localVideo = document.getElementById('local');
const overlay = document.getElementById('overlay');
const statusEl = document.getElementById('status');
const joinBtn = document.getElementById('joinBtn');
const hud = document.getElementById('hud');

const MEDIA_CONSTRAINTS = {
  video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
  // The USB speakerphone has hardware echo cancellation. If the far end
  // hears artifacts from doubled-up AEC, set echoCancellation: false on
  // the ROBOT side only.
  audio: { echoCancellation: true, noiseSuppression: true },
};

const MAX_VIDEO_BITRATE = 1_500_000; // keep Pi 5 software encode + uplink happy

let ws = null;
let pc = null;
let localStream = null;
let control = null;

function setStatus(msg) {
  statusEl.textContent = msg;
  overlay.classList.remove('hidden');
}
function clearStatus() {
  overlay.classList.add('hidden');
}

// ---------- signaling ----------

function connectSignaling() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws?room=${ROOM}&role=${ROLE}`);

  ws.onopen = () => setStatus(ROLE === 'robot' ? 'Waiting for a call…' : 'Waiting for the robot…');

  ws.onmessage = async (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'ready') {
      await startPeer();
    } else if (msg.type === 'peer-left') {
      setStatus('Other side left.');
      teardownPeer();
    } else if (msg.type === 'signal') {
      await handleSignal(msg.data);
    }
  };

  ws.onclose = () => {
    setStatus('Signaling lost. Reconnecting…');
    teardownPeer();
    scheduleRecovery();
  };
}

function sendSignal(data) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'signal', data }));
  }
}

// ---------- WebRTC ----------

async function startPeer() {
  teardownPeer();
  pc = new RTCPeerConnection({
    // Inside the tailnet, host candidates connect directly; STUN is a
    // harmless fallback and costs nothing when unused.
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
  });

  for (const track of localStream.getTracks()) pc.addTrack(track, localStream);

  pc.ontrack = (ev) => {
    remoteVideo.srcObject = ev.streams[0];
    clearStatus();
  };

  pc.onicecandidate = (ev) => {
    if (ev.candidate) sendSignal({ candidate: ev.candidate });
  };

  pc.onconnectionstatechange = () => {
    hud.textContent = `${ROLE} · ${pc.connectionState}`;
    if (pc.connectionState === 'connected') capVideoBitrate();
    if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
      setStatus('Connection lost.');
      scheduleRecovery();
    }
  };

  if (ROLE === 'remote') {
    control = pc.createDataChannel('control');
    wireControl(control);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    sendSignal({ sdp: pc.localDescription });
  } else {
    pc.ondatachannel = (ev) => { control = ev.channel; wireControl(control); };
  }
}

async function handleSignal(data) {
  if (!pc) return;
  if (data.sdp) {
    await pc.setRemoteDescription(data.sdp);
    if (data.sdp.type === 'offer') {
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      sendSignal({ sdp: pc.localDescription });
    }
  } else if (data.candidate) {
    try { await pc.addIceCandidate(data.candidate); } catch (e) { console.warn('ICE add failed', e); }
  }
}

async function capVideoBitrate() {
  const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
  if (!sender) return;
  const p = sender.getParameters();
  p.encodings = p.encodings && p.encodings.length ? p.encodings : [{}];
  p.encodings[0].maxBitrate = MAX_VIDEO_BITRATE;
  try { await sender.setParameters(p); } catch (e) { console.warn('bitrate cap failed', e); }
}

function teardownPeer() {
  if (pc) { pc.close(); pc = null; }
  control = null;
  remoteVideo.srcObject = null;
}

// ---------- control channel ----------

function wireControl(ch) {
  ch.onopen = () => console.log('[control] open');
  ch.onmessage = (ev) => {
    const cmd = JSON.parse(ev.data);
    console.log('[control] received', cmd);
    // Phase 2: the robot forwards commands to the local body server here.
    if (ROLE === 'robot' && cmd.cmd === 'ping') {
      ch.send(JSON.stringify({ v: 1, cmd: 'pong', t: cmd.t }));
    }
  };
}

// Exposed for the phase-2 UI (and for poking from the console today):
//   sendCommand({ cmd: 'pan', deg: -10 })
window.sendCommand = (cmd) => {
  if (control && control.readyState === 'open') {
    control.send(JSON.stringify({ v: 1, ...cmd }));
  } else {
    console.warn('[control] channel not open');
  }
};

// ---------- recovery ----------

let recoveryTimer = null;
function scheduleRecovery() {
  if (recoveryTimer) return;
  if (ROLE === 'robot') {
    // Kiosk mode: reload the whole page — simplest path back to a known state.
    recoveryTimer = setTimeout(() => location.reload(), 5000);
  } else {
    // iPhone: surface a tappable retry (a reload needs a fresh gesture anyway).
    joinBtn.textContent = 'Reconnect';
    joinBtn.classList.remove('hidden');
  }
}

// ---------- entry ----------

async function join() {
  joinBtn.classList.add('hidden');
  setStatus('Starting camera…');
  try {
    localStream = await navigator.mediaDevices.getUserMedia(MEDIA_CONSTRAINTS);
  } catch (e) {
    setStatus(`Camera/mic failed: ${e.name}. ${ROLE === 'robot'
      ? 'On the Pi, check that Chromium sees the camera (see setup/camera-fallback.sh).'
      : 'Check Safari permissions for this site.'}`);
    return;
  }
  localVideo.srcObject = localStream;
  if (recoveryTimer) { clearTimeout(recoveryTimer); recoveryTimer = null; }
  connectSignaling();
}

if (ROLE === 'robot') {
  join();
} else {
  setStatus('Ready when you are.');
  joinBtn.classList.remove('hidden');
  joinBtn.addEventListener('click', join);
}
