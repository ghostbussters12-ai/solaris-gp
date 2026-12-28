import * as THREE from 'three';

/**
 * Safely chains a custom shader patch onto a material AFTER CSM.setupMaterial()
 * so cascaded shadow map chunks and custom GLSL shaders coexist cleanly.
 */
export function chainOnBeforeCompile(mat, cacheKey, patchFn) {
  const prev = mat.onBeforeCompile;
  const prevKey = typeof mat.customProgramCacheKey === 'function' ? mat.customProgramCacheKey() : '';
  mat.customProgramCacheKey = () => `${prevKey}|${cacheKey}`;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prev && prev !== mat.onBeforeCompile) {
      prev(shader, renderer);
    }
    patchFn(shader, renderer);
  };
  mat.needsUpdate = true;
}

/**
 * 1) CLEARCOAT METALLIC FLAKE SHADER
 * Injects ultra-fine automotive metallic micro-flakes directly beneath the mirror clearcoat.
 * Masked by actual scene lighting luminance so shaded panels remain silky-smooth while
 * sunlit bodywork curves glimmer authentically without salt-and-pepper speckle noise.
 */
export function applyClearcoatFlakeShader(mat, flakeColorHex = 0xffe8b0, flakeScale = 620.0, flakeStrength = 0.11) {
  const flakeColor = new THREE.Color(flakeColorHex);
  chainOnBeforeCompile(mat, `flake-${flakeColorHex}-${flakeScale}`, (shader) => {
    shader.uniforms.uFlakeColor = { value: flakeColor };
    shader.uniforms.uFlakeScale = { value: flakeScale };
    shader.uniforms.uFlakeStrength = { value: flakeStrength };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vFlakeObjPos;
        varying vec3 vFlakeWorldPos;
        varying vec3 vFlakeWorldNormal;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vFlakeObjPos = position;
        vFlakeWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vFlakeWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uFlakeColor;
        uniform float uFlakeScale;
        uniform float uFlakeStrength;
        varying vec3 vFlakeObjPos;
        varying vec3 vFlakeWorldPos;
        varying vec3 vFlakeWorldNormal;

        vec3 flakeHash33(vec3 p) {
          p = fract(p * vec3(0.1031, 0.1030, 0.0973));
          p += dot(p, p.yxz + 33.33);
          return fract((p.xxy + p.yxx) * p.zyx) - 0.5;
        }`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          // Ultra-fine subtle metallic flake micro-normal under clearcoat
          vec3 rnd = flakeHash33(floor(vFlakeObjPos * uFlakeScale));
          normal = normalize(normal + rnd * (uFlakeStrength * 0.24));
        }`
      )
      .replace(
        '#include <dithering_fragment>',
        `{
          vec3 viewDirW = normalize(cameraPosition - vFlakeWorldPos);
          vec3 surfN = normalize(vFlakeWorldNormal);
          // Fade flake sparkle with camera distance so far views stay silky clean
          float camDist = length(cameraPosition - vFlakeWorldPos);
          float nearFade = 1.0 - smoothstep(10.0, 42.0, camDist);
          float baseLuma = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
          // Only glint on actually lit panels near specular highlights (never noisy shadows!)
          float litMask = smoothstep(0.08, 0.42, baseLuma);
          vec3 fN = normalize(surfN + flakeHash33(floor(vFlakeObjPos * uFlakeScale)) * 0.55);
          vec3 halfKey = normalize(viewDirW + normalize(vec3(0.45, 0.52, -0.72)));
          float glint = pow(max(dot(fN, halfKey), 0.0), 64.0);
          float fresnelCoat = pow(1.0 - clamp(dot(surfN, viewDirW), 0.0, 1.0), 3.0);
          // Delicate clearcoat pearlescent edge tint + pinpoint metallic sparkles
          gl_FragColor.rgb += uFlakeColor * glint * litMask * nearFade * uFlakeStrength * 1.15;
          gl_FragColor.rgb += uFlakeColor * fresnelCoat * litMask * 0.07;
        }
        #include <dithering_fragment>`
      );
  });
}

/**
 * 2) STEEP PARALLAX OCCLUSION MAPPING (POM)
 * Computes a fragment cotangent-frame TBN using dFdx/dFdy (zero precomputed tangent attributes
 * needed!) and ray-marches the heightmap with adaptive layers + binary refinement.
 */
