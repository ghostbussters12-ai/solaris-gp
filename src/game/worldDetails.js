import * as THREE from 'three';

function createJumbotronTexture(trackName = 'COASTAL SUNSET') {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d');
  const grd = ctx.createLinearGradient(0, 0, 512, 256);
  grd.addColorStop(0, '#0f172a');
  grd.addColorStop(0.5, '#1e293b');
  grd.addColorStop(1, '#312e81');
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, 512, 256);

  ctx.fillStyle = '#ff2e43';
  ctx.fillRect(0, 0, 512, 18);
  ctx.fillRect(0, 238, 512, 18);

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 58px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('SOLARIS GP', 256, 108);

  ctx.fillStyle = '#22d3ee';
  ctx.font = 'bold 30px sans-serif';
  ctx.fillText(`● LIVE  •  ${trackName}`, 256, 158);

  ctx.fillStyle = '#facc15';
  ctx.font = 'bold 24px monospace';
  ctx.fillText('SECTORS  S1  •  S2  •  S3   |   PIT REPAIR OPEN +', 256, 206);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBoostChevronTex() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(8, 24, 48, 0.86)';
  ctx.fillRect(0, 0, 128, 256);
  for (let y = 0; y < 256; y += 64) {
    ctx.fillStyle = y % 128 === 0 ? '#22d3ee' : '#facc15';
    ctx.beginPath();
    ctx.moveTo(12, y + 48);
    ctx.lineTo(64, y + 8);
    ctx.lineTo(116, y + 48);
    ctx.lineTo(116, y + 60);
    ctx.lineTo(64, y + 20);
    ctx.lineTo(12, y + 60);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildFerrisWheel(radius = 22, hubY = 26) {
  const grp = new THREE.Group();
  const steelMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.72, roughness: 0.3 });
  const neonMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x06b6d4, emissiveIntensity: 1.8 });
  const legMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.55, roughness: 0.45 });

  // A-frame support legs
  for (const s of [-1, 1]) {
    const legA = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 1.1, hubY * 1.18, 6), legMat);
    legA.position.set(s * 6.5, hubY * 0.5, 4.2);
    legA.rotation.z = s * 0.24;
    const legB = legA.clone();
    legB.position.z = -4.2;
    grp.add(legA, legB);
  }

  const wheel = new THREE.Group();
  wheel.position.y = hubY;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.55, 8, 36), steelMat);
  const rimGlow = new THREE.Mesh(new THREE.TorusGeometry(radius - 0.8, 0.22, 6, 36), neonMat);
  const rim2 = rim.clone();
  rim.position.z = 1.6;
  rim2.position.z = -1.6;
  wheel.add(rim, rim2, rimGlow);

  const gondolaColors = [0xff2e43, 0xfacc15, 0x22d3ee, 0x10b981, 0xa855f7, 0xf97316];
  const gondolas = [];
  for (let i = 0; i < 12; i++) {
    const ang = (i / 12) * Math.PI * 2;
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.24, radius * 2, 0.24), steelMat);
    spoke.rotation.z = ang;
    wheel.add(spoke);

    const pod = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 2.2, 2.4),
      new THREE.MeshStandardMaterial({
        color: gondolaColors[i % gondolaColors.length],
        emissive: gondolaColors[i % gondolaColors.length],
        emissiveIntensity: 0.45,
        roughness: 0.3,
      })
    );
    pod.position.set(Math.cos(ang) * radius, Math.sin(ang) * radius, 0);
    wheel.add(pod);
    gondolas.push(pod);
  }
  grp.add(wheel);
  return { group: grp, wheel, gondolas };
}

function buildWindTurbine(height = 38) {
  const grp = new THREE.Group();
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.42, metalness: 0.2 });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 1.35, height, 8), whiteMat);
  pole.position.y = height * 0.5;
  const nacelle = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.1, 4.6), whiteMat);
  nacelle.position.set(0, height, 0.6);
  const rotor = new THREE.Group();
  rotor.position.set(0, height, 2.8);
  for (let b = 0; b < 3; b++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.75, 15.5, 0.2), whiteMat);
    blade.position.y = 7.6;
    const pivot = new THREE.Group();
    pivot.rotation.z = (b * Math.PI * 2) / 3;
    pivot.add(blade);
    rotor.add(pivot);
  }
  grp.add(pole, nacelle, rotor);
  return { group: grp, rotor };
}

