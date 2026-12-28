import * as THREE from 'three';
import { createSoftGlowTexture } from './textures.js';

/**
 * Lightweight pooled particle system for tire smoke, drift sparks, boost puffs,
 * ambient dust, and finish-line confetti.
 */
export class ParticleSystem {
  constructor(scene, maxParticles = 360) {
    this.max = maxParticles;
    this.pool = [];
    this.positions = new Float32Array(maxParticles * 3);
    this.colors = new Float32Array(maxParticles * 3);
    this.sizes = new Float32Array(maxParticles);

    for (let i = 0; i < maxParticles; i++) {
      this.pool.push({
        active: false,
        x: 0,
        y: -999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        size: 1,
        grow: 1,
        gravity: 0,
        r: 1,
        g: 1,
        b: 1,
      });
      this.positions[i * 3 + 1] = -999;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    geo.setAttribute('size', new THREE.BufferAttribute(this.sizes, 1));

    const tex = createSoftGlowTexture('rgba(255,255,255,0.95)', 'rgba(255,255,255,0)');
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        pointTexture: { value: tex },
        pixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      vertexShader: `
        attribute float size;
        attribute vec3 color;
        varying vec3 vColor;
        uniform float pixelRatio;
        void main() {
          vColor = color;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(size * pixelRatio * (260.0 / max(-mvPos.z, 1.0)), 0.0, 96.0);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform sampler2D pointTexture;
        varying vec3 vColor;
        void main() {
          vec4 tex = texture2D(pointTexture, gl_PointCoord);
          if (tex.a < 0.04) discard;
          gl_FragColor = vec4(vColor, tex.a * 0.8);
        }
      `,
      transparent: true,
      depthWrite: false,
    });

    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    scene.add(this.points);
    this.cursor = 0;
  }

  spawn(opts) {
    const p = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % this.max;
    p.active = true;
    p.x = opts.x;
    p.y = opts.y;
    p.z = opts.z;
    p.vx = opts.vx || 0;
    p.vy = opts.vy || 0;
    p.vz = opts.vz || 0;
    p.life = opts.life || 0.5;
    p.maxLife = p.life;
    p.size = opts.size || 1.2;
    p.grow = opts.grow ?? 1.5;
    p.gravity = opts.gravity ?? 0;
    p.r = opts.r ?? 1;
    p.g = opts.g ?? 1;
    p.b = opts.b ?? 1;
  }

  emitSmoke(x, y, z, intensity = 1) {
    const tone = 0.86 + Math.random() * 0.12;
    this.spawn({
      x: x + (Math.random() - 0.5) * 0.35,
      y: y + 0.18,
      z: z + (Math.random() - 0.5) * 0.35,
      vx: (Math.random() - 0.5) * 2.2,
      vy: 1.1 + Math.random() * 1.4,
      vz: (Math.random() - 0.5) * 2.2,
      life: 0.42 + Math.random() * 0.3,
      size: 1.1 + intensity * 0.9,
      grow: 3.4,
      gravity: -0.6,
      r: tone,
      g: tone,
      b: tone * 1.02,
    });
  }

  emitSparks(x, y, z, tier = 1) {
    const count = tier >= 2 ? 3 : 2;
    for (let i = 0; i < count; i++) {
      const blue = tier >= 2 && i % 2 === 0;
      this.spawn({
        x,
        y: y + 0.2,
        z,
        vx: (Math.random() - 0.5) * 7.5,
        vy: 2.8 + Math.random() * 4.2,
        vz: (Math.random() - 0.5) * 7.5,
        life: 0.22 + Math.random() * 0.18,
        size: 0.65 + Math.random() * 0.35,
        grow: -1.4,
        gravity: 13,
        r: blue ? 0.25 : 1.0,
        g: blue ? 0.82 : 0.72,
        b: blue ? 1.0 : 0.15,
      });
    }
  }

  emitConfettiBurst(x, y, z) {
    const palette = [
      [1, 0.2, 0.3],
      [1, 0.82, 0.15],
      [0.2, 0.85, 1],
      [0.2, 0.95, 0.55],
      [1, 1, 1],
    ];
    for (let i = 0; i < 42; i++) {
      const c = palette[i % palette.length];
      this.spawn({
        x: x + (Math.random() - 0.5) * 8,
        y: y + 2 + Math.random() * 3,
        z: z + (Math.random() - 0.5) * 8,
        vx: (Math.random() - 0.5) * 14,
        vy: 7 + Math.random() * 10,
        vz: (Math.random() - 0.5) * 14,
        life: 1.6 + Math.random() * 1.1,
        size: 0.85 + Math.random() * 0.45,
        grow: -0.2,
        gravity: 9.2,
        r: c[0],
        g: c[1],
        b: c[2],
      });
    }
  }

  /**
   * Emits flying carbon/paint crash debris shards + bright glass/metal sparks.
   */
  emitDebris(x, y, z, colorHex = 0xff2e43, intensity = 1) {
    const col = {
      r: ((colorHex >> 16) & 255) / 255,
      g: ((colorHex >> 8) & 255) / 255,
      b: (colorHex & 255) / 255,
    };
    const count = Math.round(10 + intensity * 14);
    for (let i = 0; i < count; i++) {
      const isSpark = i % 3 === 0;
      const isGlass = i % 5 === 0;
      this.spawn({
        x: x + (Math.random() - 0.5) * 1.2,
        y: y + 0.5 + Math.random() * 0.5,
        z: z + (Math.random() - 0.5) * 1.2,
        vx: (Math.random() - 0.5) * (10 + intensity * 14),
        vy: 3.5 + Math.random() * (6 + intensity * 6),
        vz: (Math.random() - 0.5) * (10 + intensity * 14),
        life: isSpark ? 0.35 + Math.random() * 0.25 : 0.75 + Math.random() * 0.65,
        size: isSpark ? 0.7 : 0.52 + Math.random() * 0.42,
        grow: -0.5,
        gravity: isSpark ? 14 : 18,
        r: isSpark ? 1.0 : isGlass ? 0.85 : col.r,
        g: isSpark ? 0.78 : isGlass ? 0.94 : col.g,
        b: isSpark ? 0.25 : isGlass ? 1.0 : col.b,
      });
    }
  }

  /**
   * Emits rising emerald-cyan sparkles around the chassis during repair!
   */
  emitRepairBurst(x, y, z, count = 18) {
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const rad = 1.1 + Math.random() * 1.4;
      const cyan = i % 3 === 0;
      this.spawn({
        x: x + Math.cos(ang) * rad,
        y: y + 0.3 + Math.random() * 0.9,
        z: z + Math.sin(ang) * rad,
        vx: Math.cos(ang) * (1.2 + Math.random() * 1.8),
        vy: 3.4 + Math.random() * 3.8,
        vz: Math.sin(ang) * (1.2 + Math.random() * 1.8),
        life: 0.45 + Math.random() * 0.35,
        size: 0.68 + Math.random() * 0.35,
        grow: -0.4,
        gravity: -2.2,
        r: cyan ? 0.22 : 0.12,
        g: cyan ? 0.95 : 0.92,
        b: cyan ? 0.98 : 0.56,
      });
    }
  }

  update(dt) {
    for (let i = 0; i < this.max; i++) {
      const p = this.pool[i];
      if (!p.active) {
        this.sizes[i] = 0;
        continue;
      }
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this.positions[i * 3 + 1] = -999;
        this.sizes[i] = 0;
        continue;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      const t = p.life / p.maxLife;
      const curSize = Math.max(0.1, p.size + (1 - t) * p.grow);
      this.positions[i * 3] = p.x;
      this.positions[i * 3 + 1] = p.y;
      this.positions[i * 3 + 2] = p.z;
      this.colors[i * 3] = p.r * t;
      this.colors[i * 3 + 1] = p.g * t;
      this.colors[i * 3 + 2] = p.b * t;
      this.sizes[i] = curSize;
    }

    const geo = this.points.geometry;
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
    geo.attributes.size.needsUpdate = true;
  }

  dispose() {
    this.points.geometry.dispose();
    this.material.uniforms.pointTexture.value.dispose();
    this.material.dispose();
  }
}
