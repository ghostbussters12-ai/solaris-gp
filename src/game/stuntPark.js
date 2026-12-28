import * as THREE from 'three';
import { createAsphaltPBR, createBarkPBR, createLeafClusterTexture, createRockPBR } from './pbrAssets.js';
import { applyLeafTranslucencyShader, applyParallaxOcclusionShader } from './shaders.js';
import { createRipplingWaterMaterial } from './waterRipple.js';
import { buildDetailedGrandstandInterior } from './crowd.js';
import { buildStuntSurroundings } from './worldDetails.js';

function createChevronPadTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0a192f';
  ctx.fillRect(0, 0, 128, 256);
  for (let y = 0; y < 256; y += 64) {
    ctx.fillStyle = y % 128 === 0 ? '#22d3ee' : '#facc15';
    ctx.beginPath();
    ctx.moveTo(14, y + 48);
    ctx.lineTo(64, y + 10);
    ctx.lineTo(114, y + 48);
    ctx.lineTo(114, y + 60);
    ctx.lineTo(64, y + 22);
    ctx.lineTo(14, y + 60);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRampMesh(r, matTop, matSide) {
  const grp = new THREE.Group();
  const s = new THREE.Shape();
  s.moveTo(-r.len * 0.5, 0);
  s.lineTo(r.len * 0.5, 0);
  s.lineTo(r.len * 0.5, r.topY - r.baseY);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, { depth: r.w, bevelEnabled: false });
  geo.translate(0, 0, -r.w * 0.5);
  geo.rotateY(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, [matSide, matTop]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  grp.add(mesh);

  const lip = new THREE.Mesh(
    new THREE.BoxGeometry(r.w + 0.15, 0.25, 0.45),
    new THREE.MeshStandardMaterial({ color: r.color || 0xfacc15, emissive: r.color || 0xfacc15, emissiveIntensity: 0.45 })
  );
  lip.position.set(0, r.topY - r.baseY - 0.1, r.len * 0.5);
  grp.add(lip);

  const railMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5, metalness: 0.6 });
  for (const side of [-1, 1]) {
    const railLen = Math.hypot(r.len, r.topY - r.baseY);
    const angle = Math.atan2(r.topY - r.baseY, r.len);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.45, railLen), railMat);
    rail.position.set(side * (r.w * 0.5 + 0.12), (r.topY - r.baseY) * 0.5 + 0.22, 0);
    rail.rotation.x = -angle;
    grp.add(rail);
  }

  grp.position.set(r.x, r.baseY, r.z);
  grp.rotation.y = r.yaw;
  return grp;
}

/**
 * MASSIVE 1,200m x 1,200m (1.44 km²) Realistic Coastal Airpark & Proving Grounds Stunt Arena!
 * Incorporates all 11 graphics features:
 *  - 512px PBR tarmac + POM + granite boulders w/ POM
 *  - CSM 3-cascade shadows
 *  - Translucent wind-swaying palm & cypress trees
 *  - Live GPU Ripple Simulation water splash lagoon
 *  - Drifting volumetric clouds + HDR sun disk for God Rays
 *  - 3D cheering grandstand spectators, aircraft hangars, control tower, shipping containers,
 *    600m speed runway, 16 ramps, 5 skyways, giant 360° loop, 12 rings, 36 stars & 42 smash crates!
 */
