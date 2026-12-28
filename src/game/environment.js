import * as THREE from 'three';
import {
  createCheckeredTexture,
  createChevronTexture,
  createGantryBannerTexture,
  createSponsorTexture,
} from './textures.js';
import { buildDetailedGrandstandInterior, buildPitSpectatorsAndCrew } from './crowd.js';
import {
  createArmcoMetalPBR,
  createAsphaltPBR,
  createBarkPBR,
  createCatchFenceTexture,
  createCurbPBR,
  createDistanceBoardTexture,
  createFlagTexture,
  createGrassTerrainPBR,
  createLeafClusterTexture,
  createPitBayInteriorTexture,
  createRockPBR,
} from './pbrAssets.js';
import {
  applyFlagWaveShader,
  applyLeafTranslucencyShader,
  applyParallaxOcclusionShader,
} from './shaders.js';
import { createRipplingWaterMaterial } from './waterRipple.js';
import {
  buildRacingLine,
  buildRichSurroundings,
  buildSpeedTrap,
  buildTrackBoostPads,
} from './worldDetails.js';

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildRibbonGeometry(track, leftOffsetFn, rightOffsetFn, yOffsetFn, uScale = 1, vRepeatTotal = 1) {
  const n = track.count;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= n; i++) {
    const idx = i % n;
    const p = track.points[idx];
    const r = track.rights[idx];
    const u = track.ups[idx];

    const lOff = typeof leftOffsetFn === 'function' ? leftOffsetFn(idx) : leftOffsetFn;
    const rOff = typeof rightOffsetFn === 'function' ? rightOffsetFn(idx) : rightOffsetFn;
    const yOff = typeof yOffsetFn === 'function' ? yOffsetFn(idx) : yOffsetFn;

    positions.push(
      p.x + r.x * lOff + u.x * yOff, p.y + r.y * lOff + u.y * yOff, p.z + r.z * lOff + u.z * yOff,
      p.x + r.x * rOff + u.x * yOff, p.y + r.y * rOff + u.y * yOff, p.z + r.z * rOff + u.z * yOff
    );
    const v = (i / n) * vRepeatTotal;
    uvs.push(0, v, uScale, v);
  }

  for (let i = 0; i < n; i++) {
    const l0 = i * 2;
    indices.push(l0, l0 + 1, l0 + 2, l0 + 1, l0 + 3, l0 + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildWallGeometry(track, offset, yBottom, yTop, vRepeat = 1) {
  const n = track.count;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= n; i++) {
    const idx = i % n;
    const p = track.points[idx];
    const r = track.rights[idx];
    const u = track.ups[idx];

    positions.push(
      p.x + r.x * offset + u.x * yBottom, p.y + r.y * offset + u.y * yBottom, p.z + r.z * offset + u.z * yBottom,
      p.x + r.x * offset + u.x * yTop, p.y + r.y * offset + u.y * yTop, p.z + r.z * offset + u.z * yTop
    );
    const s = (i / n) * vRepeat;
    uvs.push(s, 0, s, 1);
  }

  for (let i = 0; i < n; i++) {
    const b0 = i * 2;
    indices.push(b0, b0 + 2, b0 + 1, b0 + 2, b0 + 3, b0 + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Custom GLSL sky dome with drifting procedural fBM cumulus clouds + HDR sun disk.
 */
function buildSkyDome(theme, uTime) {
  const sunDir = new THREE.Vector3(...theme.sunDirection).normalize();
  const geo = new THREE.SphereGeometry(900, 36, 22);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color(theme.skyTop) },
      midColor: { value: new THREE.Color(theme.skyMid) },
      bottomColor: { value: new THREE.Color(theme.skyHorizon) },
      sunColor: { value: new THREE.Color(theme.sunColor) },
      sunDir: { value: sunDir },
      uTime,
      uIsNight: { value: theme.isNight ? 1.0 : 0.0 },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 bottomColor;
      uniform vec3 sunColor;
      uniform vec3 sunDir;
      uniform float uTime;
      uniform float uIsNight;
      varying vec3 vWorldDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.2);
        return fract(p.x * p.y);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p *= 2.05;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vWorldDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 col = mix(bottomColor, midColor, smoothstep(0.0, 0.28, h));
        col = mix(col, topColor, smoothstep(0.24, 0.85, h));

        float sunDot = max(dot(d, normalize(sunDir)), 0.0);
        col += sunColor * pow(sunDot, 7.0) * 0.42;
        col += sunColor * pow(sunDot, 42.0) * 0.9;
        float disk = smoothstep(0.9964, 0.9985, sunDot);
        col = mix(col, uIsNight > 0.5 ? vec3(1.1, 1.8, 2.2) : vec3(2.45, 2.08, 1.58), disk);

        // Twinkling starfield on Neon Harbor night sky
        if (uIsNight > 0.5 && d.y > 0.08) {
          vec2 starUv = d.xz / (d.y + 0.1) * 95.0;
          float st = hash21(floor(starUv));
          float twinkle = 0.65 + 0.35 * sin(uTime * 2.5 + st * 90.0);
          if (st > 0.993) col += vec3(0.85, 0.92, 1.0) * twinkle * smoothstep(0.08, 0.35, d.y);
        }

        // Drifting volumetric-lit fBM cumulus clouds above horizon
        if (d.y > 0.025) {
          vec2 cuv = (d.xz / (d.y + 0.14)) * 0.55 + vec2(uTime * 0.008, uTime * 0.003);
          float cl = fbm(cuv);
          float cMask = smoothstep(0.46, 0.78, cl) * smoothstep(0.025, 0.15, d.y) * (1.0 - smoothstep(0.55, 0.9, d.y));
          float litEdge = smoothstep(0.42, 0.82, fbm(cuv + normalize(sunDir.xz) * 0.09));
          vec3 cloudShadow = mix(midColor, bottomColor, 0.35) * 0.82;
          vec3 cloudLit = mix(bottomColor, sunColor, 0.72) * (1.1 + pow(sunDot, 4.0) * 0.55);
          vec3 cloudCol = mix(cloudLit, cloudShadow, litEdge * 0.65);
          col = mix(col, cloudCol, cMask * 0.62);
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

/**
 * Shared exact terrain elevation query so every tree, shrub, rock, and building
 * sits flush on the terrain surface with zero floating or sunken geometry!
 */
function createTerrainSampler(track, theme) {
  const samplePts = [];
  for (let i = 0; i < track.count; i += 2) samplePts.push(track.points[i]);

  return (vx, vz) => {
    let minDistSq = Infinity;
    let nearestY = 0;
    for (let j = 0; j < samplePts.length; j++) {
      const sp = samplePts[j];
      const dx = vx - sp.x;
      const dz = vz - sp.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < minDistSq) {
        minDistSq = dSq;
        nearestY = sp.y;
      }
    }
    const dist = Math.sqrt(minDistSq);
    const n1 = Math.sin(vx * 0.015) * Math.cos(vz * 0.013);
    const n2 = Math.sin((vx + vz) * 0.028) * 0.5;
    const hillAmp = theme.id === 'alpine' ? 24 : 10;
    let h = nearestY - 0.8 + (n1 + n2) * hillAmp;

    if (theme.id === 'coastal' || theme.id === 'neon') {
      const eastFade = THREE.MathUtils.smoothstep(vx, 250, 340);
      h = THREE.MathUtils.lerp(h, theme.waterLevel - 4.2, eastFade);
      const southFade = THREE.MathUtils.smoothstep(vz, 240, 350);
      h = THREE.MathUtils.lerp(h, theme.waterLevel - 3.6, southFade);
    } else if (theme.id === 'desert') {
      const dunes = Math.sin(vx * 0.02 + Math.cos(vz * 0.015) * 1.4) * 9.5;
      h += dunes * THREE.MathUtils.smoothstep(dist, 42, 160);
    } else {
      const farRise = THREE.MathUtils.smoothstep(dist, 58, 230);
      h += farRise * 36;
    }

    if (dist < 18) h = nearestY - 3.4;
    else if (dist < 42) {
      const blend = THREE.MathUtils.smoothstep(dist, 18, 42);
      h = THREE.MathUtils.lerp(nearestY - 3.4, h, blend);
    }
    return { h, dist, nearestY };
  };
}

export function buildEnvironment(scene, track, { csm = null, rippleSim = null, maxAnisotropy = 8, driftMode = false, wetness = 0 } = {}) {
  const { theme } = track;
  const worldGroup = new THREE.Group();
  scene.add(worldGroup);

  const rand = seededRand(theme.id === 'coastal' ? 2026 : 8088);
  const sunDir = new THREE.Vector3(...theme.sunDirection).normalize();
  const uTime = { value: 0 };
  const sampleTerrain = createTerrainSampler(track, theme);

  // Sky & Fog
  worldGroup.add(buildSkyDome(theme, uTime));
  scene.fog = new THREE.Fog(theme.fogColor, theme.fogNear, theme.fogFar);

  // Ambient + Fill lighting (main crisp shadows come from CSM cascades!)
  const hemiLight = new THREE.HemisphereLight(theme.hemiSky, theme.hemiGround, theme.ambientIntensity * 1.45);
  worldGroup.add(hemiLight);

  if (!csm) {
    const sunLight = new THREE.DirectionalLight(theme.sunColor, theme.sunIntensity);
    sunLight.position.copy(track.center).addScaledVector(sunDir, 320);
    sunLight.position.y = Math.max(sunLight.position.y, 130);
    sunLight.castShadow = true;
    worldGroup.add(sunLight);
  }

  const fillLight = new THREE.DirectionalLight(
    theme.id === 'alpine' ? 0xa5b4fc : 0x93c5fd,
    theme.id === 'alpine' ? 0.92 : 0.55
  );
  fillLight.position.set(-sunDir.x * 200, 110, -sunDir.z * 200);
  worldGroup.add(fillLight);

  // 1. Track Asphalt Surface — 512px photoscanned-grade 5-channel PBR + refined POM!
  const asphaltPBR = createAsphaltPBR(theme.asphaltTint, 512);
  [asphaltPBR.map, asphaltPBR.normalMap, asphaltPBR.roughnessMap, asphaltPBR.aoMap, asphaltPBR.heightMap].forEach((t) => {
    t.anisotropy = maxAnisotropy;
  });
  const roadVRepeats = Math.round(track.totalLength / 15);
  const roadGeo = buildRibbonGeometry(track, -track.halfWidth, track.halfWidth, 0.04, 1, roadVRepeats);
  const roadMat = new THREE.MeshStandardMaterial({
    map: asphaltPBR.map,
    normalMap: asphaltPBR.normalMap,
    normalScale: new THREE.Vector2(wetness > 0 ? 0.12 : 0.18, wetness > 0 ? 0.12 : 0.18),
    roughnessMap: wetness > 0 ? null : asphaltPBR.roughnessMap,
    aoMap: asphaltPBR.aoMap,
    aoMapIntensity: 0.34,
    roughness: wetness > 0 ? 0.24 : 0.88,
    metalness: wetness > 0 ? 0.24 : 0.04,
    envMapIntensity: wetness > 0 ? 1.35 : 0.58,
  });
  csm?.setupMaterial(roadMat);
  applyParallaxOcclusionShader(roadMat, asphaltPBR.heightMap, 0.0035, 8, 16);
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  worldGroup.add(roadMesh);

  // 2. Shoulder / Gravel Run-off Ribbon
  const shoulderGeo = buildRibbonGeometry(track, -(track.barrierOffset + 1.2), track.barrierOffset + 1.2, -0.02, 1, 1);
  const shoulderMat = new THREE.MeshStandardMaterial({ color: theme.shoulderColor, roughness: 0.96, metalness: 0.0 });
  csm?.setupMaterial(shoulderMat);
  const shoulderMesh = new THREE.Mesh(shoulderGeo, shoulderMat);
  shoulderMesh.receiveShadow = true;
  worldGroup.add(shoulderMesh);

  // 3. Solid Embankment Skirts
  const skirtMat = new THREE.MeshStandardMaterial({
    color: theme.id === 'coastal' ? 0x6b604e : 0x47515e,
    roughness: 0.95,
    side: THREE.DoubleSide,
  });
  csm?.setupMaterial(skirtMat);
  worldGroup.add(
    new THREE.Mesh(buildWallGeometry(track, -(track.barrierOffset + 1.15), -24, 0.0, 1), skirtMat),
    new THREE.Mesh(buildWallGeometry(track, track.barrierOffset + 1.15, -24, 0.0, 1), skirtMat)
  );

  // 4. Sculpted Red/White Apex Curbs with POM rumble ribs
  const curbPBR = createCurbPBR(128);
  const curbMat = new THREE.MeshStandardMaterial({
    map: curbPBR.map,
    normalMap: curbPBR.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: curbPBR.roughnessMap,
    roughness: 0.72,
    metalness: 0.04,
  });
  csm?.setupMaterial(curbMat);
  applyParallaxOcclusionShader(curbMat, curbPBR.heightMap, 0.026, 4, 10);
  buildCurbs(track, worldGroup, curbMat);

  // 5. Galvanized Double-Wave Armco Steel Guardrails + Posts
  const armcoPBR = createArmcoMetalPBR(256);
  const barrierMat = new THREE.MeshStandardMaterial({
    map: armcoPBR.map,
    normalMap: armcoPBR.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: armcoPBR.roughnessMap,
    roughness: 0.45,
    metalness: 0.68,
    side: THREE.DoubleSide,
    envMapIntensity: 1.1,
  });
  csm?.setupMaterial(barrierMat);
  const wallRepeats = Math.round(track.totalLength / 8);
  const wallL = new THREE.Mesh(buildWallGeometry(track, -track.barrierOffset, 0.0, 1.08, wallRepeats), barrierMat);
  const wallR = new THREE.Mesh(buildWallGeometry(track, track.barrierOffset, 0.0, 1.08, wallRepeats), barrierMat);
  wallL.castShadow = true;
  wallR.castShadow = true;
  wallL.receiveShadow = true;
  wallR.receiveShadow = true;
  worldGroup.add(wallL, wallR);

  const postGeo = new THREE.BoxGeometry(0.24, 1.18, 0.24);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.52, metalness: 0.6 });
  csm?.setupMaterial(postMat);
  const postStep = 4;
  const postCount = Math.floor(track.count / postStep) * 2;
  const posts = new THREE.InstancedMesh(postGeo, postMat, postCount);
  const dummy = new THREE.Object3D();
  let pIdx = 0;
  for (let i = 0; i < track.count; i += postStep) {
    if (pIdx + 1 >= postCount) break;
    const p = track.points[i];
    const r = track.rights[i];
    const t = track.tangents[i];
    const yaw = Math.atan2(t.x, t.z);
    for (const side of [-1, 1]) {
      const off = side * (track.barrierOffset + 0.16);
      dummy.position.set(p.x + r.x * off, p.y + r.y * off + 0.52, p.z + r.z * off);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      posts.setMatrixAt(pIdx++, dummy.matrix);
    }
  }
  posts.count = pIdx;
  posts.instanceMatrix.needsUpdate = true;
  worldGroup.add(posts);

  // 6. Start/Finish Open-Lattice Truss Gantry + LED Countdown Lights
  const startLights = buildStartGantryAndGrid(track, worldGroup, csm, uTime);

  // 7. High-Relief PBR Grass Terrain
  buildTerrain(track, worldGroup, theme, csm, sampleTerrain);

  // 8. Live GPU Ripple Ocean + Reflective Track Puddles
  const waterMaterials = [];
  if (theme.hasWater && rippleSim) {
    const oceanGeo = new THREE.PlaneGeometry(1800, 1800, 48, 48);
    oceanGeo.rotateX(-Math.PI / 2);
    const oceanMat = createRipplingWaterMaterial({
      rippleSim,
      sunDir,
      skyColor: theme.skyHorizon,
      waterColor: theme.waterColor,
      sunColor: theme.sunColor,
      opacity: 1.0,
      uvTile: 10.0,
      isPuddle: false,
    });
    const ocean = new THREE.Mesh(oceanGeo, oceanMat);
    ocean.position.set(track.center.x, theme.waterLevel, track.center.z);
    worldGroup.add(ocean);
    waterMaterials.push(oceanMat);
  }

  const puddleZones = [];
  if (rippleSim) {
    const puddleMat = createRipplingWaterMaterial({
      rippleSim,
      sunDir,
      skyColor: theme.skyMid,
      waterColor: theme.id === 'coastal' ? 0x164e63 : 0x1e293b,
      sunColor: theme.sunColor,
      opacity: 0.85,
      uvTile: 1.0,
      isPuddle: true,
    });
    waterMaterials.push(puddleMat);

    const puddleIndices = [
      { idxOff: 12, lat: -3.2, w: 6.4, l: 10.5 },
      { idxOff: 56, lat: 2.6, w: 5.8, l: 9.2 },
      { idxOff: 165, lat: -2.0, w: 6.2, l: 9.8 },
    ];
    for (const pz of puddleIndices) {
      const idx = track.wrapIndex(track.startIndex + pz.idxOff);
      const p = track.points[idx];
      const r = track.rights[idx];
      const t = track.tangents[idx];
      const yaw = Math.atan2(t.x, t.z);
      const px = p.x + r.x * pz.lat;
      const pzWorld = p.z + r.z * pz.lat;
      const py = p.y + r.y * pz.lat + 0.068;

      const geo = new THREE.PlaneGeometry(pz.w, pz.l);
      geo.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geo, puddleMat);
      mesh.position.set(px, py, pzWorld);
      mesh.rotation.y = yaw;
      mesh.renderOrder = 1;
      worldGroup.add(mesh);

      puddleZones.push({ x: px, z: pzWorld, r: Math.max(pz.w, pz.l) * 0.52, yaw, w: pz.w, l: pz.l });
    }
  }

  // 9. Distant Stylized Mountain Ring
  buildMountains(track, worldGroup, theme, rand);

  // 10. Exclusion zones for structures (Grandstands + Pit Complex + Tower!)
  const exclusionZones = [];
  buildGrandstands(track, worldGroup, csm, exclusionZones, uTime);
  const repairZone = buildPitComplex(track, worldGroup, csm, exclusionZones, uTime);
  buildCatchFencing(track, worldGroup);
  buildMarshalPosts(track, worldGroup, csm, uTime);
  buildBillboardsAndChevrons(track, worldGroup, rand, csm);
  buildBrakeMarkers(track, worldGroup);
  buildTireWalls(track, worldGroup, csm);
  buildLightPoles(track, worldGroup, csm);

  // 11. Theme Signature Landmarks (Coastal / Neon Harbor / Desert / Sakura / Alpine)
  const landmarkAnim =
    theme.id === 'coastal'
      ? buildCoastalLandmarks(track, worldGroup, theme, csm)
      : theme.id === 'neon'
        ? buildNeonHarborLandmarks(track, worldGroup, theme, rand)
        : theme.id === 'desert'
          ? buildDesertLandmarks(track, worldGroup, rand, csm, sampleTerrain, exclusionZones)
          : theme.id === 'sakura'
            ? buildSakuraPetals(track, worldGroup, rand)
            : buildAlpineLandmarks(track, worldGroup, rand, csm, sampleTerrain, exclusionZones);

  // 12. Stratified Granite Rock Outcrops with POM (grounded flush on terrain!)
  buildRockOutcrops(track, worldGroup, theme, rand, exclusionZones, csm, sampleTerrain);

  // 13. Sculpted 3D Trees (curved palms w/ arched fronds OR multi-tier pines) + Shrubs!
  buildTrees(track, worldGroup, theme, rand, exclusionZones, csm, sunDir, uTime, sampleTerrain);
  buildShrubs(track, worldGroup, theme, rand, exclusionZones, sunDir, uTime, sampleTerrain);

  // 14. Drifting Hot Air Balloons
  const balloons = buildBalloons(track, worldGroup, rand);

  // 14b. Rich Motorsport Venue Surroundings (Ferris wheel, helicopter, birds, jumbotrons, paddock trucks/tents, wind turbines!)
  const richAnim = buildRichSurroundings(track, worldGroup, exclusionZones, sampleTerrain, Boolean(theme.isNight));

  // 14c. On-Track Turbo Boost Pads, Speed Trap Camera & Toggleable 3D Racing Line!
  const boostPadsData = buildTrackBoostPads(track, worldGroup);
  const speedTrap = buildSpeedTrap(track, worldGroup);
  const racingLineMesh = buildRacingLine(track, worldGroup);

  // 15. Optional Drift Championship Clipping Zones on high-curvature corners!
  const driftZones = [];
  if (driftMode) {
    const gateMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const postMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, emissive: 0xf59e0b, emissiveIntensity: 2.2 });
    let lastZoneIdx = -28;
    for (let i = 0; i < track.count; i += 4) {
      if (Math.abs(track.curvatures[i]) > 0.0155 && Math.abs(i - lastZoneIdx) > 36) {
        lastZoneIdx = i;
        const p = track.points[i];
        const r = track.rights[i];
        const t = track.tangents[i];
        const yaw = Math.atan2(t.x, t.z);
        const strip = new THREE.Mesh(new THREE.PlaneGeometry(track.halfWidth * 1.9, 14), gateMat);
        strip.rotation.x = -Math.PI / 2;
        strip.rotation.z = yaw;
        strip.position.set(p.x, p.y + 0.09, p.z);
        worldGroup.add(strip);
        for (const s of [-1, 1]) {
          const pylon = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 3.8, 8), postMat);
          pylon.position.set(p.x + r.x * s * (track.halfWidth + 0.35), p.y + 1.9, p.z + r.z * s * (track.halfWidth + 0.35));
          worldGroup.add(pylon);
        }
        driftZones.push({ sIdx: i, x: p.x, z: p.z, r: track.halfWidth + 1.6, cooldown: 0 });
      }
    }
  }

  const update = (timeSec) => {
    uTime.value = timeSec;
    for (const wm of waterMaterials) wm.uniforms.uTime.value = timeSec;
    landmarkAnim?.(timeSec);
    richAnim?.(timeSec);
    if (boostPadsData?.tex) boostPadsData.tex.offset.y = -(timeSec * 2.2) % 1;
    if (repairZone?.beacon) {
      repairZone.beacon.rotation.y = timeSec * 1.9;
      repairZone.beacon.position.y = 4.5 + Math.sin(timeSec * 3.0) * 0.45;
    }
    for (let i = 0; i < balloons.length; i++) {
      const b = balloons[i];
      b.mesh.position.y = b.baseY + Math.sin(timeSec * 0.45 + b.phase) * 3.8;
      b.mesh.position.x = b.baseX + Math.cos(timeSec * 0.14 + b.phase) * 6.0;
    }
  };

  const setCountdownLights = (stage) => {
    for (let i = 0; i < startLights.length; i++) {
      const mat = startLights[i].material;
      if (stage === 'go') {
        mat.color.setHex(0x22ff66);
        mat.emissive.setHex(0x10ee55);
        mat.emissiveIntensity = 3.2;
      } else if (typeof stage === 'number' && i < stage) {
        mat.color.setHex(0xff2a3a);
        mat.emissive.setHex(0xff1122);
        mat.emissiveIntensity = 3.0;
      } else {
        mat.color.setHex(0x2a1e20);
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
      }
    }
  };

  return {
    worldGroup,
    puddleZones,
    repairZones: repairZone ? [repairZone] : [],
    boostPads: boostPadsData.pads,
    speedTrap,
    racingLineMesh,
    driftZones,
    update,
    setCountdownLights,
  };
}

