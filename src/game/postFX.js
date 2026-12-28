import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

/**
 * Per-object velocity material for half-res motion blur buffer.
 * Encodes 2D screen-space velocity (currentNDC - prevNDC) into RG [0..1] around 0.5 = zero.
 */
export function createVelocityMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uPrevViewProj: { value: new THREE.Matrix4() },
      uPrevRootDelta: { value: new THREE.Matrix4() },
    },
    vertexShader: `
      uniform mat4 uPrevViewProj;
      uniform mat4 uPrevRootDelta;
      varying vec4 vCurrClip;
      varying vec4 vPrevClip;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vec4 curr = projectionMatrix * viewMatrix * worldPos;
        vec4 prev = uPrevViewProj * (uPrevRootDelta * worldPos);
        vCurrClip = curr;
        vPrevClip = prev;
        gl_Position = curr;
      }
    `,
    fragmentShader: `
      varying vec4 vCurrClip;
      varying vec4 vPrevClip;
      void main() {
        vec2 currUv = (vCurrClip.xy / max(vCurrClip.w, 0.0001)) * 0.5 + 0.5;
        vec2 prevUv = (vPrevClip.xy / max(vPrevClip.w, 0.0001)) * 0.5 + 0.5;
        vec2 vel = clamp((currUv - prevUv) * 6.0, vec2(-0.5), vec2(0.5)) + 0.5;
        gl_FragColor = vec4(vel.x, vel.y, 1.0, 1.0);
      }
    `,
  });
}

/**
 * Unified AAA Post-Processing Pipeline:
 *  - Per-Object Motion Blur (from half-res per-car velocity buffer + speed-weighted subtle radial blur)
 *  - Heat Haze Distortion (projected exhaust plumes + sun-baked road horizon shimmer)
 *  - Crepuscular God Rays (20-tap golden-jittered volumetric light shafts from 3D sun position)
 *  - OutputPass (ACES Filmic tone mapping + linear-to-sRGB)
 */
export class PostFXPipeline {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.enabled = true;

    const size = renderer.getSize(new THREE.Vector2());
    const pr = renderer.getPixelRatio();
    const w = Math.max(2, Math.floor(size.x * pr));
    const h = Math.max(2, Math.floor(size.y * pr));

    // Half-resolution velocity buffer (UnsignedByteType works reliably on every WebGL2 GPU)
    this.velRT = new THREE.WebGLRenderTarget(Math.max(2, w >> 1), Math.max(2, h >> 1), {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
    });
    this.velScene = new THREE.Scene();

