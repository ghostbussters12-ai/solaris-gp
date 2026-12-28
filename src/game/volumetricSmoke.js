import * as THREE from 'three';

/**
 * Volumetric Billowy Tire & Exhaust Smoke System.
 * Renders instanced camera-facing quads running a multi-octave turbulent fBM shader
 * with directional Henyey-Greenstein sun scattering (warm sunlit rim crowns + cool
 * ambient shadow cores) so drift smoke reads like thick 3D cloud volumes.
 */
export class VolumetricSmokeSystem {
  constructor(scene, sunDir, sunColor = 0xffd2a1, shadowColor = 0x525d7a, maxPuffs = 96) {
    this.max = maxPuffs;
    this.cursor = 0;
    this.puffs = [];

    const baseGeo = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = baseGeo.index;
    geo.attributes.position = baseGeo.attributes.position;
    geo.attributes.uv = baseGeo.attributes.uv;

    this.offsets = new Float32Array(maxPuffs * 3);
    this.params = new Float32Array(maxPuffs * 4); // scale, ageNorm, seed, heatGlow
    for (let i = 0; i < maxPuffs; i++) {
      this.puffs.push({
        active: false,
        x: 0,
        y: -999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        baseSize: 1,
        grow: 3,
        seed: Math.random() * 100,
        heat: 0,
      });
      this.offsets[i * 3 + 1] = -999;
    }

    this.offsetAttr = new THREE.InstancedBufferAttribute(this.offsets, 3);
    this.paramAttr = new THREE.InstancedBufferAttribute(this.params, 4);
    this.offsetAttr.setUsage(THREE.DynamicDrawUsage);
    this.paramAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aOffset', this.offsetAttr);
    geo.setAttribute('aParam', this.paramAttr);
    geo.instanceCount = maxPuffs;

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: sunDir.clone().normalize() },
        uSunColor: { value: new THREE.Color(sunColor) },
        uShadowColor: { value: new THREE.Color(shadowColor) },
      },
      vertexShader: `
        attribute vec3 aOffset;
        attribute vec4 aParam; // x=scale, y=age(0..1), z=seed, w=heatGlow
        varying vec2 vUv;
        varying vec4 vParam;
        varying vec3 vWorldPos;
        void main() {
          vUv = uv;
          vParam = aParam;
          float s = aParam.x;
          vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          vec3 worldPos = aOffset + (camRight * position.x + camUp * position.y) * s;
          if (s <= 0.01) worldPos = vec3(0.0, -999.0, 0.0);
          vWorldPos = worldPos;
          gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uShadowColor;
        varying vec2 vUv;
        varying vec4 vParam;
        varying vec3 vWorldPos;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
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
            p = p * 2.03 + vec2(1.7, 9.2);
            a *= 0.5;
          }
          return v;
        }

        void main() {
          float age = vParam.y;
          float seed = vParam.z;
          float heat = vParam.w;
          vec2 c = vUv - 0.5;
          float r = length(c) * 2.0;
          if (r > 1.0) discard;

          // Swirling billow turbulence
          float spin = (uTime * 0.45 + age * 1.4) * (mod(seed, 2.0) > 1.0 ? 1.0 : -1.0);
          float cs = cos(spin);
          float sn = sin(spin);
          vec2 rc = mat2(cs, -sn, sn, cs) * c;

          float n1 = fbm(rc * 3.8 + vec2(seed, uTime * 0.25));
          float n2 = fbm(rc * 7.2 - vec2(uTime * 0.35, seed * 0.7));
          float density = clamp((1.0 - r * r) * (0.45 + n1 * 0.72 + (n2 - 0.5) * 0.28), 0.0, 1.0);
          density = smoothstep(0.14, 0.78, density);

          // Fade in quickly, dissipate smoothly
          float env = smoothstep(0.0, 0.14, age) * (1.0 - smoothstep(0.28, 1.0, age));
          float alpha = density * env * 0.36;
          if (alpha < 0.02) discard;

          // Fake volumetric sphere normal + directional sun lighting + HG forward scatter
          vec3 N = normalize(vec3(c.x * 1.8, c.y * 1.8, sqrt(max(0.0, 1.0 - r * r))));
          vec3 L = normalize(uSunDir);
          vec3 V = normalize(cameraPosition - vWorldPos);
          float wrapLight = clamp(dot(N, L) * 0.55 + 0.45, 0.0, 1.0);
          float hg = pow(clamp(dot(-V, L), 0.0, 1.0), 3.0) * 0.48;
          // Darker inner optical thickness core
          float thickness = smoothstep(0.0, 0.85, density);
          vec3 col = mix(uShadowColor, vec3(0.95, 0.94, 0.92), wrapLight * (1.0 - thickness * 0.22));
          col += uSunColor * (hg + pow(wrapLight, 2.0) * 0.24);
          // Warm exhaust / tire spark bounce lighting inside young puffs
          col += vec3(1.0, 0.52, 0.14) * heat * (1.0 - age) * 0.55;

          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    scene.add(this.mesh);
    baseGeo.dispose();
  }

  emit(x, y, z, intensity = 1, heatGlow = 0) {
    const p = this.puffs[this.cursor];
    this.cursor = (this.cursor + 1) % this.max;
    p.active = true;
    p.x = x + (Math.random() - 0.5) * 0.4;
    p.y = y + 0.42;
    p.z = z + (Math.random() - 0.5) * 0.4;
    p.vx = (Math.random() - 0.5) * 1.9;
    p.vy = 1.4 + Math.random() * 1.5;
    p.vz = (Math.random() - 0.5) * 1.9;
    p.life = 0.72 + Math.random() * 0.52;
    p.maxLife = p.life;
    p.baseSize = 1.3 + intensity * 0.85;
    p.grow = 3.8 + intensity * 1.4;
    p.seed = Math.random() * 90;
    p.heat = heatGlow;
  }

  update(dt, timeSec) {
    this.material.uniforms.uTime.value = timeSec;
    for (let i = 0; i < this.max; i++) {
      const p = this.puffs[i];
      if (!p.active) {
        this.params[i * 4] = 0;
        continue;
      }
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this.params[i * 4] = 0;
        this.offsets[i * 3 + 1] = -999;
        continue;
      }
      const age = 1.0 - p.life / p.maxLife;
      p.vx *= Math.exp(-dt * 1.6);
      p.vz *= Math.exp(-dt * 1.6);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      this.offsets[i * 3] = p.x;
      this.offsets[i * 3 + 1] = p.y;
      this.offsets[i * 3 + 2] = p.z;
      this.params[i * 4] = p.baseSize + age * p.grow;
      this.params[i * 4 + 1] = age;
      this.params[i * 4 + 2] = p.seed;
      this.params[i * 4 + 3] = p.heat;
    }
    this.offsetAttr.needsUpdate = true;
    this.paramAttr.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