function buildCurbs(track, group, curbMat) {
  const n = track.count;
  const positions = [];
  const uvs = [];
  const indices = [];
  let vBase = 0;

  for (let i = 0; i < n; i++) {
    const c = Math.abs(track.curvatures[i]);
    if (c < 0.0052) continue;
    const iNext = (i + 1) % n;
    const p0 = track.points[i];
    const r0 = track.rights[i];
    const u0 = track.ups[i];
    const p1 = track.points[iNext];
    const r1 = track.rights[iNext];
    const u1 = track.ups[iNext];

    const sides = c > 0.009 ? [-1, 1] : [track.curvatures[i] > 0 ? 1 : -1];
    for (const side of sides) {
      const inner = side * (track.halfWidth - 0.15);
      const outer = side * (track.halfWidth + 1.05);
      const lo = side < 0 ? outer : inner;
      const ro = side < 0 ? inner : outer;
      const yLift = 0.095;
      positions.push(
        p0.x + r0.x * lo + u0.x * yLift, p0.y + r0.y * lo + u0.y * yLift, p0.z + r0.z * lo + u0.z * yLift,
        p0.x + r0.x * ro + u0.x * yLift, p0.y + r0.y * ro + u0.y * yLift, p0.z + r0.z * ro + u0.z * yLift,
        p1.x + r1.x * lo + u1.x * yLift, p1.y + r1.y * lo + u1.y * yLift, p1.z + r1.z * lo + u1.z * yLift,
        p1.x + r1.x * ro + u1.x * yLift, p1.y + r1.y * ro + u1.y * yLift, p1.z + r1.z * ro + u1.z * yLift
      );
      const uvStart = (i % 2) * 0.5;
      uvs.push(0, uvStart, 1, uvStart, 0, uvStart + 0.5, 1, uvStart + 0.5);
      indices.push(vBase, vBase + 1, vBase + 2, vBase + 1, vBase + 3, vBase + 2);
      vBase += 4;
    }
  }
  if (!positions.length) return;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, curbMat);
  mesh.receiveShadow = true;
  group.add(mesh);
}

