import * as THREE from 'three';
import { chainOnBeforeCompile } from './shaders.js';

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const JACKET_COLORS = [
  0xdc2626, // Racing crimson
  0x2563eb, // Cobalt team tee
  0xf8fafc, // Crisp white polo
  0xf59e0b, // Sunburst amber
  0x10b981, // Emerald jacket
  0x1e293b, // Navy hoodie
  0x9333ea, // Violet jersey
  0xf97316, // Papaya orange
  0x0ea5e9, // Sky blue
  0xec4899, // Coral pink
  0x475569, // Slate pullover
  0xeab308, // Championship gold
  0x64748b, // Heather grey
  0x991b1b, // Burgundy
];

const PANTS_COLORS = [0x1e293b, 0x334155, 0x293855, 0x3f3f46, 0x4b5563, 0x1c1917, 0x57534e];
const SKIN_TONES = [0xf5cfa8, 0xe8b891, 0xd49c70, 0xb87b4e, 0x8d5524, 0x623b1c, 0xf2d2b6];
const HAIR_CAP_COLORS = [0x1c1917, 0x3b2618, 0x6b4423, 0xb48a55, 0xdc2626, 0x2563eb, 0xf8fafc, 0x0f172a, 0x9ca3af];
const FLAG_COLORS = [0xff2e43, 0xfacc15, 0x0ea5e9, 0x10b981, 0xf8fafc, 0xf97316];

/**
 * Adds lively per-instance GPU cheering bounce, stadium wave & arm sway with ZERO CPU cost.
 */