    // Main composer
    this.composer = new EffectComposer(renderer);
    this.composer.setSize(size.x, size.y);
    this.composer.setPixelRatio(pr);

    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    this.fxPass = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        tVelocity: { value: this.velRT.texture },
        uTime: { value: 0 },
        uSunScreenPos: { value: new THREE.Vector2(0.5, 0.5) },
        uSunVisible: { value: 0.0 },
        uSunColor: { value: new THREE.Color(0xffd28a) },
        uExhaustUv: { value: new THREE.Vector2(0.5, 0.35) },
        uHeatIntensity: { value: 0.35 },
        uMotionBlurStrength: { value: 1.0 },
        uRadialSpeed: { value: 0.0 },
        uGodRayIntensity: { value: 0.42 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform sampler2D tVelocity;
        uniform float uTime;
        uniform vec2 uSunScreenPos;
        uniform float uSunVisible;
        uniform vec3 uSunColor;
        uniform vec2 uExhaustUv;
        uniform float uHeatIntensity;
        uniform float uMotionBlurStrength;
        uniform float uRadialSpeed;
        uniform float uGodRayIntensity;
        varying vec2 vUv;

        float interleavedNoise(vec2 p) {
          return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
        }

        void main() {
          // 1) HEAT HAZE DISTORTION (dual exhaust plumes + sunlit lower asphalt band)
          vec2 uv = vUv;
          vec2 exDelta = uv - uExhaustUv;
          exDelta.x *= 1.45;
          float plumeDist = length(exDelta);
          float plumeMask = (1.0 - smoothstep(0.02, 0.145, plumeDist)) * step(uExhaustUv.y - 0.02, uv.y + 0.05);
          float horizonBand = smoothstep(0.18, 0.46, uv.y) * (1.0 - smoothstep(0.46, 0.62, uv.y));
          float hazeWeight = (plumeMask * (0.45 + uHeatIntensity * 1.15) + horizonBand * 0.18 * uHeatIntensity);

          if (hazeWeight > 0.005) {
            float wave1 = sin(uv.y * 86.0 - uTime * 21.0 + uv.x * 20.0);
            float wave2 = cos(uv.x * 64.0 + uTime * 14.5 - uv.y * 38.0);
            uv += vec2(wave1 * 0.00085 + wave2 * 0.00045, wave2 * 0.00055) * hazeWeight;
            uv = clamp(uv, vec2(0.002), vec2(0.998));
          }

          // 2) PER-OBJECT MOTION BLUR (read RG velocity buffer + subtle high-speed radial drift)
          vec3 velRaw = texture2D(tVelocity, uv).rgb;
          vec2 objVel = vec2(0.0);
          if (velRaw.b > 0.5) {
            objVel = (velRaw.rg - 0.5) / 6.0;
          }
          // Combine exact per-object car velocity with subtle high-speed edge radial motion
          vec2 toCenter = uv - 0.5;
          float edgeMask = smoothstep(0.18, 0.72, length(toCenter));
          vec2 totalVel = objVel * uMotionBlurStrength + toCenter * (uRadialSpeed * edgeMask * 0.028);
          float vLen = length(totalVel);
          if (vLen > 0.032) totalVel *= 0.032 / vLen;

          vec3 col;
          if (vLen > 0.0012) {
            float jitter = interleavedNoise(gl_FragCoord.xy) - 0.5;
            vec3 acc = vec3(0.0);
            const int TAPS = 8;
            for (int i = 0; i < TAPS; i++) {
              float t = (float(i) + 0.5 + jitter * 0.6) / float(TAPS) - 0.5;
              acc += texture2D(tDiffuse, clamp(uv + totalVel * t, vec2(0.002), vec2(0.998))).rgb;
            }
            col = acc / float(TAPS);
          } else {
            col = texture2D(tDiffuse, uv).rgb;
          }

          // 3) CREPUSCULAR GOD RAYS (20-tap jittered volumetric light shafts from 3D sun)
          if (uSunVisible > 0.01 && uGodRayIntensity > 0.01) {
            vec2 rayDir = (uSunScreenPos - uv) * (1.0 / 20.0) * 0.92;
            vec2 sampleUv = uv;
            float j = interleavedNoise(gl_FragCoord.xy + vec2(17.0, 31.0));
            sampleUv += rayDir * j;

            float decay = 1.0;
            vec3 shaftAcc = vec3(0.0);
            for (int i = 0; i < 20; i++) {
              sampleUv += rayDir;
              vec2 clamped = clamp(sampleUv, vec2(0.002), vec2(0.998));
              vec3 sCol = texture2D(tDiffuse, clamped).rgb;
              float luma = dot(sCol, vec3(0.299, 0.587, 0.114));
              // Occlusion mask: bright sky/sun casts glowing rays while dark gantry/trees/cars split them
              float bright = smoothstep(0.56, 1.05, luma);
              float distToSun = 1.0 - smoothstep(0.0, 0.62, length(clamped - uSunScreenPos));
              shaftAcc += sCol * bright * distToSun * decay * 0.068;
              decay *= 0.94;
            }
            col += shaftAcc * uSunColor * uGodRayIntensity * uSunVisible;

            // Subtle horizontal anamorphic sun lens streak
            vec2 sd = abs(vUv - uSunScreenPos);
            float streak = exp(-sd.y * 58.0) * exp(-sd.x * 4.5);
            col += uSunColor * streak * 0.22 * uSunVisible;
          }

          // Subtle warm cinematic framing vignette
          float vig = 1.0 - smoothstep(0.56, 1.24, length(vUv - 0.5) * 1.48);
          col *= mix(0.86, 1.0, vig);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.composer.addPass(this.fxPass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    // Preallocated scratch vectors
    this._sunWorld = new THREE.Vector3();
    this._exhaustWorld = new THREE.Vector3();
    this._camFwd = new THREE.Vector3();
    this._toSun = new THREE.Vector3();
    this._currViewProj = new THREE.Matrix4();
    this._prevViewProj = new THREE.Matrix4();
    this._invRoot = new THREE.Matrix4();
    this._hasPrevCam = false;
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
  }

  setTheme(sunColorHex) {
    this.fxPass.uniforms.uSunColor.value.setHex(sunColorHex);
  }

  resize(width, height, pixelRatio) {
    this.composer.setSize(width, height);
    this.composer.setPixelRatio(pixelRatio);
    const hw = Math.max(2, Math.floor(width * pixelRatio) >> 1);
    const hh = Math.max(2, Math.floor(height * pixelRatio) >> 1);
    this.velRT.setSize(hw, hh);
  }

  /**
   * Renders the half-resolution per-object velocity buffer for moving cars.
   * Each car mesh carries its own velocityMat + prevMVP matrix so rival cars streaking
   * past blur accurately while the camera-locked player car stays razor-sharp!
   */
  renderVelocityPass(carMeshes) {
    const prevRT = this.renderer.getRenderTarget();
    const prevClearColor = this.renderer.getClearColor(new THREE.Color());
    const prevClearAlpha = this.renderer.getClearAlpha();

    // Neutral gray (0.5, 0.5, 0.0) = static background with zero object velocity flag
    this.renderer.setClearColor(new THREE.Color(0.5, 0.5, 0.0), 1.0);
    this.renderer.setRenderTarget(this.velRT);
    this.renderer.clear(true, true, false);

    // Swap materials on each car temporarily to render exact per-object velocity vectors
    const saved = [];
    this._currViewProj.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    if (!this._hasPrevCam) {
      this._prevViewProj.copy(this._currViewProj);
      this._hasPrevCam = true;
    }

    for (const cm of carMeshes) {
      if (!cm.velocityMat) continue;
      cm.root.updateMatrixWorld(true);
      if (!cm.prevRootMatrix) {
        cm.prevRootMatrix = cm.root.matrixWorld.clone();
      }
      this._invRoot.copy(cm.root.matrixWorld).invert();
      cm.velocityMat.uniforms.uPrevViewProj.value.copy(this._prevViewProj);
      cm.velocityMat.uniforms.uPrevRootDelta.value.multiplyMatrices(cm.prevRootMatrix, this._invRoot);

      cm.root.traverse((obj) => {
        if (!obj.isMesh || !obj.visible || obj.userData.skipVelocity) return;
        saved.push({ obj, mat: obj.material });
        obj.material = cm.velocityMat;
      });
    }

    const hiddenSceneChildren = [];
    const carRoots = new Set(carMeshes.map((cm) => cm.root));
    for (const child of this.scene.children) {
      if (!carRoots.has(child) && child.visible) {
        child.visible = false;
        hiddenSceneChildren.push(child);
      }
    }

    this.renderer.render(this.scene, this.camera);

    // Restore scene visibility & car materials immediately
    for (const child of hiddenSceneChildren) child.visible = true;
    for (const item of saved) item.obj.material = item.mat;

    // Store current matrices for next frame
    this._prevViewProj.copy(this._currViewProj);
    for (const cm of carMeshes) {
      if (cm.prevRootMatrix) cm.prevRootMatrix.copy(cm.root.matrixWorld);
    }

    this.renderer.setClearColor(prevClearColor, prevClearAlpha);
    this.renderer.setRenderTarget(prevRT);
  }

  render({ timeSec, sunDir, playerCar, carMeshes, qualityMode }) {
    if (!this.enabled || qualityMode === 'balanced') {
      this.renderer.render(this.scene, this.camera);
      return;
    }

    // Update sun screen coordinates for volumetric God Rays
    this.camera.getWorldDirection(this._camFwd);
    this._toSun.copy(sunDir).normalize();
    const sunDot = this._camFwd.dot(this._toSun);
    this._sunWorld.copy(this.camera.position).addScaledVector(this._toSun, 600);
    const sunNdc = this._sunWorld.project(this.camera);
    const sunVis = THREE.MathUtils.clamp((sunDot - 0.12) * 2.2, 0, 1);
    this.fxPass.uniforms.uSunScreenPos.value.set(sunNdc.x * 0.5 + 0.5, sunNdc.y * 0.5 + 0.5);
    this.fxPass.uniforms.uSunVisible.value = sunVis;

    // Update exhaust plume screen position for Heat Haze Distortion
    if (playerCar) {
      const sinY = Math.sin(playerCar.yaw);
      const cosY = Math.cos(playerCar.yaw);
      this._exhaustWorld.set(
        playerCar.x - sinY * 2.6,
        playerCar.y + 0.45,
        playerCar.z - cosY * 2.6
      );
      const exNdc = this._exhaustWorld.project(this.camera);
      this.fxPass.uniforms.uExhaustUv.value.set(exNdc.x * 0.5 + 0.5, exNdc.y * 0.5 + 0.5);
      const spdNorm = Math.min(1, Math.abs(playerCar.speed) / playerCar.spec.maxSpeed);
      this.fxPass.uniforms.uHeatIntensity.value =
        playerCar.boostTimer > 0 ? 1.35 : 0.25 + spdNorm * 0.52;
      this.fxPass.uniforms.uRadialSpeed.value =
        playerCar.boostTimer > 0 ? 1.0 : Math.max(0, (spdNorm - 0.55) / 0.45) * 0.72;
    }

    this.fxPass.uniforms.uTime.value = timeSec;

    // Run half-res per-object velocity pass first
    this.renderVelocityPass(carMeshes);

    // Run full EffectComposer (RenderPass -> Motion Blur + Heat Haze + God Rays -> OutputPass)
    this.composer.render();
  }

  dispose() {
    this.velRT.dispose();
    this.composer.dispose?.();
  }
}