export function applyParallaxOcclusionShader(mat, heightTex, scale = 0.042, minLayers = 6, maxLayers = 14) {
  chainOnBeforeCompile(mat, `pom-${scale}-${maxLayers}`, (shader) => {
    shader.uniforms.uPomHeight = { value: heightTex };
    shader.uniforms.uPomScale = { value: scale };
    shader.uniforms.uPomMinLayers = { value: minLayers };
    shader.uniforms.uPomMaxLayers = { value: maxLayers };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vPomUv;
        varying vec3 vPomWorldPos;
        varying vec3 vPomWorldNormal;`
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        vPomUv = uv;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 pomWp = vec4(transformed, 1.0);
        vec3 pomWn = objectNormal;
        #ifdef USE_INSTANCING
          pomWp = instanceMatrix * pomWp;
          pomWn = mat3(instanceMatrix) * pomWn;
        #endif
        vPomWorldPos = (modelMatrix * pomWp).xyz;
        vPomWorldNormal = normalize(mat3(modelMatrix) * pomWn);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uPomHeight;
        uniform float uPomScale;
        uniform float uPomMinLayers;
        uniform float uPomMaxLayers;
        varying vec2 vPomUv;
        varying vec3 vPomWorldPos;
        varying vec3 vPomWorldNormal;

        vec2 computePomUv(vec2 texCoords, vec3 worldPos, vec3 geomNormal) {
          float dist = length(cameraPosition - worldPos);
          // Fade POM cleanly far from camera to keep frame rate silky & prevent aliasing
          float fade = 1.0 - smoothstep(38.0, 145.0, dist);
          if (fade <= 0.01) return texCoords;

          vec3 dp1 = dFdx(worldPos);
          vec3 dp2 = dFdy(worldPos);
          vec2 duv1 = dFdx(texCoords);
          vec2 duv2 = dFdy(texCoords);

          vec3 N = normalize(geomNormal);
          vec3 dp2perp = cross(dp2, N);
          vec3 dp1perp = cross(N, dp1);
          vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
          vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
          float invmax = inversesqrt(max(dot(T, T), dot(B, B)) + 1e-6);
          T *= invmax;
          B *= invmax;

          vec3 viewW = normalize(cameraPosition - worldPos);
          vec3 viewTS = vec3(dot(viewW, T), dot(viewW, B), dot(viewW, N));

          float layers = mix(uPomMaxLayers, uPomMinLayers, clamp(abs(viewTS.z), 0.0, 1.0));
          float layerDepth = 1.0 / layers;
          vec2 P = (viewTS.xy / max(abs(viewTS.z), 0.24)) * (uPomScale * fade);
          P = clamp(P, vec2(-0.075), vec2(0.075));
          vec2 deltaUv = P / layers;

          vec2 curUv = texCoords;
          float curLayer = 0.0;
          float curDepth = 1.0 - texture2D(uPomHeight, curUv).r;

          for (int i = 0; i < 16; i++) {
            if (float(i) >= layers || curLayer >= curDepth) break;
            curUv -= deltaUv;
            curDepth = 1.0 - texture2D(uPomHeight, curUv).r;
            curLayer += layerDepth;
          }

          // Binary interpolation refinement between previous & hit step
          vec2 prevUv = curUv + deltaUv;
          float afterD = curDepth - curLayer;
          float beforeD = (1.0 - texture2D(uPomHeight, prevUv).r) - curLayer + layerDepth;
          float weight = clamp(afterD / max(afterD - beforeD, 1e-4), 0.0, 1.0);
          return mix(curUv, prevUv, weight);
        }`
      )
      .replace(
        '#include <map_fragment>',
        `vec2 pomMapUv = vPomUv;
        #ifdef USE_MAP
          pomMapUv = computePomUv(vMapUv, vPomWorldPos, vPomWorldNormal);
          vec4 sampledDiffuseColor = texture2D(map, pomMapUv);
          diffuseColor *= sampledDiffuseColor;
          // Depth-driven cavity darkening for crisp stone/aggregate self-shadowing
          float pomDepthSample = texture2D(uPomHeight, pomMapUv).r;
          diffuseColor.rgb *= mix(0.72, 1.1, pomDepthSample);
        #endif`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP_TANGENTSPACE
          vec3 mapN = texture2D( normalMap, pomMapUv ).xyz * 2.0 - 1.0;
          #if defined( USE_PACKED_NORMALMAP )
            mapN = vec3( mapN.xy, sqrt( saturate( 1.0 - dot( mapN.xy, mapN.xy ) ) ) );
          #endif
          mapN.xy *= normalScale;
          normal = normalize( tbn * mapN );
        #endif`
      );
  });
}

