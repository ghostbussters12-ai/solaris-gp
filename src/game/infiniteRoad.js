import * as THREE from 'three';
import { createAsphaltPBR, createBarkPBR, createLeafClusterTexture } from './pbrAssets.js';
import { applyLeafTranslucencyShader } from './shaders.js';

export const BIOMES = [
  { id: 'highway',   name: 'HIGHWAY',    ground: 0x4b5c49, fog: 0xdbe6f0, label: 'EXPRESSWAY HIGHWAY' },
  { id: 'jungle',    name: 'JUNGLE',     ground: 0x244d31, fog: 0x89b39d, label: 'EMERALD JUNGLE' },
  { id: 'village',   name: 'VILLAGE',    ground: 0x567d46, fog: 0xe6dac3, label: 'COUNTRYSIDE VILLAGE' },
  { id: 'smalltown', name: 'SMALL TOWN', ground: 0x525866, fog: 0xd8c8ba, label: 'MAIN STREET SMALL TOWN' },
  { id: 'city',      name: 'CITY',       ground: 0x2b303c, fog: 0x9aa9c4, label: 'METROPOLIS CITY' },
];

export const BIOME_LEN = 750; // meters per biome segment before smooth transition
export const CHUNK_LEN = 120; // meters per streamed road chunk
export const ROAD_HALF_W = 10.5;
export const BARRIER_HALF_W = 13.5;

/**
 * Deterministic hash so online players see identical props/buildings/trees at every coordinate!
 */
function detRand(seed) {
  let s = (Math.imul(seed | 0, 374761393) + 668265263) | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Pure deterministic road centerline function along distance s = -z (s >= 0 heads forward).
 * Because it is pure math, every solo player and every online peer share the EXACT same road!
 */
export function getInfiniteRoadSample(z) {
  const s = -z;
  const cx = Math.sin(s * 0.0042) * 62 + Math.sin(s * 0.0017 + 1.1) * 95 + Math.cos(s * 0.0085) * 14;
  const cy = Math.sin(s * 0.0031) * 7.5 + Math.cos(s * 0.0013 + 0.5) * 5.0;
  const dx =
    Math.cos(s * 0.0042) * 62 * 0.0042 +
    Math.cos(s * 0.0017 + 1.1) * 95 * 0.0017 -
    Math.sin(s * 0.0085) * 14 * 0.0085;
  const dy =
    Math.cos(s * 0.0031) * 7.5 * 0.0031 -
    Math.sin(s * 0.0013 + 0.5) * 5.0 * 0.0013;
  // Moving forward (-Z) => dz = -1, so ds/dz = -1 => dcx/dz = -dx
  const tx = -dx;
  const ty = -dy;
  const tz = -1;
  const invL = 1 / Math.hypot(tx, ty, tz);
  const ux = tx * invL;
  const uy = ty * invL;
  const uz = tz * invL;
  const flatLen = Math.hypot(ux, uz) || 1;
  // Right vector in XZ = tangent × up(0,1,0) = (-uz, 0, ux)
  const rx = -uz / flatLen;
  const rz = ux / flatLen;
  return { x: cx, y: cy, z, s, tx: ux, ty: uy, tz: uz, rx, rz, yaw: Math.atan2(ux, uz), pitch: Math.atan2(uy, flatLen) };
}

export function getBiomeAtZ(z) {
  const s = Math.max(0, -z);
  const idx = Math.floor(s / BIOME_LEN) % BIOMES.length;
  return { biome: BIOMES[idx], idx, km: s / 1000, local: s % BIOME_LEN };
}

function createWindowTex(bg = '#1e293b', litColor = '#fef08a', cols = 4, rows = 8) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 128, 256);
  const cw = 128 / cols;
  const rh = 256 / rows;
  for (let r = 0; r < rows; r++) {
    for (let cl = 0; cl < cols; cl++) {
      const lit = ((r * 13 + cl * 29) % 5) !== 0;
      ctx.fillStyle = lit ? litColor : '#0f172a';
      ctx.fillRect(cl * cw + 5, r * rh + 6, cw - 10, rh - 12);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData = { shared: true };
  return tex;
}

function createHighwaySignTex(nextLabel) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#065f46';
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, 496, 112);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 34px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`↑  NEXT: ${nextLabel}`, 256, 62);
  ctx.fillStyle = '#fde047';
  ctx.font = 'bold 22px monospace';
  ctx.fillText('ENDLESS ROAD  •  FREE EXPLORE', 256, 98);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Manages streaming deterministic road chunks spanning Highway -> Jungle -> Village -> Small Town -> City forever!
 */