function buildHelicopter() {
  const grp = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3, metalness: 0.65 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0xff2e43, emissive: 0xff2e43, emissiveIntensity: 0.4 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.1, metalness: 0.9 });

  const fuse = new THREE.Mesh(new THREE.SphereGeometry(2.2, 12, 8), bodyMat);
  fuse.scale.set(0.95, 0.85, 1.9);
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(1.5, 10, 8), glassMat);
  canopy.position.set(0, 0.2, 2.1);
  canopy.scale.set(0.95, 0.72, 1.15);
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.75, 6.2), accentMat);
  tail.position.set(0, 0.3, -4.8);
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.25, 2.4, 1.3), accentMat);
  fin.position.set(0, 1.1, -7.4);

  const mainRotor = new THREE.Mesh(new THREE.BoxGeometry(12.5, 0.12, 0.55), bodyMat);
  mainRotor.position.y = 2.25;
  const mainRotor2 = mainRotor.clone();
  mainRotor2.rotation.y = Math.PI / 2;
  const rotorGrp = new THREE.Group();
  rotorGrp.add(mainRotor, mainRotor2);

  const navLight = new THREE.Mesh(
    new THREE.SphereGeometry(0.28, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xfef08a })
  );
  navLight.position.set(0, -1.6, 2.8);

  grp.add(fuse, canopy, tail, fin, rotorGrp, navLight);
  return { group: grp, rotorGrp };
}

function buildPaddockTent(colorHex) {
  const grp = new THREE.Group();
  const legMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.6, roughness: 0.4 });
  const roofMat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.55 });
  const roof = new THREE.Mesh(new THREE.ConeGeometry(4.4, 2.2, 4), roofMat);
  roof.rotation.y = Math.PI / 4;
  roof.position.y = 3.8;
  for (const sx of [-2.4, 2.4]) {
    for (const sz of [-2.4, 2.4]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 3.0, 5), legMat);
      p.position.set(sx, 1.5, sz);
      grp.add(p);
    }
  }
  grp.add(roof);
  return grp;
}

function buildTeamTruck(colorHex) {
  const grp = new THREE.Group();
  const trailer = new THREE.Mesh(
    new THREE.BoxGeometry(3.0, 3.6, 11.2),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 })
  );
  trailer.position.set(0, 2.2, -1.4);
  trailer.castShadow = true;
  const stripe = new THREE.Mesh(
    new THREE.BoxGeometry(3.1, 0.75, 10.6),
    new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.35 })
  );
  stripe.position.set(0, 2.4, -1.4);
  const cab = new THREE.Mesh(
    new THREE.BoxGeometry(2.8, 2.8, 2.8),
    new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.32, metalness: 0.45 })
  );
  cab.position.set(0, 1.8, 5.7);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.85 });
  for (const wz of [-4.8, -3.4, 2.2, 5.7]) {
    for (const sx of [-1.42, 1.42]) {
      const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.38, 10), wheelMat);
      wh.rotation.z = Math.PI / 2;
      wh.position.set(sx, 0.55, wz);
      grp.add(wh);
    }
  }
  grp.add(trailer, stripe, cab);
  return grp;
}

function buildBirds(count = 14) {
  const birds = [];
  const mat = new THREE.MeshBasicMaterial({ color: 0x1e293b, side: THREE.DoubleSide });
  const grp = new THREE.Group();
  for (let i = 0; i < count; i++) {
    const b = new THREE.Group();
    const wL = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.32), mat);
    wL.position.x = -0.55;
    wL.rotation.x = -Math.PI / 2;
    const wR = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.32), mat);
    wR.position.x = 0.55;
    wR.rotation.x = -Math.PI / 2;
    b.add(wL, wR);
    grp.add(b);
    birds.push({ grp: b, wL, wR, ang: (i / count) * Math.PI * 2, rad: 85 + (i % 5) * 26, y: 42 + (i % 4) * 8, spd: 0.14 + (i % 3) * 0.04, phase: i * 1.3 });
  }
  return { group: grp, birds };
}

/**
 * Adds living motorsport venue surroundings to every circuit:
 * Ferris wheel, orbiting broadcast helicopter, flocks of birds, jumbotron LED walls,
 * paddock festival tents, team transporter trucks, and rotating hillside wind turbines!
 */
