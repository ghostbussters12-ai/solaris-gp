/**
 * Crisp 2D canvas minimap renderer displaying the circuit loop, start/finish line,
 * rival markers, and directional player arrow.
 */
export class Minimap {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.track = null;
    this.scale = 1;
    this.offX = 0;
    this.offZ = 0;
  }

  setTrack(track) {
    this.track = track;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const padX = 20;
    const padTop = 16;
    const padBottom = 30;
    const spanX = Math.max(1, track.bounds.maxX - track.bounds.minX);
    const spanZ = Math.max(1, track.bounds.maxZ - track.bounds.minZ);
    const availW = Math.max(1, w - padX * 2);
    const availH = Math.max(1, h - padTop - padBottom);
    this.scale = Math.min(availW / spanX, availH / spanZ);
    this.offX = (w - spanX * this.scale) * 0.5 - track.bounds.minX * this.scale;
    this.offZ = padTop + (availH - spanZ * this.scale) * 0.5 - track.bounds.minZ * this.scale;
  }

  toMap(x, z) {
    return [x * this.scale + this.offX, z * this.scale + this.offZ];
  }

  renderStuntPark(stuntPark, player) {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (!stuntPark) return;

    const half = stuntPark.arenaHalf;
    const pad = 14;
    const span = half * 2;
    const scale = (Math.min(w, h) - pad * 2) / span;
    const tx = (x) => w * 0.5 + x * scale;
    const ty = (z) => h * 0.5 + z * scale;

    ctx.save();
    // Arena floor boundary
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1.5;
    ctx.fillRect(tx(-half), ty(-half), span * scale, span * scale);
    ctx.strokeRect(tx(-half), ty(-half), span * scale, span * scale);

    // Drift plaza circle
    ctx.beginPath();
    ctx.arc(tx(stuntPark.driftPlaza.x), ty(stuntPark.driftPlaza.z), stuntPark.driftPlaza.r * scale, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(34,211,238,0.45)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Ramps & Elevated Decks
    ctx.fillStyle = 'rgba(251,191,36,0.65)';
    for (const r of stuntPark.ramps) {
      ctx.fillRect(tx(r.x - r.w * 0.5), ty(r.z - r.len * 0.5), r.w * scale, r.len * scale);
    }
    ctx.fillStyle = 'rgba(56,189,248,0.48)';
    for (const d of stuntPark.decks) {
      ctx.fillRect(tx(d.x - d.w * 0.5), ty(d.z - d.d * 0.5), d.w * scale, d.d * scale);
    }

    // Giant 360 loop icon
    ctx.beginPath();
    ctx.arc(tx(stuntPark.loop.x), ty(stuntPark.loop.z), 7, 0, Math.PI * 2);
    ctx.strokeStyle = '#f472b6';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Uncollected glowing stars
    ctx.fillStyle = '#fde047';
    for (const st of stuntPark.stars) {
      if (st.collected) continue;
      ctx.beginPath();
      ctx.arc(tx(st.x), ty(st.z), 2.3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Glowing green '+' Repair Service Stations
    for (const rp of stuntPark.repairPads || []) {
      const rx = tx(rp.x);
      const ry = ty(rp.z);
      ctx.fillStyle = '#10b981';
      ctx.fillRect(rx - 4, ry - 1.2, 8, 2.4);
      ctx.fillRect(rx - 1.2, ry - 4, 2.4, 8);
    }

    // Half-pipe & active Stunt Checkpoint Gate
    if (stuntPark.halfPipe) {
      const hp = stuntPark.halfPipe;
      ctx.fillStyle = 'rgba(148,163,184,0.55)';
      ctx.fillRect(tx(hp.x - hp.halfW), ty(hp.z - hp.len * 0.5), hp.halfW * 2 * scale, hp.len * scale);
    }
    const activeGate = (stuntPark.checkpointGates || []).find((g) => g.active);
    if (activeGate) {
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 2;
      ctx.strokeRect(tx(activeGate.x) - 4, ty(activeGate.z) - 4, 8, 8);
    }

    // Player arrow
    if (player) {
      const px = tx(player.x);
      const py = ty(player.z);
      ctx.translate(px, py);
      const angle = Math.atan2(Math.cos(player.yaw), Math.sin(player.yaw));
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(7.5, 0);
      ctx.lineTo(-5.0, -4.8);
      ctx.lineTo(-2.6, 0);
      ctx.lineTo(-5.0, 4.8);
      ctx.closePath();
      ctx.fillStyle = '#ff2e43';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }
    ctx.restore();
  }

  renderInfiniteRoad(player, cars, getSampleFn, repairPads = []) {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (!player || !getSampleFn) return;

    const scale = 0.24;
    const tx = (x) => w * 0.5 + (x - player.x) * scale;
    const ty = (z) => h * 0.62 + (z - player.z) * scale;

    ctx.save();
    // Draw live endless highway centerline ahead & behind player
    ctx.beginPath();
    for (let dz = 160; dz >= -380; dz -= 20) {
      const s = getSampleFn(Math.min(20, player.z + dz));
      const mx = tx(s.x), my = ty(s.z);
      if (dz === 160) ctx.moveTo(mx, my);
      else ctx.lineTo(mx, my);
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 2.6;
    ctx.stroke();

    // Roadside green '+' repair pads
    for (const rp of repairPads) {
      const rx = tx(rp.x), ry = ty(rp.z);
      if (rx < 0 || rx > w || ry < 0 || ry > h) continue;
      ctx.fillStyle = '#10b981';
      ctx.fillRect(rx - 4, ry - 1.3, 8, 2.6);
      ctx.fillRect(rx - 1.3, ry - 4, 2.6, 8);
    }

    // Other real online players (cyan dots — ZERO bots!)
    for (const c of cars) {
      if (c.isPlayer || c.disconnected) continue;
      const cx = tx(c.x), cy = ty(c.z);
      ctx.beginPath();
      ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#22d3ee';
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }

    // Local player arrow
    ctx.translate(tx(player.x), ty(player.z));
    ctx.rotate(Math.atan2(Math.cos(player.yaw), Math.sin(player.yaw)));
    ctx.beginPath();
    ctx.moveTo(7.5, 0);
    ctx.lineTo(-5.0, -4.8);
    ctx.lineTo(-2.6, 0);
    ctx.lineTo(-5.0, 4.8);
    ctx.closePath();
    ctx.fillStyle = '#ff2e43';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  }

  render(cars) {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (!this.track) return;

    const pts = this.track.points;

    // Outer track silhouette
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < pts.length; i += 2) {
      const [mx, my] = this.toMap(pts[i].x, pts[i].z);
      if (i === 0) ctx.moveTo(mx, my);
      else ctx.lineTo(mx, my);
    }
    ctx.closePath();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 8.5;
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Inner asphalt path
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.85)';
    ctx.lineWidth = 3.2;
    ctx.stroke();

    // Start/Finish perpendicular tick
    const sp = pts[this.track.startIndex];
    const sr = this.track.rights[this.track.startIndex];
    const [sx1, sy1] = this.toMap(sp.x - sr.x * 11, sp.z - sr.z * 11);
    const [sx2, sy2] = this.toMap(sp.x + sr.x * 11, sp.z + sr.z * 11);
    ctx.beginPath();
    ctx.moveTo(sx1, sy1);
    ctx.lineTo(sx2, sy2);
    ctx.strokeStyle = '#ff2e43';
    ctx.lineWidth = 3.5;
    ctx.stroke();

    // Emerald '+' Pit Repair Bay indicator
    const rIdx = this.track.wrapIndex(this.track.startIndex + 4);
    const rp = pts[rIdx];
    const rr = this.track.rights[rIdx];
    const side = this.track.id === 'coastal' ? 1 : -1;
    const [rx, ry] = this.toMap(rp.x + rr.x * side * (this.track.halfWidth + 4.5), rp.z + rr.z * side * (this.track.halfWidth + 4.5));
    ctx.fillStyle = '#10b981';
    ctx.fillRect(rx - 4, ry - 1.3, 8, 2.6);
    ctx.fillRect(rx - 1.3, ry - 4, 2.6, 8);

    // Rival dots first, player arrow on top
    for (const car of cars) {
      if (car.isPlayer || car.isP2) continue;
      const [cx, cy] = this.toMap(car.x, car.z);
      ctx.beginPath();
      ctx.arc(cx, cy, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = `#${car.color.toString(16).padStart(6, '0')}`;
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = '#0f172a';
      ctx.stroke();
    }

    // Optional P2 split-screen arrow (cyan)
    const p2 = cars.find((c) => c.isP2);
    if (p2) {
      const [px2, py2] = this.toMap(p2.x, p2.z);
      ctx.save();
      ctx.translate(px2, py2);
      ctx.rotate(Math.atan2(Math.cos(p2.yaw), Math.sin(p2.yaw)));
      ctx.beginPath();
      ctx.moveTo(6.5, 0);
      ctx.lineTo(-4.5, -4.2);
      ctx.lineTo(-2.2, 0);
      ctx.lineTo(-4.5, 4.2);
      ctx.closePath();
      ctx.fillStyle = '#22d3ee';
      ctx.fill();
      ctx.restore();
    }

    const player = cars.find((c) => c.isPlayer);
    if (player) {
      const [px, py] = this.toMap(player.x, player.z);
      ctx.translate(px, py);
      // Convert 3D yaw (0 => +Z, +PI/2 => +X) to 2D canvas angle (0 => +X, +PI/2 => +Y)
      const angle = Math.atan2(Math.cos(player.yaw), Math.sin(player.yaw));
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(7.5, 0);
      ctx.lineTo(-5.0, -4.8);
      ctx.lineTo(-2.6, 0);
      ctx.lineTo(-5.0, 4.8);
      ctx.closePath();
      ctx.fillStyle = '#ff2e43';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }

    ctx.restore();
  }
}
