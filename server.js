// Thai Word Fight server — no dependencies. Server-Sent Events push state, POST /api/* for actions.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { Room, randomCode } = require('./src/game');
const dict = require('./src/dictionary');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, 'public');
const rooms = new Map();
const streams = new Map(); // roomCode -> Map(playerId -> Set(res))

// Send fresh state to everyone in a room. Many changes in a row become one send:
// - most changes (phase, settings, players) go out on the next tick;
// - word submits only change other players' word counts, so they're merged for up to BATCH_MS.
// Without this, N players submitting meant N x N full-state messages.
const BATCH_MS = Number(process.env.BROADCAST_BATCH_MS || 250);
const pending = new Map(); // roomCode -> { timer, due }

function broadcast(room, batch = false) {
  const due = Date.now() + (batch ? BATCH_MS : 0);
  const p = pending.get(room.code);
  if (p && p.due <= due) return; // a send that covers this change is already on its way
  if (p) clearTimeout(p.timer);
  const timer = setTimeout(() => {
    pending.delete(room.code);
    sendState(room);
  }, due - Date.now());
  pending.set(room.code, { timer, due });
}

function sendState(room) {
  const subs = streams.get(room.code);
  if (!subs || !subs.size) return;
  // Shared part is serialised once; each player only adds their own id and words.
  const shared = JSON.stringify(room.sharedView()).slice(0, -1);
  for (const [pid, set] of subs) {
    if (!set.size) continue;
    const mine = JSON.stringify(room.playerView(pid)).slice(1);
    const data = `data: ${shared},${mine}

`;
    for (const res of set) res.write(data);
  }
}

// Tell a removed player why, then close their streams.
function dropStreams(room, playerId, reason) {
  const subs = streams.get(room.code);
  const set = subs && subs.get(playerId);
  if (!set) return;
  subs.delete(playerId);
  const data = `data: ${JSON.stringify({ removed: reason })}

`;
  for (const res of set) res.end(data);
}

function createRoom() {
  let code;
  do code = randomCode(); while (rooms.has(code));
  const room = new Room(code, broadcast);
  rooms.set(code, room);
  streams.set(code, new Map());
  return room;
}

// Clean up rooms nobody is connected to.
setInterval(() => {
  for (const [code, room] of rooms) {
    const subs = streams.get(code);
    const anyone = subs && [...subs.values()].some((s) => s.size > 0);
    if (!anyone && Date.now() - room.lastActivity > 10 * 60 * 1000) {
      room.destroy();
      if (pending.has(code)) clearTimeout(pending.get(code).timer);
      pending.delete(code);
      rooms.delete(code);
      streams.delete(code);
    }
  }
}, 60 * 1000);

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 10000) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(data || '{}'));
      } catch {
        resolve({});
      }
    });
  });
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

function serveStatic(req, res) {
  const url = decodeURIComponent(req.url.split('?')[0]);
  const file = path.normalize(path.join(PUBLIC, url === '/' ? 'index.html' : url));
  if (!file.startsWith(PUBLIC)) return send(res, 403, { error: 'forbidden' });
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, { error: 'not found' });
    res.writeHead(200, { 'Content-Type': (MIME[path.extname(file)] || 'application/octet-stream') + '; charset=utf-8' });
    res.end(buf);
  });
}

function handleEvents(req, res, q) {
  const room = rooms.get((q.get('room') || '').toUpperCase());
  const p = room && room.auth(q.get('id'), q.get('token'));
  if (!p) return send(res, 404, { error: 'ไม่พบห้องหรือผู้เล่น' });

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  const subs = streams.get(room.code);
  if (!subs.has(p.id)) subs.set(p.id, new Set());
  subs.get(p.id).add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 15000);
  room.setOnline(p, true);

  req.on('close', () => {
    clearInterval(ping);
    const set = subs.get(p.id);
    if (set && room.players.has(p.id)) {
      set.delete(res);
      if (set.size === 0) {
        subs.delete(p.id);
        room.setOnline(p, false);
      }
    }
  });
}

async function handleApi(req, res, route) {
  const body = await readBody(req);

  if (route === 'create') {
    if (!String(body.name || '').trim()) return send(res, 400, { error: 'ใส่ชื่อก่อน' });
    const room = createRoom();
    const p = room.addPlayer(body.name);
    return send(res, 200, { code: room.code, id: p.id, token: p.token });
  }

  if (route === 'join') {
    const room = rooms.get(String(body.code || '').trim().toUpperCase());
    if (!room) return send(res, 404, { error: 'ไม่พบห้องนี้' });
    if (!String(body.name || '').trim()) return send(res, 400, { error: 'ใส่ชื่อก่อน' });
    const r = room.join(body.name, body.token);
    if (r.error) return send(res, 409, { error: r.error });
    return send(res, 200, { code: room.code, id: r.player.id, token: r.player.token, rejoined: r.rejoined, phase: room.phase });
  }

  if (route === 'action') {
    const room = rooms.get(String(body.code || '').toUpperCase());
    const p = room && room.auth(body.id, body.token);
    if (!p) return send(res, 404, { error: 'ไม่พบห้องหรือผู้เล่น' });
    let err;
    switch (body.type) {
      case 'submit': {
        const r = room.submit(p, body.word);
        return send(res, 200, r);
      }
      case 'letters': err = room.setLetterTypes(p, body.types); break;
      case 'scoring': err = room.setScoring(p, body.scoring); break;
      case 'difficulty': err = room.setDifficulty(p, body.difficulty); break;
      case 'banned': err = room.setBannedWords(p, body.words); break;
      case 'start': err = room.start(p); break;
      case 'skip': err = room.skip(p); break;
      case 'lobby': err = room.backToLobby(p); break;
      case 'kick':
        err = room.kick(p, body.target);
        if (!err) dropStreams(room, body.target, 'kicked');
        break;
      case 'leave':
        room.leave(p);
        dropStreams(room, p.id, 'left');
        break;
      default: err = 'ไม่รู้จักคำสั่ง';
    }
    return send(res, 200, err ? { ok: false, error: err } : { ok: true });
  }

  send(res, 404, { error: 'not found' });
}

const server = http.createServer((req, res) => {
  const [p, qs] = req.url.split('?');
  if (req.method === 'GET' && p === '/events') return handleEvents(req, res, new URLSearchParams(qs));
  if (req.method === 'POST' && p.startsWith('/api/')) {
    return handleApi(req, res, p.slice(5)).catch((e) => {
      console.error(e);
      send(res, 500, { error: 'server error' });
    });
  }
  if (req.method === 'GET') return serveStatic(req, res);
  send(res, 405, { error: 'method not allowed' });
});

server.listen(PORT, () => {
  console.log(`Thai Word Fight พร้อมแล้ว — พจนานุกรม ${dict.size.toLocaleString()} คำ`);
  console.log(`  เครื่องนี้:   http://localhost:${PORT}`);
  for (const nets of Object.values(os.networkInterfaces())) {
    for (const n of nets || []) if (n.family === 'IPv4' && !n.internal) console.log(`  Wi-Fi เดียวกัน: http://${n.address}:${PORT}`);
  }
});
