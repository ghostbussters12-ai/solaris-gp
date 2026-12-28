import * as THREE from 'three';

/**
 * Tileable hash-based value noise and Voronoi generators for offline
 * photogrammetry-grade multi-channel PBR texture synthesis (albedo, normal,
 * roughness, height/displacement for POM, and ambient occlusion).
 */
function hash2(ix, iy, seed) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function wrapCoord(v, period) {
  return ((v % period) + period) % period;
}

function tileableValueNoise(x, y, period, seed) {
  const gx = x * period;
  const gy = y * period;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const x0 = wrapCoord(ix, period);
  const x1 = wrapCoord(ix + 1, period);
  const y0 = wrapCoord(iy, period);
  const y1 = wrapCoord(iy + 1, period);

  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function tileableFbm(u, v, basePeriod, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += tileableValueNoise(u, v, p, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

function tileableWorley(u, v, cells, seed) {
  const gx = u * cells;
  const gy = v * cells;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  let minD = 9;
  let secondD = 9;

  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = wrapCoord(ix + ox, cells);
      const cy = wrapCoord(iy + oy, cells);
      const px = ix + ox + hash2(cx, cy, seed);
      const py = iy + oy + hash2(cx, cy, seed + 77);
      const dx = px - gx;
      const dy = py - gy;
      const d = Math.hypot(dx, dy);
      if (d < minD) {
        secondD = minD;
        minD = d;
      } else if (d < secondD) {
        secondD = d;
      }
    }
  }
  return { f1: minD, f2: secondD, edge: secondD - minD };
}

/**
 * Generates a Sobel tangent-space normal map DataTexture directly from a float heightfield.
 */
function buildNormalTexture(heights, size, strength, repeatX = 1, repeatY = 1) {
  const data = new Uint8Array(size * size * 4);
  const hAt = (x, y) => heights[wrapCoord(y, size) * size + wrapCoord(x, size)];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = hAt(x - 1, y - 1);
      const t = hAt(x, y - 1);
      const tr = hAt(x + 1, y - 1);
      const l = hAt(x - 1, y);
      const r = hAt(x + 1, y);
      const bl = hAt(x - 1, y + 1);
      const b = hAt(x, y + 1);
      const br = hAt(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.hypot(dx, dy, dz);

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function buildGrayTexture(values, size, isSRGB = false, repeatX = 1, repeatY = 1) {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const v = Math.max(0, Math.min(255, Math.round(values[i] * 255)));
    const idx = i * 4;
    data[idx] = v;
    data[idx + 1] = v;
    data[idx + 2] = v;
    data[idx + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  if (isSRGB) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Photoscanned-grade weathered racing asphalt PBR set (albedo + normal + roughness + height + AO).
 */
export function createAsphaltPBR(baseHex = '#363b47', size = 256) {
  const baseCol = new THREE.Color(baseHex);
  const heights = new Float32Array(size * size);
  const roughs = new Float32Array(size * size);
  const aos = new Float32Array(size * size);
  const albedoData = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;

      // Multi-scale crisp fine aggregate pebbles (flat macro surface, realistic road micro-grain!)
      const coarse = tileableFbm(u, v, 8, 3, 101);
      const stones = tileableWorley(u, v, 44, 211);
      const fine = tileableValueNoise(u, v, 96, 307);
      const cracks = 1.0 - Math.min(1, stones.edge * 8.5);
      const crackMask = Math.max(0, (cracks - 0.56) * 1.9) * Math.max(0, coarse - 0.55) * 0.9;

      // Dual rubberized tire grooves
      const gL = Math.exp(-(((u - 0.35) / 0.11) ** 2));
      const gR = Math.exp(-(((u - 0.65) / 0.11) ** 2));
      const groove = Math.min(1, (gL + gR) * 0.85);

      const h = Math.max(
        0,
        Math.min(1, 0.52 + (coarse - 0.5) * 0.06 + (1.0 - Math.min(1, stones.f1 * 1.35)) * 0.18 + (fine - 0.5) * 0.14 - crackMask * 0.28 - groove * 0.04)
      );
      heights[idx] = h;

      // Painted crisp edge stripes & dashed centerline
      const isEdgeLine = (u > 0.028 && u < 0.052) || (u > 0.948 && u < 0.972);
      const isCenterDash = u > 0.493 && u < 0.507 && (v % 0.5) > 0.08 && (v % 0.5) < 0.31;
      const paintNoise = 0.82 + fine * 0.18;

      let r = baseCol.r * (0.72 + h * 0.58 - groove * 0.28);
      let g = baseCol.g * (0.72 + h * 0.58 - groove * 0.28);
      let b = baseCol.b * (0.74 + h * 0.56 - groove * 0.25);

      // Subtle mineral flecks catching sunlight
      if (stones.f1 < 0.22 && fine > 0.72) {
        r += 0.09;
        g += 0.09;
        b += 0.085;
      }

      if (isEdgeLine) {
        r = 0.92 * paintNoise;
        g = 0.92 * paintNoise;
        b = 0.88 * paintNoise;
      } else if (isCenterDash) {
        r = THREE.MathUtils.lerp(r, 0.9 * paintNoise, 0.78);
        g = THREE.MathUtils.lerp(g, 0.9 * paintNoise, 0.78);
        b = THREE.MathUtils.lerp(b, 0.85 * paintNoise, 0.78);
      }

      // Rubber groove stays shinier (lower roughness), cracks matte + occluded
      roughs[idx] = Math.max(0.28, Math.min(0.98, 0.84 - groove * 0.28 - (h > 0.72 ? 0.16 : 0) + crackMask * 0.18));
      aos[idx] = Math.max(0.32, Math.min(1.0, 0.65 + h * 0.38 - crackMask * 0.42));

      const px = idx * 4;
      albedoData[px] = Math.min(255, Math.max(0, Math.round(r * 255)));
      albedoData[px + 1] = Math.min(255, Math.max(0, Math.round(g * 255)));
      albedoData[px + 2] = Math.min(255, Math.max(0, Math.round(b * 255)));
      albedoData[px + 3] = 255;
    }
  }

  const map = new THREE.DataTexture(albedoData, size, size, THREE.RGBAFormat);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  map.needsUpdate = true;

  const normalMap = buildNormalTexture(heights, size, 3.2);
  const roughnessMap = buildGrayTexture(roughs, size, false);
  const heightMap = buildGrayTexture(heights, size, false);
  const aoMap = buildGrayTexture(aos, size, false);

  return { map, normalMap, roughnessMap, heightMap, aoMap };
}

/**
 * Photoscanned-grade stratified granite cliff & rock boulder PBR set for POM outcrops.
 */
export function createRockPBR(isAlpine = false, size = 256) {
  const heights = new Float32Array(size * size);
  const roughs = new Float32Array(size * size);
  const aos = new Float32Array(size * size);
  const albedoData = new Uint8Array(size * size * 4);

  const cDark = isAlpine ? new THREE.Color(0x3a4350) : new THREE.Color(0x6e5d4c);
  const cMid = isAlpine ? new THREE.Color(0x687382) : new THREE.Color(0xa68d70);
  const cLite = isAlpine ? new THREE.Color(0xb4bfd0) : new THREE.Color(0xcfb595);
  const tmp = new THREE.Color();

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;

      const fbm = tileableFbm(u, v, 6, 4, 503);
      const cell = tileableWorley(u, v, 8, 619);
      // Stratified horizontal rock ledges
      const strata = Math.sin((v * 14 + fbm * 2.2) * Math.PI * 2) * 0.5 + 0.5;
      const fracture = 1.0 - Math.min(1, cell.edge * 5.0);

      const h = Math.max(0, Math.min(1, fbm * 0.5 + strata * 0.28 + (1.0 - cell.f1) * 0.22 - fracture * 0.36));
      heights[idx] = h;
      roughs[idx] = Math.max(0.55, Math.min(0.98, 0.92 - strata * 0.14 + fracture * 0.1));
      aos[idx] = Math.max(0.22, Math.min(1.0, 0.42 + h * 0.62 - fracture * 0.32));

      tmp.copy(cDark).lerp(cMid, Math.min(1, h * 1.25)).lerp(cLite, Math.max(0, (h - 0.55) * 2.1));
      // Dust / moss crevices
      if (!isAlpine && fracture > 0.45 && fbm > 0.45) {
        tmp.lerp(new THREE.Color(0x4b5c3a), 0.28);
      }

      const px = idx * 4;
      albedoData[px] = Math.min(255, Math.round(tmp.r * 255));
      albedoData[px + 1] = Math.min(255, Math.round(tmp.g * 255));
      albedoData[px + 2] = Math.min(255, Math.round(tmp.b * 255));
      albedoData[px + 3] = 255;
    }
  }

  const map = new THREE.DataTexture(albedoData, size, size, THREE.RGBAFormat);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  map.needsUpdate = true;

  return {
    map,
    normalMap: buildNormalTexture(heights, size, 4.6),
    roughnessMap: buildGrayTexture(roughs, size, false),
    heightMap: buildGrayTexture(heights, size, false),
    aoMap: buildGrayTexture(aos, size, false),
  };
}

/**
 * 3D sculpted FIA curb rumble-strip PBR set (matching heightmap for POM bevel ridges!).
 */
export function createCurbPBR(size = 128) {
  const heights = new Float32Array(size * size);
  const roughs = new Float32Array(size * size);
  const albedoData = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const isRed = v < 0.5;
      // Molded sawtooth rumble ribs along the curb face
      const rib = Math.sin(v * Math.PI * 16) * 0.5 + 0.5;
      const bevel = Math.min(1, Math.min(u * 5, (1 - u) * 5));
      const grit = tileableFbm(u, v, 8, 3, 733);
      const seam = Math.abs((v % 0.5) - 0.0) < 0.025 || Math.abs((v % 0.5) - 0.5) < 0.025 ? 0.45 : 0;

      const h = Math.max(0, Math.min(1, bevel * (0.55 + rib * 0.35) + (grit - 0.5) * 0.12 - seam));
      heights[idx] = h;
      roughs[idx] = 0.62 + (grit - 0.5) * 0.18 + (seam > 0 ? 0.25 : 0);

      const scuff = 0.8 + grit * 0.24 - seam * 0.35;
      const r = (isRed ? 0.89 : 0.94) * scuff;
      const g = (isRed ? 0.15 : 0.93) * scuff;
      const b = (isRed ? 0.2 : 0.9) * scuff;

      const px = idx * 4;
      albedoData[px] = Math.min(255, Math.max(0, Math.round(r * 255)));
      albedoData[px + 1] = Math.min(255, Math.max(0, Math.round(g * 255)));
      albedoData[px + 2] = Math.min(255, Math.max(0, Math.round(b * 255)));
      albedoData[px + 3] = 255;
    }
  }

  const map = new THREE.DataTexture(albedoData, size, size, THREE.RGBAFormat);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  map.needsUpdate = true;

  return {
    map,
    normalMap: buildNormalTexture(heights, size, 3.8),
    roughnessMap: buildGrayTexture(roughs, size, false),
    heightMap: buildGrayTexture(heights, size, false),
  };
}