function buildFlag(tex, uTime, colorPole = 0x64748b, height = 4.6) {
  const grp = new THREE.Group();
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.05, 0.065, height, 6),
    new THREE.MeshStandardMaterial({ color: colorPole, metalness: 0.7, roughness: 0.35 })
  );
  pole.position.y = height * 0.5;
  grp.add(pole);

  const flagGeo = new THREE.PlaneGeometry(2.1, 1.05, 10, 4);
  flagGeo.translate(1.05, 0, 0); // pin left edge at u=0 on pole
  const flagMat = new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.75 });
  applyFlagWaveShader(flagMat, uTime, 0.24);
  const cloth = new THREE.Mesh(flagGeo, flagMat);
  cloth.position.y = height - 0.62;
  grp.add(cloth);
  return grp;
}

function buildStartGantryAndGrid(track, group, csm, uTime) {
  const sIdx = track.startIndex;
  const p = track.points[sIdx];
  const t = track.tangents[sIdx];
  const yaw = Math.atan2(t.x, t.z);

  const gantry = new THREE.Group();
  gantry.position.copy(p);
  gantry.rotation.y = yaw;
  group.add(gantry);

  const checkTex = createCheckeredTexture(16, 4);
  const lineGeo = new THREE.PlaneGeometry(track.halfWidth * 1.94, 3.2);
  lineGeo.rotateX(-Math.PI / 2);
  const lineMat = new THREE.MeshStandardMaterial({ map: checkTex, roughness: 0.78 });
  csm?.setupMaterial(lineMat);
  const lineMesh = new THREE.Mesh(lineGeo, lineMat);
  lineMesh.position.y = 0.08;
  lineMesh.receiveShadow = true;
  gantry.add(lineMesh);

  const steelMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.36, metalness: 0.72 });
  csm?.setupMaterial(steelMat);
  const pillarSpan = track.barrierOffset + 0.65;

  // Open-lattice 3D steel truss pillars on both sides
  for (const side of [-1, 1]) {
    const px = side * pillarSpan;
    for (const cz of [-0.55, 0.55]) {
      for (const cx of [-0.4, 0.4]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 9.2, 0.18), steelMat);
        leg.position.set(px + cx, 4.6, cz);
        leg.castShadow = true;
        gantry.add(leg);
      }
    }
    for (let h = 1.4; h <= 8.2; h += 1.65) {
      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.14, 1.25), steelMat);
      brace.position.set(px, h, 0);
      gantry.add(brace);
    }
    // Checkered roof flags atop gantry towers!
    const flag = buildFlag(createFlagTexture('#ff2e43', '#fff', true), uTime, 0x94a3b8, 3.2);
    flag.position.set(px, 9.1, 0);
    gantry.add(flag);
  }

  const beamW = pillarSpan * 2 + 1.2;
  const beam = new THREE.Mesh(new THREE.BoxGeometry(beamW, 2.35, 1.6), steelMat);
  beam.position.set(0, 7.6, 0);
  beam.castShadow = true;
  gantry.add(beam);

  // Subtle top red neon trim bar
  const trim = new THREE.Mesh(
    new THREE.BoxGeometry(beamW + 0.2, 0.12, 1.72),
    new THREE.MeshStandardMaterial({ color: 0xff2e43, emissive: 0xff2e43, emissiveIntensity: 0.85 })
  );
  trim.position.set(0, 8.82, 0);
  gantry.add(trim);

  const bannerTex = createGantryBannerTexture(track.theme.name);
  const bannerMat = new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.42 });
  csm?.setupMaterial(bannerMat);
  const bannerGeo = new THREE.PlaneGeometry(beamW - 1.2, 2.1);
  const bannerBack = new THREE.Mesh(bannerGeo, bannerMat);
  bannerBack.position.set(0, 7.6, -0.84);
  bannerBack.rotation.y = Math.PI;
  const bannerFront = new THREE.Mesh(bannerGeo, bannerMat);
  bannerFront.position.set(0, 7.6, 0.84);
  gantry.add(bannerBack, bannerFront);

  // 5 Hooded LED Start Lights
  const lights = [];
  const podMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5 });
  const podBar = new THREE.Mesh(new THREE.BoxGeometry(7.2, 1.0, 0.5), podMat);
  podBar.position.set(0, 5.75, -0.85);
  gantry.add(podBar);

  for (let i = 0; i < 5; i++) {
    const lx = (i - 2) * 1.3;
    const mat = new THREE.MeshStandardMaterial({
      color: 0x2a1e20,
      emissive: 0x000000,
      emissiveIntensity: 0,
      roughness: 0.25,
    });
    const bulb = new THREE.Mesh(new THREE.CircleGeometry(0.36, 18), mat);
    bulb.position.set(lx, 5.75, -1.12);
    bulb.rotation.y = Math.PI;
    gantry.add(bulb);
    lights.push(bulb);
  }

  // Painted starting grid brackets
  const gridMat = new THREE.MeshBasicMaterial({ color: 0xf1f5f9, side: THREE.DoubleSide });
  for (const slot of track.gridSlots) {
    const grp = new THREE.Group();
    grp.position.set(slot.position.x, slot.position.y + 0.085, slot.position.z);
    grp.rotation.y = slot.yaw;
    const front = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.22), gridMat);
    front.rotation.x = -Math.PI / 2;
    front.position.set(0, 0, 2.5);
    const lSide = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 1.9), gridMat);
    lSide.rotation.x = -Math.PI / 2;
    lSide.position.set(-1.2, 0, 1.65);
    const rSide = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 1.9), gridMat);
    rSide.rotation.x = -Math.PI / 2;
    rSide.position.set(1.2, 0, 1.65);
    grp.add(front, lSide, rSide);
    group.add(grp);
  }
  return lights;
}

function buildTerrain(track, group, theme, csm, sampleTerrain) {
  const size = 980;
  const segs = 112;
  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const posAttr = geo.attributes.position;
  const cx = track.center.x;
  const cz = track.center.z;

  const colors = [];
  const grassC1 = new THREE.Color(theme.grassPrimary);
  const grassC2 = new THREE.Color(theme.grassSecondary);
  const sandC = new THREE.Color(theme.id === 'coastal' ? 0xd9be8a : 0x6b7785);
  const rockC = new THREE.Color(theme.id === 'coastal' ? 0x8b7e6b : 0x5c687a);
  const snowC = new THREE.Color(0xcfd8e3);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const vx = posAttr.getX(i) + cx;
    const vz = posAttr.getZ(i) + cz;
    const { h } = sampleTerrain(vx, vz);
    posAttr.setXYZ(i, vx, h, vz);

    if (theme.hasWater && h < theme.waterLevel + 3.2) tmpColor.copy(sandC);
    else if (theme.id === 'alpine' && h > 42) tmpColor.copy(snowC);
    else if (h > (theme.id === 'alpine' ? 28 : 16)) tmpColor.copy(rockC);
    else {
      const t = (Math.sin(vx * 0.04) * Math.cos(vz * 0.04) + 1) * 0.5;
      tmpColor.copy(grassC1).lerp(grassC2, t);
    }
    colors.push(tmpColor.r, tmpColor.g, tmpColor.b);
  }

  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const grassPBR = createGrassTerrainPBR(theme.grassPrimary, theme.grassSecondary, 256);
  const terrainMat = new THREE.MeshStandardMaterial({
    map: grassPBR.map,
    normalMap: grassPBR.normalMap,
    normalScale: new THREE.Vector2(0.24, 0.24),
    roughnessMap: grassPBR.roughnessMap,
    vertexColors: true,
    roughness: 0.96,
    metalness: 0.0,
  });
  csm?.setupMaterial(terrainMat);
  const terrain = new THREE.Mesh(geo, terrainMat);
  terrain.receiveShadow = true;
  group.add(terrain);
}

/**
 * Realistic continuous ridged-fBM mountain range ring replacing simple cone pyramids!
 * Blends forested lower slopes -> stratified granite cliffs -> misty coastal crests / snow-dusted alpine peaks.
 */
