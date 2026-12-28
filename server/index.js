import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = path.join(__dirname, 'data');
const LB_FILE = path.join(DATA_DIR, 'leaderboard.json');

fs.mkdirSync(DATA_DIR, { recursive: true });

function loadLeaderboard() {
  try {
    const raw = JSON.parse(fs.readFileSync(LB_FILE, 'utf8'));
    if (raw && typeof raw === 'object') return raw;
  } catch {
    // ignore missing file
  }
  return {};
}

function saveLeaderboard(lb) {
  try {
    fs.writeFileSync(LB_FILE, JSON.stringify(lb, null, 2), 'utf8');
  } catch {
    // ignore write error on ephemeral disk
  }
}

const leaderboard = loadLeaderboard();
const rooms = new Map(); // code -> { code, hostId, settings, state, players: Map<id, player>, createdAt }

const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function makeRoomCode() {
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) code += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
    if (!rooms.has(code)) return code;
  }
  return `R${Math.floor(100 + Math.random() * 899)}`;
}

let nextPlayerId = 1;
function safeStr(v, max = 18, fallback = 'DRIVER') {
  if (typeof v !== 'string') return fallback;
  const cleaned = v.replace(/[^a-zA-Z0-9 _\-]/g, '').trim().slice(0, max);
  return cleaned || fallback;
}

function sendJson(ws, obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
  }
}

function broadcast(room, obj, excludeId = null) {
  const payload = JSON.stringify(obj);
  for (const [id, p] of room.players) {
    if (id === excludeId) continue;
    if (p.ws.readyState === WebSocket.OPEN) p.ws.send(payload);
  }
}

function serializeRoom(room) {
  const players = [];
  let slot = 0;
  for (const p of room.players.values()) {
    players.push({
      id: p.id,
      name: p.name,
      carId: p.carId,
      color: p.color,
      ready: p.ready,
      slot: slot++,
      finished: p.finished,
      finishTime: p.finishTime,
      bestLap: p.bestLap,
    });
  }
  return {
    code: room.code,
    hostId: room.hostId,
    state: room.state,
    settings: room.settings,
    players,
  };
}

function readJsonBody(req, maxBytes = 16384) {
  return new Promise((resolve, reject) => {
    let buf = '';
    req.on('data', (chunk) => {
      buf += chunk;
      if (buf.length > maxBytes) {
        req.destroy();
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(buf ? JSON.parse(buf) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (url.pathname === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size, uptimeSec: Math.round(process.uptime()) }));
    return;
  }

  if (url.pathname === '/api/rooms' && req.method === 'GET') {
    const list = [];
    for (const r of rooms.values()) {
      if (r.state === 'lobby' && r.players.size < 8) {
        list.push({
          code: r.code,
          players: r.players.size,
          trackId: r.settings.trackId,
          reverse: r.settings.reverse,
          weather: r.settings.weather,
          timeOfDay: r.settings.timeOfDay,
        });
      }
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: list }));
    return;
  }

  if (url.pathname === '/api/leaderboard' && req.method === 'GET') {
    const trackKey = safeStr(url.searchParams.get('track') || 'coastal', 32, 'coastal').toLowerCase();
    const entries = (leaderboard[trackKey] || []).slice(0, 20);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, track: trackKey, entries }));
    return;
  }

  if (url.pathname === '/api/leaderboard' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const trackKey = safeStr(body.track || 'coastal', 32, 'coastal').toLowerCase();
      const name = safeStr(body.name || 'DRIVER', 16, 'DRIVER');
      const carId = safeStr(body.carId || 'civica', 20, 'civica');
      const timeSec = Number(body.timeSec);
      if (!Number.isFinite(timeSec) || timeSec < 8 || timeSec > 600) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Invalid lap time' }));
        return;
      }
      if (!leaderboard[trackKey]) leaderboard[trackKey] = [];
      leaderboard[trackKey].push({
        name,
        carId,
        timeSec: Number(timeSec.toFixed(3)),
        date: new Date().toISOString().slice(0, 10),
      });
      leaderboard[trackKey].sort((a, b) => a.timeSec - b.timeSec);
      leaderboard[trackKey] = leaderboard[trackKey].slice(0, 30);
      saveLeaderboard(leaderboard);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, entries: leaderboard[trackKey].slice(0, 20) }));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid JSON body' }));
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: false, error: 'Not found' }));
});

const wss = new WebSocketServer({ server });