/**
 * 2x2 diagonal twill carbon fiber weave PBR set for aero splitters, diffusers & wings.
 */
export function createCarbonFiberPBR(size = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#14171f';
  ctx.fillRect(0, 0, size, size);

  // Clean subtle 2x2 diagonal twill weave (mipmap-friendly, zero speckle aliasing!)
  const cell = 8;
  for (let y = 0; y < size; y += cell) {
    for (let x = 0; x < size; x += cell) {
      const diag = ((x / cell) + (y / cell)) % 2 === 0;
      const g = ctx.createLinearGradient(x, y, x + cell, y + cell);
      if (diag) {
        g.addColorStop(0, '#10131a');
        g.addColorStop(0.5, '#252a36');
        g.addColorStop(1, '#10131a');
      } else {
        g.addColorStop(0, '#181c24');
        g.addColorStop(0.5, '#12151c');
        g.addColorStop(1, '#1d222c');
      }
      ctx.fillStyle = g;
      ctx.fillRect(x, y, cell, cell);
    }
  }

  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(4, 4);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  // Flat smooth subtle normal + uniform glossy satin roughness (no speckled DataTexture aliasing)
  const nData = new Uint8Array(4 * 4 * 4);
  const rData = new Uint8Array(4 * 4 * 4);
  for (let i = 0; i < 16; i++) {
    nData[i * 4] = 128; nData[i * 4 + 1] = 128; nData[i * 4 + 2] = 255; nData[i * 4 + 3] = 255;
    rData[i * 4] = 74;  rData[i * 4 + 1] = 74;  rData[i * 4 + 2] = 74;  rData[i * 4 + 3] = 255;
  }
  const normalMap = new THREE.DataTexture(nData, 4, 4, THREE.RGBAFormat);
  normalMap.needsUpdate = true;
  const roughnessMap = new THREE.DataTexture(rData, 4, 4, THREE.RGBAFormat);
  roughnessMap.needsUpdate = true;

  return { map, normalMap, roughnessMap };
}