function buildMountains(track, group, theme, rand) {
  const isAlpine = theme.id === 'alpine';
  const radialSegs = 128;
  const ringSegs = 10;
  const rInner = 335;
  const rOuter = 610;
  const positions = [];
  const colors = [];
  const indices = [];

  const cBase = new THREE.Color(
    isAlpine ? 0x2d4440 : theme.id === 'desert' ? 0xb5643d : theme.id === 'neon' ? 0x161c36 : theme.id === 'sakura' ? 0x4f784c : 0x56644a
  );
  const cMid = new THREE.Color(
    isAlpine ? 0x4b566e : theme.id === 'desert' ? 0x994a2e : theme.id === 'neon' ? 0x24214d : theme.id === 'sakura' ? 0x6f7f9e : 0x7d6b5d
  );
  const cCrest = new THREE.Color(
    isAlpine ? 0x72809c : theme.id === 'desert' ? 0xd98a5f : theme.id === 'neon' ? 0x3b2c6e : theme.id === 'sakura' ? 0xc6aec9 : 0x9b7e76
  );
  const cSnow = new THREE.Color(0xdbe6f5);
  const tmp = new THREE.Color();

  const ridgeNoise = (a, t) => {
    const s1 = Math.abs(Math.sin(a * 7.0 + 0.7)) * 0.42 + Math.abs(Math.sin(a * 17.0 - 1.2)) * 0.28;
    const s2 = Math.abs(Math.cos(a * 29.0 + t * 7.2)) * 0.22 + Math.sin(a * 43.0 - t * 4.8) * 0.1;
    const crag = 1.0 - Math.abs(Math.sin(a * 13.5 + t * 3.1));
    return Math.max(0, s1 + crag * 0.36 + s2);
  };

  for (let ri = 0; ri <= ringSegs; ri++) {
    const t = ri / ringSegs; // 0 = inner foothill skirt -> 0.52 = main ridge crest -> 1.0 = outer drop
    const radius = THREE.MathUtils.lerp(rInner, rOuter, t);
    const envelope = Math.sin(Math.pow(t, 0.78) * Math.PI); // smooth rise from terrain -> towering crest -> far fade

    for (let ai = 0; ai <= radialSegs; ai++) {
      const a = (ai / radialSegs) * Math.PI * 2;
      // Leave eastern ocean horizon open to the sunset sea in Coastal theme!
      let coastalMask = 1.0;
      if (!isAlpine) {
        const eastDot = Math.cos(a);
        const southDot = Math.sin(a);
        if (eastDot > 0.18 && southDot > -0.58) {
          coastalMask = 1.0 - THREE.MathUtils.smoothstep(eastDot, 0.18, 0.55);
        }
      }

      const rn = ridgeNoise(a, t);
      const maxAmp = isAlpine ? 118 : 66;
      const h = (rn * maxAmp * envelope) * coastalMask - 10 + (isAlpine ? 6 : 0);

      const x = track.center.x + Math.cos(a) * radius;
      const z = track.center.z + Math.sin(a) * radius;
      positions.push(x, h, z);

      const elevNorm = THREE.MathUtils.clamp((h + 8) / (isAlpine ? 92 : 52), 0, 1);
      if (isAlpine && elevNorm > 0.72) {
        tmp.copy(cCrest).lerp(cSnow, THREE.MathUtils.smoothstep(elevNorm, 0.72, 0.92));
      } else if (elevNorm > 0.45) {
        tmp.copy(cMid).lerp(cCrest, (elevNorm - 0.45) / 0.55);
      } else {
        tmp.copy(cBase).lerp(cMid, elevNorm / 0.45);
      }
      colors.push(tmp.r, tmp.g, tmp.b);
    }
  }

  const stride = radialSegs + 1;
  for (let ri = 0; ri < ringSegs; ri++) {
    for (let ai = 0; ai < radialSegs; ai++) {
      const a = ri * stride + ai;
      const b = a + 1;
      const c = a + stride + 1;
      const d = a + stride;
      indices.push(a, d, b, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.95,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  group.add(new THREE.Mesh(geo, mat));

  // Add subtle headland sea-stack cliff islands offshore for Coastal Sunset depth
  if (!isAlpine) {
    const stackMat = new THREE.MeshStandardMaterial({ color: 0x6f6158, roughness: 0.92, flatShading: true });
    for (let i = 0; i < 4; i++) {
      const sx = 410 + rand() * 140;
      const sz = -220 + i * 145 + (rand() - 0.5) * 40;
      const sh = 14 + rand() * 20;
      const sr = 18 + rand() * 16;
      const g = new THREE.DodecahedronGeometry(1, 1);
      g.scale(sr, sh * 0.65, sr * 0.8);
      const m = new THREE.Mesh(g, stackMat);
      m.position.set(sx, theme.waterLevel + sh * 0.25, sz);
      m.rotation.y = rand() * Math.PI;
      group.add(m);
    }
  }
}

/**
 * Semi-transparent FIA steel debris catch-fencing along the grandstand straight & fast outer curves.
 */
function buildCatchFencing(track, group) {
  const fenceTex = createCatchFenceTexture(128);
  fenceTex.repeat.set(6, 1);
  const fenceMat = new THREE.MeshBasicMaterial({
    map: fenceTex,
    transparent: true,
    alphaTest: 0.08,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const postMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.72, roughness: 0.4 });
  const start = track.startIndex;
  const segments = [];
  for (let off = -36; off <= 30; off += 4) {
    segments.push(track.wrapIndex(start + off));
  }
  const geo = new THREE.PlaneGeometry(track.stepDist * 4.2, 2.8);
  const postGeo = new THREE.BoxGeometry(0.12, 3.0, 0.12);

  for (const idx of segments) {
    const p = track.points[idx];
    const r = track.rights[idx];
    const t = track.tangents[idx];
    const yaw = Math.atan2(t.x, t.z);
    const side = track.id === 'coastal' ? -1 : 1; // Spectator grandstand side only (pit lane stays open & crisp!)
    const off = side * (track.barrierOffset + 0.08);
    const mesh = new THREE.Mesh(geo, fenceMat);
    mesh.position.set(p.x + r.x * off, p.y + 2.4, p.z + r.z * off);
    mesh.rotation.y = yaw + Math.PI / 2;
    group.add(mesh);

    const post = new THREE.Mesh(postGeo, postMat);
    post.position.set(p.x + r.x * off, p.y + 2.35, p.z + r.z * off);
    group.add(post);
  }
}

/**
 * Trackside marshal safety flag posts stationed along key corners with waving yellow/green flags.
 */
function buildMarshalPosts(track, group, csm, uTime) {
  const boothMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.65 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 });
  const vestMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.7 });
  [boothMat, roofMat].forEach((m) => csm?.setupMaterial(m));
  const flagYellow = createFlagTexture('#facc15', '#eab308', false);
  const flagGreen = createFlagTexture('#22c55e', '#16a34a', false);

  let last = -50;
  for (let i = 0; i < track.count; i++) {
    if (Math.abs(track.curvatures[i]) > 0.015 && i - last > 55) {
      last = i;
      const p = track.points[i];
      const r = track.rights[i];
      const t = track.tangents[i];
      const outside = track.curvatures[i] > 0 ? -1 : 1;
      const off = outside * (track.barrierOffset + 2.5);
      const grp = new THREE.Group();
      grp.position.set(p.x + r.x * off, p.y, p.z + r.z * off);
      grp.rotation.y = Math.atan2(t.x, t.z);

      const base = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.2, 2.2), boothMat);
      base.position.y = 1.1;
      base.castShadow = true;
      const roof = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.28, 2.6), roofMat);
      roof.position.y = 2.6;
      const marshal = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.85, 4, 8), vestMat);
      marshal.position.set(-outside * 1.4, 0.9, 0);
      const flag = buildFlag(i % 2 === 0 ? flagYellow : flagGreen, uTime, 0x94a3b8, 3.0);
      flag.position.set(-outside * 1.4, 0.6, 0.35);
      grp.add(base, roof, marshal, flag);
      group.add(grp);
    }
  }
}

/**
 * Multi-tier Grandstands with concrete pillars, glass VIP skyboxes, roof trusses & fluttering flags!
 */
function buildGrandstands(track, group, csm, exclusionZones, uTime) {
  const standMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.72 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4, metalness: 0.2 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0xff2e43, roughness: 0.42 });
  const vipGlassMat = new THREE.MeshStandardMaterial({
    color: 0xfef3c7,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.45,
    roughness: 0.14,
    metalness: 0.75,
  });
  [standMat, roofMat, accentMat].forEach((m) => csm?.setupMaterial(m));

  const placements = [
    { offsetIdx: -18, side: track.id === 'coastal' ? -1 : 1, len: 56 },
    { offsetIdx: 18, side: track.id === 'coastal' ? -1 : 1, len: 42 },
  ];

  const flagTexA = createFlagTexture('#ff2e43', '#fff');
  const flagTexB = createFlagTexture('#0ea5e9', '#fef08a');

  placements.forEach((pl, pi) => {
    const idx = track.wrapIndex(track.startIndex + pl.offsetIdx);
    const p = track.points[idx];
    const r = track.rights[idx];
    const t = track.tangents[idx];
    const yaw = Math.atan2(t.x, t.z);

    const stand = new THREE.Group();
    const dist = track.barrierOffset + 9.5;
    const sx = p.x + r.x * pl.side * dist;
    const sz = p.z + r.z * pl.side * dist;
    stand.position.set(sx, p.y - 0.5, sz);
    stand.rotation.y = yaw + (pl.side < 0 ? Math.PI : 0);
    exclusionZones.push({ x: sx, z: sz, radius: pl.len * 0.58 + 12 });

    // Full 3D stepped concrete bleachers, aisles, safety railings, molded stadium seats & animated 3D cheering crowd!
    buildDetailedGrandstandInterior(stand, {
      len: pl.len,
      csm,
      uTime,
      seed: (track.id === 'coastal' ? 1000 : 2000) + pi * 173,
    });

    // Upper illuminated VIP glass skybox suites
    const vip = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.1, pl.len - 4), vipGlassMat);
    vip.position.set(-2.9, 8.2, 0);
    stand.add(vip);

    // Steel structural pillars + roof trusses
    for (let z = -pl.len * 0.45; z <= pl.len * 0.46; z += pl.len * 0.225) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.55, 9.6, 0.55), standMat);
      col.position.set(-4.6, 4.8, z);
      const truss = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.42, 0.35), standMat);
      truss.position.set(0.3, 9.35, z);
      truss.rotation.z = 0.08;
      stand.add(col, truss);
    }

    const roof = new THREE.Mesh(new THREE.BoxGeometry(12.6, 0.48, pl.len + 2), roofMat);
    roof.position.set(0.3, 9.75, 0);
    roof.rotation.z = 0.08;
    roof.castShadow = true;
    stand.add(roof);

    const fascia = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.85, pl.len + 2), accentMat);
    fascia.position.set(6.35, 10.22, 0);
    stand.add(fascia);

    const back = new THREE.Mesh(new THREE.BoxGeometry(1.1, 9.0, pl.len), standMat);
    back.position.set(-4.7, 4.5, 0);
    stand.add(back);

    // Fluttering racing flags along grandstand roof
    for (let fi = -1; fi <= 1; fi++) {
      const fl = buildFlag(fi === 0 ? flagTexA : flagTexB, uTime, 0xe2e8f0, 3.6);
      fl.position.set(-1.5, 9.9, fi * (pl.len * 0.36));
      stand.add(fl);
    }

    group.add(stand);
  });
}

/**
 * Pit Lane Garages + 4-Story Race Control Timing Tower across from the main grandstands!
 */