function applyCrowdAnimShader(mat, uTime, amp = 0.09, waveMode = 'body') {
  chainOnBeforeCompile(mat, `crowd-${waveMode}-${amp}`, (shader) => {
    shader.uniforms.uCrowdTime = uTime;
    shader.uniforms.uCrowdAmp = { value: amp };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uCrowdTime;
        uniform float uCrowdAmp;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 cOrigin = vec3(0.0);
        #ifdef USE_INSTANCING
          cOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #endif
        float phase = cOrigin.z * 0.42 + cOrigin.x * 1.13;
        float excite = sin(uCrowdTime * 1.2 + cOrigin.z * 0.22) * 0.5 + 0.5;
        float wave = sin(uCrowdTime * 4.8 + phase * 3.1);
        if (${waveMode === 'arm' ? 'true' : 'false'}) {
          float topMask = clamp(position.y + 0.2, 0.0, 1.0);
          transformed.y += max(0.0, wave) * uCrowdAmp * 1.9 * topMask * (0.5 + excite);
          transformed.x += sin(uCrowdTime * 6.2 + phase * 5.0) * uCrowdAmp * 0.75 * topMask;
        } else if (${waveMode === 'flag' ? 'true' : 'false'}) {
          float pin = clamp(uv.x, 0.0, 1.0);
          transformed.z += sin(uCrowdTime * 7.5 + phase * 4.0 + pin * 5.0) * 0.22 * pin;
          transformed.y += cos(uCrowdTime * 5.2 + phase * 2.5) * 0.08 * pin;
        } else {
          // Stadium cheering bob + subtle rolling Mexican wave!
          float mex = pow(max(0.0, sin(uCrowdTime * 0.9 - cOrigin.z * 0.14)), 6.0);
          transformed.y += (abs(wave) * uCrowdAmp * (0.45 + 0.55 * excite)) + mex * 0.24;
          transformed.x += sin(uCrowdTime * 2.2 + phase * 2.0) * uCrowdAmp * 0.28;
        }`
      );
  });
}

/**
 * Builds a complete 3D multi-tier concrete grandstand interior:
 *  - Stepped concrete bleacher risers + center/side stair aisles w/ yellow safety nosing
 *  - Front concrete parapet wall + tubular steel railing
 *  - Individual molded stadium seats (alternating team color stripes)
 *  - Hundreds of diverse 3D spectators (legs, jackets, heads, caps/hair, cheering arms, mini flags!)
 *  - Flickering DSLR camera flash sparkles synced to frame time!
 */
export function buildDetailedGrandstandInterior(standGroup, { len, csm, uTime, seed = 101 }) {
  const rand = seededRand(seed);
  const rows = 7;
  const stepDepth = 1.04;
  const stepHeight = 0.70;
  const frontX = 4.25;
  const baseY = 1.48;

  const concreteMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.88, metalness: 0.04 });
  const riserDarkMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.92 });
  const railMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.35, metalness: 0.78 });
  const yellowMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.55 });
  csm?.setupMaterial(concreteMat);
  csm?.setupMaterial(riserDarkMat);

  // 1) Stepped concrete bleacher tiers
  for (let r = 0; r < rows; r++) {
    const rx = frontX - r * stepDepth;
    const ry = baseY + r * stepHeight;
    const slab = new THREE.Mesh(new THREE.BoxGeometry(stepDepth + 0.08, stepHeight, len - 0.8), r % 2 === 0 ? concreteMat : riserDarkMat);
    slab.position.set(rx, ry, 0);
    slab.receiveShadow = true;
    standGroup.add(slab);

    // Subtle step edge nosing strip
    const lip = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.08, len - 0.9), concreteMat);
    lip.position.set(rx + stepDepth * 0.48, ry + stepHeight * 0.48, 0);
    standGroup.add(lip);
  }

  // Solid rear concrete fill beneath top terrace so no hollow gaps appear from the sides
  const underFill = new THREE.Mesh(new THREE.BoxGeometry(rows * stepDepth, baseY + 1.2, len - 0.9), riserDarkMat);
  underFill.position.set(frontX - (rows * stepDepth) * 0.5 + 0.45, baseY * 0.48, 0);
  standGroup.add(underFill);

  // Vertical concrete stair aisles with yellow safety tread stripes
  const aislePositions = len > 46 ? [-len * 0.25, 0, len * 0.25] : [-len * 0.24, len * 0.24];
  for (const az of aislePositions) {
    for (let r = 0; r < rows; r++) {
      const rx = frontX - r * stepDepth;
      const ry = baseY + r * stepHeight + stepHeight * 0.52;
      const nosing = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.05, 1.55), yellowMat);
      nosing.position.set(rx + stepDepth * 0.42, ry, az);
      standGroup.add(nosing);
    }
    // Center handrail bar running up the aisle
    const railCurve = new THREE.LineCurve3(
      new THREE.Vector3(frontX + 0.4, baseY + 1.25, az),
      new THREE.Vector3(frontX - (rows - 0.5) * stepDepth, baseY + rows * stepHeight + 0.65, az)
    );
    standGroup.add(new THREE.Mesh(new THREE.TubeGeometry(railCurve, 1, 0.036, 6, false), railMat));
  }

  // Front concrete safety parapet & sleek tubular steel railing facing the track
  const parapet = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.92, len - 0.4), concreteMat);
  parapet.position.set(frontX + 0.62, baseY + 0.48, 0);
  parapet.castShadow = true;
  standGroup.add(parapet);

  const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, len - 0.6), railMat);
  topRail.position.set(frontX + 0.62, baseY + 1.34, 0);
  standGroup.add(topRail);
  for (let z = -len * 0.46; z <= len * 0.47; z += 4.2) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.45, 0.08), railMat);
    post.position.set(frontX + 0.62, baseY + 1.12, z);
    standGroup.add(post);
  }

  // 2) Compute individual seat coordinates across all rows (skipping stair aisles!)
  const seatSpacing = 0.88;
  const seatSpots = [];
  const halfLen = len * 0.5 - 1.35;
  for (let r = 0; r < rows; r++) {
    const rx = frontX - r * stepDepth;
    const ry = baseY + r * stepHeight + stepHeight * 0.5;
    for (let z = -halfLen; z <= halfLen; z += seatSpacing) {
      let inAisle = false;
      for (const az of aislePositions) {
        if (Math.abs(z - az) < 1.05) {
          inAisle = true;
          break;
        }
      }
      if (inAisle) continue;
      seatSpots.push({ x: rx, y: ry, z, row: r });
    }
  }

  // Molded stadium seats (alternating team color pattern!)
  const seatMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.48, metalness: 0.06 });
  const seatGeo = new THREE.BoxGeometry(0.46, 0.08, 0.54);
  const backGeo = new THREE.BoxGeometry(0.08, 0.48, 0.54);
  const seatInst = new THREE.InstancedMesh(seatGeo, seatMat, seatSpots.length);
  const backInst = new THREE.InstancedMesh(backGeo, seatMat, seatSpots.length);
  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();

  for (let i = 0; i < seatSpots.length; i++) {
    const s = seatSpots[i];
    dummy.position.set(s.x + 0.06, s.y + 0.28, s.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    seatInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(s.x - 0.16, s.y + 0.52, s.z);
    dummy.updateMatrix();
    backInst.setMatrixAt(i, dummy.matrix);

    // Stadium wave color striping (crimson, white, navy)
    const band = Math.floor((s.z + halfLen) / 8) % 3;
    const seatHex = s.row === 3 ? 0xf8fafc : band === 0 ? 0xdc2626 : band === 1 ? 0x1e3a8a : 0xe2e8f0;
    cTmp.setHex(seatHex);
    seatInst.setColorAt(i, cTmp);
    backInst.setColorAt(i, cTmp);
  }
  seatInst.instanceMatrix.needsUpdate = true;
  backInst.instanceMatrix.needsUpdate = true;
  if (seatInst.instanceColor) seatInst.instanceColor.needsUpdate = true;
  if (backInst.instanceColor) backInst.instanceColor.needsUpdate = true;
  standGroup.add(seatInst, backInst);

  // 3) Populate 3D Articulated Spectators (~84% stadium occupancy!)
  const fans = [];
  for (const s of seatSpots) {
    if (rand() < 0.16) continue;
    fans.push({
      x: s.x + 0.05 + (rand() - 0.5) * 0.08,
      y: s.y,
      z: s.z + (rand() - 0.5) * 0.1,
      standing: s.row === 0 ? rand() < 0.65 : rand() < 0.34,
      cheering: rand() < 0.42,
      hasFlag: rand() < 0.08,
      hasCap: rand() < 0.48,
      scale: 0.9 + rand() * 0.22,
      yawJitter: (rand() - 0.5) * 0.32,
      jacket: JACKET_COLORS[Math.floor(rand() * JACKET_COLORS.length)],
      pants: PANTS_COLORS[Math.floor(rand() * PANTS_COLORS.length)],
      skin: SKIN_TONES[Math.floor(rand() * SKIN_TONES.length)],
      hair: HAIR_CAP_COLORS[Math.floor(rand() * HAIR_CAP_COLORS.length)],
      flag: FLAG_COLORS[Math.floor(rand() * FLAG_COLORS.length)],
    });
  }

  return populateCrowdMeshes(standGroup, fans, uTime, rand);
}

/**
 * Populates a group with reusable articulated 3D spectators + cheering arms + mini flags + camera flashes!
 * Can be called for grandstands, pit roof terraces, and Race Control viewing decks!
 */
export function populateCrowdMeshes(parent, fans, uTime, rand = seededRand(777)) {
  if (!fans.length) return [];
  const count = fans.length;

  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65 });
  const capMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 });
  const armMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.76 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
  const flagMat = new THREE.MeshStandardMaterial({ color: 0xffffff, side: THREE.DoubleSide, roughness: 0.65 });

  applyCrowdAnimShader(bodyMat, uTime, 0.05, 'body');
  applyCrowdAnimShader(skinMat, uTime, 0.05, 'body');
  applyCrowdAnimShader(capMat, uTime, 0.05, 'body');
  applyCrowdAnimShader(pantsMat, uTime, 0.05, 'body');
  applyCrowdAnimShader(armMat, uTime, 0.08, 'arm');
  applyCrowdAnimShader(flagMat, uTime, 0.08, 'flag');

  // Sculpted stylized human proportions (overlapping torso-to-pelvis-to-leg joints = zero gaps!)
  const torsoGeo = new THREE.CapsuleGeometry(0.185, 0.34, 4, 8);
  const headGeo = new THREE.SphereGeometry(0.135, 10, 8);
  const capGeo = new THREE.SphereGeometry(0.142, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.56);
  const legGeo = new THREE.BoxGeometry(0.15, 0.58, 0.17);
  const armGeo = new THREE.CapsuleGeometry(0.055, 0.34, 3, 6);
  const flagGeo = new THREE.PlaneGeometry(0.56, 0.32, 4, 1);
  flagGeo.translate(0.28, 0, 0);

  const torsos = new THREE.InstancedMesh(torsoGeo, bodyMat, count);
  const heads = new THREE.InstancedMesh(headGeo, skinMat, count);
  const caps = new THREE.InstancedMesh(capGeo, capMat, count);
  const legs = new THREE.InstancedMesh(legGeo, pantsMat, count * 2);
  const arms = new THREE.InstancedMesh(armGeo, armMat, count * 2);

  const flagFans = fans.filter((f) => f.hasFlag);
  const flags = flagFans.length > 0 ? new THREE.InstancedMesh(flagGeo, flagMat, flagFans.length) : null;

  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();
  let legIdx = 0;
  let armIdx = 0;
  let flagIdx = 0;

  // Track subtle DSLR camera flash anchor positions
  const flashPositions = [];

  for (let i = 0; i < count; i++) {
    const f = fans[i];
    const s = f.scale;
    const faceYaw = Math.PI / 2 + f.yawJitter; // face +X toward track!
    const hipY = f.y + (f.standing ? 0.54 * s : 0.40 * s);
    const cosY = Math.cos(faceYaw);
    const sinY = Math.sin(faceYaw);
    // Lateral right vector relative to fan facing (sinY, cosY)
    const rx = -cosY;
    const rz = sinY;

    // Legs (bent forward when seated, solid full-height overlap into pelvis when standing!)
    for (const side of [-0.095, 0.095]) {
      const lx = f.x + rx * side * s + (f.standing ? 0 : sinY * 0.16 * s);
      const lz = f.z + rz * side * s + (f.standing ? 0 : cosY * 0.16 * s);
      dummy.position.set(lx, f.y + (f.standing ? 0.29 * s : 0.22 * s), lz);
      dummy.rotation.set(f.standing ? 0 : 0.08, faceYaw, 0);
      dummy.scale.set(s, f.standing ? s * 1.06 : s * 0.80, s);
      dummy.updateMatrix();
      legs.setMatrixAt(legIdx, dummy.matrix);
      cTmp.setHex(f.pants);
      legs.setColorAt(legIdx++, cTmp);
    }

    // Torso / jersey
    dummy.position.set(f.x, hipY + 0.26 * s, f.z);
    dummy.rotation.set(f.standing && f.cheering ? 0.09 : 0.02, faceYaw, 0);
    dummy.scale.set(s, s, s * 0.85);
    dummy.updateMatrix();
    torsos.setMatrixAt(i, dummy.matrix);
    cTmp.setHex(f.jacket);
    torsos.setColorAt(i, cTmp);

    // Head
    const headY = hipY + 0.66 * s;
    dummy.position.set(f.x + sinY * 0.02, headY, f.z + cosY * 0.02);
    dummy.rotation.set(0, faceYaw, 0);
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    heads.setMatrixAt(i, dummy.matrix);
    cTmp.setHex(f.skin);
    heads.setColorAt(i, cTmp);

    // Hair or Baseball Cap top
    dummy.position.set(f.x + sinY * 0.02, headY + 0.02 * s, f.z + cosY * 0.02);
    dummy.rotation.set(f.hasCap ? -0.18 : 0, faceYaw, 0);
    dummy.scale.set(s, f.hasCap ? s * 1.05 : s * 0.98, f.hasCap ? s * 1.14 : s);
    dummy.updateMatrix();
    caps.setMatrixAt(i, dummy.matrix);
    cTmp.setHex(f.hair);
    caps.setColorAt(i, cTmp);

    // Arms (raised cheering up in air vs resting/clapping!)
    for (const side of [-1, 1]) {
      const raised = f.cheering || (f.hasFlag && side === 1);
      const ax = f.x + rx * side * 0.23 * s;
      const az = f.z + rz * side * 0.23 * s;
      const ay = raised ? hipY + 0.62 * s : hipY + 0.30 * s;
      dummy.position.set(ax, ay, az);
      dummy.rotation.order = 'YXZ';
      dummy.rotation.set(raised ? -0.25 : 0.38, faceYaw, raised ? side * 0.28 : side * 0.14);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      arms.setMatrixAt(armIdx, dummy.matrix);
      cTmp.setHex(f.jacket);
      arms.setColorAt(armIdx++, cTmp);
    }

    // Mini team racing flag held aloft!
    if (f.hasFlag && flags) {
      const fx = f.x + rx * 0.26 * s;
      const fz = f.z + rz * 0.26 * s;
      dummy.position.set(fx, hipY + 1.08 * s, fz);
      dummy.rotation.set(0, faceYaw + Math.PI * 0.5, 0.1);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      flags.setMatrixAt(flagIdx, dummy.matrix);
      cTmp.setHex(f.flag);
      flags.setColorAt(flagIdx++, cTmp);
    }

    if (rand() < 0.09) {
      flashPositions.push({ x: f.x + sinY * 0.28, y: headY + 0.12, z: f.z + cosY * 0.28, phase: rand() * 30 });
    }
  }

  torsos.instanceMatrix.needsUpdate = true;
  heads.instanceMatrix.needsUpdate = true;
  caps.instanceMatrix.needsUpdate = true;
  legs.instanceMatrix.needsUpdate = true;
  arms.instanceMatrix.needsUpdate = true;
  [torsos, heads, caps, legs, arms].forEach((m) => {
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  });

  parent.add(legs, torsos, heads, caps, arms);
  if (flags) {
    flags.instanceMatrix.needsUpdate = true;
    if (flags.instanceColor) flags.instanceColor.needsUpdate = true;
    parent.add(flags);
  }

  // Subtle camera flash sparkle points across the crowd!
  if (flashPositions.length > 0) {
    const fPos = new Float32Array(flashPositions.length * 3);
    const fPhase = new Float32Array(flashPositions.length);
    flashPositions.forEach((fp, i) => {
      fPos[i * 3] = fp.x;
      fPos[i * 3 + 1] = fp.y;
      fPos[i * 3 + 2] = fp.z;
      fPhase[i] = fp.phase;
    });
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.BufferAttribute(fPos, 3));
    fg.setAttribute('aPhase', new THREE.BufferAttribute(fPhase, 1));
    const fm = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime },
      vertexShader: `
        attribute float aPhase;
        uniform float uTime;
        varying float vFlash;
        void main() {
          float pulse = pow(max(0.0, sin(uTime * 3.1 + aPhase * 7.3) * sin(uTime * 7.7 + aPhase * 2.9)), 24.0);
          vFlash = pulse;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(pulse * (160.0 / max(-mv.z, 1.0)), 0.0, 22.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        varying float vFlash;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = max(0.0, 1.0 - d * d) * vFlash;
          if (a < 0.05) discard;
          gl_FragColor = vec4(1.0, 0.98, 0.92, a);
        }
      `,
    });
    parent.add(new THREE.Points(fg, fm));
  }

  return fans;
}

/**
 * Populates Pit Complex roof viewing deck + Race Control balcony + track marshals!
 */
export function buildPitSpectatorsAndCrew(complexGroup, garageLen, uTime, seed = 404) {
  const rand = seededRand(seed);
  const fans = [];

  // Spectators leaning along the Pit Garage rooftop terrace railing (local +X faces track!)
  for (let z = -garageLen * 0.44; z <= garageLen * 0.44; z += 1.45) {
    if (rand() < 0.25) continue;
    fans.push({
      x: 4.55 + (rand() - 0.5) * 0.3,
      y: 6.72,
      z,
      standing: true,
      cheering: rand() < 0.55,
      hasFlag: rand() < 0.14,
      hasCap: rand() < 0.55,
      scale: 0.92 + rand() * 0.2,
      yawJitter: (rand() - 0.5) * 0.28,
      jacket: JACKET_COLORS[Math.floor(rand() * JACKET_COLORS.length)],
      pants: PANTS_COLORS[Math.floor(rand() * PANTS_COLORS.length)],
      skin: SKIN_TONES[Math.floor(rand() * SKIN_TONES.length)],
      hair: HAIR_CAP_COLORS[Math.floor(rand() * HAIR_CAP_COLORS.length)],
      flag: FLAG_COLORS[Math.floor(rand() * FLAG_COLORS.length)],
    });
  }

  // Pit crew / track marshals in bright high-vis safety vests standing along garage bays!
  for (let b = 0; b < 5; b++) {
    const bz = -garageLen * 0.4 + b * (garageLen * 0.2);
    for (const off of [-1.4, 1.4]) {
      fans.push({
        x: 5.15,
        y: 0.1,
        z: bz + off,
        standing: true,
        cheering: b % 2 === 0 && off > 0,
        hasFlag: false,
        hasCap: true,
        scale: 1.0,
        yawJitter: (rand() - 0.5) * 0.25,
        jacket: off > 0 ? 0xf97316 : 0xfacc15, // high-vis safety marshal orange/neon yellow
        pants: 0x0f172a,
        skin: SKIN_TONES[Math.floor(rand() * SKIN_TONES.length)],
        hair: 0x0f172a,
        flag: 0xfacc15,
      });
    }
  }

  // Rooftop safety glass railing along Pit Terrace
  const railMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.78, roughness: 0.35 });
  const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, garageLen + 0.6), railMat);
  topRail.position.set(5.4, 7.65, 0);
  complexGroup.add(topRail);
  for (let z = -garageLen * 0.48; z <= garageLen * 0.49; z += 5.2) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.95, 0.08), railMat);
    post.position.set(5.4, 7.2, z);
    complexGroup.add(post);
  }

  populateCrowdMeshes(complexGroup, fans, uTime, rand);
}