/**
 * 3) LEAF TRANSLUCENCY (SUBSURFACE SCATTERING) + GPU WIND SWAY
 * Lights foliage canopies warmly from behind when facing the golden sun, while gently swaying
 * branches/fronds in the breeze with zero CPU overhead.
 */
export function applyLeafTranslucencyShader(mat, sunDirVec, sssColorHex, uTime) {
  const sssColor = new THREE.Color(sssColorHex);
  const sunDir = sunDirVec.clone().normalize();
  chainOnBeforeCompile(mat, `leaf-sss-${sssColorHex}`, (shader) => {
    shader.uniforms.uLeafTime = uTime;
    shader.uniforms.uLeafSunDir = { value: sunDir };
    shader.uniforms.uLeafSssColor = { value: sssColor };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uLeafTime;
        varying vec3 vLeafWorldPos;
        varying vec3 vLeafWorldNormal;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 leafWp = vec4(transformed, 1.0);
        vec3 leafWn = objectNormal;
        #ifdef USE_INSTANCING
          leafWp = instanceMatrix * leafWp;
          leafWn = mat3(instanceMatrix) * leafWn;
        #endif
        leafWp = modelMatrix * leafWp;
        float swayAmt = clamp(transformed.y * 0.08 + 0.16, 0.0, 0.72);
        transformed.x += sin(uLeafTime * 1.45 + leafWp.x * 0.18 + leafWp.z * 0.14) * swayAmt * 0.34;
        transformed.z += cos(uLeafTime * 1.2 + leafWp.z * 0.21 + leafWp.x * 0.11) * swayAmt * 0.26;
        vLeafWorldPos = leafWp.xyz;
        vLeafWorldNormal = normalize(mat3(modelMatrix) * leafWn);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uLeafSunDir;
        uniform vec3 uLeafSssColor;
        varying vec3 vLeafWorldPos;
        varying vec3 vLeafWorldNormal;`
      )
      .replace(
        '#include <dithering_fragment>',
        `{
          vec3 V = normalize(cameraPosition - vLeafWorldPos);
          vec3 L = normalize(uLeafSunDir);
          vec3 NW = normalize(vLeafWorldNormal);
          // Back-lit subsurface transmission through thin chlorophyll leaves
          float backScatter = pow(clamp(dot(-V, L), 0.0, 1.0), 2.8);
          float wrap = clamp(dot(NW, -L) * 0.5 + 0.5, 0.0, 1.0);
          float rim = pow(1.0 - clamp(abs(dot(NW, V)), 0.0, 1.0), 2.0);
          float sss = (backScatter * 1.05 + wrap * 0.32 + rim * 0.25);
          gl_FragColor.rgb += uLeafSssColor * gl_FragColor.rgb * sss * 1.28;
        }
        #include <dithering_fragment>`
      );
  });
}

/**
 * 4) WIND-RIPPLED RACING FLAG SHADER
 * Animates trackside flags & grandstand pennants cleanly on the GPU.
 */
export function applyFlagWaveShader(mat, uTime, amplitude = 0.24) {
  chainOnBeforeCompile(mat, `flag-wave-${amplitude}`, (shader) => {
    shader.uniforms.uFlagTime = uTime;
    shader.uniforms.uFlagAmp = { value: amplitude };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uFlagTime;
        uniform float uFlagAmp;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float pin = clamp(uv.x, 0.0, 1.0);
        transformed.z += sin(uFlagTime * 5.2 + pin * 5.5 + position.y * 1.8) * uFlagAmp * pin;
        transformed.y += cos(uFlagTime * 3.8 + pin * 4.2) * uFlagAmp * 0.18 * pin;`
      );
  });
}