function buildPitComplex(track, group, csm, exclusionZones, uTime) {
  const oppSide = track.id === 'coastal' ? 1 : -1;
  const idx = track.wrapIndex(track.startIndex + 4);
  const p = track.points[idx];
  const r = track.rights[idx];
  const t = track.tangents[idx];
  const yaw = Math.atan2(t.x, t.z);

  const complex = new THREE.Group();
  const dist = track.barrierOffset + 10.5;
  const cx = p.x + r.x * oppSide * dist;
  const cz = p.z + r.z * oppSide * dist;
  complex.position.set(cx, p.y - 0.5, cz);
  complex.rotation.y = yaw + (oppSide < 0 ? Math.PI : 0); // +X faces the road on both tracks!
  exclusionZones.push({ x: cx, z: cz, radius: 44 });

  const wallMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.58 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6 });
  const bayGlowMat = new THREE.MeshStandardMaterial({
    color: 0xfef3c7,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.72,
    roughness: 0.25,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0284c7,
    emissiveIntensity: 0.36,
    roughness: 0.1,
    metalness: 0.85,
  });
  const accentColors = [0xdc1e35, 0x06b6d4, 0xff7a00, 0xfacc15, 0x10b981];
  [wallMat, darkMat].forEach((m) => csm?.setupMaterial(m));

  // Main Pit Garage Block (5 team bays with glowing open interiors!)
  const garageLen = 52;
  const body = new THREE.Mesh(new THREE.BoxGeometry(10.5, 6.2, garageLen), wallMat);
  body.position.set(-1.0, 3.1, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  complex.add(body);

  const roofDeck = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.55, garageLen + 1.5), darkMat);
  roofDeck.position.set(-0.4, 6.45, 0);
  roofDeck.castShadow = true;
  complex.add(roofDeck);

  // 5 Team Garage Bays with detailed photorealistic workshop interiors (tool chests, LEDs, tire racks, monitors!)
  const teamNames = ['SOLARIS', 'VECTRA', 'APEX PRO', 'KINETIC', 'AEROLAB'];
  for (let b = 0; b < 5; b++) {
    const bz = -garageLen * 0.4 + b * (garageLen * 0.2);
    const hex = `#${new THREE.Color(accentColors[b]).getHexString()}`;
    const bayTex = createPitBayInteriorTexture(hex, teamNames[b]);
    const door = new THREE.Mesh(
      new THREE.PlaneGeometry(7.2, 4.0),
      new THREE.MeshStandardMaterial({ map: bayTex, roughness: 0.42, emissive: 0x332b20, emissiveMap: bayTex, emissiveIntensity: 0.55 })
    );
    door.position.set(4.32, 2.05, bz);
    door.rotation.y = Math.PI / 2;
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 0.95, 9.2),
      new THREE.MeshStandardMaterial({ color: accentColors[b], emissive: accentColors[b], emissiveIntensity: 0.16, roughness: 0.35 })
    );
    stripe.position.set(5.48, 6.28, bz);
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 6.2, 0.75), darkMat);
    pillar.position.set(4.65, 3.1, bz - 5.1);
    const banner = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.65, 6.8), darkMat);
    banner.position.set(4.44, 4.45, bz);
    complex.add(door, stripe, pillar, banner);
  }

  // Rooftop AC units & solar panels
  for (let u = -18; u <= 18; u += 12) {
    const ac = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.1, 3.4), darkMat);
    ac.position.set(-2.2, 7.2, u);
    complex.add(ac);
  }

  // 4-Story Race Control Timing Tower at the end of the pit block!
  const tower = new THREE.Group();
  tower.position.set(0.2, 0, 32);
  const core = new THREE.Mesh(new THREE.BoxGeometry(6.8, 17.5, 6.8), wallMat);
  core.position.y = 8.75;
  core.castShadow = true;
  tower.add(core);
  // Glowing glass observation floors
  for (let fl = 0; fl < 3; fl++) {
    const win = new THREE.Mesh(new THREE.BoxGeometry(7.25, 2.1, 7.25), glassMat);
    win.position.y = 7.6 + fl * 4.0;
    tower.add(win);
  }
  const deck = new THREE.Mesh(new THREE.BoxGeometry(9.0, 0.65, 9.0), darkMat);
  deck.position.y = 17.8;
  tower.add(deck);
  const flag = buildFlag(createFlagTexture('#facc15', '#0f172a', false), uTime, 0xe2e8f0, 4.2);
  flag.position.set(0, 18.1, 0);
  tower.add(flag);
  complex.add(tower);

  // Rooftop viewing terrace spectators + high-vis pit crew / track marshals!
  buildPitSpectatorsAndCrew(complex, garageLen, uTime, track.id === 'coastal' ? 501 : 602);

  group.add(complex);

  // On-Track Glowing Emerald PIT REPAIR SERVICE BAY (right alongside the pit garages!)
  // Driving anywhere through this lit green lane smoothly restores chassis 100%!
  const bayWidth = 4.8;
  const bayLatCenter = oppSide * (track.halfWidth - bayWidth * 0.5);
  const bayStartOff = -16;
  const bayEndOff = 22;
  const repCrossMat = new THREE.MeshStandardMaterial({
    color: 0x34d399,
    emissive: 0x10b981,
    emissiveIntensity: 2.2,
    roughness: 0.2,
  });
  const stripMat = new THREE.MeshBasicMaterial({
    color: 0x10b981,
    transparent: true,
    opacity: 0.36,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const repGroup = new THREE.Group();
  const numStrips = bayEndOff - bayStartOff;
  for (let off = bayStartOff; off < bayEndOff; off += 2) {
    const i0 = track.wrapIndex(track.startIndex + off);
    const p0 = track.points[i0];
    const r0 = track.rights[i0];
    const t0 = track.tangents[i0];
    const segYaw = Math.atan2(t0.x, t0.z);
    const tile = new THREE.Mesh(new THREE.PlaneGeometry(bayWidth, track.stepDist * 1.95), stripMat);
    tile.rotation.x = -Math.PI / 2;
    tile.rotation.z = segYaw;
    tile.position.set(p0.x + r0.x * bayLatCenter, p0.y + 0.06, p0.z + r0.z * bayLatCenter);
    repGroup.add(tile);
    if ((off - bayStartOff) % 10 === 4) {
      const cxB = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.72), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }));
      cxB.rotation.x = -Math.PI / 2;
      cxB.rotation.z = segYaw;
      cxB.position.set(p0.x + r0.x * bayLatCenter, p0.y + 0.08, p0.z + r0.z * bayLatCenter);
      const czB = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 2.6), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }));
      czB.rotation.x = -Math.PI / 2;
      czB.rotation.z = segYaw;
      czB.position.set(p0.x + r0.x * bayLatCenter, p0.y + 0.08, p0.z + r0.z * bayLatCenter);
      repGroup.add(cxB, czB);
    }
  }
  // Floating rotating emerald '+' beacon beside the middle of the pit service lane
  const midIdx = track.wrapIndex(track.startIndex + Math.round((bayStartOff + bayEndOff) * 0.5));
  const mp = track.points[midIdx];
  const mr = track.rights[midIdx];
  const beacon = new THREE.Group();
  beacon.position.set(mp.x + mr.x * oppSide * (track.barrierOffset - 0.6), mp.y + 4.5, mp.z + mr.z * oppSide * (track.barrierOffset - 0.6));
  beacon.add(new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.65, 0.45), repCrossMat));
  beacon.add(new THREE.Mesh(new THREE.BoxGeometry(0.65, 2.2, 0.45), repCrossMat));
  repGroup.add(beacon);
  group.add(repGroup);

  return {
    side: oppSide,
    latMin: bayLatCenter - bayWidth * 0.65,
    latMax: bayLatCenter + bayWidth * 0.65,
    startIdx: track.wrapIndex(track.startIndex + bayStartOff),
    endIdx: track.wrapIndex(track.startIndex + bayEndOff),
    center: new THREE.Vector3(mp.x + mr.x * bayLatCenter, mp.y, mp.z + mr.z * bayLatCenter),
    beacon,
    length: numStrips,
  };
}

function buildBillboardsAndChevrons(track, group, rand, csm) {
  const sponsors = [
    createSponsorTexture('SOLARIS', '#0f172a', '#ff2e43'),
    createSponsorTexture('VECTRA', '#1e293b', '#00d4ff'),
    createSponsorTexture('APEX PRO', '#18181b', '#fbbf24'),
    createSponsorTexture('KINETIC', '#064e3b', '#34d399'),
    createSponsorTexture('AEROLAB', '#1e1b4b', '#f97316'),
  ];
  const boardGeo = new THREE.BoxGeometry(0.32, 2.5, 10.5);
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 });
  csm?.setupMaterial(frameMat);

  for (let i = 0; i < track.count; i += 24) {
    const distFromStart = Math.min(Math.abs(i - track.startIndex), track.count - Math.abs(i - track.startIndex));
    if (distFromStart < 22) continue;

    const p = track.points[i];
    const r = track.rights[i];
    const t = track.tangents[i];
    const yaw = Math.atan2(t.x, t.z);
    const side = (i / 24) % 2 === 0 ? 1 : -1;
    const off = side * (track.barrierOffset + 1.85);

    const tex = sponsors[Math.floor(rand() * sponsors.length)];
    const faceMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 });
    csm?.setupMaterial(faceMat);
    const board = new THREE.Mesh(boardGeo, [faceMat, faceMat, frameMat, frameMat, frameMat, frameMat]);
    board.position.set(p.x + r.x * off, p.y + 1.85, p.z + r.z * off);
    board.rotation.y = yaw;
    board.castShadow = true;
    group.add(board);
  }

  const chevLeft = createChevronTexture(-1);
  const chevRight = createChevronTexture(1);
  const chevGeo = new THREE.PlaneGeometry(2.1, 1.8);
  for (let i = 0; i < track.count; i += 5) {
    const curv = track.curvatures[i];
    if (Math.abs(curv) < 0.0125) continue;
    const p = track.points[i];
    const r = track.rights[i];
    const t = track.tangents[i];
    const outside = curv > 0 ? -1 : 1;
    const off = outside * (track.barrierOffset + 0.35);
    const sign = new THREE.Mesh(
      chevGeo,
      new THREE.MeshBasicMaterial({ map: curv > 0 ? chevRight : chevLeft, side: THREE.DoubleSide })
    );
    sign.position.set(p.x + r.x * off, p.y + 2.15, p.z + r.z * off);
    sign.rotation.y = Math.atan2(-t.x, -t.z) + outside * 0.25;
    group.add(sign);
  }
}

/**
 * Places 150M / 100M / 50M FIA braking marker boards right before sharp corner entries!
 */
function buildBrakeMarkers(track, group) {
  const texMap = {
    150: createDistanceBoardTexture(150),
    100: createDistanceBoardTexture(100),
    50: createDistanceBoardTexture(50),
  };
  const postMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.5, roughness: 0.5 });
  const boardGeo = new THREE.PlaneGeometry(1.15, 1.72);
  let lastZone = -999;

  for (let i = 0; i < track.count; i++) {
    const curv = Math.abs(track.curvatures[i]);
    const prevCurv = Math.abs(track.curvatures[track.wrapIndex(i - 4)]);
    if (curv > 0.014 && prevCurv <= 0.014 && i - lastZone > 42) {
      lastZone = i;
      const outside = track.curvatures[i] > 0 ? -1 : 1;
      for (const distM of [150, 100, 50]) {
        const backSteps = Math.round(distM / (track.stepDist * 3.0));
        const bIdx = track.wrapIndex(i - backSteps);
        const p = track.points[bIdx];
        const r = track.rights[bIdx];
        const t = track.tangents[bIdx];
        const off = outside * (track.barrierOffset + 1.1);
        const grp = new THREE.Group();
        grp.position.set(p.x + r.x * off, p.y, p.z + r.z * off);
        grp.rotation.y = Math.atan2(-t.x, -t.z);
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.6, 0.12), postMat);
        leg.position.y = 0.8;
        const board = new THREE.Mesh(
          boardGeo,
          new THREE.MeshStandardMaterial({ map: texMap[distM], side: THREE.DoubleSide, roughness: 0.45 })
        );
        board.position.y = 2.15;
        grp.add(leg, board);
        group.add(grp);
      }
    }
  }
}

/**
 * Stacked red/white/black racing tire barriers wrapping outer hairpin run-off zones!
 */
function buildTireWalls(track, group, csm) {
  const tireGeo = new THREE.TorusGeometry(0.46, 0.21, 7, 14);
  tireGeo.rotateX(Math.PI / 2);
  const redMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.85 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.85 });
  const blackMat = new THREE.MeshStandardMaterial({ color: 0x181a20, roughness: 0.92 });
  [redMat, whiteMat, blackMat].forEach((m) => csm?.setupMaterial(m));

  const locs = [];
  for (let i = 0; i < track.count; i += 2) {
    if (Math.abs(track.curvatures[i]) > 0.0155) locs.push(i);
  }
  const perStack = 3;
  const max = Math.max(1, locs.length * perStack);
  const mRed = new THREE.InstancedMesh(tireGeo, redMat, max);
  const mWhite = new THREE.InstancedMesh(tireGeo, whiteMat, max);
  const mBlack = new THREE.InstancedMesh(tireGeo, blackMat, max);
  let rN = 0, wN = 0, bN = 0;
  const dummy = new THREE.Object3D();

  locs.forEach((idx, si) => {
    const p = track.points[idx];
    const r = track.rights[idx];
    const outside = track.curvatures[idx] > 0 ? -1 : 1;
    const off = outside * (track.barrierOffset - 0.68);
    const baseX = p.x + r.x * off;
    const baseZ = p.z + r.z * off;
    for (let h = 0; h < perStack; h++) {
      dummy.position.set(baseX, p.y + 0.22 + h * 0.42, baseZ);
      dummy.rotation.set(0, si * 0.3, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      if (si % 2 === 0 && h !== 1) mRed.setMatrixAt(rN++, dummy.matrix);
      else if (si % 2 === 1 && h !== 1) mWhite.setMatrixAt(wN++, dummy.matrix);
      else mBlack.setMatrixAt(bN++, dummy.matrix);
    }
  });
  mRed.count = rN; mWhite.count = wN; mBlack.count = bN;
  mRed.instanceMatrix.needsUpdate = true;
  mWhite.instanceMatrix.needsUpdate = true;
  mBlack.instanceMatrix.needsUpdate = true;
  group.add(mRed, mWhite, mBlack);
}