export function buildStuntPark(scene, csm = null, rippleSim = null, atmosphere = null) {
  const arenaHalf = 600;
  const group = new THREE.Group();
  scene.add(group);
  const uTime = { value: 0 };

  // Dynamic sky dome responding to Time-of-Day & Rain!
  const skyTopHex = atmosphere?.skyTop ?? 0x1d4e89;
  const skyMidHex = atmosphere?.skyMid ?? 0xee8555;
  const skyBotHex = atmosphere?.skyHorizon ?? 0xffd28a;
  const sunHex = atmosphere?.sunColor ?? 0xfff4c4;
  const fogHex = atmosphere?.fogColor ?? 0xf1b684;
  const isWet = Boolean(atmosphere?.wetness > 0);
  const sunDir = new THREE.Vector3(...(atmosphere?.sunDirection || [0.45, 0.30, -0.84])).normalize();
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color(skyTopHex) },
      midColor: { value: new THREE.Color(skyMidHex) },
      bottomColor: { value: new THREE.Color(skyBotHex) },
      sunColor: { value: new THREE.Color(sunHex) },
      sunDir: { value: sunDir },
      uTime,
    },
    vertexShader: `
      varying vec3 vDir;
      void main() { vDir = normalize(position); gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: `
      uniform vec3 topColor, midColor, bottomColor, sunColor, sunDir;
      uniform float uTime;
      varying vec3 vDir;
      float h21(vec2 p) { p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 34.2); return fract(p.x * p.y); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
      }
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 col = mix(bottomColor, midColor, smoothstep(0.0, 0.25, h));
        col = mix(col, topColor, smoothstep(0.22, 0.85, h));
        float sd = max(dot(d, normalize(sunDir)), 0.0);
        col += sunColor * pow(sd, 8.0) * 0.42;
        col = mix(col, vec3(2.45, 2.05, 1.55), smoothstep(0.996, 0.9985, sd));
        if (d.y > 0.03) {
          vec2 cuv = (d.xz / (d.y + 0.16)) * 0.5 + vec2(uTime * 0.008, 0.0);
          float cl = noise(cuv) * 0.6 + noise(cuv * 2.1) * 0.4;
          col = mix(col, mix(bottomColor, sunColor, 0.7), smoothstep(0.5, 0.8, cl) * smoothstep(0.03, 0.16, d.y) * 0.55);
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  group.add(new THREE.Mesh(new THREE.SphereGeometry(1250, 32, 20), skyMat));
  scene.fog = new THREE.Fog(fogHex, isWet ? 140 : 240, isWet ? 620 : 1080);

  group.add(new THREE.HemisphereLight(atmosphere?.hemiSky ?? 0xffe4c4, atmosphere?.hemiGround ?? 0x3b4859, atmosphere?.ambientIntensity ? atmosphere.ambientIntensity * 1.45 : 1.08));
  const fill = new THREE.DirectionalLight(0x93c5fd, 0.65);
  fill.position.set(-180, 110, 240);
  group.add(fill);

  // 1) REALISTIC PBR AIRPARK TARMAC FLOOR + POM
  const floorPBR = createAsphaltPBR('#383d4a', 512);
  [floorPBR.map, floorPBR.normalMap, floorPBR.roughnessMap, floorPBR.aoMap, floorPBR.heightMap].forEach((t) => {
    t.repeat.set(38, 38);
  });
  const floorMat = new THREE.MeshStandardMaterial({
    map: floorPBR.map,
    normalMap: floorPBR.normalMap,
    normalScale: new THREE.Vector2(isWet ? 0.04 : 0.06, isWet ? 0.04 : 0.06),
    roughnessMap: isWet ? null : floorPBR.roughnessMap,
    aoMap: floorPBR.aoMap,
    aoMapIntensity: 0.25,
    roughness: isWet ? 0.26 : 0.94,
    metalness: isWet ? 0.22 : 0.02,
    envMapIntensity: isWet ? 1.35 : 0.8,
  });
  csm?.setupMaterial(floorMat);
  applyParallaxOcclusionShader(floorMat, floorPBR.heightMap, 0.002, 4, 8);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(arenaHalf * 2, arenaHalf * 2), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);

  // 600m Airfield Speed Runway Strip along X = -280!
  const runway = new THREE.Mesh(
    new THREE.PlaneGeometry(34, 640),
    new THREE.MeshStandardMaterial({ color: 0x232730, roughness: 0.82 })
  );
  runway.rotation.x = -Math.PI / 2;
  runway.position.set(-280, 0.05, -20);
  group.add(runway);
  for (let z = -310; z <= 270; z += 36) {
    const dash = new THREE.Mesh(
      new THREE.PlaneGeometry(1.6, 18),
      new THREE.MeshBasicMaterial({ color: 0xf8fafc })
    );
    dash.rotation.x = -Math.PI / 2;
    dash.position.set(-280, 0.08, z);
    group.add(dash);
  }

  // 2) PERIMETER CONCRETE WALLS, FLOODLIGHTS & RIDGED MOUNTAIN RANGE
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.65, metalness: 0.35 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: 0xff2e43, emissive: 0xff2e43, emissiveIntensity: 0.28 });
  csm?.setupMaterial(wallMat);
  for (let i = 0; i < 4; i++) {
    const w = new THREE.Mesh(new THREE.BoxGeometry(arenaHalf * 2 + 8, 6, 4.5), wallMat);
    const s = new THREE.Mesh(new THREE.BoxGeometry(arenaHalf * 2 + 8, 0.9, 4.9), stripeMat);
    const ang = (i * Math.PI) / 2;
    w.position.set(Math.sin(ang) * arenaHalf, 3.0, Math.cos(ang) * arenaHalf);
    w.rotation.y = ang;
    s.position.set(Math.sin(ang) * arenaHalf, 5.5, Math.cos(ang) * arenaHalf);
    s.rotation.y = ang;
    group.add(w, s);
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 2.0, 62, 8), wallMat);
      mast.position.set(sx * (arenaHalf - 22), 31, sz * (arenaHalf - 22));
      const head = new THREE.Mesh(
        new THREE.BoxGeometry(16, 5.5, 3),
        new THREE.MeshStandardMaterial({ color: 0xfff5d6, emissive: 0xffd27d, emissiveIntensity: 2.2 })
      );
      head.position.set(sx * (arenaHalf - 22), 62, sz * (arenaHalf - 22));
      head.lookAt(0, 0, 0);
      group.add(mast, head);
    }
  }

  // Realistic ridged horizon mountain range ring
  const radSegs = 96, ringSegs = 8;
  const mPos = [], mCol = [], mIdx = [];
  const cB = new THREE.Color(0x525d4c), cT = new THREE.Color(0x9b7e72), tmp = new THREE.Color();
  for (let ri = 0; ri <= ringSegs; ri++) {
    const t = ri / ringSegs;
    const rad = THREE.MathUtils.lerp(610, 960, t);
    const env = Math.sin(Math.pow(t, 0.78) * Math.PI);
    for (let ai = 0; ai <= radSegs; ai++) {
      const a = (ai / radSegs) * Math.PI * 2;
      const rn = Math.abs(Math.sin(a * 6 + 0.4)) * 0.5 + Math.abs(Math.cos(a * 14 + t * 5)) * 0.35 + Math.sin(a * 25) * 0.15;
      const h = rn * 115 * env - 8;
      mPos.push(Math.cos(a) * rad, h, Math.sin(a) * rad);
      tmp.copy(cB).lerp(cT, THREE.MathUtils.clamp(h / 72, 0, 1));
      mCol.push(tmp.r, tmp.g, tmp.b);
    }
  }
  const mStride = radSegs + 1;
  for (let ri = 0; ri < ringSegs; ri++) {
    for (let ai = 0; ai < radSegs; ai++) {
      const a = ri * mStride + ai;
      mIdx.push(a, a + mStride, a + 1, a + 1, a + mStride, a + mStride + 1);
    }
  }
  const mGeo = new THREE.BufferGeometry();
  mGeo.setAttribute('position', new THREE.Float32BufferAttribute(mPos, 3));
  mGeo.setAttribute('color', new THREE.Float32BufferAttribute(mCol, 3));
  mGeo.setIndex(mIdx);
  mGeo.computeVertexNormals();
  group.add(new THREE.Mesh(mGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, side: THREE.DoubleSide })));

  // 3) REALISTIC PROVING GROUND STRUCTURES: Hangars, Control Tower, Containers, Grandstand!
  const colliders = [];
  const hangarMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.6, metalness: 0.25 });
  const darkRoof = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.65, metalness: 0.35 });
  csm?.setupMaterial(hangarMat);
  for (const hz of [-210, -130]) {
    const hg = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(44, 18, 56), hangarMat);
    box.position.y = 9;
    box.castShadow = true;
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(24, 24, 58, 12, 1, false, 0, Math.PI), darkRoof);
    roof.rotation.z = Math.PI / 2;
    roof.rotation.y = Math.PI / 2;
    roof.scale.set(1, 0.35, 1);
    roof.position.y = 18;
    const door = new THREE.Mesh(new THREE.PlaneGeometry(34, 13), new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.7 }));
    door.position.set(22.1, 6.5, 0);
    door.rotation.y = Math.PI / 2;
    hg.add(box, roof, door);
    hg.position.set(-410, 0, hz);
    group.add(hg);
    colliders.push({ x: -410, z: hz, hw: 22, hd: 28, maxY: 18 });
  }

  // Airfield Control Tower
  const tower = new THREE.Group();
  tower.position.set(-385, 0, -45);
  tower.add(new THREE.Mesh(new THREE.BoxGeometry(10, 42, 10), hangarMat).translateY(21));
  tower.add(
    new THREE.Mesh(
      new THREE.BoxGeometry(16, 7, 16),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0284c7, emissiveIntensity: 0.4, metalness: 0.85, roughness: 0.1 })
    ).translateY(42)
  );
  tower.add(new THREE.Mesh(new THREE.BoxGeometry(18, 1.5, 18), darkRoof).translateY(46));
  group.add(tower);
  colliders.push({ x: -385, z: -45, hw: 5.5, hd: 5.5, maxY: 46 });

  // Spectator Grandstand watching the giant 360° loop!
  const stand = new THREE.Group();
  stand.position.set(58, 0, -96);
  stand.rotation.y = Math.PI; // +X faces -X toward the loop!
  buildDetailedGrandstandInterior(stand, { len: 52, csm, uTime, seed: 9191 });
  const sRoof = new THREE.Mesh(new THREE.BoxGeometry(12, 0.5, 54), new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 }));
  sRoof.position.set(0.3, 9.7, 0);
  sRoof.rotation.z = 0.08;
  stand.add(sRoof);
  group.add(stand);
  colliders.push({ x: 58, z: -96, hw: 6.5, hd: 26, maxY: 10 });

  // Colorful Shipping Containers around stunt yard
  const contColors = [0xdc2626, 0x0ea5e9, 0xf59e0b, 0x10b981, 0x475569];
  for (let i = 0; i < 8; i++) {
    const cm = new THREE.Mesh(
      new THREE.BoxGeometry(6, 5.5, 16),
      new THREE.MeshStandardMaterial({ color: contColors[i % contColors.length], roughness: 0.72, metalness: 0.25 })
    );
    const cx = 290 + (i % 2) * 8;
    const cz = -180 + Math.floor(i / 2) * 24;
    cm.position.set(cx, 2.75, cz);
    cm.castShadow = true;
    group.add(cm);
    colliders.push({ x: cx, z: cz, hw: 3.1, hd: 8.1, maxY: 5.6 });
  }

  // 4) TRANSLUCENT WIND-SWAYING PALM TREES & POM GRANITE BOULDERS
  const rockPBR = createRockPBR(false, 256);
  const rockMat = new THREE.MeshStandardMaterial({
    map: rockPBR.map, normalMap: rockPBR.normalMap, roughnessMap: rockPBR.roughnessMap, aoMap: rockPBR.aoMap, roughness: 0.9,
  });
  csm?.setupMaterial(rockMat);
  applyParallaxOcclusionShader(rockMat, rockPBR.heightMap, 0.04, 5, 10);
  const rockInst = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 1), rockMat, 36);
  const barkPBR = createBarkPBR(false, 128);
  const tMat = new THREE.MeshStandardMaterial({ map: barkPBR.map, normalMap: barkPBR.normalMap, roughness: 0.92 });
  const leafMat = new THREE.MeshStandardMaterial({ map: createLeafClusterTexture(false), alphaTest: 0.34, side: THREE.DoubleSide, roughness: 0.65 });
  applyLeafTranslucencyShader(leafMat, sunDir, 0xfde047, uTime);
  const palmTrunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.2, 0.4, 9, 7), tMat, 48);
  const palmCrowns = new THREE.InstancedMesh(new THREE.PlaneGeometry(6.5, 6.5), leafMat, 96);
  const dummy = new THREE.Object3D();
  let rN = 0, pN = 0, cN = 0;
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    const dist = 470 + (i % 4) * 22;
    const x = Math.cos(a) * dist;
    const z = Math.sin(a) * dist;
    const sc = 0.9 + (i % 3) * 0.25;
    dummy.position.set(x, 4.2 * sc, z);
    dummy.rotation.set(0, a, 0);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    palmTrunks.setMatrixAt(pN++, dummy.matrix);
    dummy.position.set(x, 8.8 * sc, z);
    dummy.rotation.set(0.3, a, 0);
    dummy.updateMatrix();
    palmCrowns.setMatrixAt(cN++, dummy.matrix);
    dummy.rotation.set(0.3, a + 1.57, 0);
    dummy.updateMatrix();
    palmCrowns.setMatrixAt(cN++, dummy.matrix);
    if (i % 4 === 0 && rN < 36) {
      dummy.position.set(x * 0.92, 3.2, z * 0.92);
      dummy.scale.set(8, 5.5, 7);
      dummy.updateMatrix();
      rockInst.setMatrixAt(rN++, dummy.matrix);
    }
  }
  palmTrunks.count = pN; palmCrowns.count = cN; rockInst.count = rN;
  palmTrunks.instanceMatrix.needsUpdate = true;
  palmCrowns.instanceMatrix.needsUpdate = true;
  rockInst.instanceMatrix.needsUpdate = true;
  group.add(palmTrunks, palmCrowns, rockInst);

  // 5) GPU RIPPLE SIMULATION WATER SPLASH LAGOON (drive straight through for real splashes!)
  const puddleZones = [];
  let lagoonMat = null;
  if (rippleSim) {
    lagoonMat = createRipplingWaterMaterial({
      rippleSim,
      sunDir,
      skyColor: 0xffd28a,
      waterColor: 0x0e7490,
      sunColor: 0xfff4c4,
      opacity: 0.88,
      uvTile: 2.0,
      isPuddle: true,
    });
    const lagGeo = new THREE.PlaneGeometry(110, 86);
    lagGeo.rotateX(-Math.PI / 2);
    const lagoon = new THREE.Mesh(lagGeo, lagoonMat);
    lagoon.position.set(220, 0.14, 290);
    lagoon.renderOrder = 1;
    group.add(lagoon);
    puddleZones.push({ x: 220, z: 290, r: 58, yaw: 0, w: 110, l: 86 });
  }

  // Deck/Ramp Materials
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x475569, map: floorPBR.map, roughness: 0.72, metalness: 0.14 });
  const rampSideMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.58, metalness: 0.35 });
  csm?.setupMaterial(deckMat);
  csm?.setupMaterial(rampSideMat);

  // 6) 5 ELEVATED SKYWAY PLATFORMS
  const decks = [
    { x: 0,    z: -245, w: 74, d: 74, y: 10.5, color: 0x22d3ee },
    { x: -155, z: -90,  w: 64, d: 88, y: 8.0,  color: 0xfacc15 },
    { x: 165,  z: -75,  w: 62, d: 82, y: 9.0,  color: 0xf472b6 },
    { x: 0,    z: 225,  w: 96, d: 60, y: 7.0,  color: 0x10b981 },
    { x: 0,    z: -410, w: 86, d: 70, y: 14.0, color: 0xf97316 }, // HUGE North Tower Deck!
  ];
  for (const d of decks) {
    const slab = new THREE.Mesh(new THREE.BoxGeometry(d.w, 1.5, d.d), deckMat);
    slab.position.set(d.x, d.y - 0.75, d.z);
    slab.castShadow = true;
    slab.receiveShadow = true;
    const trim = new THREE.Mesh(
      new THREE.BoxGeometry(d.w + 0.6, 0.5, d.d + 0.6),
      new THREE.MeshStandardMaterial({ color: d.color, emissive: d.color, emissiveIntensity: 0.45 })
    );
    trim.position.set(d.x, d.y - 0.35, d.z);
    group.add(slab, trim);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const cx = d.x + sx * (d.w * 0.44);
        const cz = d.z + sz * (d.d * 0.44);
        const col = new THREE.Mesh(new THREE.BoxGeometry(2.8, d.y - 1.2, 2.8), wallMat);
        col.position.set(cx, (d.y - 1.2) * 0.5, cz);
        col.castShadow = true;
        group.add(col);
        colliders.push({ x: cx, z: cz, hw: 1.5, hd: 1.5, maxY: d.y - 1.2 });
      }
    }
  }

  // 7) 16 LAUNCH RAMPS
  const ramps = [
    { x: -32,  z: -35,  w: 14, len: 24, baseY: 0, topY: 7.2,  yaw: Math.PI, color: 0xfacc15 },
    { x: 32,   z: -35,  w: 14, len: 26, baseY: 0, topY: 9.2,  yaw: Math.PI, color: 0xff2e43 },
    { x: 0,    z: -182, w: 20, len: 38, baseY: 0, topY: 11.4, yaw: Math.PI, color: 0x22d3ee },
    { x: 0,    z: -302, w: 20, len: 36, baseY: 0, topY: 10.5, yaw: 0,       color: 0x22d3ee },
    { x: 0,    z: -355, w: 22, len: 42, baseY: 0, topY: 14.2, yaw: Math.PI, color: 0xf97316 },
    { x: 0,    z: -468, w: 22, len: 42, baseY: 0, topY: 14.2, yaw: 0,       color: 0xf97316 },
    { x: -155, z: -26,  w: 16, len: 34, baseY: 0, topY: 8.2,  yaw: Math.PI, color: 0xfacc15 },
    { x: -155, z: -152, w: 16, len: 32, baseY: 0, topY: 8.2,  yaw: 0,       color: 0xfacc15 },
    { x: 165,  z: -14,  w: 16, len: 34, baseY: 0, topY: 9.2,  yaw: Math.PI, color: 0xf472b6 },
    { x: 165,  z: -134, w: 16, len: 32, baseY: 0, topY: 9.2,  yaw: 0,       color: 0xf472b6 },
    { x: 118,  z: -75,  w: 12, len: 24, baseY: 0, topY: 9.4,  yaw: -Math.PI / 2, color: 0xff7a00 },
    { x: -28,  z: 174,  w: 16, len: 32, baseY: 0, topY: 7.2,  yaw: 0,       color: 0x10b981 },
    { x: 28,   z: 174,  w: 16, len: 32, baseY: 0, topY: 7.2,  yaw: 0,       color: 0x10b981 },
    { x: -280, z: -240, w: 24, len: 46, baseY: 0, topY: 16.5, yaw: Math.PI, color: 0xff2e43 }, // Runway Hyper-Jump!
    { x: -230, z: 120,  w: 22, len: 42, baseY: 0, topY: 15.0, yaw: Math.PI * 0.75, color: 0xf472b6 },
    { x: 260,  z: 80,   w: 18, len: 32, baseY: 0, topY: 10.5, yaw: 0,       color: 0x22d3ee }, // Lagoon Splash Jump!
  ];
  for (const r of ramps) group.add(createRampMesh(r, deckMat, rampSideMat));

  // 8) GIANT 360° LOOP-DE-LOOP (x = 0, z = -96)
  const loop = { x: 0, z: -96, radius: 19.5, width: 11.5 };
  const loopGroup = new THREE.Group();
  loopGroup.position.set(loop.x, loop.radius + 0.2, loop.z);
  const loopSegs = 64;
  const lPos = [], lIdx = [], lUv = [];
  for (let i = 0; i <= loopSegs; i++) {
    const t = i / loopSegs;
    const ang = t * Math.PI * 2;
    const ly = -Math.cos(ang) * loop.radius;
    const lz = -Math.sin(ang) * loop.radius;
    const lx = (t - 0.5) * 11.5;
    lPos.push(lx - loop.width * 0.5, ly, lz, lx + loop.width * 0.5, ly, lz);
    lUv.push(0, t * 8, 1, t * 8);
  }
  for (let i = 0; i < loopSegs; i++) {
    const a = i * 2;
    lIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const loopGeo = new THREE.BufferGeometry();
  loopGeo.setAttribute('position', new THREE.Float32BufferAttribute(lPos, 3));
  loopGeo.setAttribute('uv', new THREE.Float32BufferAttribute(lUv, 2));
  loopGeo.setIndex(lIdx);
  loopGeo.computeVertexNormals();
  loopGroup.add(new THREE.Mesh(loopGeo, new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.4, side: THREE.DoubleSide })));
  for (const side of [-1, 1]) {
    const railPts = [];
    for (let i = 0; i <= 48; i++) {
      const t = i / 48;
      const ang = t * Math.PI * 2;
      railPts.push(new THREE.Vector3((t - 0.5) * 11.5 + side * (loop.width * 0.5 + 0.15), -Math.cos(ang) * (loop.radius - 0.25), -Math.sin(ang) * (loop.radius - 0.25)));
    }
    loopGroup.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPts), 64, 0.28, 6, false), new THREE.MeshBasicMaterial({ color: side > 0 ? 0x22d3ee : 0xf472b6 })));
  }
  group.add(loopGroup);

  // 9) DRIFT DONUT PLAZA
  const driftPlaza = { x: 185, z: 135, r: 52 };
  const plazaRing = new THREE.Mesh(new THREE.RingGeometry(13, driftPlaza.r, 48), new THREE.MeshStandardMaterial({ color: 0x252b38, roughness: 0.72, side: THREE.DoubleSide }));
  plazaRing.rotation.x = -Math.PI / 2;
  plazaRing.position.set(driftPlaza.x, 0.05, driftPlaza.z);
  const innerLine = new THREE.Mesh(new THREE.RingGeometry(13, 14.5, 48), new THREE.MeshBasicMaterial({ color: 0x22d3ee, side: THREE.DoubleSide }));
  innerLine.rotation.x = -Math.PI / 2;
  innerLine.position.set(driftPlaza.x, 0.06, driftPlaza.z);
  const monument = new THREE.Mesh(new THREE.OctahedronGeometry(6.0, 0), new THREE.MeshStandardMaterial({ color: 0xfacc15, emissive: 0xd97706, emissiveIntensity: 0.45, metalness: 0.9, roughness: 0.15 }));
  monument.position.set(driftPlaza.x, 10.5, driftPlaza.z);
  group.add(plazaRing, innerLine, monument);

  // 10) 14 ANIMATED TURBO BOOST PADS (including 600m Speed Runway chain!)
  const padTex = createChevronPadTexture();
  const padMat = new THREE.MeshBasicMaterial({ map: padTex, side: THREE.DoubleSide });
  const boostPads = [
    { x: -5.5, z: -56,  yaw: Math.PI, w: 6.5, l: 14 },
    { x: -32,  z: -8,   yaw: Math.PI, w: 6.5, l: 13 },
    { x: 32,   z: -8,   yaw: Math.PI, w: 6.5, l: 13 },
    { x: 0,    z: -145, yaw: Math.PI, w: 8.0, l: 14 },
    { x: 0,    z: -320, yaw: Math.PI, w: 9.0, l: 16 },
    { x: -280, z: 180,  yaw: Math.PI, w: 12,  l: 22 },
    { x: -280, z: 60,   yaw: Math.PI, w: 12,  l: 22 },
    { x: -280, z: -60,  yaw: Math.PI, w: 12,  l: 22 },
    { x: -280, z: -170, yaw: Math.PI, w: 12,  l: 22 },
    { x: -155, z: 12,   yaw: Math.PI, w: 7.0, l: 13 },
    { x: 165,  z: 22,   yaw: Math.PI, w: 7.0, l: 13 },
    { x: 0,    z: 115,  yaw: 0,       w: 7.5, l: 14 },
    { x: 85,   z: -75,  yaw: -Math.PI / 2, w: 6.5, l: 12 },
    { x: 260,  z: 25,   yaw: 0,       w: 7.5, l: 14 },
  ];
  for (const pad of boostPads) {
    const pm = new THREE.Mesh(new THREE.PlaneGeometry(pad.w, pad.l), padMat);
    pm.rotation.x = -Math.PI / 2;
    pm.rotation.z = pad.yaw;
    pm.position.set(pad.x, 0.08, pad.z);
    group.add(pm);
  }

  // 11) 12 GLOWING AIR RINGS
  const rings = [
    { x: -32, z: -60,  y: 11.5, r: 5.2, yaw: 0, cooldown: 0 },
    { x: 32,  z: -64,  y: 14.0, r: 5.2, yaw: 0, cooldown: 0 },
    { x: 0,   z: -210, y: 15.5, r: 5.8, yaw: 0, cooldown: 0 },
    { x: 0,   z: -410, y: 19.5, r: 6.0, yaw: 0, cooldown: 0 },
    { x: -155,z: -90,  y: 13.5, r: 5.4, yaw: 0, cooldown: 0 },
    { x: 165, z: -75,  y: 14.5, r: 5.4, yaw: 0, cooldown: 0 },
    { x: 0,   z: 225,  y: 12.5, r: 5.4, yaw: 0, cooldown: 0 },
    { x: -280,z: -290, y: 21.0, r: 6.8, yaw: 0, cooldown: 0 },
    { x: 260, z: 125,  y: 14.5, r: 5.6, yaw: 0, cooldown: 0 },
    { x: -265,z: 80,   y: 22.0, r: 6.2, yaw: Math.PI * 0.25, cooldown: 0 },
    { x: 185, z: 135 + 32, y: 4.5, r: 5.0, yaw: Math.PI / 2, cooldown: 0 },
    { x: 185, z: 135 - 32, y: 4.5, r: 5.0, yaw: Math.PI / 2, cooldown: 0 },
  ];
  for (const rg of rings) {
    const mesh = new THREE.Mesh(
      new THREE.TorusGeometry(rg.r, 0.44, 10, 28),
      new THREE.MeshStandardMaterial({ color: 0x22d3ee, emissive: 0x06b6d4, emissiveIntensity: 2.2, roughness: 0.2 })
    );
    mesh.position.set(rg.x, rg.y, rg.z);
    mesh.rotation.y = rg.yaw;
    group.add(mesh);
    rg.mesh = mesh;
  }

  // 12) 36 COLLECTIBLE GOLDEN STARS
  const starCoords = [
    [-32, 9.5, -48], [32, 11.5, -50], [0, 12.5, -245], [0, 12.5, -268],
    [0, 16.0, -410], [-22, 16.0, -410], [22, 16.0, -410],
    [-155, 10.0, -70], [-155, 10.0, -110], [165, 11.0, -55], [165, 11.0, -95],
    [0, 9.0, 225], [-30, 9.0, 225], [30, 9.0, 225],
    [185 + 34, 2.2, 135], [185 - 34, 2.2, 135], [185, 2.2, 135 + 34], [185, 2.2, 135 - 34],
    [-280, 2.4, 220], [-280, 2.4, 120], [-280, 2.4, 0], [-280, 2.4, -120], [-280, 2.4, -220],
    [220, 2.4, 260], [220, 2.4, 290], [220, 2.4, 320],
    [-85, 2.2, 65], [-115, 2.2, 65], [85, 2.2, -185], [115, 2.2, -210],
    [-85, 2.2, -185], [-115, 2.2, -210], [0, 2.2, 55], [0, 2.2, 85],
    [340, 2.4, 60], [340, 2.4, -60],
  ];
  const starGeo = new THREE.OctahedronGeometry(1.5, 0);
  const starMat = new THREE.MeshStandardMaterial({ color: 0xfde047, emissive: 0xf59e0b, emissiveIntensity: 1.6, metalness: 0.85, roughness: 0.15 });
  const stars = starCoords.map(([x, y, z]) => {
    const m = new THREE.Mesh(starGeo, starMat);
    m.position.set(x, y, z);
    group.add(m);
    return { x, y, z, baseY: y, mesh: m, collected: false };
  });

  // 13) 42 PHYSICS-SMASHABLE CRATE PYRAMIDS
  const crateGeo = new THREE.BoxGeometry(2.1, 2.1, 2.1);
  const cratePalette = [0xff2e43, 0xfacc15, 0xf97316, 0xf8fafc];
  const crates = [];
  const pyramids = [
    { x: -65, z: -20 }, { x: 65, z: -20 }, { x: -75, z: 120 },
    { x: 65, z: 105 }, { x: -185, z: -185 }, { x: 185, z: -185 }, { x: 280, z: -10 },
  ];
  pyramids.forEach((pyr, pi) => {
    const slots = [[-2.2, 1.05], [0, 1.05], [2.2, 1.05], [-1.1, 3.18], [1.1, 3.18], [0, 5.31]];
    slots.forEach(([ox, oy], si) => {
      const m = new THREE.Mesh(crateGeo, new THREE.MeshStandardMaterial({ color: cratePalette[(pi + si) % cratePalette.length], roughness: 0.55 }));
      m.position.set(pyr.x + ox, oy, pyr.z);
      m.castShadow = true;
      group.add(m);
      crates.push({ mesh: m, x: pyr.x + ox, y: oy, z: pyr.z, vx: 0, vy: 0, vz: 0, rvx: 0, rvz: 0, hit: false });
    });
  });

  // 14) 4 GLOWING EMERALD REPAIR SERVICE STATIONS (instant full repair on drive-through!)
  const stuntWorldAnim = buildStuntSurroundings(group, arenaHalf);
  const repairCoords = [
    { x: 24,   z: -6 },    // Right near spawn — impossible to miss!
    { x: -45,  z: -180 },  // North-Central near skyways
    { x: 135,  z: 135 },   // East Drift Plaza approach
    { x: -245, z: 40 },    // West Runway Pit Bay
  ];
  const repCrossMat = new THREE.MeshStandardMaterial({
    color: 0x34d399,
    emissive: 0x10b981,
    emissiveIntensity: 2.1,
    roughness: 0.2,
  });
  const repPadMat = new THREE.MeshBasicMaterial({
    color: 0x10b981,
    transparent: true,
    opacity: 0.34,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const repairPads = repairCoords.map((rp) => {
    const padGrp = new THREE.Group();
    padGrp.position.set(rp.x, 0.09, rp.z);

    const plate = new THREE.Mesh(new THREE.CircleGeometry(7.2, 28), repPadMat);
    plate.rotation.x = -Math.PI / 2;
    const outerRing = new THREE.Mesh(new THREE.RingGeometry(6.3, 7.2, 32), new THREE.MeshBasicMaterial({ color: 0x6ee7b7, side: THREE.DoubleSide }));
    outerRing.rotation.x = -Math.PI / 2;
    outerRing.position.y = 0.02;

    // Painted ground '+' medical/service cross
    const cxBar = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 1.5), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }));
    cxBar.rotation.x = -Math.PI / 2;
    cxBar.position.y = 0.03;
    const czBar = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 5.6), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }));
    czBar.rotation.x = -Math.PI / 2;
    czBar.position.y = 0.03;

    // Tall floating rotating 3D emerald '+' beacon visible across the 1.2km park!
    const beacon = new THREE.Group();
    beacon.position.y = 4.6;
    const b1 = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.95, 0.72), repCrossMat);
    const b2 = new THREE.Mesh(new THREE.BoxGeometry(0.95, 3.2, 0.72), repCrossMat);
    beacon.add(b1, b2);

    const pulseRing = new THREE.Mesh(new THREE.TorusGeometry(6.8, 0.14, 6, 36), new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.72 }));
    pulseRing.rotation.x = Math.PI / 2;
    pulseRing.position.y = 0.5;

    padGrp.add(plate, outerRing, cxBar, czBar, beacon, pulseRing);
    group.add(padGrp);
    return { x: rp.x, z: rp.z, r: 7.4, beacon, pulseRing, cooldown: 0 };
  });

  // 15) GIANT CONCRETE HALF-PIPE / MEGA BOWL (x = 120, z = -255)
  const halfPipe = { x: 120, z: -255, halfW: 26, len: 64, height: 13.5 };
  const hpPos = [], hpIdx = [], hpUv = [];
  const hpSegs = 28;
  for (let i = 0; i <= hpSegs; i++) {
    const nx = (i / hpSegs) * 2 - 1;
    const lx = nx * halfPipe.halfW;
    const ly = nx * nx * halfPipe.height + 0.05;
    hpPos.push(lx, ly, -halfPipe.len * 0.5, lx, ly, halfPipe.len * 0.5);
    hpUv.push(i / hpSegs, 0, i / hpSegs, 2);
  }
  for (let i = 0; i < hpSegs; i++) {
    const a = i * 2;
    hpIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const hpGeo = new THREE.BufferGeometry();
  hpGeo.setAttribute('position', new THREE.Float32BufferAttribute(hpPos, 3));
  hpGeo.setAttribute('uv', new THREE.Float32BufferAttribute(hpUv, 2));
  hpGeo.setIndex(hpIdx);
  hpGeo.computeVertexNormals();
  const hpMesh = new THREE.Mesh(hpGeo, new THREE.MeshStandardMaterial({ color: 0x64748b, map: floorPBR.map, roughness: 0.62, side: THREE.DoubleSide }));
  hpMesh.position.set(halfPipe.x, 0, halfPipe.z);
  hpMesh.receiveShadow = true;
  group.add(hpMesh);
  for (const sx of [-1, 1]) {
    const coping = new THREE.Mesh(
      new THREE.BoxGeometry(0.8, 0.6, halfPipe.len + 0.5),
      new THREE.MeshStandardMaterial({ color: 0x22d3ee, emissive: 0x06b6d4, emissiveIntensity: 1.4 })
    );
    coping.position.set(halfPipe.x + sx * halfPipe.halfW, halfPipe.height + 0.25, halfPipe.z);
    group.add(coping);
  }

  // 16) 2 MOVING JUMP BRIDGES (oscillating elevated steel skyway decks!)
  const bridgeMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.55 });
  const movingBridges = [
    { baseX: -78, x: -78, z: -245, y: 10.5, w: 22, d: 18, amp: 24, speed: 0.72, phase: 0 },
    { baseX: 82,  x: 82,  z: -75,  y: 8.5,  w: 22, d: 16, amp: 22, speed: 0.85, phase: 1.6 },
  ].map((b) => {
    const grp = new THREE.Group();
    const slab = new THREE.Mesh(new THREE.BoxGeometry(b.w, 1.2, b.d), bridgeMat);
    const rail = new THREE.Mesh(
      new THREE.BoxGeometry(b.w + 0.4, 0.45, b.d + 0.4),
      new THREE.MeshStandardMaterial({ color: 0xf97316, emissive: 0xea580c, emissiveIntensity: 1.3 })
    );
    rail.position.y = 0.2;
    grp.add(slab, rail);
    grp.position.set(b.baseX, b.y - 0.6, b.z);
    group.add(grp);
    return { ...b, mesh: grp };
  });

  // 17) 8 SMASHABLE GLASS BILLBOARDS (translucent panels that explode into shards!)
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x7dd3fc,
    emissive: 0x0284c7,
    emissiveIntensity: 0.55,
    transparent: true,
    opacity: 0.58,
    roughness: 0.08,
    side: THREE.DoubleSide,
  });
  const glassCoords = [
    [-32, -55], [32, -55], [0, -162], [-280, -210], [-280, -90],
    [-280, 90], [185, 135], [260, 50],
  ];
  const glassWalls = glassCoords.map(([gx, gz]) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(11.5, 4.4, 0.35), glassMat);
    mesh.position.set(gx, 2.2, gz);
    group.add(mesh);
    return { x: gx, z: gz, y: 2.2, w: 11.5, broken: false, respawn: 0, mesh };
  });

  // 18) 8 STUNT CHECKPOINT GATES (looping aerial/drift course around the arena!)
  const gateCoords = [
    [0, -26], [0, -160], [120, -220], [185, -75], [185, 95], [0, 175], [-280, 120], [-280, -120],
  ];
  const checkpointGates = gateCoords.map(([cx, cz], idx) => {
    const grp = new THREE.Group();
    grp.position.set(cx, 0, cz);
    const activeMat = new THREE.MeshStandardMaterial({
      color: idx === 0 ? 0x34d399 : 0xfacc15,
      emissive: idx === 0 ? 0x10b981 : 0xd97706,
      emissiveIntensity: idx === 0 ? 2.4 : 0.45,
    });
    for (const s of [-1, 1]) {
      grp.add(new THREE.Mesh(new THREE.BoxGeometry(0.9, 9.5, 0.9), activeMat).translateX(s * 7.5).translateY(4.75));
    }
    grp.add(new THREE.Mesh(new THREE.BoxGeometry(15.9, 0.9, 0.9), activeMat).translateY(9.5));
    group.add(grp);
    return { x: cx, z: cz, r: 9.0, idx, mat: activeMat, active: idx === 0 };
  });

  const sampleSurface = (x, z, curY) => {
    let bestY = 0;
    let slopePitch = 0;
    let onRamp = false;
    for (const d of decks) {
      if (Math.abs(x - d.x) <= d.w * 0.5 && Math.abs(z - d.z) <= d.d * 0.5) {
        if (curY >= d.y - 2.6 && d.y > bestY) { bestY = d.y; slopePitch = 0; onRamp = false; }
      }
    }
    for (const mb of movingBridges) {
      if (Math.abs(x - mb.x) <= mb.w * 0.5 + 0.6 && Math.abs(z - mb.z) <= mb.d * 0.5 + 0.6) {
        if (curY >= mb.y - 2.6 && mb.y >= bestY) { bestY = mb.y; slopePitch = 0; onRamp = false; }
      }
    }
    if (halfPipe && Math.abs(x - halfPipe.x) <= halfPipe.halfW && Math.abs(z - halfPipe.z) <= halfPipe.len * 0.5) {
      const nx = (x - halfPipe.x) / halfPipe.halfW;
      const hy = nx * nx * halfPipe.height;
      if (curY >= hy - 3.2 && hy >= bestY) { bestY = hy; slopePitch = 0; onRamp = true; }
    }
    for (const r of ramps) {
      const fx = Math.sin(r.yaw), fz = Math.cos(r.yaw), rx = -fz, rz = fx;
      const dx = x - r.x, dz = z - r.z;
      const along = dx * fx + dz * fz, across = dx * rx + dz * rz;
      if (Math.abs(along) <= r.len * 0.5 + 0.5 && Math.abs(across) <= r.w * 0.5 + 0.4) {
        const t = THREE.MathUtils.clamp((along + r.len * 0.5) / r.len, 0, 1);
        const ry = r.baseY + (r.topY - r.baseY) * t;
        if (curY >= ry - 2.8 && ry >= bestY) { bestY = ry; slopePitch = -Math.atan2(r.topY - r.baseY, r.len); onRamp = true; }
      }
    }
    return { y: bestY, slopePitch, onRamp };
  };

  const update = (dt, timeSec) => {
    uTime.value = timeSec;
    stuntWorldAnim?.(timeSec);
    if (lagoonMat) lagoonMat.uniforms.uTime.value = timeSec;
    padTex.offset.y -= dt * 2.4;
    monument.rotation.y = timeSec * 0.65;
    for (const st of stars) {
      if (st.collected) continue;
      st.mesh.rotation.y = timeSec * 2.4;
      st.mesh.position.y = st.baseY + Math.sin(timeSec * 2.8 + st.x * 0.1) * 0.45;
    }
    for (const rg of rings) {
      if (rg.cooldown > 0) rg.cooldown = Math.max(0, rg.cooldown - dt);
      rg.mesh.rotation.z = timeSec * 0.5;
    }
    for (const rp of repairPads) {
      if (rp.cooldown > 0) rp.cooldown = Math.max(0, rp.cooldown - dt);
      rp.beacon.rotation.y = timeSec * 1.9;
      rp.beacon.position.y = 4.6 + Math.sin(timeSec * 3.0 + rp.x) * 0.55;
      const pWave = (timeSec * 1.15 + Math.abs(rp.x) * 0.01) % 1;
      rp.pulseRing.position.y = 0.35 + pWave * 3.8;
      rp.pulseRing.scale.setScalar(1.0 - pWave * 0.18);
      rp.pulseRing.material.opacity = (1 - pWave) * 0.75;
    }
    for (const cr of crates) {
      if (!cr.hit) continue;
      cr.vy -= 26 * dt;
      cr.x += cr.vx * dt; cr.y += cr.vy * dt; cr.z += cr.vz * dt;
      if (cr.y < 1.05) { cr.y = 1.05; cr.vy *= -0.38; cr.vx *= 0.86; cr.vz *= 0.86; }
      cr.mesh.position.set(cr.x, cr.y, cr.z);
      cr.mesh.rotation.x += cr.rvx * dt;
      cr.mesh.rotation.z += cr.rvz * dt;
    }
    for (const mb of movingBridges) {
      mb.x = mb.baseX + Math.sin(timeSec * mb.speed + mb.phase) * mb.amp;
      mb.mesh.position.set(mb.x, mb.y - 0.6, mb.z);
    }
    for (const gw of glassWalls) {
      if (gw.respawn > 0) {
        gw.respawn -= dt;
        if (gw.respawn <= 0) { gw.broken = false; gw.mesh.visible = true; }
      }
    }
  };

  return { arenaHalf, group, ramps, decks, loop, boostPads, rings, stars, crates, colliders, repairPads, driftPlaza, puddleZones, halfPipe, movingBridges, glassWalls, checkpointGates, sampleSurface, update };
}