/**
 * Crisp serrated botanical leaf cluster texture with transparency for translucent foliage cards.
 */
export function createLeafClusterTexture(isAlpine = false) {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const cx = size / 2;
  const cy = size / 2;
  const count = isAlpine ? 18 : 13;

  // Draw overlapping translucent-feeling leaves radiating around twig center
  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2 + (i % 2) * 0.12;
    const len = isAlpine ? 86 + (i % 3) * 14 : 92 + (i % 3) * 12;
    const wid = isAlpine ? 18 : 28;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);

    const g = ctx.createLinearGradient(0, 0, len, 0);
    if (isAlpine) {
      g.addColorStop(0, '#183d33');
      g.addColorStop(0.55, '#2b6b57');
      g.addColorStop(1, '#55a07d');
    } else {
      g.addColorStop(0, '#1f5732');
      g.addColorStop(0.5, '#3b8c47');
      g.addColorStop(1, '#79be5a');
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(len * 0.45, -wid, len, 0);
    ctx.quadraticCurveTo(len * 0.45, wid, 0, 0);
    ctx.closePath();
    ctx.fill();

    // Crisp midrib vein
    ctx.strokeStyle = 'rgba(210, 245, 165, 0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(4, 0);
    ctx.lineTo(len * 0.88, 0);
    ctx.stroke();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Optional drop-in loader hook for real external photogrammetry .glb scans placed in public/assets/.
 * Uses dynamic import so it adds zero bundle cost unless invoked.
 */
export async function loadOptionalGltfAsset(url) {
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  return loader.loadAsync(url);
}

/**
 * Rich grass / meadow terrain PBR set with blade tufts, soil relief normal map & varied roughness.
 */
export function createGrassTerrainPBR(primaryHex = '#4d7c4a', secondaryHex = '#3f6a3e', size = 256) {
  const c1 = new THREE.Color(primaryHex);
  const c2 = new THREE.Color(secondaryHex);
  const heights = new Float32Array(size * size);
  const roughs = new Float32Array(size * size);
  const albedoData = new Uint8Array(size * size * 4);
  const tmp = new THREE.Color();

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const macro = tileableFbm(u, v, 4, 4, 809);
      const blades = tileableValueNoise(u, v, 64, 911);
      const tuft = tileableWorley(u, v, 16, 1021);
      const h = Math.max(0, Math.min(1, macro * 0.45 + blades * 0.35 + (1 - tuft.f1) * 0.25));
      heights[idx] = h;
      roughs[idx] = Math.max(0.72, Math.min(0.99, 0.96 - blades * 0.16));

      tmp.copy(c2).lerp(c1, macro).multiplyScalar(0.78 + h * 0.46);
      const px = idx * 4;
      albedoData[px] = Math.min(255, Math.round(tmp.r * 255));
      albedoData[px + 1] = Math.min(255, Math.round(tmp.g * 255));
      albedoData[px + 2] = Math.min(255, Math.round(tmp.b * 255));
      albedoData[px + 3] = 255;
    }
  }

  const map = new THREE.DataTexture(albedoData, size, size, THREE.RGBAFormat);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(34, 34);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  map.needsUpdate = true;

  return {
    map,
    normalMap: buildNormalTexture(heights, size, 2.8, 34, 34),
    roughnessMap: buildGrayTexture(roughs, size, false, 34, 34),
  };
}