export class InfiniteRoadWorld {
  constructor(scene, csm = null, atmosphere = null) {
    this.scene = scene;
    this.csm = csm;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.chunks = new Map();
    this.repairPads = [];
    this.uTime = { value: 0 };

    const sunDir = new THREE.Vector3(...(atmosphere?.sunDirection || [0.5, 0.3, -0.82])).normalize();
    const isWet = Boolean(atmosphere?.wetness > 0);
    this.isNight = Boolean(atmosphere?.isNight);

    // Dynamic sky dome
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(atmosphere?.skyTop ?? 0x1e4e8c) },
        midColor: { value: new THREE.Color(atmosphere?.skyMid ?? 0xee8555) },
        bottomColor: { value: new THREE.Color(atmosphere?.skyHorizon ?? 0xffd28a) },
        sunColor: { value: new THREE.Color(atmosphere?.sunColor ?? 0xfff4c4) },
        sunDir: { value: sunDir },
      },
      vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position,1.0); }`,
      fragmentShader: `
        uniform vec3 topColor, midColor, bottomColor, sunColor, sunDir;
        varying vec3 vD;
        void main(){
          float h = clamp(vD.y, 0.0, 1.0);
          vec3 col = mix(bottomColor, midColor, smoothstep(0.0, 0.25, h));
          col = mix(col, topColor, smoothstep(0.22, 0.85, h));
          float sd = max(dot(normalize(vD), normalize(sunDir)), 0.0);
          col += sunColor * pow(sd, 8.0) * 0.42;
          col = mix(col, vec3(2.4, 2.0, 1.5), smoothstep(0.996, 0.9985, sd));
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1150, 28, 16), skyMat);
    this.group.add(this.sky);

    this.fog = new THREE.Fog(atmosphere?.fogColor ?? 0xdbe6f0, isWet ? 110 : 180, isWet ? 520 : 880);
    scene.fog = this.fog;

    this.hemi = new THREE.HemisphereLight(
      atmosphere?.hemiSky ?? 0xffe8cc,
      atmosphere?.hemiGround ?? 0x3b4859,
      atmosphere?.ambientIntensity ? atmosphere.ambientIntensity * 1.45 : 1.05
    );
    this.group.add(this.hemi);

    // Shared materials (marked shared so chunk disposal never breaks active chunks)
    const roadPBR = createAsphaltPBR('#323743', 512);
    [roadPBR.map, roadPBR.normalMap, roadPBR.roughnessMap, roadPBR.aoMap, roadPBR.heightMap].forEach((t) => {
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(2, 8);
      t.userData = { shared: true };
    });
    this.roadMat = new THREE.MeshStandardMaterial({
      map: roadPBR.map,
      normalMap: roadPBR.normalMap,
      normalScale: new THREE.Vector2(isWet ? 0.08 : 0.14, isWet ? 0.08 : 0.14),
      roughness: isWet ? 0.24 : 0.86,
      metalness: isWet ? 0.22 : 0.04,
      envMapIntensity: isWet ? 1.35 : 0.65,
    });
    csm?.setupMaterial(this.roadMat);

    this.shoulderMat = new THREE.MeshStandardMaterial({ color: 0x6b7280, roughness: 0.92 });
    this.guardMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.68, roughness: 0.38, side: THREE.DoubleSide });
    this.dashMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
    this.edgeMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
    this.poleMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.65, roughness: 0.4 });
    this.lampMat = new THREE.MeshBasicMaterial({ color: this.isNight ? 0xfef08a : 0xfff8dc });

    const barkPBR = createBarkPBR(false, 128);
    barkPBR.map.userData = { shared: true };
    barkPBR.normalMap.userData = { shared: true };
    this.trunkMat = new THREE.MeshStandardMaterial({ map: barkPBR.map, normalMap: barkPBR.normalMap, roughness: 0.94 });
    const leafTex = createLeafClusterTexture(false);
    leafTex.userData = { shared: true };
    this.leafMat = new THREE.MeshStandardMaterial({ map: leafTex, alphaTest: 0.32, side: THREE.DoubleSide, roughness: 0.68 });
    applyLeafTranslucencyShader(this.leafMat, sunDir, 0x86efac, this.uTime);

    this.cityWinTexA = createWindowTex('#1e293b', '#fef08a', 4, 8);
    this.cityWinTexB = createWindowTex('#172554', '#7dd3fc', 4, 10);
    this.cityMatA = new THREE.MeshStandardMaterial({ map: this.cityWinTexA, emissiveMap: this.cityWinTexA, emissive: 0xffffff, emissiveIntensity: this.isNight ? 0.9 : 0.25, roughness: 0.22, metalness: 0.55 });
    this.cityMatB = new THREE.MeshStandardMaterial({ map: this.cityWinTexB, emissiveMap: this.cityWinTexB, emissive: 0xffffff, emissiveIntensity: this.isNight ? 0.95 : 0.28, roughness: 0.18, metalness: 0.72 });
    this.townWinTex = createWindowTex('#78716c', '#fde68a', 3, 2);
    this.townMatA = new THREE.MeshStandardMaterial({ map: this.townWinTex, emissiveMap: this.townWinTex, emissive: 0xffe4b5, emissiveIntensity: this.isNight ? 0.8 : 0.16, roughness: 0.65 });
    this.repairCrossMat = new THREE.MeshStandardMaterial({ color: 0x34d399, emissive: 0x10b981, emissiveIntensity: 2.2 });

    // Seed initial horizon chunks around z = 0
    this.update(0, 0);
  }

  buildChunk(chunkIdx) {
    const zStart = -chunkIdx * CHUNK_LEN;
    const zMid = zStart - CHUNK_LEN * 0.5;
    const { biome } = getBiomeAtZ(zMid);
    const rand = detRand(chunkIdx * 92821 + 1337);
    const grp = new THREE.Group();
    const segs = 12;

    // 1) Curved ribbons for Asphalt, Shoulders, Ground skirts & Guardrails
    const rPos = [], rUv = [], rIdx = [];
    const gPos = [], gIdx = [];
    const wPosL = [], wPosR = [], wIdx = [];
    const samples = [];
    for (let i = 0; i <= segs; i++) {
      const z = zStart - (i / segs) * CHUNK_LEN;
      const sm = getInfiniteRoadSample(z);
      samples.push(sm);
      const v = i / segs;
      rPos.push(
        sm.x - sm.rx * ROAD_HALF_W, sm.y + 0.04, sm.z - sm.rz * ROAD_HALF_W,
        sm.x + sm.rx * ROAD_HALF_W, sm.y + 0.04, sm.z + sm.rz * ROAD_HALF_W
      );
      rUv.push(0, v, 1, v);
      gPos.push(
        sm.x - sm.rx * 220, sm.y - 0.55, sm.z - sm.rz * 220,
        sm.x + sm.rx * 220, sm.y - 0.55, sm.z + sm.rz * 220
      );
      wPosL.push(
        sm.x - sm.rx * BARRIER_HALF_W, sm.y - 0.1, sm.z - sm.rz * BARRIER_HALF_W,
        sm.x - sm.rx * BARRIER_HALF_W, sm.y + 1.05, sm.z - sm.rz * BARRIER_HALF_W
      );
      wPosR.push(
        sm.x + sm.rx * BARRIER_HALF_W, sm.y - 0.1, sm.z + sm.rz * BARRIER_HALF_W,
        sm.x + sm.rx * BARRIER_HALF_W, sm.y + 1.05, sm.z + sm.rz * BARRIER_HALF_W
      );
    }
    for (let i = 0; i < segs; i++) {
      const a = i * 2;
      rIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      gIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      wIdx.push(a, a + 2, a + 1, a + 2, a + 3, a + 1);
    }

    const mkGeo = (pos, idx, uv = null) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      return g;
    };

    const roadMesh = new THREE.Mesh(mkGeo(rPos, rIdx, rUv), this.roadMat);
    roadMesh.receiveShadow = true;
    const groundMat = new THREE.MeshStandardMaterial({ color: biome.ground, roughness: 0.96, side: THREE.DoubleSide });
    const groundMesh = new THREE.Mesh(mkGeo(gPos, gIdx), groundMat);
    groundMesh.receiveShadow = true;
    grp.add(roadMesh, groundMesh);
    grp.add(new THREE.Mesh(mkGeo(wPosL, wIdx), this.guardMat));
    grp.add(new THREE.Mesh(mkGeo(wPosR, wIdx), this.guardMat));

    // Lane dashes & white edge lines built as continuous smooth curved ribbons (zero diagonal overlap!)
    const ePosL = [], ePosR = [], eIdx = [];
    for (let i = 0; i <= segs; i++) {
      const sm = samples[i];
      const hw = ROAD_HALF_W - 0.65;
      const lw = 0.14;
      ePosL.push(
        sm.x - sm.rx * (hw + lw), sm.y + 0.08, sm.z - sm.rz * (hw + lw),
        sm.x - sm.rx * (hw - lw), sm.y + 0.08, sm.z - sm.rz * (hw - lw)
      );
      ePosR.push(
        sm.x + sm.rx * (hw - lw), sm.y + 0.08, sm.z + sm.rz * (hw - lw),
        sm.x + sm.rx * (hw + lw), sm.y + 0.08, sm.z + sm.rz * (hw + lw)
      );
    }
    for (let i = 0; i < segs; i++) {
      const a = i * 2;
      eIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    grp.add(new THREE.Mesh(mkGeo(ePosL, eIdx), this.edgeMat));
    grp.add(new THREE.Mesh(mkGeo(ePosR, eIdx), this.edgeMat));

    // Crisp dashed yellow centerline ribbons aligned perfectly along the curve tangent!
    for (let i = 0; i < segs; i += 2) {
      const s0 = samples[i];
      const s1 = samples[Math.min(segs, i + 1)];
      const cw = 0.16;
      const cPos = [
        s0.x - s0.rx * cw, s0.y + 0.085, s0.z - s0.rz * cw,
        s0.x + s0.rx * cw, s0.y + 0.085, s0.z + s0.rz * cw,
        s1.x - s1.rx * cw, s1.y + 0.085, s1.z - s1.rz * cw,
        s1.x + s1.rx * cw, s1.y + 0.085, s1.z + s1.rz * cw,
      ];
      grp.add(new THREE.Mesh(mkGeo(cPos, [0, 1, 2, 1, 3, 2]), this.dashMat));
    }

    // Street lamps every 24m + Roadside emerald Repair Bay every 8 chunks (~960m)!
    for (let i = 1; i < segs; i += 3) {
      const sm = samples[i];
      for (const s of [-1, 1]) {
        const px = sm.x + sm.rx * s * (BARRIER_HALF_W + 0.6);
        const pz = sm.z + sm.rz * s * (BARRIER_HALF_W + 0.6);
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 7.6, 5), this.poleMat);
        pole.position.set(px, sm.y + 3.8, pz);
        const bulb = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.25, 0.45), this.lampMat);
        bulb.position.set(px - sm.rx * s * 0.9, sm.y + 7.5, pz - sm.rz * s * 0.9);
        grp.add(pole, bulb);
      }
    }

    let repairPad = null;
    if (chunkIdx > 0 && chunkIdx % 7 === 0) {
      const i0 = Math.floor(segs * 0.5);
      const s0 = samples[i0];
      const s1 = samples[Math.min(segs, i0 + 2)];
      const lat0 = ROAD_HALF_W - 6.0;
      const lat1 = ROAD_HALF_W - 0.8;
      const pPos = [
        s0.x + s0.rx * lat0, s0.y + 0.09, s0.z + s0.rz * lat0,
        s0.x + s0.rx * lat1, s0.y + 0.09, s0.z + s0.rz * lat1,
        s1.x + s1.rx * lat0, s1.y + 0.09, s1.z + s1.rz * lat0,
        s1.x + s1.rx * lat1, s1.y + 0.09, s1.z + s1.rz * lat1,
      ];
      const pad = new THREE.Mesh(mkGeo(pPos, [0, 1, 2, 1, 3, 2]), new THREE.MeshBasicMaterial({ color: 0x10b981, transparent: true, opacity: 0.44, side: THREE.DoubleSide }));
      const px = (s0.x + s1.x) * 0.5 + s0.rx * ((lat0 + lat1) * 0.5);
      const pz = (s0.z + s1.z) * 0.5 + s0.rz * ((lat0 + lat1) * 0.5);
      const beacon = new THREE.Group();
      beacon.position.set(px + s0.rx * 3.8, s0.y + 4.4, pz + s0.rz * 3.8);
      beacon.add(new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.72, 0.5), this.repairCrossMat));
      beacon.add(new THREE.Mesh(new THREE.BoxGeometry(0.72, 2.6, 0.5), this.repairCrossMat));
      grp.add(pad, beacon);
      repairPad = { x: px, z: pz, y: s0.y, r: 9.0, beacon, cooldown: 0 };
    }

    // 2) BIOME-SPECIFIC ROADSIDE SCENERY!
    const nextBiome = BIOMES[(Math.floor(Math.max(0, -zMid) / BIOME_LEN) + 1) % BIOMES.length];
    if (biome.id === 'highway') {
      // Overhead steel green highway sign gantries + distant hillside wind turbines!
      if (chunkIdx % 2 === 0) {
        const sm = samples[6];
        const g = new THREE.Group();
        g.position.set(sm.x, sm.y, sm.z);
        g.rotation.y = sm.yaw;
        for (const s of [-1, 1]) {
          g.add(new THREE.Mesh(new THREE.BoxGeometry(0.8, 9.2, 0.8), this.poleMat).translateX(s * 14.5).translateY(4.6));
        }
        g.add(new THREE.Mesh(new THREE.BoxGeometry(29.8, 0.8, 0.8), this.poleMat).translateY(9.0));
        const signTex = createHighwaySignTex(nextBiome.name);
        // Local +Z faces along road forward (-Z) after g.rotation.y = sm.yaw, so front facing approaching cars is local -Z rotated PI!
        const sign = new THREE.Mesh(new THREE.PlaneGeometry(16, 4.0), new THREE.MeshBasicMaterial({ map: signTex }));
        sign.position.set(0, 9.0, -0.55);
        sign.rotation.y = Math.PI;
        const signBack = new THREE.Mesh(new THREE.PlaneGeometry(16, 4.0), new THREE.MeshStandardMaterial({ color: 0x064e3b }));
        signBack.position.set(0, 9.0, 0.55);
        g.add(sign, signBack);
        grp.add(g);
      }
      for (let k = 0; k < 4; k++) {
        const sm = samples[Math.floor(rand() * segs)];
        const side = k % 2 === 0 ? -1 : 1;
        const d = 52 + rand() * 65;
        const wtGrp = new THREE.Group();
        const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.45 });
        wtGrp.add(new THREE.Mesh(new THREE.CylinderGeometry(0.5, 1.25, 34, 6), whiteMat).translateY(17));
        const hub = new THREE.Group();
        hub.position.set(0, 34, 1.2);
        for (let b = 0; b < 3; b++) {
          const piv = new THREE.Group();
          piv.rotation.z = (b * Math.PI * 2) / 3 + k * 0.5;
          piv.add(new THREE.Mesh(new THREE.BoxGeometry(0.65, 12.5, 0.18), whiteMat).translateY(6.2));
          hub.add(piv);
        }
        wtGrp.add(hub);
        wtGrp.position.set(sm.x + sm.rx * side * d, sm.y - 1, sm.z + sm.rz * side * d);
        wtGrp.rotation.y = sm.yaw + Math.PI;
        grp.add(wtGrp);
      }
    } else if (biome.id === 'jungle') {
      // Dense towering jungle palms, layered green canopies & mossy boulders!
      for (let k = 0; k < 24; k++) {
        const sm = samples[Math.floor(rand() * segs)];
        const side = k % 2 === 0 ? -1 : 1;
        const d = 18 + rand() * 58;
        const sc = 0.85 + rand() * 0.9;
        const tx = sm.x + sm.rx * side * d;
        const tz = sm.z + sm.rz * side * d;
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.24 * sc, 0.45 * sc, 10 * sc, 6), this.trunkMat);
        trunk.position.set(tx, sm.y + 4.8 * sc, tz);
        const crown = new THREE.Mesh(new THREE.PlaneGeometry(7.5 * sc, 7.5 * sc), this.leafMat);
        crown.position.set(tx, sm.y + 9.8 * sc, tz);
        crown.rotation.set(0.35, rand() * Math.PI, 0);
        const crown2 = crown.clone();
        crown2.rotation.y += 1.57;
        grp.add(trunk, crown, crown2);
      }
      for (let b = 0; b < 6; b++) {
        const sm = samples[Math.floor(rand() * segs)];
        const side = b % 2 === 0 ? -1 : 1;
        const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(3.2 + rand() * 2.5, 1), new THREE.MeshStandardMaterial({ color: 0x3b4d3e, roughness: 0.95 }));
        rock.position.set(sm.x + sm.rx * side * (22 + rand() * 20), sm.y + 1.0, sm.z + sm.rz * side * (22 + rand() * 20));
        grp.add(rock);
      }
    } else if (biome.id === 'village') {
      // Cozy countryside cottages with pitched terracotta roofs, warm lit windows & oak trees!
      const roofPalette = [0xb45309, 0x9a3412, 0x7f1d1d, 0x334155];
      for (let k = 0; k < 8; k++) {
        const sm = samples[Math.min(segs, Math.floor((k / 8) * segs))];
        const side = k % 2 === 0 ? -1 : 1;
        const d = 26 + rand() * 22;
        const hGrp = new THREE.Group();
        const walls = new THREE.Mesh(new THREE.BoxGeometry(9.5, 5.2, 8.2), this.townMatA);
        walls.position.y = 2.6;
        const roof = new THREE.Mesh(new THREE.ConeGeometry(7.6, 4.2, 4), new THREE.MeshStandardMaterial({ color: roofPalette[k % roofPalette.length], roughness: 0.85 }));
        roof.rotation.y = Math.PI / 4;
        roof.position.y = 7.3;
        hGrp.add(walls, roof);
        hGrp.position.set(sm.x + sm.rx * side * d, sm.y, sm.z + sm.rz * side * d);
        hGrp.rotation.y = sm.yaw + (rand() - 0.5) * 0.25;
        grp.add(hGrp);
      }
      for (let k = 0; k < 10; k++) {
        const sm = samples[Math.floor(rand() * segs)];
        const side = rand() > 0.5 ? 1 : -1;
        const d = 18 + rand() * 34;
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.45, 5.5, 6), this.trunkMat);
        trunk.position.set(sm.x + sm.rx * side * d, sm.y + 2.5, sm.z + sm.rz * side * d);
        const foliage = new THREE.Mesh(new THREE.DodecahedronGeometry(3.5, 1), new THREE.MeshStandardMaterial({ color: 0x3f7d3a, roughness: 0.88 }));
        foliage.position.set(trunk.position.x, sm.y + 6.5, trunk.position.z);
        grp.add(trunk, foliage);
      }
    } else if (biome.id === 'smalltown') {
      // Main street storefronts, colorful awnings, cozy brick shops & clock tower!
      const awnings = [0xdc2626, 0x0ea5e9, 0xf59e0b, 0x10b981, 0xec4899];
      for (let k = 0; k < 10; k++) {
        const sm = samples[Math.min(segs, Math.floor((k / 10) * segs))];
        const side = k % 2 === 0 ? -1 : 1;
        const d = 22.5 + rand() * 4;
        const h = 7.5 + rand() * 6;
        const shop = new THREE.Group();
        const block = new THREE.Mesh(new THREE.BoxGeometry(10.5, h, 14), k % 2 === 0 ? this.townMatA : this.cityMatA);
        block.position.y = h * 0.5;
        const awning = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.6, 12.2), new THREE.MeshStandardMaterial({ color: awnings[k % awnings.length], roughness: 0.5 }));
        awning.position.set(-side * 5.8, 3.2, 0);
        shop.add(block, awning);
        shop.position.set(sm.x + sm.rx * side * d, sm.y, sm.z + sm.rz * side * d);
        shop.rotation.y = sm.yaw;
        grp.add(shop);
      }
      if (chunkIdx % 3 === 0) {
        const sm = samples[6];
        const tower = new THREE.Mesh(new THREE.BoxGeometry(6.5, 28, 6.5), this.townMatA);
        tower.position.set(sm.x + sm.rx * 32, sm.y + 14, sm.z + sm.rz * 32);
        const cap = new THREE.Mesh(new THREE.ConeGeometry(5.5, 7, 4), new THREE.MeshStandardMaterial({ color: 0x334155 }));
        cap.rotation.y = Math.PI / 4;
        cap.position.set(tower.position.x, sm.y + 31.5, tower.position.z);
        grp.add(tower, cap);
      }
    } else {
      // METROPOLIS CITY: soaring lit glass skyscrapers, overhead skybridges & neon signs!
      const neonCols = [0x22d3ee, 0xf472b6, 0xfacc15, 0xa855f7];
      for (let k = 0; k < 12; k++) {
        const sm = samples[Math.min(segs, Math.floor((k / 12) * segs))];
        const side = k % 2 === 0 ? -1 : 1;
        const d = 26 + rand() * 34;
        const bw = 13 + rand() * 11;
        const bd = 13 + rand() * 10;
        const bh = 38 + rand() * 88;
        const tower = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), k % 2 === 0 ? this.cityMatA : this.cityMatB);
        tower.position.set(sm.x + sm.rx * side * d, sm.y + bh * 0.5 - 1, sm.z + sm.rz * side * d);
        tower.rotation.y = sm.yaw;
        const strip = new THREE.Mesh(
          new THREE.BoxGeometry(0.6, bh * 0.72, 0.6),
          new THREE.MeshBasicMaterial({ color: neonCols[k % neonCols.length] })
        );
        strip.position.set(tower.position.x - sm.rx * side * (bw * 0.52), sm.y + bh * 0.45, tower.position.z - sm.rz * side * (bw * 0.52));
        grp.add(tower, strip);
      }
      if (chunkIdx % 2 === 0) {
        const sm = samples[6];
        const bridge = new THREE.Mesh(new THREE.BoxGeometry(46, 3.6, 5.2), this.cityMatB);
        bridge.position.set(sm.x, sm.y + 18, sm.z);
        bridge.rotation.y = sm.yaw;
        grp.add(bridge);
      }
    }

    this.group.add(grp);
    return { idx: chunkIdx, grp, repairPad, biome };
  }

  disposeChunk(chunk) {
    this.group.remove(chunk.grp);
    chunk.grp.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const ms = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of ms) {
          if (m === this.roadMat || m === this.shoulderMat || m === this.guardMat || m === this.dashMat || m === this.edgeMat || m === this.poleMat || m === this.lampMat || m === this.trunkMat || m === this.leafMat || m === this.cityMatA || m === this.cityMatB || m === this.townMatA || m === this.repairCrossMat) continue;
          if (m.map && !m.map.userData?.shared) m.map.dispose();
          m.dispose();
        }
      }
    });
  }

  update(playerZ, timeSec = 0) {
    this.uTime.value = timeSec;
    this.sky.position.set(0, 0, playerZ);
    const curChunk = Math.floor(-playerZ / CHUNK_LEN);
    const minC = Math.max(-2, curChunk - 3);
    const maxC = curChunk + 11;

    for (let c = minC; c <= maxC; c++) {
      if (!this.chunks.has(c)) {
        this.chunks.set(c, this.buildChunk(c));
      }
    }
    for (const [idx, ch] of this.chunks) {
      if (idx < minC || idx > maxC) {
        this.disposeChunk(ch);
        this.chunks.delete(idx);
      } else if (ch.repairPad?.beacon) {
        ch.repairPad.beacon.rotation.y = timeSec * 1.9;
        ch.repairPad.beacon.position.y = ch.repairPad.y + 4.4 + Math.sin(timeSec * 3.0) * 0.45;
      }
    }

    // Smoothly shift horizon fog color to match the current biome!
    const { biome } = getBiomeAtZ(playerZ);
    this.fog.color.lerp(new THREE.Color(biome.fog), 0.03);
    return biome;
  }

  getActiveRepairPads() {
    const out = [];
    for (const ch of this.chunks.values()) {
      if (ch.repairPad) out.push(ch.repairPad);
    }
    return out;
  }

  dispose() {
    for (const ch of this.chunks.values()) this.disposeChunk(ch);
    this.chunks.clear();
    this.group.parent?.remove(this.group);
  }
}