export function stepStuntCar(car, input, park, dt, opts = null) {
  const ev = { boostPadHit: false, starCollected: 0, ringPassed: false, cratesHit: 0, glassHit: null, checkpointHit: false, loopCompleted: false, airLandedSec: 0, wallImpact: 0, wallScrape: 0, repaired: false };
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

  if (car.inLoop) {
    car.loopProgress += dt * 1.18;
    const t = Math.min(1, car.loopProgress);
    const ang = t * Math.PI * 2;
    const L = park.loop;
    car.x = L.x + (t - 0.5) * 11.5;
    car.y = L.radius + 0.2 - Math.cos(ang) * (L.radius - 0.35);
    car.z = L.z - Math.sin(ang) * (L.radius - 0.35);
    car.yaw = Math.PI;
    car.pitchSlope = -ang;
    car.speed = Math.max(48, car.speed);
    car.boostTimer = Math.max(car.boostTimer, 0.2);
    car.events.sparks = 2;
    if (t >= 1) {
      car.inLoop = false; car.loopProgress = 0; car.pitchSlope = 0;
      car.vx = 0; car.vz = -54; car.y = 0.0; ev.loopCompleted = true;
    }
    car.wheelSpin += (car.speed / 0.39) * dt;
    return ev;
  }

  const spec = car.spec;
  const wetness = opts?.wetness || 0;
  const hardcore = Boolean(opts?.hardcore);
  const dmg = car.damage || 0;
  const dmgPenalty = hardcore && dmg > 0.35 ? Math.max(0.62, 1 - (dmg - 0.35) * 0.58) : (dmg > 0.78 ? 0.84 : 1.0);
  const maxSpd = spec.maxSpeed * dmgPenalty * (car.boostTimer > 0 ? 1.28 : 1.0);
  const accel = spec.accel * (car.boostTimer > 0 ? 1.55 : 1.0);

  if (input.nitro && car.nitro > 4 && input.throttle >= 0) {
    car.nitro = Math.max(0, car.nitro - dt * 32);
    car.boostTimer = Math.max(car.boostTimer, 0.14);
  } else {
    car.nitro = Math.min(100, car.nitro + dt * (car.drifting ? 18 : 6));
  }
  if (car.boostTimer > 0) car.boostTimer = Math.max(0, car.boostTimer - dt);

  car.steerVisual = THREE.MathUtils.lerp(car.steerVisual, input.steer, Math.min(1, dt * 11));
  car.braking = input.brake > 0.1;

  const sinY = Math.sin(car.yaw), cosY = Math.cos(car.yaw);
  const rx = -cosY, rz = sinY;
  let vFwd = car.vx * sinY + car.vz * cosY;
  let vLat = car.vx * rx + car.vz * rz;
  const airborne = Boolean(car.airborne);
  car.drifting = !airborne && input.drift && Math.abs(vFwd) > 16;

  if (!airborne) {
    if (input.throttle > 0) {
      vFwd += input.throttle * accel * Math.max(0.25, 1 - Math.abs(vFwd) / (maxSpd * 1.15)) * dt;
      if (vFwd > maxSpd) vFwd = THREE.MathUtils.lerp(vFwd, maxSpd, Math.min(1, dt * 4));
    } else if (input.brake > 0) {
      if (vFwd > 1.0) vFwd -= input.brake * spec.brake * dt;
      else vFwd = Math.max(-20, vFwd - input.brake * 20 * dt);
    } else {
      vFwd *= Math.exp(-dt * 0.85);
    }
    const steerScale = THREE.MathUtils.clamp(Math.abs(vFwd) / 14, 0, 1);
    const isStun = (car.stunTimer || 0) > 0;
    car.yaw += (-input.steer * spec.turnRate * (car.drifting ? 1.42 : 1.0) * steerScale * (vFwd >= -0.5 ? 1 : -1) + (car.spinVel || 0)) * dt;
    if (Math.abs(car.spinVel || 0) > 0.01) {
      car.spinVel *= Math.exp(-(isStun ? 2.4 : 6.0) * dt);
      if (Math.abs(car.spinVel) > 0.75) { car.events.smoke = 0.9; car.events.sparks = 1; }
    } else car.spinVel = 0;
    vLat *= Math.exp(-(car.drifting || isStun ? 2.2 : 9.0) * (1 - wetness * 0.28) * dt);
    if (car.drifting) { car.events.smoke = 1.0; car.events.sparks = 1; }
  } else {
    car.yaw -= input.steer * 1.15 * dt;
  }

  const nSin = Math.sin(car.yaw), nCos = Math.cos(car.yaw);
  car.vx = nSin * vFwd + -nCos * vLat;
  car.vz = nCos * vFwd + nSin * vLat;
  car.speed = vFwd; car.vLat = vLat;

  car.x += car.vx * dt; car.z += car.vz * dt;
  const bound = park.arenaHalf - 4.0;
  const triggerStuntImpact = (rawSpeed, nx, nz, sideSign = 1) => {
    if (rawSpeed < 4.5) {
      ev.wallScrape = Math.max(ev.wallScrape, Math.min(0.6, Math.abs(car.speed) / 45));
      return;
    }
    if ((car.crashCooldown || 0) <= 0) {
      const impact = THREE.MathUtils.clamp((rawSpeed - 3.5) / 30, 0.2, 1.0);
      ev.wallImpact = Math.max(ev.wallImpact, impact);
      car.events.collision = impact;
      car.events.collisionPoint = new THREE.Vector3(car.x - nx * 1.1, car.y + 0.55, car.z - nz * 1.1);
      car.wallHitIntensity = Math.max(car.wallHitIntensity, impact);
      car.crashCooldown = 0.44;
      car.impactJolt = Math.max(car.impactJolt || 0, impact);
      car.impactSide = sideSign;
    }
  };

  if (Math.abs(car.x) > bound) {
    const signX = Math.sign(car.x);
    const hitSpd = Math.abs(car.vx);
    car.x = signX * bound;
    car.vx *= -0.42;
    car.vz *= 0.88;
    car.events.sparks = 1;
    triggerStuntImpact(hitSpd, -signX, 0, -signX);
  }
  if (Math.abs(car.z) > bound) {
    const signZ = Math.sign(car.z);
    const hitSpd = Math.abs(car.vz);
    car.z = signZ * bound;
    car.vz *= -0.42;
    car.vx *= 0.88;
    car.events.sparks = 1;
    triggerStuntImpact(hitSpd, 0, -signZ, signZ);
  }

  // Solid obstacle collisions: hangars, control tower, grandstand, containers & deck pillars!
  const carPad = 1.65;
  for (const col of park.colliders || []) {
    if (car.y > col.maxY) continue;
    const dx = car.x - col.x;
    const dz = car.z - col.z;
    const ox = col.hw + carPad - Math.abs(dx);
    const oz = col.hd + carPad - Math.abs(dz);
    if (ox > 0 && oz > 0) {
      if (ox < oz) {
        const s = Math.sign(dx) || 1;
        const hitSpd = Math.abs(car.vx);
        car.x += s * ox;
        if (car.vx * s < 0) car.vx *= -0.42;
        car.vz *= 0.9;
        car.events.sparks = 1;
        triggerStuntImpact(hitSpd, s, 0, s);
      } else {
        const s = Math.sign(dz) || 1;
        const hitSpd = Math.abs(car.vz);
        car.z += s * oz;
        if (car.vz * s < 0) car.vz *= -0.42;
        car.vx *= 0.9;
        car.events.sparks = 1;
        triggerStuntImpact(hitSpd, 0, s, -s);
      }
      car.speed = car.vx * nSin + car.vz * nCos;
    }
  }

  const prevY = car.y, prevSlope = car.pitchSlope || 0;
  const surf = park.sampleSurface(car.x, car.z, prevY);
  if (car.airborne) {
    car.vy = (car.vy || 0) - 25.0 * dt;
    car.y += car.vy * dt;
    car.airTime = (car.airTime || 0) + dt;
    car.pitchSlope = THREE.MathUtils.lerp(car.pitchSlope, -Math.atan2(car.vy, Math.max(12, Math.abs(vFwd))) * 0.65, dt * 6);
    if (car.y <= surf.y) {
      // Forgive normal stunt jumps — only damage on truly brutal vertical slams!
      if (car.vy < -23 && (car.crashCooldown || 0) <= 0) {
        const slam = THREE.MathUtils.clamp((Math.abs(car.vy) - 20) / 22, 0.2, 0.72);
        ev.wallImpact = Math.max(ev.wallImpact, slam);
        car.crashCooldown = 0.44;
        car.impactJolt = Math.max(car.impactJolt || 0, slam);
        car.impactSide = 1;
      }
      car.y = surf.y; ev.airLandedSec = car.airTime || 0;
      car.airborne = false; car.airTime = 0; car.vy = 0; car.pitchSlope = surf.slopePitch; car.events.smoke = 0.8;
    }
  } else if (prevY > surf.y + 1.15) {
    car.airborne = true; car.airTime = 0; car.vy = Math.max(0, Math.abs(vFwd) * Math.sin(-prevSlope));
  } else {
    const tVy = (surf.y - prevY) / Math.max(dt, 0.001);
    car.y = surf.y; car.pitchSlope = THREE.MathUtils.lerp(car.pitchSlope, surf.slopePitch, Math.min(1, dt * 16));
    car.vy = THREE.MathUtils.clamp(tVy, -4, 34);
  }

  car.bodyRoll = THREE.MathUtils.lerp(car.bodyRoll, -input.steer * 0.09, Math.min(1, dt * 8));
  car.bodyPitch = THREE.MathUtils.lerp(car.bodyPitch, car.braking ? 0.045 : car.boostTimer > 0 ? -0.045 : 0, dt * 8);
  car.wheelSpin += (vFwd / 0.39) * dt;

  const L = park.loop;
  if (!car.airborne && Math.abs(car.x - (L.x - 5.5)) < 6.0 && Math.abs(car.z - (L.z + 2.0)) < 6.5 && car.speed > 20) {
    car.inLoop = true; car.loopProgress = 0; car.nitro = Math.min(100, car.nitro + 35);
  }

  for (const pad of park.boostPads) {
    if (Math.abs(car.x - pad.x) < pad.w * 0.65 && Math.abs(car.z - pad.z) < pad.l * 0.55 && car.y < 1.6) {
      if (car.boostTimer < 0.75) ev.boostPadHit = true;
      car.boostTimer = 1.25; car.nitro = Math.min(100, car.nitro + 24);
      car.vx += Math.sin(pad.yaw) * 280 * dt; car.vz += Math.cos(pad.yaw) * 280 * dt;
    }
  }
  for (const rp of park.repairPads || []) {
    if (car.y < 3.0 && Math.hypot(car.x - rp.x, car.z - rp.z) < rp.r) {
      if ((car.damage || 0) > 0.01 || rp.cooldown <= 0) {
        const wasDamaged = (car.damage || 0) > 0.01;
        car.damage = 0;
        car.impactJolt = 0;
        car.wallHitIntensity = 0;
        car.events.collision = 0;
        car.repairFlash = 1.0;
        car.repairing = true;
        if (wasDamaged || rp.cooldown <= 0) {
          ev.repaired = true;
          rp.cooldown = 2.5;
        }
      }
    }
  }
  for (const st of park.stars) {
    if (st.collected) continue;
    if (Math.hypot(car.x - st.x, car.y + 1 - st.y, car.z - st.z) < 4.5) {
      st.collected = true; st.mesh.visible = false; ev.starCollected++; car.nitro = Math.min(100, car.nitro + 18);
    }
  }
  for (const rg of park.rings) {
    if (rg.cooldown > 0) continue;
    if (Math.hypot(car.x - rg.x, car.y + 1 - rg.y, car.z - rg.z) < rg.r + 1.8) {
      rg.cooldown = 3.0; ev.ringPassed = true; car.boostTimer = 1.1; car.nitro = Math.min(100, car.nitro + 30);
      rg.mesh.material.emissive.setHex(0xfacc15);
    }
  }
  for (const cr of park.crates) {
    if (Math.hypot(car.x - cr.x, car.y + 1 - cr.y, car.z - cr.z) < 3.4) {
      if (!cr.hit) { cr.hit = true; ev.cratesHit++; }
      const dx = cr.x - car.x, dz = cr.z - car.z;
      const inv = 1 / Math.max(0.2, Math.hypot(dx, dz));
      const spd = Math.max(18, Math.abs(car.speed));
      cr.vx = dx * inv * spd * 0.9 + car.vx * 0.4;
      cr.vz = dz * inv * spd * 0.9 + car.vz * 0.4;
      cr.vy = 8 + Math.random() * 11;
      cr.rvx = (Math.random() - 0.5) * 9; cr.rvz = (Math.random() - 0.5) * 9;
      car.events.sparks = 1;
    }
  }
  for (const gw of park.glassWalls || []) {
    if (gw.broken) continue;
    if (Math.abs(car.x - gw.x) < gw.w * 0.52 && Math.abs(car.z - gw.z) < 2.2 && car.y < 4.8) {
      gw.broken = true;
      gw.respawn = 12.0;
      gw.mesh.visible = false;
      ev.glassHit = { x: gw.x, y: 2.2, z: gw.z };
      car.events.sparks = 2;
    }
  }
  const cGates = park.checkpointGates || [];
  for (let i = 0; i < cGates.length; i++) {
    const cg = cGates[i];
    if (!cg.active) continue;
    if (Math.hypot(car.x - cg.x, car.z - cg.z) < cg.r && car.y < 11) {
      cg.active = false;
      cg.mat.color.setHex(0xfacc15);
      cg.mat.emissive.setHex(0xd97706);
      cg.mat.emissiveIntensity = 0.45;
      const next = cGates[(i + 1) % cGates.length];
      next.active = true;
      next.mat.color.setHex(0x34d399);
      next.mat.emissive.setHex(0x10b981);
      next.mat.emissiveIntensity = 2.4;
      ev.checkpointHit = true;
      car.nitro = Math.min(100, car.nitro + 22);
      break;
    }
  }
  return ev;
}