/**
 * Galvanized double-wave Armco steel guardrail PBR set with bolted joints & safety stripe.
 */
export function createArmcoMetalPBR(size = 256) {
  const hData = new Float32Array(size * size);
  const rData = new Float32Array(size * size);
  const albedo = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      // Classic triple-ridge W-beam steel profile along height v
      const wave = Math.sin(v * Math.PI * 5.0) * 0.5 + 0.5;
      const noise = tileableFbm(u, v, 8, 3, 444);
      const bolt = Math.abs((u % 0.25) - 0.125) < 0.015 && (Math.abs(v - 0.28) < 0.04 || Math.abs(v - 0.72) < 0.04) ? 0.35 : 0;
      const h = Math.max(0, Math.min(1, wave * 0.78 + noise * 0.16 + bolt));
      hData[idx] = h;
      rData[idx] = Math.max(0.24, Math.min(0.75, 0.36 + (1 - wave) * 0.24 + (noise - 0.5) * 0.14));

      // Top red/white FIA safety accent band
      let r, g, b;
      if (v > 0.84) {
        const red = Math.floor(u * 4) % 2 === 0;
        r = red ? 0.9 : 0.94;
        g = red ? 0.14 : 0.94;
        b = red ? 0.18 : 0.92;
      } else {
        const metal = 0.62 + wave * 0.24 + (noise - 0.5) * 0.12 - bolt * 0.5;
        r = metal * 0.96;
        g = metal * 0.98;
        b = metal * 1.03;
      }
      const px = idx * 4;
      albedo[px] = Math.min(255, Math.max(0, Math.round(r * 255)));
      albedo[px + 1] = Math.min(255, Math.max(0, Math.round(g * 255)));
      albedo[px + 2] = Math.min(255, Math.max(0, Math.round(b * 255)));
      albedo[px + 3] = 255;
    }
  }

  const map = new THREE.DataTexture(albedo, size, size, THREE.RGBAFormat);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  map.needsUpdate = true;

  return {
    map,
    normalMap: buildNormalTexture(hData, size, 3.6),
    roughnessMap: buildGrayTexture(rData, size, false),
  };
}

