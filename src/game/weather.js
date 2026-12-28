import * as THREE from 'three';

export const TIME_OF_DAY_OPTIONS = [
  { id: 'auto',   name: 'AUTO' },
  { id: 'dawn',   name: 'DAWN' },
  { id: 'noon',   name: 'NOON' },
  { id: 'sunset', name: 'SUNSET' },
  { id: 'night',  name: 'NIGHT' },
];

export const WEATHER_OPTIONS = [
  { id: 'dry',  name: 'DRY' },
  { id: 'rain', name: 'RAIN' },
];

/**
 * Computes effective sky, fog, CSM sun, and asphalt wetness parameters
 * from a track's base theme + user-selected Time-of-Day + Weather.
 */
export function resolveAtmosphere(baseTheme, timeOfDay = 'auto', weather = 'dry') {
  const isRain = weather === 'rain';
  const tod = timeOfDay === 'auto' ? null : timeOfDay;

  let out = { ...baseTheme, isRain, wetness: isRain ? 1.0 : 0.0 };

  if (tod === 'dawn') {
    out = {
      ...out,
      isNight: false,
      skyTop: 0x1e3a5f,
      skyMid: 0xf4a28c,
      skyHorizon: 0xffe4b5,
      sunColor: 0xffd2a1,
      sunDirection: [0.68, 0.14, -0.72],
      fogColor: 0xebbda0,
      hemiSky: 0xffdfcb,
      hemiGround: 0x3b4859,
      sunIntensity: 2.25,
      ambientIntensity: 0.72,
    };
  } else if (tod === 'noon') {
    out = {
      ...out,
      isNight: false,
      skyTop: 0x1d4ed8,
      skyMid: 0x60a5fa,
      skyHorizon: 0xdbeafe,
      sunColor: 0xffffff,
      sunDirection: [0.22, 0.78, -0.58],
      fogColor: 0xcfe2f3,
      hemiSky: 0xe0f2fe,
      hemiGround: 0x475569,
      sunIntensity: 2.9,
      ambientIntensity: 0.85,
    };
  } else if (tod === 'sunset') {
    out = {
      ...out,
      isNight: false,
      skyTop: 0x1f2a5c,
      skyMid: 0xd9614c,
      skyHorizon: 0xffb36b,
      sunColor: 0xffd89b,
      sunDirection: [-0.55, 0.16, -0.82],
      fogColor: 0xdc936c,
      hemiSky: 0xffcca3,
      hemiGround: 0x312e42,
      sunIntensity: 2.35,
      ambientIntensity: 0.62,
    };
  } else if (tod === 'night') {
    out = {
      ...out,
      isNight: true,
      skyTop: 0x030612,
      skyMid: 0x0b1430,
      skyHorizon: 0x1e294a,
      sunColor: 0x7dd3fc,
      sunDirection: [0.35, 0.36, -0.86],
      fogColor: 0x0c1326,
      hemiSky: 0x3b82f6,
      hemiGround: 0x0f172a,
      sunIntensity: 1.25,
      ambientIntensity: 0.66,
    };
  }

  if (isRain) {
    // Moody storm-overcast tint + deeper fog + slick wet road multiplier
    const storm = new THREE.Color(0x3a485e);
    out.skyTop = new THREE.Color(out.skyTop).lerp(storm, out.isNight ? 0.45 : 0.68).getHex();
    out.skyMid = new THREE.Color(out.skyMid).lerp(storm, out.isNight ? 0.45 : 0.62).getHex();
    out.skyHorizon = new THREE.Color(out.skyHorizon).lerp(new THREE.Color(0x526178), out.isNight ? 0.45 : 0.58).getHex();
    out.fogColor = new THREE.Color(out.fogColor).lerp(new THREE.Color(out.isNight ? 0x0d1729 : 0x56647a), 0.65).getHex();
    out.sunIntensity *= 0.58;
    out.ambientIntensity *= 0.85;
    out.fogNear = Math.min(out.fogNear || 120, 72);
    out.fogFar = Math.min(out.fogFar || 600, 390);
    out.wetness = 1.0;
  }

  return out;
}

/**
 * High-performance single-draw-call 3D falling rain streak system centered around the player/camera.
 */
export class RainSystem {
  constructor(scene, count = 680) {
    this.count = count;
    this.spanX = 68;
    this.spanZ = 68;
    this.spanY = 34;
    this.enabled = false;

    this.positions = new Float32Array(count * 6);
    this.offsets = new Float32Array(count * 3);
    this.speeds = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      this.offsets[i * 3] = (Math.random() - 0.5) * this.spanX;
      this.offsets[i * 3 + 1] = Math.random() * this.spanY;
      this.offsets[i * 3 + 2] = (Math.random() - 0.5) * this.spanZ;
      this.speeds[i] = 32 + Math.random() * 14;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.material = new THREE.LineBasicMaterial({
      color: 0xcbe8ff,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
    });
    this.lines = new THREE.LineSegments(geo, this.material);
    this.lines.frustumCulled = false;
    this.lines.visible = false;
    this.lines.userData.skipVelocity = true;
    scene.add(this.lines);
  }

  setEnabled(on) {
    this.enabled = Boolean(on);
    this.lines.visible = this.enabled;
  }

  update(dt, focusX, focusY, focusZ, carVelX = 0, carVelZ = 0) {
    if (!this.enabled) return;
    const pos = this.positions;
    const off = this.offsets;
    const hX = this.spanX * 0.5;
    const hZ = this.spanZ * 0.5;
    const windX = 2.4 - carVelX * 0.06;
    const windZ = -1.2 - carVelZ * 0.06;

    for (let i = 0; i < this.count; i++) {
      let ox = off[i * 3] + windX * dt;
      let oy = off[i * 3 + 1] - this.speeds[i] * dt;
      let oz = off[i * 3 + 2] + windZ * dt;

      if (oy < 0) oy += this.spanY;
      if (ox < -hX) ox += this.spanX;
      else if (ox > hX) ox -= this.spanX;
      if (oz < -hZ) oz += this.spanZ;
      else if (oz > hZ) oz -= this.spanZ;

      off[i * 3] = ox;
      off[i * 3 + 1] = oy;
      off[i * 3 + 2] = oz;

      const x = focusX + ox;
      const y = focusY + oy;
      const z = focusZ + oz;
      const k = i * 6;
      pos[k] = x;
      pos[k + 1] = y;
      pos[k + 2] = z;
      pos[k + 3] = x + windX * 0.045;
      pos[k + 4] = y + 1.55;
      pos[k + 5] = z + windZ * 0.045;
    }

    this.lines.geometry.attributes.position.needsUpdate = true;
  }

  dispose() {
    this.lines.geometry.dispose();
    this.material.dispose();
  }
}