export function buildRichSurroundings(track, worldGroup, exclusionZones, sampleTerrain, isNight = false) {
  const { theme } = track;
  const center = track.center;
  const oppSide = track.id === 'coastal' ? 1 : -1;

  // 1) Giant Iconic Trackside Ferris Wheel!
  const fwIdx = track.wrapIndex(track.startIndex + 68);
  const fwp = track.points[fwIdx];
  const fwr = track.rights[fwIdx];
  const fwX = fwp.x + fwr.x * oppSide * 58;
  const fwZ = fwp.z + fwr.z * oppSide * 58;
  const fwY = sampleTerrain ? sampleTerrain(fwX, fwZ).h : fwp.y;
  const ferris = buildFerrisWheel(22, 26);
  ferris.group.position.set(fwX, Math.max(fwp.y - 1.5, fwY), fwZ);
  ferris.group.rotation.y = Math.atan2(track.tangents[fwIdx].x, track.tangents[fwIdx].z) + Math.PI * 0.5;
  worldGroup.add(ferris.group);
  exclusionZones.push({ x: fwX, z: fwZ, radius: 28 });

  // 2) Two Giant Stadium Jumbotron LED Screens
  const jTex = createJumbotronTexture(theme.name);
  const jMat = new THREE.MeshBasicMaterial({ map: jTex });
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5, metalness: 0.6 });
  for (const off of [-48, 125]) {
    const ji = track.wrapIndex(track.startIndex + off);
    const jp = track.points[ji];
    const jr = track.rights[ji];
    const jt = track.tangents[ji];
    const side = off < 0 ? -oppSide : oppSide;
    const jx = jp.x + jr.x * side * (track.barrierOffset + 10.5);
    const jz = jp.z + jr.z * side * (track.barrierOffset + 10.5);
    const jGrp = new THREE.Group();
    jGrp.position.set(jx, jp.y, jz);
    jGrp.rotation.y = Math.atan2(jt.x, jt.z) + (side > 0 ? -Math.PI * 0.5 : Math.PI * 0.5);
    const pole = new THREE.Mesh(new THREE.BoxGeometry(1.1, 11, 1.1), frameMat);
    pole.position.y = 5.5;
    const box = new THREE.Mesh(new THREE.BoxGeometry(16.8, 8.6, 0.8), frameMat);
    box.position.y = 12.2;
    const screenF = new THREE.Mesh(new THREE.PlaneGeometry(15.6, 7.6), jMat);
    screenF.position.set(0, 12.2, 0.44);
    const screenB = screenF.clone();
    screenB.rotation.y = Math.PI;
    screenB.position.z = -0.44;
    jGrp.add(pole, box, screenF, screenB);
    worldGroup.add(jGrp);
    exclusionZones.push({ x: jx, z: jz, radius: 14 });
  }

  // 3) Paddock Team Transporter Trucks + Festival Fan Tents behind the Pit Complex!
  const pIdx = track.wrapIndex(track.startIndex + 6);
  const pp = track.points[pIdx];
  const pr = track.rights[pIdx];
  const pt = track.tangents[pIdx];
  const pyaw = Math.atan2(pt.x, pt.z);
  const truckColors = [0xdc1e35, 0x06b6d4, 0xf59e0b];
  truckColors.forEach((col, ti) => {
    const tr = buildTeamTruck(col);
    const d = track.barrierOffset + 25;
    const zOff = (ti - 1) * 16;
    tr.position.set(pp.x + pr.x * oppSide * d + pt.x * zOff, pp.y - 0.3, pp.z + pr.z * oppSide * d + pt.z * zOff);
    tr.rotation.y = pyaw;
    worldGroup.add(tr);
  });
  const tentColors = [0xff2e43, 0x22d3ee, 0xfacc15, 0x10b981, 0xa855f7];
  for (let i = 0; i < 6; i++) {
    const ti = track.wrapIndex(track.startIndex - 32 + i * 11);
    const tp = track.points[ti];
    const tr = track.rights[ti];
    const side = -oppSide;
    const d = track.barrierOffset + 22 + (i % 2) * 7;
    const tx = tp.x + tr.x * side * d;
    const tz = tp.z + tr.z * side * d;
    const ty = sampleTerrain ? sampleTerrain(tx, tz).h : tp.y;
    const tent = buildPaddockTent(tentColors[i % tentColors.length]);
    tent.position.set(tx, Math.max(tp.y - 1.5, ty), tz);
    worldGroup.add(tent);
    exclusionZones.push({ x: tx, z: tz, radius: 6 });
  }

  // 4) Rotating Distant Hillside Wind Turbines!
  const turbines = [];
  for (let i = 0; i < 5; i++) {
    const ang = (i / 5) * Math.PI * 2 + 0.4;
    const dist = 310 + (i % 2) * 55;
    const wx = center.x + Math.cos(ang) * dist;
    const wz = center.z + Math.sin(ang) * dist;
    const wy = sampleTerrain ? sampleTerrain(wx, wz).h : 4;
    const wt = buildWindTurbine(42);
    wt.group.position.set(wx, Math.max(2, wy - 1), wz);
    wt.group.rotation.y = -ang + Math.PI * 0.5;
    worldGroup.add(wt.group);
    turbines.push({ rotor: wt.rotor, spd: 0.75 + (i % 3) * 0.28, phase: i });
  }

  // 5) Orbiting Broadcast News Helicopter!
  const heli = buildHelicopter();
  worldGroup.add(heli.group);

  // 6) Overhead Soaring Bird Flock (hidden at night)
  const birds = isNight ? null : buildBirds(14);
  if (birds) worldGroup.add(birds.group);

  // Return animation callback
  return (timeSec) => {
    ferris.wheel.rotation.z = timeSec * 0.14;
    for (const g of ferris.gondolas) g.rotation.z = -timeSec * 0.14;
    for (const t of turbines) t.rotor.rotation.z = timeSec * t.spd + t.phase;
    const hAng = timeSec * 0.16;
    heli.group.position.set(center.x + Math.cos(hAng) * 145, 58 + Math.sin(timeSec * 0.7) * 4, center.z + Math.sin(hAng) * 145);
    heli.group.rotation.y = -hAng;
    heli.rotorGrp.rotation.y = timeSec * 22;
    if (birds) {
      for (const b of birds.birds) {
        const a = b.ang + timeSec * b.spd;
        b.grp.position.set(center.x + Math.cos(a) * b.rad, b.y + Math.sin(timeSec * 1.4 + b.phase) * 2.2, center.z + Math.sin(a) * b.rad);
        b.grp.rotation.y = -a;
        const flap = Math.sin(timeSec * 6.5 + b.phase) * 0.45;
        b.wL.rotation.y = flap;
        b.wR.rotation.y = -flap;
      }
    }
  };
}