/**
 * Semi-slick motorsport tire tread groove PBR set.
 */
export function createTireTreadPBR(size = 128) {
  const heights = new Float32Array(size * size);
  const roughs = new Float32Array(size * size);
  const albedo = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const groove = (Math.abs(u - 0.3) < 0.035 || Math.abs(u - 0.7) < 0.035 || Math.abs(u - 0.5) < 0.025) ? 1 : 0;
      const diag = Math.sin((v * 20 + Math.abs(u - 0.5) * 8) * Math.PI * 2) > 0.72 ? 0.65 : 0;
      const grain = tileableValueNoise(u, v, 32, 771);
      const cut = Math.max(groove, diag);
      const h = Math.max(0, Math.min(1, 0.78 - cut * 0.58 + (grain - 0.5) * 0.14));
      heights[idx] = h;
      roughs[idx] = 0.8 + cut * 0.16;

      const shade = 0.075 + h * 0.055;
      const px = idx * 4;
      albedo[px] = Math.round(shade * 255);
      albedo[px + 1] = Math.round(shade * 255);
      albedo[px + 2] = Math.round(shade * 1.08 * 255);
      albedo[px + 3] = 255;
    }
  }

  const map = new THREE.DataTexture(albedo, size, size, THREE.RGBAFormat);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;

  return {
    map,
    normalMap: buildNormalTexture(heights, size, 3.0),
    roughnessMap: buildGrayTexture(roughs, size, false),
  };
}

/**
 * Crisp ringed palm / furrowed pine bark PBR set.
 */
