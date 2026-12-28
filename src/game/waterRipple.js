import * as THREE from 'three';

/**
 * Real-time GPU Ping-Pong 2D Wave-Equation Ripple Simulation.
 * Supports HalfFloatType render targets when available (WebGL2 + color buffer float),
 * gracefully falling back to analytic multi-wave ripples on limited devices.
 *
 * Drives both the Coastal Sunset ocean swells/ripples AND shallow reflective
 * track-edge rain puddles that splash outward as cars blast across them!
 */
export class WaterRippleSim {
  constructor(renderer, size = 128) {
    this.renderer = renderer;
    this.size = size;
    this.supported = this.checkFloatSupport(renderer);

    this.orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadGeo = new THREE.PlaneGeometry(2, 2);
    this.simScene = new THREE.Scene();

    this.dropQueue = [];
    this.lastRainTime = 0;

    if (this.supported) {
      const rtOpts = {
        type: THREE.HalfFloatType,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        wrapS: THREE.ClampToEdgeWrapping,
        wrapT: THREE.ClampToEdgeWrapping,
        depthBuffer: false,
        stencilBuffer: false,
      };
      this.rtA = new THREE.WebGLRenderTarget(size, size, rtOpts);
      this.rtB = new THREE.WebGLRenderTarget(size, size, rtOpts);
      this.rtOut = new THREE.WebGLRenderTarget(size, size, rtOpts);

      this.simMat = new THREE.ShaderMaterial({
        uniforms: {
          tPrev: { value: null },
          tCurr: { value: null },
          uTexel: { value: new THREE.Vector2(1 / size, 1 / size) },
          uDamping: { value: 0.968 },
          uDrop: { value: new THREE.Vector4(-10, -10, 0.04, 0.0) },
          uDrop2: { value: new THREE.Vector4(-10, -10, 0.04, 0.0) },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = vec4(position.xy, 0.0, 1.0);
          }
        `,
        fragmentShader: `
          uniform sampler2D tPrev;
          uniform sampler2D tCurr;
          uniform vec2 uTexel;
          uniform float uDamping;
          uniform vec4 uDrop;   // xy=uv, z=radius, w=strength
          uniform vec4 uDrop2;
          varying vec2 vUv;

          void main() {
            float prev = texture2D(tPrev, vUv).r;
            float l = texture2D(tCurr, vUv - vec2(uTexel.x, 0.0)).r;
            float r = texture2D(tCurr, vUv + vec2(uTexel.x, 0.0)).r;
            float d = texture2D(tCurr, vUv - vec2(0.0, uTexel.y)).r;
            float u = texture2D(tCurr, vUv + vec2(0.0, uTexel.y)).r;

            float next = (l + r + u + d) * 0.5 - prev;
            next *= uDamping;

            if (uDrop.w != 0.0) {
              float dist = length(vUv - uDrop.xy);
              float ring = max(0.0, 1.0 - dist / uDrop.z);
              next += smoothstep(0.0, 1.0, ring) * uDrop.w;
            }
            if (uDrop2.w != 0.0) {
              float dist2 = length(vUv - uDrop2.xy);
              float ring2 = max(0.0, 1.0 - dist2 / uDrop2.z);
              next += smoothstep(0.0, 1.0, ring2) * uDrop2.w;
            }

            // Soft edge absorption so borders never reflect harshly
            float edge = smoothstep(0.0, 0.06, vUv.x) * smoothstep(0.0, 0.06, 1.0 - vUv.x)
                       * smoothstep(0.0, 0.06, vUv.y) * smoothstep(0.0, 0.06, 1.0 - vUv.y);
            next = clamp(next * edge, -1.5, 1.5);
            gl_FragColor = vec4(next, next, next, 1.0);
          }
        `,
      });
      this.simQuad = new THREE.Mesh(this.quadGeo, this.simMat);
      this.simScene.add(this.simQuad);
    }
  }

  checkFloatSupport(renderer) {
    if (!renderer.capabilities.isWebGL2) return false;
    const gl = renderer.getContext();
    return Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  }

  addDrop(u, v, radius = 0.045, strength = 0.45) {
    if (!this.supported || this.dropQueue.length > 10) return;
    if (u < 0.04 || u > 0.96 || v < 0.04 || v > 0.96) return;
    this.dropQueue.push([u, v, radius, strength]);
  }

  getHeightTexture() {
    return this.supported ? this.rtOut.texture : null;
  }

  step(timeSec) {
    if (!this.supported) return;

    // Gentle ambient wind/rain drips so ripple surface is always alive
    if (timeSec - this.lastRainTime > 0.22) {
      this.lastRainTime = timeSec;
      this.addDrop(0.12 + Math.random() * 0.76, 0.12 + Math.random() * 0.76, 0.032, 0.16);
    }

    const d1 = this.dropQueue.shift();
    const d2 = this.dropQueue.shift();
    if (d1) this.simMat.uniforms.uDrop.value.set(d1[0], d1[1], d1[2], d1[3]);
    else this.simMat.uniforms.uDrop.value.set(-10, -10, 0.04, 0);
    if (d2) this.simMat.uniforms.uDrop2.value.set(d2[0], d2[1], d2[2], d2[3]);
    else this.simMat.uniforms.uDrop2.value.set(-10, -10, 0.04, 0);

    this.simMat.uniforms.tPrev.value = this.rtA.texture;
    this.simMat.uniforms.tCurr.value = this.rtB.texture;

    const prevRT = this.renderer.getRenderTarget();
    const prevAutoClear = this.renderer.autoClear;
    this.renderer.autoClear = false;
    this.renderer.setRenderTarget(this.rtOut);
    this.renderer.render(this.simScene, this.orthoCam);
    this.renderer.setRenderTarget(prevRT);
    this.renderer.autoClear = prevAutoClear;

    // Rotate ping-pong buffer triple
    const tmp = this.rtA;
    this.rtA = this.rtB;
    this.rtB = this.rtOut;
    this.rtOut = tmp;
  }

  dispose() {
    this.quadGeo.dispose();
    if (this.supported) {
      this.simMat.dispose();
      this.rtA.dispose();
      this.rtB.dispose();
      this.rtOut.dispose();
    }
  }
}

/**
 * Creates a Fresnel-reflective rippling water material powered by the live GPU heightfield.
 */
export function createRipplingWaterMaterial({ rippleSim, sunDir, skyColor, waterColor, sunColor, opacity = 1.0, uvTile = 1.0, isPuddle = false }) {
  return new THREE.ShaderMaterial({
    transparent: opacity < 0.99 || isPuddle,
    depthWrite: !isPuddle,
    uniforms: {
      tRipple: { value: rippleSim.getHeightTexture() },
      uHasRippleTex: { value: rippleSim.supported ? 1.0 : 0.0 },
      uTime: { value: 0 },
      uSunDir: { value: sunDir.clone().normalize() },
      uSkyColor: { value: new THREE.Color(skyColor) },
      uWaterColor: { value: new THREE.Color(waterColor) },
      uSunColor: { value: new THREE.Color(sunColor) },
      uOpacity: { value: opacity },
      uUvTile: { value: uvTile },
      uIsPuddle: { value: isPuddle ? 1.0 : 0.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      uniform float uTime;
      uniform float uIsPuddle;
      void main() {
        vUv = uv;
        vec3 p = position;
        if (uIsPuddle < 0.5) {
          p.y += sin(p.x * 0.025 + uTime * 1.1) * 0.22 + cos(p.z * 0.032 + uTime * 0.85) * 0.18;
        }
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform sampler2D tRipple;
      uniform float uHasRippleTex;
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSkyColor;
      uniform vec3 uWaterColor;
      uniform vec3 uSunColor;
      uniform float uOpacity;
      uniform float uUvTile;
      uniform float uIsPuddle;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      float waveHeight(vec2 uv) {
        vec2 ruv = fract(uv * uUvTile);
        float sim = 0.0;
        if (uHasRippleTex > 0.5) {
          sim = texture2D(tRipple, ruv).r * (uIsPuddle > 0.5 ? 1.45 : 0.9);
        }
        // Subtle ambient swell waves overlaid with live GPU ripple sim
        float w1 = sin(uv.x * 26.0 * uUvTile + uTime * 1.8) * 0.04;
        float w2 = cos(uv.y * 31.0 * uUvTile - uTime * 1.4) * 0.035;
        return sim + (uIsPuddle > 0.5 ? (w1 + w2) * 0.25 : (w1 + w2));
      }

      void main() {
        // Soft organic puddle silhouette edge fade
        float alpha = uOpacity;
        if (uIsPuddle > 0.5) {
          vec2 p = vUv - 0.5;
          float n = sin(p.x * 13.0) * 0.06 + cos(p.y * 15.0 + 1.2) * 0.06;
          float dist = length(p) + n;
          alpha *= 1.0 - smoothstep(0.32, 0.49, dist);
          if (alpha < 0.02) discard;
        }

        float e = 0.012 / max(uUvTile, 0.5);
        float hL = waveHeight(vUv - vec2(e, 0.0));
        float hR = waveHeight(vUv + vec2(e, 0.0));
        float hD = waveHeight(vUv - vec2(0.0, e));
        float hU = waveHeight(vUv + vec2(0.0, e));
        vec3 N = normalize(vec3((hL - hR) * (uIsPuddle > 0.5 ? 3.2 : 2.5), 1.0, (hD - hU) * (uIsPuddle > 0.5 ? 3.2 : 2.5)));

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);
        float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), uIsPuddle > 0.5 ? 2.4 : 3.2);
        fresnel = clamp(fresnel * 0.92 + (uIsPuddle > 0.5 ? 0.35 : 0.1), 0.0, 1.0);

        vec3 H = normalize(L + V);
        float spec = pow(max(dot(N, H), 0.0), uIsPuddle > 0.5 ? 90.0 : 120.0) * 1.9;
        float broadSpec = pow(max(dot(N, H), 0.0), 18.0) * 0.25;

        // Bright sun reflection path + subtle ripple ring highlight
        float crest = smoothstep(0.08, 0.36, abs(hR - hL) + abs(hU - hD));
        vec3 col = mix(uWaterColor, uSkyColor, fresnel);
        col += uSunColor * (spec + broadSpec);
        col += vec3(0.85, 0.92, 1.0) * crest * (uIsPuddle > 0.5 ? 0.24 : 0.18);

        gl_FragColor = vec4(col, alpha * (uIsPuddle > 0.5 ? (0.45 + fresnel * 0.5) : 1.0));
      }
    `,
  });
}