function buildCoastalLandmarks(track, group, theme, csm) {
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x8b6b4a, roughness: 0.9 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.55 });
  const redMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.5 });
  [woodMat, whiteMat, redMat].forEach((m) => csm?.setupMaterial(m));

  // Wooden coastal pier jutting into the ocean east of the track
  const pier = new THREE.Group();
  pier.position.set(305, theme.waterLevel + 1.8, 30);
  const deck = new THREE.Mesh(new THREE.BoxGeometry(62, 0.7, 9.5), woodMat);
  deck.position.x = 31;
  deck.castShadow = true;
  pier.add(deck);
  for (let x = 4; x <= 60; x += 11) {
    for (const z of [-3.8, 3.8]) {
      const piling = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.52, 6.2, 8), woodMat);
      piling.position.set(x, -2.5, z);
      pier.add(piling);
    }
  }
  group.add(pier);

  // Classic Red/White Striped Headland Lighthouse + Rotating Golden Beacon!
  const lh = new THREE.Group();
  lh.position.set(296, theme.waterLevel + 3.2, -165);
  const rockBase = new THREE.Mesh(
    new THREE.ConeGeometry(16, 12, 8),
    new THREE.MeshStandardMaterial({ color: 0x6e5d4c, roughness: 0.95, flatShading: true })
  );
  rockBase.position.y = 2;
  lh.add(rockBase);
  for (let s = 0; s < 5; s++) {
    const seg = new THREE.Mesh(
      new THREE.CylinderGeometry(3.2 - s * 0.25, 3.5 - s * 0.25, 4.4, 14),
      s % 2 === 0 ? whiteMat : redMat
    );
    seg.position.y = 8.0 + s * 4.2;
    seg.castShadow = true;
    lh.add(seg);
  }
  const lantern = new THREE.Mesh(
    new THREE.CylinderGeometry(2.3, 2.3, 3.2, 12),
    new THREE.MeshStandardMaterial({ color: 0xfff5d6, emissive: 0xffd166, emissiveIntensity: 3.0 })
  );
  lantern.position.y = 28.8;
  const roof = new THREE.Mesh(new THREE.ConeGeometry(3.2, 3.6, 12), redMat);
  roof.position.y = 32.0;
  lh.add(lantern, roof);

  const beaconPivot = new THREE.Group();
  beaconPivot.position.y = 28.8;
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xfff1a8,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const beamGeo = new THREE.ConeGeometry(7.5, 68, 12, 1, true);
  beamGeo.rotateZ(Math.PI / 2);
  beamGeo.translate(34, 0, 0);
  beaconPivot.add(new THREE.Mesh(beamGeo, beamMat));
  lh.add(beaconPivot);
  group.add(lh);

  // Two sleek white sailboats bobbing gently on the rippling bay
  const boats = [];
  for (let i = 0; i < 2; i++) {
    const boat = new THREE.Group();
    const hull = new THREE.Mesh(new THREE.BoxGeometry(10, 2.0, 3.8), whiteMat);
    hull.position.y = 0.8;
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 12.5, 6), whiteMat);
    mast.position.set(0.4, 7.2, 0);
    const sail = new THREE.Mesh(
      new THREE.ConeGeometry(3.6, 10.5, 3),
      new THREE.MeshStandardMaterial({ color: 0xfff7ed, roughness: 0.65, side: THREE.DoubleSide })
    );
    sail.scale.set(0.12, 1, 1);
    sail.position.set(-1.1, 7.0, 0);
    boat.add(hull, mast, sail);
    boat.position.set(355 + i * 52, theme.waterLevel + 0.1, -60 + i * 165);
    boat.rotation.y = i === 0 ? 0.4 : -0.65;
    group.add(boat);
    boats.push({ mesh: boat, baseY: theme.waterLevel + 0.1, phase: i * 2.1 });
  }

  return (timeSec) => {
    beaconPivot.rotation.y = timeSec * 0.85;
    for (const b of boats) {
      b.mesh.position.y = b.baseY + Math.sin(timeSec * 1.1 + b.phase) * 0.35;
      b.mesh.rotation.z = Math.sin(timeSec * 0.8 + b.phase) * 0.05;
    }
  };
}

function buildAlpineLandmarks(track, group, rand, csm, sampleTerrain, exclusionZones) {
  const timberMat = new THREE.MeshStandardMaterial({ color: 0x6b4732, roughness: 0.9 });
  const roofSnowMat = new THREE.MeshStandardMaterial({ color: 0xdce6f5, roughness: 0.8 });
  const winGlowMat = new THREE.MeshStandardMaterial({
    color: 0xffd27d,
    emissive: 0xf59e0b,
    emissiveIntensity: 1.6,
  });
  [timberMat, roofSnowMat].forEach((m) => csm?.setupMaterial(m));

  // Cozy timber alpine chalets with warm glowing windows nestled on meadow slopes!
  let placed = 0;
  for (let attempt = 0; attempt < 180 && placed < 7; attempt++) {
    const idx = Math.floor(rand() * track.count);
    const p = track.points[idx];
    const r = track.rights[idx];
    const side = rand() > 0.5 ? 1 : -1;
    const dist = 36 + rand() * 52;
    const cx = p.x + r.x * side * dist;
    const cz = p.z + r.z * side * dist;
    const { h, dist: roadDist } = sampleTerrain(cx, cz);
    if (roadDist < 28) continue;

    let bad = false;
    for (const z of exclusionZones) if (Math.hypot(cx - z.x, cz - z.z) < z.radius + 10) bad = true;
    if (bad) continue;

    const chalet = new THREE.Group();
    const w = 7 + rand() * 3.5;
    const d = 9 + rand() * 4;
    const base = new THREE.Mesh(new THREE.BoxGeometry(w, 4.6, d), timberMat);
    base.position.y = 2.3;
    base.castShadow = true;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.78, 3.8, 4), roofSnowMat);
    roof.position.y = 6.3;
    roof.rotation.y = Math.PI / 4;
    roof.castShadow = true;
    const win = new THREE.Mesh(new THREE.BoxGeometry(w + 0.14, 1.3, 2.2), winGlowMat);
    win.position.set(0, 2.7, 0);
    chalet.add(base, roof, win);
    chalet.position.set(cx, h - 0.5, cz);
    chalet.rotation.y = rand() * Math.PI * 2;
    group.add(chalet);
    exclusionZones.push({ x: cx, z: cz, radius: 10 });
    placed++;
  }
  return null;
}

function buildLightPoles(track, group, csm) {
  const isNeon = track.id === 'neon';
  const poleGeo = new THREE.CylinderGeometry(0.11, 0.16, 7.6, 6);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.6 });
  csm?.setupMaterial(poleMat);
  const lampGeo = new THREE.BoxGeometry(isNeon ? 2.1 : 1.5, 0.22, 0.45);
  const lampMat = new THREE.MeshStandardMaterial({
    color: isNeon ? 0xe0f2fe : 0xfff5d6,
    emissive: isNeon ? 0x22d3ee : 0xffd27d,
    emissiveIntensity: isNeon ? 4.2 : track.id === 'alpine' ? 2.5 : 1.15,
  });

  const step = 18;
  const count = Math.floor(track.count / step);
  const poles = new THREE.InstancedMesh(poleGeo, poleMat, count);
  const lamps = new THREE.InstancedMesh(lampGeo, lampMat, count);
  const dummy = new THREE.Object3D();

  let n = 0;
  for (let i = 0; i < track.count; i += step) {
    if (n >= count) break;
    const p = track.points[i];
    const r = track.rights[i];
    const t = track.tangents[i];
    const yaw = Math.atan2(t.x, t.z);
    const side = n % 2 === 0 ? 1 : -1;
    const off = side * (track.barrierOffset + 1.0);

    dummy.position.set(p.x + r.x * off, p.y + 3.8, p.z + r.z * off);
    dummy.rotation.set(0, yaw, 0);
    dummy.updateMatrix();
    poles.setMatrixAt(n, dummy.matrix);

    dummy.position.set(p.x + r.x * (off - side * 0.65), p.y + 7.6, p.z + r.z * (off - side * 0.65));
    dummy.rotation.set(0, yaw + Math.PI / 2, 0);
    dummy.updateMatrix();
    lamps.setMatrixAt(n, dummy.matrix);
    n++;
  }
  poles.count = n;
  lamps.count = n;
  poles.instanceMatrix.needsUpdate = true;
  lamps.instanceMatrix.needsUpdate = true;
  group.add(poles, lamps);
}

function buildRockOutcrops(track, group, theme, rand, exclusionZones, csm, sampleTerrain) {
  const rockPBR = createRockPBR(theme.id === 'alpine', 256);
  const rockMat = new THREE.MeshStandardMaterial({
    map: rockPBR.map,
    normalMap: rockPBR.normalMap,
    normalScale: new THREE.Vector2(1.35, 1.35),
    roughnessMap: rockPBR.roughnessMap,
    aoMap: rockPBR.aoMap,
    aoMapIntensity: 0.85,
    roughness: 0.9,
    metalness: 0.04,
  });
  csm?.setupMaterial(rockMat);
  applyParallaxOcclusionShader(rockMat, rockPBR.heightMap, 0.042, 6, 12);

  const baseGeo = new THREE.DodecahedronGeometry(1.0, 2);
  const pAttr = baseGeo.attributes.position;
  for (let v = 0; v < pAttr.count; v++) {
    const vx = pAttr.getX(v), vy = pAttr.getY(v), vz = pAttr.getZ(v);
    const disp = 0.86 + Math.sin(vx * 3.1 + vz * 2.4) * 0.14 + Math.cos(vy * 3.7) * 0.08;
    pAttr.setXYZ(v, vx * disp, vy * disp * 0.72, vz * disp);
  }
  baseGeo.computeVertexNormals();

  const maxRocks = 42;
  const rockMesh = new THREE.InstancedMesh(baseGeo, rockMat, maxRocks);
  const dummy = new THREE.Object3D();
  let count = 0;

  for (let attempt = 0; attempt < 320 && count < maxRocks; attempt++) {
    const idx = Math.floor(rand() * track.count);
    const p = track.points[idx];
    const r = track.rights[idx];
    const side = rand() > 0.5 ? 1 : -1;
    const dist = track.barrierOffset + 6.5 + rand() * 20;
    const rx = p.x + r.x * side * dist;
    const rz = p.z + r.z * side * dist;
    const { h, dist: roadDist } = sampleTerrain(rx, rz);
    if (roadDist < track.barrierOffset + 4.5) continue;

    const st = track.points[track.startIndex];
    if (Math.hypot(rx - st.x, rz - st.z) < 30) continue;

    let skip = false;
    for (const z of exclusionZones) if (Math.hypot(rx - z.x, rz - z.z) < z.radius + 3) { skip = true; break; }
    if (skip) continue;

    const sx = 2.6 + rand() * 4.5;
    const sy = 1.9 + rand() * 3.2;
    const sz = 2.4 + rand() * 4.2;
    dummy.position.set(rx, h + sy * 0.25, rz);
    dummy.rotation.set(rand() * 0.2, rand() * Math.PI * 2, rand() * 0.2);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    rockMesh.setMatrixAt(count++, dummy.matrix);
  }
  rockMesh.count = count;
  rockMesh.instanceMatrix.needsUpdate = true;
  rockMesh.castShadow = true;
  rockMesh.receiveShadow = true;
  group.add(rockMesh);
}

/**
 * Grounded 3D Sculpted Trees with furrowed/ringed bark PBR + SSS leaf translucency & wind sway!
 * Every tree queries sampleTerrain(tx, tz) directly so zero crowns ever float or sink into hills!
 */