/**
 * Clean, responsive physics step for the Infinite Road (works for solo & online human cars — NO bots!).
 */
export function stepInfiniteCar(car, input, dt, opts = null) {
  const wetness = opts?.wetness || 0;
  const hardcore = Boolean(opts?.hardcore);
  car.events.smoke = 0;
  car.events.sparks = 0;
  car.events.collision = 0;
  car.events.wallScrape = 0;
  car.events.collisionPoint = null;
  car.crashCooldown = Math.max(0, (car.crashCooldown || 0) - dt);
  car.impactJolt = Math.max(0, (car.impactJolt || 0) - dt * 3.4);
  car.stunTimer = Math.max(0, (car.stunTimer || 0) - dt);
  car.hitByPlayerTimer = Math.max(0, (car.hitByPlayerTimer || 0) - dt);
  car.repairFlash = Math.max(0, (car.repairFlash || 0) - dt * 1.9);
  car.repairCooldown = Math.max(0, (car.repairCooldown || 0) - dt);
  car.wallHitIntensity = Math.max(0, (car.wallHitIntensity || 0) - dt * 4.2);
  car.repairing = false;

  const spec = car.spec;
  const dmg = car.damage || 0;
  const dmgMul = hardcore && dmg > 0.35 ? Math.max(0.62, 1 - (dmg - 0.35) * 0.58) : (dmg > 0.78 ? 0.85 : 1.0);
  const maxSpd = spec.maxSpeed * dmgMul * (car.boostTimer > 0 ? 1.28 : 1.0);
  const accel = spec.accel * (car.boostTimer > 0 ? 1.55 : 1.0);

  if (input.nitro && car.nitro > 4 && input.throttle >= 0) {
    car.nitro = Math.max(0, car.nitro - dt * 32);
    car.boostTimer = Math.max(car.boostTimer, 0.14);
  } else {
    car.nitro = Math.min(100, car.nitro + dt * (car.drifting ? 18 : 6.5));
  }
  if (car.boostTimer > 0) car.boostTimer = Math.max(0, car.boostTimer - dt);

  car.steerVisual = THREE.MathUtils.lerp(car.steerVisual, input.steer, Math.min(1, dt * 11));
  car.braking = input.brake > 0.1;

  const sinY = Math.sin(car.yaw), cosY = Math.cos(car.yaw);
  const rx = -cosY, rz = sinY;
  let vFwd = car.vx * sinY + car.vz * cosY;
  let vLat = car.vx * rx + car.vz * rz;
  car.drifting = input.drift && Math.abs(vFwd) > 16;

  if (input.throttle > 0) {
    vFwd += input.throttle * accel * Math.max(0.24, 1 - Math.abs(vFwd) / (maxSpd * 1.15)) * dt;
    if (vFwd > maxSpd) vFwd = THREE.MathUtils.lerp(vFwd, maxSpd, Math.min(1, dt * 4));
  } else if (input.brake > 0) {
    if (vFwd > 1.0) vFwd -= input.brake * spec.brake * (1 - wetness * 0.2) * dt;
    else vFwd = Math.max(-22, vFwd - input.brake * 20 * dt);
  } else {
    vFwd *= Math.exp(-dt * 0.72);
  }

  const steerScale = THREE.MathUtils.clamp(Math.abs(vFwd) / 14, 0, 1);
  car.yaw += (-input.steer * spec.turnRate * (car.drifting ? 1.38 : 1.0) * steerScale * (vFwd >= -0.5 ? 1 : -1) + (car.spinVel || 0)) * dt;
  if (Math.abs(car.spinVel || 0) > 0.01) car.spinVel *= Math.exp(-dt * 4.5);
  else car.spinVel = 0;

  vLat *= Math.exp(-(car.drifting ? 2.6 : 9.2) * (1 - wetness * 0.28) * dt);
  if (car.drifting) { car.events.smoke = 1.0; car.events.sparks = 1; }

  const nSin = Math.sin(car.yaw), nCos = Math.cos(car.yaw);
  car.vx = nSin * vFwd + -nCos * vLat;
  car.vz = nCos * vFwd + nSin * vLat;
  car.speed = vFwd;
  car.vLat = vLat;

  car.x += car.vx * dt;
  car.z = Math.min(20, car.z + car.vz * dt); // keep inside forward highway start

  const sm = getInfiniteRoadSample(car.z);
  const dx = car.x - sm.x;
  const maxLat = BARRIER_HALF_W - 1.35;
  if (Math.abs(dx) > maxLat) {
    const sign = Math.sign(dx);
    const vOut = car.vx * sign;
    car.x = sm.x + sign * maxLat;
    if (vOut > 0.4) {
      car.vx *= -0.35;
      car.vz *= 0.92;
      car.speed = car.vx * nSin + car.vz * nCos;
      car.events.sparks = 1;
      if (vOut >= 4.5 && (car.crashCooldown || 0) <= 0) {
        const col = THREE.MathUtils.clamp((vOut - 3.2) / 22, 0.2, 1.0);
        car.events.collision = col;
        car.events.collisionPoint = new THREE.Vector3(car.x + sign * 1.0, car.y + 0.55, car.z);
        car.wallHitIntensity = col;
        car.crashCooldown = 0.42;
        car.impactJolt = col;
        car.impactSide = -sign;
      } else {
        car.events.wallScrape = 0.45;
      }
    }
  }

  car.y = THREE.MathUtils.lerp(car.y, sm.y, Math.min(1, dt * 24));
  car.pitchSlope = THREE.MathUtils.lerp(car.pitchSlope, -sm.pitch, Math.min(1, dt * 10));
  car.bodyRoll = THREE.MathUtils.lerp(car.bodyRoll, -input.steer * 0.085, Math.min(1, dt * 8));
  car.bodyPitch = THREE.MathUtils.lerp(car.bodyPitch, car.braking ? 0.042 : car.boostTimer > 0 ? -0.04 : 0, dt * 8);
  car.wheelSpin += (vFwd / 0.39) * dt;
  car.progress = Math.max(0, -car.z) / 1000;
  car.totalProgress = car.progress;
}