/**
 * Adds a sleek animated Blimp, Ferris Wheel, and Wind Turbines to Stunt Park!
 */
export function buildStuntSurroundings(group, arenaHalf = 600) {
  const ferris = buildFerrisWheel(28, 34);
  ferris.group.position.set(380, 0, 290);
  ferris.group.rotation.y = -0.6;
  group.add(ferris.group);

  const turbines = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.25;
    const wt = buildWindTurbine(54);
    wt.group.position.set(Math.cos(a) * (arenaHalf + 45), 0, Math.sin(a) * (arenaHalf + 45));
    wt.group.rotation.y = -a;
    group.add(wt.group);
    turbines.push({ rotor: wt.rotor, spd: 0.7 + (i % 3) * 0.25, phase: i });
  }

  // Giant drifting SOLARIS Blimp overlooking the Stunt Arena
  const blimp = new THREE.Group();
  const hull = new THREE.Mesh(
    new THREE.SphereGeometry(14, 24, 16),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42, metalness: 0.35 })
  );
  hull.scale.set(1.0, 0.88, 2.8);
  const band = new THREE.Mesh(
    new THREE.CylinderGeometry(14.3, 14.3, 7, 24),
    new THREE.MeshStandardMaterial({ color: 0xff2e43, emissive: 0xff2e43, emissiveIntensity: 0.65 })
  );
  band.rotation.x = Math.PI / 2;
  const gondola = new THREE.Mesh(new THREE.BoxGeometry(5, 3.8, 12), new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 }));
  gondola.position.y = -13.5;
  blimp.add(hull, band, gondola);
  group.add(blimp);

  return (timeSec) => {
    ferris.wheel.rotation.z = timeSec * 0.14;
    for (const g of ferris.gondolas) g.rotation.z = -timeSec * 0.14;
    for (const t of turbines) t.rotor.rotation.z = timeSec * t.spd + t.phase;
    const ba = timeSec * 0.08;
    blimp.position.set(Math.cos(ba) * 260, 118 + Math.sin(timeSec * 0.4) * 6, Math.sin(ba) * 260);
    blimp.rotation.y = -ba;
  };
}