function buildTrees(track, group, theme, rand, exclusionZones, csm, sunDir, uTime, sampleTerrain) {
  const isDesert = theme.id === 'desert';
  const isNeon = theme.id === 'neon';
  const isSakura = theme.id === 'sakura';
  const isAlpine = theme.id === 'alpine';
  const maxTrees = isNeon ? 48 : 185;
  const barkPBR = createBarkPBR(isAlpine || isSakura, 128);
  const trunkMat = new THREE.MeshStandardMaterial({
    color: isDesert ? 0x3e6b3f : 0xffffff,
    map: isDesert ? null : barkPBR.map,
    normalMap: isDesert ? null : barkPBR.normalMap,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughness: isDesert ? 0.85 : 0.94,
  });
  csm?.setupMaterial(trunkMat);

  const leafTex = createLeafClusterTexture(isAlpine);
  const leafMat = new THREE.MeshStandardMaterial({
    map: leafTex,
    alphaTest: 0.34,
    side: THREE.DoubleSide,
    roughness: 0.65,
    metalness: 0.0,
  });
  csm?.setupMaterial(leafMat);
  applyLeafTranslucencyShader(leafMat, sunDir, isSakura ? 0xffb7d5 : isAlpine ? 0x6ee7b7 : 0xfde047, uTime);

  const trunkGeo = isDesert
    ? new THREE.CylinderGeometry(0.45, 0.52, 6.2, 8)
    : isAlpine
      ? new THREE.CylinderGeometry(0.18, 0.42, 6.2, 7)
      : isSakura
        ? new THREE.CylinderGeometry(0.22, 0.44, 5.2, 7)
        : new THREE.CylinderGeometry(0.15, 0.34, 7.6, 7);

  // Curved palm fronds OR pine cones OR blossom sakura clouds OR cactus arms!
  const boughGeo = isDesert
    ? new THREE.CylinderGeometry(0.32, 0.34, 2.4, 7)
    : isSakura
      ? new THREE.DodecahedronGeometry(2.8, 1)
      : isAlpine
        ? new THREE.ConeGeometry(3.1, 4.4, 7)
        : new THREE.PlaneGeometry(5.6, 2.2, 4, 1);
  if (!isAlpine && !isDesert && !isSakura) {
    const bp = boughGeo.attributes.position;
    for (let i = 0; i < bp.count; i++) {
      const bx = bp.getX(i);
      bp.setY(i, bp.getY(i) - (bx * bx) * 0.14);
    }
    boughGeo.translate(2.4, 0, 0);
    boughGeo.computeVertexNormals();
  }

  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, maxTrees);
  const tier1 = new THREE.InstancedMesh(boughGeo, leafMat, maxTrees * 2);
  const tier2 = new THREE.InstancedMesh(boughGeo, leafMat, maxTrees * 2);
  const tier3 = new THREE.InstancedMesh(boughGeo, leafMat, maxTrees * 2);

  if (isAlpine || isSakura || isDesert) {
    const tintMat = new THREE.MeshStandardMaterial({
      color: isDesert ? 0x3b6e3e : isSakura ? 0xffffff : 0x265947,
      roughness: 0.8,
    });
    csm?.setupMaterial(tintMat);
    if (!isDesert) {
      applyLeafTranslucencyShader(tintMat, sunDir, isSakura ? 0xffb7d5 : 0x6ee7b7, uTime);
    }
    tier1.material = tintMat;
    tier2.material = tintMat;
    tier3.material = tintMat;
  }

  const dummy = new THREE.Object3D();
  let placed = 0;
  let frondIdx1 = 0, frondIdx2 = 0, frondIdx3 = 0;

  for (let attempt = 0; attempt < 1100 && placed < maxTrees; attempt++) {
    const i = Math.floor(rand() * track.count);
    const p = track.points[i];
    const r = track.rights[i];
    const side = rand() > 0.5 ? 1 : -1;
    const dist = track.barrierOffset + 7.2 + rand() * 68;
    const tx = p.x + r.x * side * dist + (rand() - 0.5) * 14;
    const tz = p.z + r.z * side * dist + (rand() - 0.5) * 14;

    const { h, dist: roadDist } = sampleTerrain(tx, tz);
    if (roadDist < track.barrierOffset + 6.5) continue;
    if (theme.id === 'coastal' && h < theme.waterLevel + 1.0) continue;

    const st = track.points[track.startIndex];
    if (Math.hypot(tx - st.x, tz - st.z) < 30) continue;

    let skip = false;
    for (const z of exclusionZones) if (Math.hypot(tx - z.x, tz - z.z) < z.radius) { skip = true; break; }
    if (skip) continue;

    const scale = 0.82 + rand() * 0.72;
    const rotY = rand() * Math.PI * 2;
    const trunkH = (isAlpine ? 6.2 : 7.6) * scale;

    dummy.position.set(tx, h + trunkH * 0.45, tz);
    dummy.rotation.set(isAlpine ? 0 : (rand() - 0.5) * 0.14, rotY, isAlpine ? 0 : (rand() - 0.5) * 0.14);
    dummy.scale.set(scale, scale, scale);
    dummy.updateMatrix();
    trunks.setMatrixAt(placed, dummy.matrix);

    if (isDesert) {
      // Saguaro dual side arms
      dummy.position.set(tx + Math.cos(rotY) * 0.82 * scale, h + trunkH * 0.56, tz + Math.sin(rotY) * 0.82 * scale);
      dummy.rotation.set(0, rotY, -0.2);
      dummy.scale.set(scale, scale, scale);
      dummy.updateMatrix();
      tier1.setMatrixAt(frondIdx1++, dummy.matrix);

      dummy.position.set(tx - Math.cos(rotY) * 0.82 * scale, h + trunkH * 0.44, tz - Math.sin(rotY) * 0.82 * scale);
      dummy.rotation.set(0, rotY, 0.22);
      dummy.scale.set(scale * 0.9, scale * 0.82, scale * 0.9);
      dummy.updateMatrix();
      tier2.setMatrixAt(frondIdx2++, dummy.matrix);
    } else if (isSakura) {
      // Lush billowing pink cherry-blossom canopy clusters
      dummy.position.set(tx, h + trunkH * 0.86, tz);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(scale * 1.25, scale * 0.82, scale * 1.2);
      dummy.updateMatrix();
      tier1.setMatrixAt(frondIdx1++, dummy.matrix);

      dummy.position.set(tx + Math.cos(rotY) * 1.5 * scale, h + trunkH * 0.72, tz + Math.sin(rotY) * 1.5 * scale);
      dummy.scale.set(scale * 0.95, scale * 0.72, scale * 0.95);
      dummy.updateMatrix();
      tier2.setMatrixAt(frondIdx2++, dummy.matrix);

      dummy.position.set(tx - Math.cos(rotY) * 1.4 * scale, h + trunkH * 0.78, tz - Math.sin(rotY) * 1.4 * scale);
      dummy.scale.set(scale * 0.88, scale * 0.68, scale * 0.88);
      dummy.updateMatrix();
      tier3.setMatrixAt(frondIdx3++, dummy.matrix);
    } else if (isAlpine) {
      dummy.position.set(tx, h + trunkH * 0.62, tz);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(scale * 1.15, scale * 1.1, scale * 1.15);
      dummy.updateMatrix();
      tier1.setMatrixAt(frondIdx1++, dummy.matrix);

      dummy.position.set(tx, h + trunkH * 0.92, tz);
      dummy.scale.set(scale * 0.88, scale * 1.0, scale * 0.88);
      dummy.updateMatrix();
      tier2.setMatrixAt(frondIdx2++, dummy.matrix);

      dummy.position.set(tx, h + trunkH * 1.22, tz);
      dummy.scale.set(scale * 0.56, scale * 0.9, scale * 0.56);
      dummy.updateMatrix();
      tier3.setMatrixAt(frondIdx3++, dummy.matrix);
    } else {
      // 6 arched drooping palm fronds radiating cleanly from crown!
      const crownY = h + trunkH * 0.9;
      for (let f = 0; f < 6; f++) {
        dummy.position.set(tx, crownY, tz);
        dummy.rotation.set(0.18, rotY + (f / 6) * Math.PI * 2, 0.25);
        dummy.scale.set(scale * 0.72, scale * 0.72, scale * 0.72);
        dummy.updateMatrix();
        if (f < 2) tier1.setMatrixAt(frondIdx1++, dummy.matrix);
        else if (f < 4) tier2.setMatrixAt(frondIdx2++, dummy.matrix);
        else tier3.setMatrixAt(frondIdx3++, dummy.matrix);
      }
    }
    placed++;
  }

  // Per-tree natural foliage color tinting + slender Mediterranean cypress mix on Coastal Sunset!
  const treePalette = isDesert
    ? [0x3d6e3f, 0x4b7c43, 0x2f5a33]
    : isSakura
      ? [0xffb7d5, 0xff9ec4, 0xffcde0, 0xf9a8d4]
      : isAlpine
        ? [0x1e4a3d, 0x285c48, 0x336e54, 0x1b3d34]
        : [0x2d6b38, 0x3c7d3c, 0x4b8e43, 0x265934];
  const cTmp = new THREE.Color();
  for (let ti = 0; ti < frondIdx1; ti++) {
    cTmp.setHex(treePalette[Math.floor(rand() * treePalette.length)]);
    tier1.setColorAt(ti, cTmp);
  }
  for (let ti = 0; ti < frondIdx2; ti++) {
    cTmp.setHex(treePalette[Math.floor(rand() * treePalette.length)]);
    tier2.setColorAt(ti, cTmp);
  }
  for (let ti = 0; ti < frondIdx3; ti++) {
    cTmp.setHex(treePalette[Math.floor(rand() * treePalette.length)]);
    tier3.setColorAt(ti, cTmp);
  }
  if (tier1.instanceColor) tier1.instanceColor.needsUpdate = true;
  if (tier2.instanceColor) tier2.instanceColor.needsUpdate = true;
  if (tier3.instanceColor) tier3.instanceColor.needsUpdate = true;

  if (!isAlpine) {
    // Tall slender Mediterranean cypress trees dotting hills & headland!
    const cyGeo = new THREE.ConeGeometry(1.1, 10.5, 7);
    const cyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88 });
    csm?.setupMaterial(cyMat);
    applyLeafTranslucencyShader(cyMat, sunDir, 0xbef264, uTime);
    const cypresses = new THREE.InstancedMesh(cyGeo, cyMat, 72);
    let cyCount = 0;
    for (let attempt = 0; attempt < 340 && cyCount < 72; attempt++) {
      const idx = Math.floor(rand() * track.count);
      const p = track.points[idx];
      const r = track.rights[idx];
      const side = rand() > 0.5 ? 1 : -1;
      const dist = track.barrierOffset + 10 + rand() * 88;
      const cx = p.x + r.x * side * dist;
      const cz = p.z + r.z * side * dist;
      const { h, dist: roadDist } = sampleTerrain(cx, cz);
      if (roadDist < track.barrierOffset + 8 || h < theme.waterLevel + 1.2) continue;
      let skip = false;
      for (const z of exclusionZones) if (Math.hypot(cx - z.x, cz - z.z) < z.radius) { skip = true; break; }
      if (skip) continue;
      const sc = 0.78 + rand() * 0.65;
      dummy.position.set(cx, h + 4.8 * sc, cz);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      cypresses.setMatrixAt(cyCount, dummy.matrix);
      cTmp.setHex(cyCount % 2 === 0 ? 0x2a5233 : 0x35643c);
      cypresses.setColorAt(cyCount, cTmp);
      cyCount++;
    }
    cypresses.count = cyCount;
    cypresses.instanceMatrix.needsUpdate = true;
    if (cypresses.instanceColor) cypresses.instanceColor.needsUpdate = true;
    cypresses.castShadow = true;
    group.add(cypresses);
  }

  trunks.count = placed;
  tier1.count = frondIdx1;
  tier2.count = frondIdx2;
  tier3.count = frondIdx3;
  trunks.instanceMatrix.needsUpdate = true;
  tier1.instanceMatrix.needsUpdate = true;
  tier2.instanceMatrix.needsUpdate = true;
  tier3.instanceMatrix.needsUpdate = true;
  trunks.castShadow = true;
  tier1.castShadow = true;
  tier2.castShadow = true;
  group.add(trunks, tier1, tier2, tier3);
}