export function createBarkPBR(isAlpine = false, size = 128) {
  const heights = new Float32Array(size * size);
  const albedo = new Uint8Array(size * size * 4);
  const c1 = isAlpine ? new THREE.Color(0x4a3628) : new THREE.Color(0x6f5741);
  const c2 = isAlpine ? new THREE.Color(0x2e2118) : new THREE.Color(0x4a3829);
  const tmp = new THREE.Color();

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const rings = isAlpine
        ? tileableFbm(u * 3.0, v * 0.6, 6, 3, 222)
        : (Math.sin(v * Math.PI * 22) * 0.5 + 0.5) * 0.55 + tileableFbm(u, v, 8, 2, 333) * 0.45;
      heights[idx] = rings;
      tmp.copy(c2).lerp(c1, rings);
      const px = idx * 4;
      albedo[px] = Math.round(tmp.r * 255);
      albedo[px + 1] = Math.round(tmp.g * 255);
      albedo[px + 2] = Math.round(tmp.b * 255);
      albedo[px + 3] = 255;
    }
  }

  const map = new THREE.DataTexture(albedo, size, size, THREE.RGBAFormat);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;

  return { map, normalMap: buildNormalTexture(heights, size, 3.4) };
}

/**
 * Corner braking marker board texture (200 / 150 / 100 / 50).
 */
export function createDistanceBoardTexture(meters) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 128, 192);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(8, 8, 112, 176);
  ctx.fillStyle = '#ff2e43';
  ctx.fillRect(8, 8, 112, 22);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 58px "Chakra Petch", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(meters), 64, 108);
  ctx.fillStyle = '#fbbf24';
  ctx.font = '700 22px "Inter", sans-serif';
  ctx.fillText('M', 64, 152);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Molded racing tire sidewall lettering ring ("SOLARIS - GT3 PRO").
 */
export function createTireSidewallTexture(size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;

  ctx.clearRect(0, 0, size, size);

  // Subtle rubber sheen groove rings
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.42, 0, Math.PI * 2);
  ctx.stroke();

  // Crisp molded white/yellow endurance sidewall brand lettering
  const drawArcText = (text, radius, startAngle, color) => {
    ctx.save();
    ctx.font = 'italic 800 18px "Chakra Petch", sans-serif';
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const step = 0.145;
    for (let i = 0; i < text.length; i++) {
      const a = startAngle + (i - (text.length - 1) / 2) * step;
      ctx.save();
      ctx.translate(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius);
      ctx.rotate(a + Math.PI / 2);
      ctx.fillText(text[i], 0, 0);
      ctx.restore();
    }
    ctx.restore();
  };

  drawArcText('SOLARIS', size * 0.41, -Math.PI / 2, 'rgba(248, 250, 252, 0.9)');
  drawArcText('GT3 PRO', size * 0.41, Math.PI / 2, 'rgba(250, 204, 21, 0.92)');

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Cross-drilled & slotted metallic steel brake rotor disc texture.
 */
export function createBrakeRotorTexture(size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;

  const grad = ctx.createRadialGradient(cx, cy, size * 0.16, cx, cy, size * 0.49);
  grad.addColorStop(0, '#1f2430');
  grad.addColorStop(0.32, '#2d3342');
  grad.addColorStop(0.36, '#9ba3b4');
  grad.addColorStop(0.75, '#b6becd');
  grad.addColorStop(1.0, '#727988');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.49, 0, Math.PI * 2);
  ctx.fill();

  // Brushed concentric scoring marks
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  for (let r = size * 0.2; r < size * 0.47; r += 3) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Cross-drilled ventilation holes & curved slots
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctx.fillStyle = '#181c24';
    for (let k = 0; k < 3; k++) {
      const rr = size * (0.27 + k * 0.08);
      const aa = a + k * 0.08;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(aa) * rr, cy + Math.sin(aa) * rr, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = '#141820';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a + 0.22) * size * 0.22, cy + Math.sin(a + 0.22) * size * 0.22);
    ctx.lineTo(cx + Math.cos(a + 0.34) * size * 0.46, cy + Math.sin(a + 0.34) * size * 0.46);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Recessed dark hexagonal honeycomb mesh for front radiator grilles & rear fascia vents.
 */