/**
 * Mario-Kart / Burnout-style Turbo Boost Pads placed along straights & corner exits on every circuit!
 */
export function buildTrackBoostPads(track, group) {
  const tex = createBoostChevronTex();
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.92, side: THREE.DoubleSide });
  const offsets = [0.22, 0.46, 0.68, 0.86];
  const pads = [];
  for (let k = 0; k < offsets.length; k++) {
    const idx = track.wrapIndex(Math.round(track.startIndex + track.count * offsets[k]));
    const p = track.points[idx];
    const r = track.rights[idx];
    const t = track.tangents[idx];
    const lat = (k % 2 === 0 ? -1 : 1) * 2.2;
    const px = p.x + r.x * lat;
    const pz = p.z + r.z * lat;
    const yaw = Math.atan2(t.x, t.z);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 9.5), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = yaw;
    mesh.position.set(px, p.y + 0.09, pz);
    group.add(mesh);
    pads.push({ x: px, z: pz, yaw, r: 4.8, sIdx: idx });
  }
  return { pads, tex };
}

/**
 * Glowing Speed Trap Camera Arch on the back straight (flashes & rewards $100+ for high speed!).
 */
export function buildSpeedTrap(track, group) {
  const idx = track.wrapIndex(Math.round(track.startIndex + track.count * 0.56));
  const p = track.points[idx];
  const r = track.rights[idx];
  const t = track.tangents[idx];
  const yaw = Math.atan2(t.x, t.z);
  const side = 1;
  const grp = new THREE.Group();
  grp.position.set(p.x + r.x * side * (track.barrierOffset + 0.4), p.y, p.z + r.z * side * (track.barrierOffset + 0.4));
  grp.rotation.y = yaw;
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.7, roughness: 0.35 });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 5.2, 8), poleMat);
  pole.position.y = 2.6;
  const camBox = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.65, 0.95), poleMat);
  camBox.position.set(0, 5.2, 0);
  const lens = new THREE.Mesh(
    new THREE.CircleGeometry(0.24, 12),
    new THREE.MeshBasicMaterial({ color: 0xfacc15 })
  );
  lens.position.set(-0.39, 5.2, 0);
  lens.rotation.y = -Math.PI / 2;
  grp.add(pole, camBox, lens);
  group.add(grp);
  return { x: p.x, z: p.z, r: track.halfWidth + 2.0, sIdx: idx, cooldown: 0 };
}

/**
 * Toggleable Forza/F1-style Dynamic 3D Racing Line ribbon color-coded by braking/corner severity!
 */
export function buildRacingLine(track, group) {
  const n = track.count;
  const pos = [];
  const col = [];
  const idxArr = [];
  const cFast = new THREE.Color(0x22c55e);
  const cBrake = new THREE.Color(0xf59e0b);
  const cHard = new THREE.Color(0xef4444);
  const tmp = new THREE.Color();

  for (let i = 0; i <= n; i++) {
    const k = i % n;
    const p = track.points[k];
    const r = track.rights[k];
    // Look ahead slightly for upcoming corner braking cue
    const aheadCurv = Math.max(
      Math.abs(track.curvatures[k]),
      Math.abs(track.curvatures[track.wrapIndex(k + 8)]),
      Math.abs(track.curvatures[track.wrapIndex(k + 16)])
    );
    const t = THREE.MathUtils.clamp((aheadCurv - 0.009) / 0.014, 0, 1);
    if (t < 0.5) tmp.copy(cFast).lerp(cBrake, t * 2);
    else tmp.copy(cBrake).lerp(cHard, (t - 0.5) * 2);

    const hw = 0.65;
    pos.push(p.x - r.x * hw, p.y + 0.085, p.z - r.z * hw, p.x + r.x * hw, p.y + 0.085, p.z + r.z * hw);
    col.push(tmp.r, tmp.g, tmp.b, tmp.r, tmp.g, tmp.b);
  }
  for (let i = 0; i < n; i++) {
    const a = i * 2;
    idxArr.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idxArr);
  const mat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.visible = false;
  mesh.userData.skipVelocity = true;
  group.add(mesh);
  return mesh;
}