function leaveCurrentRoom(client) {
  if (!client.roomCode) return;
  const room = rooms.get(client.roomCode);
  client.roomCode = null;
  if (!room) return;
  room.players.delete(client.id);
  if (room.players.size === 0) {
    rooms.delete(room.code);
    return;
  }
  if (room.hostId === client.id) {
    room.hostId = room.players.keys().next().value;
  }
  broadcast(room, { type: 'room_update', room: serializeRoom(room) });
  broadcast(room, { type: 'player_left', id: client.id });
}

wss.on('connection', (ws) => {
  const client = {
    id: `p${nextPlayerId++}`,
    name: 'DRIVER',
    roomCode: null,
    lastMsgAt: 0,
    ws,
  };

  sendJson(ws, { type: 'welcome', id: client.id, serverTime: Date.now() });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    switch (msg.type) {
      case 'ping': {
        sendJson(ws, { type: 'pong', ts: Number(msg.ts) || Date.now() });
        break;
      }

      case 'create_room': {
        leaveCurrentRoom(client);
        const code = makeRoomCode();
        const name = safeStr(msg.name || 'HOST', 16, 'DRIVER');
        const carId = safeStr(msg.carId || 'civica', 20, 'civica');
        const color = Number.isFinite(msg.color) ? (msg.color >>> 0) & 0xffffff : 0xdc1e35;
        client.name = name;
        const room = {
          code,
          hostId: client.id,
          state: 'lobby',
          settings: {
            mode: msg.settings?.mode === 'infinite' ? 'infinite' : 'race',
            trackId: safeStr(msg.settings?.trackId || 'coastal', 20, 'coastal').toLowerCase(),
            reverse: Boolean(msg.settings?.reverse),
            weather: msg.settings?.weather === 'rain' ? 'rain' : 'dry',
            timeOfDay: safeStr(msg.settings?.timeOfDay || 'auto', 12, 'auto').toLowerCase(),
            aiFill: msg.settings?.mode === 'infinite' ? false : msg.settings?.aiFill !== false,
            hardcore: Boolean(msg.settings?.hardcore),
          },
          players: new Map(),
          createdAt: Date.now(),
        };
        room.players.set(client.id, {
          id: client.id,
          name,
          carId,
          color,
          ready: true,
          finished: false,
          finishTime: null,
          bestLap: null,
          ws,
        });
        rooms.set(code, room);
        client.roomCode = code;
        sendJson(ws, { type: 'room_joined', you: client.id, room: serializeRoom(room) });
        break;
      }

      case 'join_room': {
        const code = safeStr(msg.code || '', 6, '').toUpperCase();
        const room = rooms.get(code);
        if (!room) {
          sendJson(ws, { type: 'error', message: `Room ${code || '?'} not found.` });
          return;
        }
        if (room.players.size >= 8) {
          sendJson(ws, { type: 'error', message: 'Room is full (8/8 drivers).' });
          return;
        }
        if (room.state !== 'lobby') {
          sendJson(ws, { type: 'error', message: 'Race already in progress.' });
          return;
        }
        leaveCurrentRoom(client);
        const name = safeStr(msg.name || 'DRIVER', 16, 'DRIVER');
        const carId = safeStr(msg.carId || 'civica', 20, 'civica');
        const color = Number.isFinite(msg.color) ? (msg.color >>> 0) & 0xffffff : 0x2563eb;
        client.name = name;
        client.roomCode = code;
        room.players.set(client.id, {
          id: client.id,
          name,
          carId,
          color,
          ready: false,
          finished: false,
          finishTime: null,
          bestLap: null,
          ws,
        });
        sendJson(ws, { type: 'room_joined', you: client.id, room: serializeRoom(room) });
        broadcast(room, { type: 'room_update', room: serializeRoom(room) }, client.id);
        break;
      }

      case 'leave_room': {
        leaveCurrentRoom(client);
        sendJson(ws, { type: 'room_left' });
        break;
      }

      case 'ready': {
        const room = rooms.get(client.roomCode);
        const p = room?.players.get(client.id);
        if (!room || !p) return;
        p.ready = Boolean(msg.ready);
        if (msg.carId) p.carId = safeStr(msg.carId, 20, p.carId);
        if (Number.isFinite(msg.color)) p.color = (msg.color >>> 0) & 0xffffff;
        broadcast(room, { type: 'room_update', room: serializeRoom(room) });
        break;
      }

      case 'update_settings': {
        const room = rooms.get(client.roomCode);
        if (!room || room.hostId !== client.id || room.state !== 'lobby') return;
        if (msg.settings && typeof msg.settings === 'object') {
          if (msg.settings.mode) room.settings.mode = msg.settings.mode === 'infinite' ? 'infinite' : 'race';
          if (msg.settings.trackId) room.settings.trackId = safeStr(msg.settings.trackId, 20, 'coastal').toLowerCase();
          if (typeof msg.settings.reverse === 'boolean') room.settings.reverse = msg.settings.reverse;
          if (msg.settings.weather) room.settings.weather = msg.settings.weather === 'rain' ? 'rain' : 'dry';
          if (msg.settings.timeOfDay) room.settings.timeOfDay = safeStr(msg.settings.timeOfDay, 12, 'auto').toLowerCase();
          if (room.settings.mode === 'infinite') room.settings.aiFill = false;
          else if (typeof msg.settings.aiFill === 'boolean') room.settings.aiFill = msg.settings.aiFill;
          if (typeof msg.settings.hardcore === 'boolean') room.settings.hardcore = msg.settings.hardcore;
        }
        broadcast(room, { type: 'room_update', room: serializeRoom(room) });
        break;
      }

      case 'start_race': {
        const room = rooms.get(client.roomCode);
        if (!room || room.hostId !== client.id) return;
        room.state = 'racing';
        for (const p of room.players.values()) {
          p.finished = false;
          p.finishTime = null;
          p.bestLap = null;
        }
        broadcast(room, {
          type: 'race_start',
          room: serializeRoom(room),
          startAt: Date.now() + 800,
        });
        break;
      }

      case 'return_lobby': {
        const room = rooms.get(client.roomCode);
        if (!room || room.hostId !== client.id) return;
        room.state = 'lobby';
        broadcast(room, { type: 'room_update', room: serializeRoom(room) });
        break;
      }

      case 'state': {
        const room = rooms.get(client.roomCode);
        if (!room || room.state !== 'racing') return;
        const now = Date.now();
        if (now - client.lastMsgAt < 25) return; // cap at ~40 Hz
        client.lastMsgAt = now;
        const d = msg.data;
        if (!d || !Number.isFinite(d.x) || !Number.isFinite(d.z)) return;
        broadcast(room, {
          type: 'player_state',
          id: client.id,
          t: now,
          d: {
            x: d.x,
            y: Number(d.y) || 0,
            z: d.z,
            yaw: Number(d.yaw) || 0,
            vx: Number(d.vx) || 0,
            vz: Number(d.vz) || 0,
            speed: Number(d.speed) || 0,
            steer: Number(d.steer) || 0,
            pitch: Number(d.pitch) || 0,
            bank: Number(d.bank) || 0,
            brake: Boolean(d.brake),
            boost: Boolean(d.boost),
            drift: Boolean(d.drift),
            damage: Number(d.damage) || 0,
            lap: Number(d.lap) || 1,
            prog: Number(d.prog) || 0,
          },
        }, client.id);
        break;
      }

      case 'collision': {
        const room = rooms.get(client.roomCode);
        if (!room || room.state !== 'racing') return;
        const target = room.players.get(msg.targetId);
        if (!target) return;
        sendJson(target.ws, {
          type: 'remote_hit',
          fromId: client.id,
          ix: Number(msg.ix) || 0,
          iz: Number(msg.iz) || 0,
          spin: Number(msg.spin) || 0,
          dmg: Math.min(0.45, Math.max(0, Number(msg.dmg) || 0)),
        });
        break;
      }

      case 'finished': {
        const room = rooms.get(client.roomCode);
        const p = room?.players.get(client.id);
        if (!room || !p) return;
        p.finished = true;
        p.finishTime = Number(msg.finishTime) || null;
        p.bestLap = Number(msg.bestLap) || null;
        broadcast(room, { type: 'room_update', room: serializeRoom(room) });
        // Automatically reopen room lobby once all players have finished
        const allDone = Array.from(room.players.values()).every((pl) => pl.finished);
        if (allDone) {
          room.state = 'lobby';
          broadcast(room, { type: 'room_update', room: serializeRoom(room) });
        }
        break;
      }

      default:
        break;
    }
  });

  ws.on('close', () => leaveCurrentRoom(client));
  ws.on('error', () => leaveCurrentRoom(client));
});

// Sweep stale empty rooms every 60s
setInterval(() => {
  const cutoff = Date.now() - 1000 * 60 * 60 * 3;
  for (const [code, room] of rooms) {
    if (room.players.size === 0 || (room.state === 'lobby' && room.createdAt < cutoff && room.players.size === 0)) {
      rooms.delete(code);
    }
  }
}, 60_000).unref();

server.listen(PORT, '0.0.0.0', () => {
  console.log(`SOLARIS GP multiplayer server listening on http://0.0.0.0:${PORT}`);
});