/**
 * Low-lying leafy coastal/alpine shrubs grounded directly on terrain using leaf SSS!
 */
function buildShrubs(track, group, theme, rand, exclusionZones, sunDir, uTime, sampleTerrain) {
  const isAlpine = theme.id === 'alpine';
  const mat = new THREE.MeshStandardMaterial({
    color: isAlpine ? 0x2f6350 : 0x3b7a40,
    roughness: 0.85,
  });
  applyLeafTranslucencyShader(mat, sunDir, isAlpine ? 0x6ee7b7 : 0xfde047, uTime);

  const geo = new THREE.DodecahedronGeometry(1.1, 1);
  const max = 140;
  const inst = new THREE.InstancedMesh(geo, mat, max);
  const dummy = new THREE.Object3D();
  let placed = 0;

  for (let a = 0; a < 500 && placed < max; a++) {
    const idx = Math.floor(rand() * track.count);
    const p = track.points[idx];
    const r = track.rights[idx];
    const side = rand() > 0.5 ? 1 : -1;
    const dist = track.barrierOffset + 4.0 + rand() * 28;
    const sx = p.x + r.x * side * dist;
    const sz = p.z + r.z * side * dist;
    const { h, dist: roadDist } = sampleTerrain(sx, sz);
    if (roadDist < track.barrierOffset + 3.2) continue;
    if (theme.hasWater && h < theme.waterLevel + 0.8) continue;
    let skip = false;
    for (const z of exclusionZones) if (Math.hypot(sx - z.x, sz - z.z) < z.radius) { skip = true; break; }
    if (skip) continue;

    const sc = 0.65 + rand() * 0.9;
    dummy.position.set(sx, h + sc * 0.45, sz);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.set(sc * 1.25, sc * 0.72, sc * 1.15);
    dummy.updateMatrix();
    inst.setMatrixAt(placed++, dummy.matrix);
  }
  inst.count = placed;
  inst.instanceMatrix.needsUpdate = true;
  group.add(inst);
}

function buildBalloons(track, group, rand) {
  const palette = [0xff4d6d, 0xffbe0b, 0x38bdf8, 0xfb923c, 0x34d399];
  const balloons = [];
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2 + 0.35;
    const dist = 140 + rand() * 160;
    const bx = track.center.x + Math.cos(angle) * dist;
    const bz = track.center.z + Math.sin(angle) * dist;
    const by = 68 + rand() * 36;

    const grp = new THREE.Group();
    const envelope = new THREE.Mesh(
      new THREE.SphereGeometry(7.5, 12, 10),
      new THREE.MeshStandardMaterial({ color: palette[i % palette.length], roughness: 0.6, flatShading: true })
    );
    envelope.scale.set(1, 1.24, 1);
    const stripe = new THREE.Mesh(
      new THREE.TorusGeometry(7.2, 0.75, 6, 14),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55 })
    );
    stripe.rotation.x = Math.PI / 2;
    stripe.position.y = 0.8;
    const basket = new THREE.Mesh(
      new THREE.BoxGeometry(2.2, 2.0, 2.2),
      new THREE.MeshStandardMaterial({ color: 0x7c4a2b, roughness: 0.9 })
    );
    basket.position.y = -11.5;

    grp.add(envelope, stripe, basket);
    grp.position.set(bx, by, bz);
    group.add(grp);
    balloons.push({ mesh: grp, baseX: bx, baseY: by, phase: rand() * Math.PI * 2 });
  }
  return balloons;
}

/**
 * NEON HARBOR NIGHT: illuminated skyscraper skyline, dockside container cranes & neon light beacons!
 */
function buildNeonHarborLandmarks(track, group, theme, rand) {
  // Glowing lit skyscraper window grid CanvasTexture
  const winC = document.createElement('canvas');
  winC.width = 64;
  winC.height = 128;
  const wctx = winC.getContext('2d');
  wctx.fillStyle = '#0c1324';
  wctx.fillRect(0, 0, 64, 128);
  for (let y = 6; y < 124; y += 8) {
    for (let x = 5; x < 59; x += 9) {
      if (Math.sin(x * 1.7 + y * 3.1) > -0.15) {
        wctx.fillStyle = (x + y) % 18 === 0 ? '#67e8f9' : (y % 24 === 0 ? '#f472b6' : '#fde68a');
        wctx.fillRect(x, y, 5, 4);
      }
    }
  }
  const winTex = new THREE.CanvasTexture(winC);
  winTex.wrapS = THREE.RepeatWrapping;
  winTex.wrapT = THREE.RepeatWrapping;
  winTex.colorSpace = THREE.SRGBColorSpace;
  const towerMat = new THREE.MeshStandardMaterial({
    color: 0x111a2e,
    map: winTex,
    emissive: 0xffffff,
    emissiveMap: winTex,
    emissiveIntensity: 0.65,
    roughness: 0.45,
    metalness: 0.5,
  });
  const cyanMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
  const pinkMat = new THREE.MeshBasicMaterial({ color: 0xf472b6 });
  const craneMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5, metalness: 0.75 });

  // Illuminated harbor skyline ringing the north & west horizons
  for (let i = 0; i < 24; i++) {
    const ang = (i / 24) * Math.PI * 1.4 + Math.PI * 0.65;
    const dist = 310 + rand() * 85;
    const bx = track.center.x + Math.cos(ang) * dist;
    const bz = track.center.z + Math.sin(ang) * dist;
    const bw = 20 + rand() * 24;
    const bd = 18 + rand() * 22;
    const bh = 42 + rand() * 98;
    const bldg = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), towerMat);
    bldg.position.set(bx, bh * 0.5 - 6, bz);
    group.add(bldg);

    // Glowing roof neon crown & vertical window accent strips
    const accent = i % 2 === 0 ? cyanMat : pinkMat;
    const crown = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.8, 1.4, bd + 0.8), accent);
    crown.position.set(bx, bh - 6, bz);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(1.1, bh * 0.85, bd + 0.6), accent);
    strip.position.set(bx, bh * 0.46 - 4, bz);
    group.add(crown, strip);
  }

  // Harbor gantry cranes along the eastern waterfront
  for (let c = 0; c < 4; c++) {
    const crane = new THREE.Group();
    const cz = -150 + c * 95;
    crane.position.set(318, theme.waterLevel + 1.5, cz);
    const leg1 = new THREE.Mesh(new THREE.BoxGeometry(2.6, 46, 2.6), craneMat);
    leg1.position.set(0, 23, -8);
    const leg2 = leg1.clone();
    leg2.position.z = 8;
    const boom = new THREE.Mesh(new THREE.BoxGeometry(58, 3.0, 4.2), craneMat);
    boom.position.set(14, 42, 0);
    const neonTrim = new THREE.Mesh(new THREE.BoxGeometry(58, 0.8, 4.6), c % 2 === 0 ? pinkMat : cyanMat);
    neonTrim.position.set(14, 44, 0);
    crane.add(leg1, leg2, boom, neonTrim);
    group.add(crane);
  }

  // Trackside neon barrier glow strips along straight for electric night ambiance!
  const glowPts = [];
  for (let i = 0; i < track.count; i += 4) {
    const p = track.points[i];
    const r = track.rights[i];
    const t = track.tangents[i];
    const yaw = Math.atan2(t.x, t.z);
    for (const side of [-1, 1]) {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.16, track.stepDist * 3.2),
        (i / 4) % 2 === 0 ? cyanMat : pinkMat
      );
      m.position.set(p.x + r.x * side * (track.barrierOffset - 0.1), p.y + 1.12, p.z + r.z * side * (track.barrierOffset - 0.1));
      m.rotation.y = yaw;
      group.add(m);
      glowPts.push(m);
    }
  }
  return null;
}

/**
 * DESERT CANYON: sculpted towering flat-top red-rock mesas & sandstone buttes!
 */
function buildDesertLandmarks(track, group, rand, csm, sampleTerrain, exclusionZones) {
  const mesaMat = new THREE.MeshStandardMaterial({ color: 0x9e4b2f, roughness: 0.94, flatShading: true });
  const capMat = new THREE.MeshStandardMaterial({ color: 0xc97347, roughness: 0.9, flatShading: true });
  csm?.setupMaterial(mesaMat);
  csm?.setupMaterial(capMat);

  let placed = 0;
  for (let attempt = 0; attempt < 220 && placed < 9; attempt++) {
    const idx = Math.floor(rand() * track.count);
    const p = track.points[idx];
    const r = track.rights[idx];
    const side = rand() > 0.5 ? 1 : -1;
    const dist = 58 + rand() * 88;
    const mx = p.x + r.x * side * dist;
    const mz = p.z + r.z * side * dist;
    const { h, dist: roadDist } = sampleTerrain(mx, mz);
    if (roadDist < 42) continue;
    let skip = false;
    for (const z of exclusionZones) if (Math.hypot(mx - z.x, mz - z.z) < z.radius + 20) skip = true;
    if (skip) continue;

    const rad = 16 + rand() * 20;
    const mh = 22 + rand() * 34;
    const mesa = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.72, rad, mh, 7), mesaMat);
    mesa.position.set(mx, h + mh * 0.44, mz);
    mesa.rotation.y = rand() * Math.PI;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.68, rad * 0.74, 3.8, 7), capMat);
    cap.position.set(mx, h + mh * 0.92, mz);
    cap.rotation.y = mesa.rotation.y;
    group.add(mesa, cap);
    exclusionZones.push({ x: mx, z: mz, radius: rad + 8 });
    placed++;
  }
  return null;
}

/**
 * SAKURA HIGHLANDS: drifting pastel pink cherry-blossom petals floating across the circuit!
 */
function buildSakuraPetals(track, group, rand) {
  const count = 260;
  const positions = new Float32Array(count * 3);
  const basePos = [];
  for (let i = 0; i < count; i++) {
    const x = track.center.x + (rand() - 0.5) * 340;
    const y = 3 + rand() * 32;
    const z = track.center.z + (rand() - 0.5) * 420;
    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    basePos.push({ x, y, z, phase: rand() * Math.PI * 2, speed: 1.4 + rand() * 1.4 });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const petalC = document.createElement('canvas');
  petalC.width = 32;
  petalC.height = 32;
  const pctx = petalC.getContext('2d');
  const pg = pctx.createRadialGradient(16, 16, 2, 16, 16, 14);
  pg.addColorStop(0, 'rgba(255,220,238,1)');
  pg.addColorStop(0.6, 'rgba(255,175,212,0.85)');
  pg.addColorStop(1, 'rgba(255,175,212,0)');
  pctx.fillStyle = pg;
  pctx.beginPath();
  pctx.ellipse(16, 16, 12, 8, 0.45, 0, Math.PI * 2);
  pctx.fill();
  const petalTex = new THREE.CanvasTexture(petalC);
  const mat = new THREE.PointsMaterial({
    color: 0xffffff,
    map: petalTex,
    size: 1.05,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const pts = new THREE.Points(geo, mat);
  group.add(pts);

  return (timeSec) => {
    const attr = geo.attributes.position;
    for (let i = 0; i < count; i++) {
      const b = basePos[i];
      const y = ((b.y - timeSec * b.speed) % 34 + 34) % 34 + 1.5;
      attr.setXYZ(i, b.x + Math.sin(timeSec * 0.9 + b.phase) * 4.5, y, b.z + Math.cos(timeSec * 0.7 + b.phase) * 4.0);
    }
    attr.needsUpdate = true;
  };
}
