// Telepresence signaling server.
// Serves the static call page and relays WebRTC signaling between exactly
// two peers per room over WebSocket. No media touches this process — once
// the peers exchange offers/answers/ICE, video flows peer-to-peer.
//
// TLS is terminated upstream by `tailscale serve`; this listens on plain
// HTTP bound to localhost + tailnet interfaces.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
};

const server = http.createServer((req, res) => {
  const urlPath = req.url.split('?')[0];
  let file = urlPath === '/' ? '/index.html' : urlPath;
  file = path.normalize(file).replace(/^(\.\.[/\\])+/, '');
  const full = path.join(PUBLIC_DIR, file);
  // Compare against PUBLIC_DIR + separator; a bare startsWith would also
  // admit a sibling directory whose name merely begins with "public".
  if (full !== PUBLIC_DIR && !full.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
    res.end(data);
  });
});

// rooms: name -> Map(role -> socket)
const rooms = new Map();

const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws, req) => {
  const params = new URL(req.url, 'http://x').searchParams;
  const room = params.get('room') || 'family';
  const role = params.get('role') === 'robot' ? 'robot' : 'remote';

  if (!rooms.has(room)) rooms.set(room, new Map());
  const peers = rooms.get(room);

  // A rejoining peer with the same role replaces its old socket.
  const old = peers.get(role);
  if (old) old.close(4000, 'replaced by new connection');
  peers.set(role, ws);
  console.log(`[${room}] ${role} joined (${peers.size}/2)`);

  const other = () => peers.get(role === 'robot' ? 'remote' : 'robot');

  // Tell both sides when the room is full; the remote initiates the offer.
  if (peers.size === 2) {
    for (const sock of peers.values()) sock.send(JSON.stringify({ type: 'ready' }));
  }

  ws.on('message', (raw) => {
    const peer = other();
    if (peer && peer.readyState === peer.OPEN) peer.send(raw.toString());
  });

  ws.on('close', () => {
    if (peers.get(role) !== ws) return; // already replaced
    peers.delete(role);
    if (peers.size === 0) rooms.delete(room);
    const peer = other();
    if (peer && peer.readyState === peer.OPEN) peer.send(JSON.stringify({ type: 'peer-left' }));
    console.log(`[${room}] ${role} left`);
  });
});

server.listen(PORT, () => console.log(`telepresence signaling on http://localhost:${PORT}`));