export function createHoneycombGrilleTexture(size = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#090b10';
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = '#2d3646';
  ctx.lineWidth = 2.2;
  const step = 16;
  for (let y = -step; y < size + step; y += step * 0.78) {
    const off = (Math.round(y / (step * 0.78)) % 2) * (step * 0.5);
    for (let x = -step; x < size + step; x += step) {
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
        const px = x + off + Math.cos(a) * 6.5;
        const py = y + Math.sin(a) * 6.5;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 1.2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Motorsport race number door roundel decal.
 */
export function createRaceNumberTexture(numStr = '07', accentHex = '#dc1e35') {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 256, 192);
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 256, 36);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'italic 900 112px "Chakra Petch", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(numStr, 128, 118);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 20px "Inter", sans-serif';
  ctx.fillText('SOLARIS GT3', 128, 19);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createSunstripTexture(label = 'SOLARIS GP') {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0b1120';
  ctx.fillRect(0, 0, 512, 96);
  ctx.fillStyle = '#ff2e43';
  ctx.fillRect(0, 82, 512, 14);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'italic 800 50px "Chakra Petch", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 256, 44);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createFlagTexture(colorA = '#ff2e43', colorB = '#f8fafc', checkered = false) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (checkered) {
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 8; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? '#f8fafc' : '#111827';
        ctx.fillRect(c * 16, r * 16, 16, 16);
      }
    }
  } else {
    ctx.fillStyle = colorA;
    ctx.fillRect(0, 0, 128, 64);
    ctx.fillStyle = colorB;
    ctx.fillRect(0, 22, 128, 20);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Detailed open pit-garage workshop interior (epoxy floor, tool cabinets, tire rack, monitors & LED ceiling strips).
 */
export function createPitBayInteriorTexture(teamHex = '#dc1e35', teamName = 'SOLARIS') {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, 0, 160);
  bg.addColorStop(0, '#121620');
  bg.addColorStop(0.68, '#1f2633');
  bg.addColorStop(0.7, '#2f3848');
  bg.addColorStop(1, '#3b4454');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 160);

  // Twin overhead LED ceiling strips casting crisp workshop glow
  ctx.fillStyle = '#fff9e6';
  ctx.fillRect(28, 12, 84, 7);
  ctx.fillRect(144, 12, 84, 7);
  const glow = ctx.createLinearGradient(0, 18, 0, 96);
  glow.addColorStop(0, 'rgba(255, 246, 210, 0.36)');
  glow.addColorStop(1, 'rgba(255, 246, 210, 0.0)');
  ctx.fillStyle = glow;
  ctx.fillRect(16, 18, 224, 80);

  // Back wall team livery band + telemetry screens
  ctx.fillStyle = teamHex;
  ctx.fillRect(18, 56, 220, 14);
  ctx.fillStyle = '#0ea5e9';
  ctx.fillRect(36, 36, 40, 18);
  ctx.fillRect(82, 36, 30, 18);
  ctx.fillStyle = '#22c55e';
  ctx.fillRect(39, 39, 18, 4);
  ctx.fillStyle = '#facc15';
  ctx.fillRect(85, 42, 20, 4);

  // Spare tire rack on right wall
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = '#0f1116';
    ctx.fillRect(186 + i * 14, 76, 11, 24);
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(188 + i * 14, 84, 7, 8);
  }

  // Rolling tool chest on left
  ctx.fillStyle = teamHex;
  ctx.fillRect(24, 80, 46, 30);
  ctx.fillStyle = '#e2e8f0';
  for (let d = 0; d < 4; d++) ctx.fillRect(28, 84 + d * 6, 38, 2);

  // Epoxy floor reflections & team stripe
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.fillRect(28, 120, 84, 24);
  ctx.fillRect(144, 120, 84, 24);
  ctx.fillStyle = teamHex;
  ctx.fillRect(0, 152, 256, 8);

  // Recessed steel bay frame vignette
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillRect(0, 0, 12, 160);
  ctx.fillRect(244, 0, 12, 160);
  ctx.fillRect(0, 0, 256, 8);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'italic 700 12px "Chakra Petch", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(teamName, 174, 67);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Semi-transparent motorsport wire catch-fence texture.
 */
export function createCatchFenceTexture(size = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  ctx.strokeStyle = 'rgba(203, 213, 225, 0.52)';
  ctx.lineWidth = 2;
  for (let x = 0; x <= size; x += 16) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size);
    ctx.stroke();
  }
  for (let y = 0; y <= size; y += 16) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(71, 85, 105, 0.72)';
  ctx.lineWidth = 3;
  for (const y of [24, 64, 104]) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
