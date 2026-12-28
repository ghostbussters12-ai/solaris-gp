/**
 * Lightweight WebSocket + Leaderboard REST client for SOLARIS GP Online Mode.
 * Resolves server endpoint from VITE_WS_URL or defaults to ws://<hostname>:8080 for local testing.
 */
function resolveDefaultWsUrl() {
  const envUrl = import.meta.env?.VITE_WS_URL;
  if (envUrl) return envUrl;
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = window.location.hostname || '127.0.0.1';
  return `${proto}//${host}:8080`;
}

export function resolveApiBase(wsUrl = resolveDefaultWsUrl()) {
  const envApi = import.meta.env?.VITE_API_URL;
  if (envApi) return envApi.replace(/\/+$/, '');
  return wsUrl
    .replace(/^wss:/, 'https:')
    .replace(/^ws:/, 'http:')
    .replace(/\/+$/, '');
}

export class NetClient {
  constructor() {
    this.ws = null;
    this.wsUrl = resolveDefaultWsUrl();
    this.id = null;
    this.room = null;
    this.connected = false;
    this.pingMs = null;
    this.pingTimer = null;
    this.listeners = new Set();
  }

  onEvent(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(ev) {
    for (const fn of this.listeners) fn(ev);
  }

  connect(url = this.wsUrl) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.wsUrl === url) {
      return Promise.resolve(this.id);
    }
    this.disconnect();
    this.wsUrl = url;

    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.disconnect();
          reject(new Error(`Could not connect to server at ${url}`));
        }
      }, 4500);

      try {
        const ws = new WebSocket(url);
        this.ws = ws;

        ws.addEventListener('open', () => {
          this.connected = true;
          this.emit({ type: 'status', connected: true, url });
          this.pingTimer = setInterval(() => {
            if (this.ws?.readyState === WebSocket.OPEN) {
              this.send({ type: 'ping', ts: Date.now() });
            }
          }, 2500);
        });

        ws.addEventListener('message', (event) => {
          let msg;
          try {
            msg = JSON.parse(String(event.data));
          } catch {
            return;
          }
          if (msg.type === 'welcome') {
            this.id = msg.id;
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              resolve(this.id);
            }
          } else if (msg.type === 'pong') {
            this.pingMs = Math.max(0, Date.now() - msg.ts);
            this.emit({ type: 'ping', pingMs: this.pingMs });
            return;
          } else if (msg.type === 'room_joined' || msg.type === 'room_update' || msg.type === 'race_start') {
            this.room = msg.room;
          } else if (msg.type === 'room_left') {
            this.room = null;
          }
          this.emit(msg);
        });

        ws.addEventListener('close', () => {
          if (this.ws !== ws) return;
          const wasConnected = this.connected;
          this.connected = false;
          this.ws = null;
          this.pingMs = null;
          if (this.pingTimer) {
            clearInterval(this.pingTimer);
            this.pingTimer = null;
          }
          if (wasConnected) this.emit({ type: 'status', connected: false, url });
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(new Error(`Disconnected from ${url}`));
          }
        });

        ws.addEventListener('error', () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(new Error(`Server unreachable at ${url}`));
          }
        });
      } catch (err) {
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  send(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
    }
  }

  createRoom({ name, carId, color, settings }) {
    this.send({ type: 'create_room', name, carId, color, settings });
  }

  joinRoom({ code, name, carId, color }) {
    this.send({ type: 'join_room', code, name, carId, color });
  }

  leaveRoom() {
    this.send({ type: 'leave_room' });
    this.room = null;
  }

  setReady(ready, carId, color) {
    this.send({ type: 'ready', ready, carId, color });
  }

  updateSettings(settings) {
    this.send({ type: 'update_settings', settings });
  }

  startRace() {
    this.send({ type: 'start_race' });
  }

  sendState(data) {
    this.send({ type: 'state', data });
  }

  sendCollision(targetId, ix, iz, spin, dmg) {
    this.send({ type: 'collision', targetId, ix, iz, spin, dmg });
  }

  sendFinished(finishTime, bestLap) {
    this.send({ type: 'finished', finishTime, bestLap });
  }

  disconnect() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.connected = false;
    this.room = null;
  }

  async fetchLeaderboard(trackId) {
    const base = resolveApiBase(this.wsUrl);
    const res = await fetch(`${base}/api/leaderboard?track=${encodeURIComponent(trackId)}`);
    if (!res.ok) throw new Error('Failed to load leaderboard');
    return res.json();
  }

  async submitLapRecord({ track, name, carId, timeSec }) {
    const base = resolveApiBase(this.wsUrl);
    const res = await fetch(`${base}/api/leaderboard`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ track, name, carId, timeSec }),
    });
    if (!res.ok) throw new Error('Failed to submit record');
    return res.json();
  }
}
