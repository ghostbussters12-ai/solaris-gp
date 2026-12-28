import * as THREE from 'three';

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * High-detail procedural asphalt with aggregate noise, subtle rubber racing groove,
 * crisp edge lines, and dashed center lane marker.
 */
export function createAsphaltTexture(baseHex = '#363b47') {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, w, h);

  // Subtle dual rubber tire wear grooves near racing center
  const groove = (cx, alpha) => {
    const g = ctx.createLinearGradient(cx - 56, 0, cx + 56, 0);
    g.addColorStop(0, 'rgba(15,18,24,0)');
    g.addColorStop(0.5, `rgba(12,15,20,${alpha})`);
    g.addColorStop(1, 'rgba(15,18,24,0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - 56, 0, 112, h);
  };
  groove(w * 0.36, 0.28);
  groove(w * 0.64, 0.28);

  // Fine asphalt aggregate grain
  const rand = seededRand(4219);
  for (let i = 0; i < 19000; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const light = rand() > 0.52;
    const alpha = 0.03 + rand() * 0.07;
    ctx.fillStyle = light ? `rgba(225,230,240,${alpha})` : `rgba(10,12,16,${alpha + 0.04})`;
    const sz = rand() > 0.85 ? 2 : 1;
    ctx.fillRect(x, y, sz, sz);
  }

  // Faint longitudinal surface streaks for crisp motion sensation
  for (let i = 0; i < 42; i++) {
    const x = rand() * w;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.04)';
    ctx.fillRect(x, 0, 1 + rand() * 2, h);
  }

  // Solid crisp white edge lines
  ctx.fillStyle = 'rgba(245, 245, 240, 0.9)';
  ctx.fillRect(14, 0, 10, h);
  ctx.fillRect(w - 24, 0, 10, h);

  // Subtle inner racing line ticks
  ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
  for (let y = 0; y < h; y += 128) {
    ctx.fillRect(w * 0.5 - 3, y + 18, 6, 62);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Red/white FIA apex curb stripe texture with slight tire scuffing.
 */
export function createCurbTexture() {
  const w = 128;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#f2f1ec';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#e02838';
  ctx.fillRect(0, 0, w, h / 2);

  // Subtle grit / rubber marks
  const rand = seededRand(887);
  for (let i = 0; i < 1400; i++) {
    ctx.fillStyle = rand() > 0.4 ? 'rgba(20,20,24,0.09)' : 'rgba(255,255,255,0.06)';
    ctx.fillRect(rand() * w, rand() * h, 2, 2);
  }

  // Side lip bevel shading
  const bevel = ctx.createLinearGradient(0, 0, w, 0);
  bevel.addColorStop(0, 'rgba(0,0,0,0.22)');
  bevel.addColorStop(0.18, 'rgba(0,0,0,0)');
  bevel.addColorStop(0.82, 'rgba(0,0,0,0)');
  bevel.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = bevel;
  ctx.fillRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Stylized grass / ground texture for terrain shading.
 */
export function createGrassTexture(primary = '#4d7c4a', secondary = '#3f6a3e') {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = primary;
  ctx.fillRect(0, 0, size, size);

  const rand = seededRand(1337);
  for (let i = 0; i < 2400; i++) {
    const x = rand() * size;
    const y = rand() * size;
    ctx.fillStyle = rand() > 0.5 ? secondary : 'rgba(255,255,230,0.05)';
    ctx.fillRect(x, y, 2 + rand() * 5, 2 + rand() * 5);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(32, 32);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Start/finish checkered line strip texture.
 */
export function createCheckeredTexture(cols = 14, rows = 4) {
  const canvas = document.createElement('canvas');
  canvas.width = cols * 32;
  canvas.height = rows * 32;
  const ctx = canvas.getContext('2d');
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#f6f6f2' : '#14171f';
      ctx.fillRect(c * 32, r * 32, 32, 32);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Start gantry banner texture.
 */
export function createGantryBannerTexture(trackName = 'SOLARIS GP') {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, canvas.width, 0);
  bg.addColorStop(0, '#0f172a');
  bg.addColorStop(0.5, '#1e293b');
  bg.addColorStop(1, '#0f172a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Racing stripes
  ctx.fillStyle = '#ff2e43';
  ctx.fillRect(0, 0, canvas.width, 16);
  ctx.fillStyle = '#ffaa00';
  ctx.fillRect(0, canvas.height - 16, canvas.width, 16);

  // Side checkers
  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < 4; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#f8fafc' : '#1e293b';
      ctx.fillRect(c * 24 + 16, r * 24 + 24, 24, 24);
      ctx.fillRect(canvas.width - 112 + c * 24, r * 24 + 24, 24, 24);
    }
  }

  ctx.fillStyle = '#ffffff';
  ctx.font = 'italic 900 84px "Chakra Petch", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('SOLARIS GP', canvas.width / 2, canvas.height / 2 - 12);

  ctx.fillStyle = '#fbbf24';
  ctx.font = '700 28px "Inter", sans-serif';
  ctx.fillText(trackName, canvas.width / 2, canvas.height / 2 + 52);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Fictional sponsor billboard textures.
 */
export function createSponsorTexture(brand, bgHex, accentHex, textHex = '#ffffff') {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 512, 128);

  // Diagonal accent bar
  ctx.fillStyle = accentHex;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(110, 0);
  ctx.lineTo(70, 128);
  ctx.lineTo(0, 128);
  ctx.closePath();
  ctx.fill();

  ctx.fillRect(0, 114, 512, 14);

  ctx.fillStyle = textHex;
  ctx.font = 'italic 800 58px "Chakra Petch", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(brand, 285, 60);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Grandstand spectator dots texture.
 */
export function createCrowdTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#363b4d';
  ctx.fillRect(0, 0, 256, 128);

  const palette = ['#ff4b5c', '#ffd166', '#ffffff', '#38bdf8', '#fb923c', '#a7f3d0', '#e2e8f0'];
  const rand = seededRand(9921);

  for (let row = 0; row < 8; row++) {
    const y = row * 16 + 4;
    // Bleacher step shadow
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.fillRect(0, y + 9, 256, 4);
    for (let x = 4; x < 252; x += 8) {
      if (rand() < 0.14) continue; // occasional empty seat
      const color = palette[Math.floor(rand() * palette.length)];
      ctx.fillStyle = color;
      ctx.fillRect(x, y + 2, 5, 7);
      // tiny head dot
      ctx.fillStyle = rand() > 0.5 ? '#f1c27d' : '#c68642';
      ctx.fillRect(x + 1, y - 1, 3, 3);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Corner chevron warning sign pointing left or right.
 */
export function createChevronTexture(dir = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#181c24';
  ctx.fillRect(0, 0, 128, 128);

  ctx.fillStyle = '#ffbe0b';
  ctx.beginPath();
  if (dir >= 0) {
    // Point right
    ctx.moveTo(28, 12);
    ctx.lineTo(74, 12);
    ctx.lineTo(114, 64);
    ctx.lineTo(74, 116);
    ctx.lineTo(28, 116);
    ctx.lineTo(68, 64);
  } else {
    // Point left
    ctx.moveTo(100, 12);
    ctx.lineTo(54, 12);
    ctx.lineTo(14, 64);
    ctx.lineTo(54, 116);
    ctx.lineTo(100, 116);
    ctx.lineTo(60, 64);
  }
  ctx.closePath();
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Soft radial sprite texture for tire smoke, sparks, dust, and car ground shadow.
 */
export function createSoftGlowTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(0.55, inner.replace(/[\d.]+\)$/, '0.45)'));
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  return tex;
}

export function createCarShadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(64, 96, 16, 64, 96, 76);
  g.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  g.addColorStop(0.65, 'rgba(0, 0, 0, 0.36)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.save();
  ctx.scale(0.84, 1.15);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 160, 180);
  ctx.restore();
  return new THREE.CanvasTexture(canvas);
}

/**
 * Lightweight brushed barrier texture.
 */
export function createBarrierTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#c9d1dc';
  ctx.fillRect(0, 0, 256, 64);

  // Guardrail ribs
  ctx.fillStyle = '#8b97a8';
  ctx.fillRect(0, 14, 256, 8);
  ctx.fillRect(0, 42, 256, 8);

  // Red/white safety stripe accents along top edge
  for (let x = 0; x < 256; x += 64) {
    ctx.fillStyle = (x / 64) % 2 === 0 ? '#e63946' : '#f1faee';
    ctx.fillRect(x, 0, 64, 10);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
