import * as THREE from 'three';
import { createCarShadowTexture } from './textures.js';
import {
  createBrakeRotorTexture,
  createCarbonFiberPBR,
  createHoneycombGrilleTexture,
  createRaceNumberTexture,
  createSunstripTexture,
  createTireSidewallTexture,
  createTireTreadPBR,
} from './pbrAssets.js';
import { applyClearcoatFlakeShader } from './shaders.js';
import { createVelocityMaterial } from './postFX.js';

let sharedShadowTex = null;
let sharedCarbon = null;
let sharedTirePBR = null;
let sharedSidewallTex = null;
let sharedRotorTex = null;
let sharedGrilleTex = null;
let sharedSunstrip = null;

function getSharedAssets() {
  if (!sharedShadowTex) {
    sharedShadowTex = createCarShadowTexture();
    sharedShadowTex.userData = { shared: true };
  }
  if (!sharedCarbon) {
    sharedCarbon = createCarbonFiberPBR(128);
    sharedCarbon.map.userData = { shared: true };
    sharedCarbon.normalMap.userData = { shared: true };
    sharedCarbon.roughnessMap.userData = { shared: true };
  }
  if (!sharedTirePBR) {
    sharedTirePBR = createTireTreadPBR(128);
    sharedTirePBR.map.userData = { shared: true };
    sharedTirePBR.normalMap.userData = { shared: true };
    sharedTirePBR.roughnessMap.userData = { shared: true };
  }
  if (!sharedSidewallTex) {
    sharedSidewallTex = createTireSidewallTexture(256);
    sharedSidewallTex.userData = { shared: true };
  }
  if (!sharedRotorTex) {
    sharedRotorTex = createBrakeRotorTexture(256);
    sharedRotorTex.userData = { shared: true };
  }
  if (!sharedGrilleTex) {
    sharedGrilleTex = createHoneycombGrilleTexture(128);
    sharedGrilleTex.userData = { shared: true };
  }
  if (!sharedSunstrip) {
    sharedSunstrip = createSunstripTexture('SOLARIS GP');
    sharedSunstrip.userData = { shared: true };
  }
  return {
    shadow: sharedShadowTex,
    carbon: sharedCarbon,
    tire: sharedTirePBR,
    sidewall: sharedSidewallTex,
    rotor: sharedRotorTex,
    grille: sharedGrilleTex,
    sunstrip: sharedSunstrip,
  };
}

/**
 * Smooth Catmull-Rom / piecewise cubic interpolation helper over control points [ [z, val], ... ].
 */
function evalProfile(pts, z) {
  if (z <= pts[0][0]) return pts[0][1];
  const last = pts[pts.length - 1];
  if (z >= last[0]) return last[1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [z0, v0] = pts[i];
    const [z1, v1] = pts[i + 1];
    if (z >= z0 && z <= z1) {
      const t = (z - z0) / Math.max(1e-5, z1 - z0);
      const s = t * t * (3 - 2 * t); // smooth Hermite blend
      return v0 + (v1 - v0) * s;
    }
  }
  return last[1];
}

/**
 * Generates distinct photorealistic exotic supercar proportions per class.
 */
function getCarSilhouette(preset) {
  const id = preset.id || '';
  const style = preset.style || '';
  if (id === 'civica' || style === 'starter') {
    // Humble compact entry-level sport hatchback / sedan (clean, upright, narrow!)
    return {
      style: 'starter',
      zMin: -2.08,
      zMax: 2.08,
      halfW: [
        [-2.08, 0.78], [-1.72, 0.86], [-1.15, 0.89], [0.0, 0.88],
        [1.18, 0.88], [1.72, 0.84], [2.08, 0.72],
      ],
      beltY: [
        [-2.08, 0.88], [-1.50, 0.90], [0.0, 0.89], [1.15, 0.88], [1.75, 0.78], [2.08, 0.58],
      ],
      centerY: [
        [-2.08, 0.88], [-1.45, 0.91], [0.0, 0.90], [1.20, 0.87], [1.80, 0.74], [2.08, 0.54],
      ],
      canopyZ0: -1.65,
      canopyZ1: 0.75,
      canopyPeakY: 1.40,
      canopyW: 0.76,
      wingHeight: 1.18,
      wingWidth: 1.72,
      swanNeck: false,
      dualExhaustCenter: false,
    };
  }
  if (id === 'valkyrie' || style === 'hyper') {
    // Ultra-low ground-effect Le Mans hypercar with sculpted wasp-waist & razor-thin aero canopy!
    return {
      style: 'hyper',
      zMin: -2.48,
      zMax: 2.42,
      halfW: [
        [-2.48, 0.96], [-2.12, 1.08], [-1.55, 1.16], [-1.20, 1.17], [-0.55, 0.92],
        [0.05, 0.89], [0.75, 1.02], [1.36, 1.13], [1.96, 1.02], [2.30, 0.86], [2.42, 0.68],
      ],
      beltY: [
        [-2.48, 0.74], [-2.05, 0.84], [-1.36, 0.94], [-0.62, 0.82],
        [0.0, 0.74], [0.78, 0.78], [1.38, 0.84], [1.92, 0.72], [2.28, 0.48], [2.42, 0.36],
      ],
      centerY: [
        [-2.48, 0.70], [-1.95, 0.80], [-1.30, 0.84], [-0.58, 0.78],
        [0.0, 0.70], [0.86, 0.72], [1.46, 0.64], [2.00, 0.50], [2.32, 0.40], [2.42, 0.32],
      ],
      canopyZ0: -1.48,
      canopyZ1: 0.96,
      canopyPeakY: 1.16,
      canopyW: 0.72,
      wingHeight: 1.42,
      wingWidth: 2.34,
      swanNeck: true,
      dualExhaustCenter: true,
    };
  }
  if (preset.detailed || id === 'stratos' || style === 'gt3') {
    // Low, wide Le Mans / GT3 Hypercar with dramatic muscular haunches & deep hood valley
    return {
      style: 'gt3',
      zMin: -2.42,
      zMax: 2.38,
      halfW: [
        [-2.42, 0.90], [-2.18, 1.00], [-1.72, 1.08], [-1.32, 1.11], [-0.82, 1.03],
        [-0.25, 0.95], [0.45, 0.97], [1.02, 1.05], [1.38, 1.07], [1.88, 1.00],
        [2.24, 0.88], [2.38, 0.72],
      ],
      beltY: [
        [-2.42, 0.82], [-2.15, 0.89], [-1.62, 0.95], [-1.25, 0.97], [-0.72, 0.89],
        [0.0, 0.80], [0.75, 0.82], [1.34, 0.85], [1.75, 0.79], [2.16, 0.62], [2.38, 0.44],
      ],
      centerY: [
        [-2.42, 0.80], [-1.95, 0.87], [-1.35, 0.91], [-0.80, 0.86],
        [0.0, 0.78], [0.85, 0.80], [1.38, 0.74], [1.88, 0.64], [2.22, 0.50], [2.38, 0.40],
      ],
      canopyZ0: -1.36,
      canopyZ1: 0.90,
      canopyPeakY: 1.24,
      canopyW: 0.78,
      wingHeight: 1.48,
      wingWidth: 2.26,
      swanNeck: true,
      dualExhaustCenter: true,
    };
  }
  if (id === 'helios' || style === 'longtail') {
    // Longtail Le Mans Aero Prototype — stretched tail & ultra-low sculpted fenders
    return {
      style: 'longtail',
      zMin: -2.52,
      zMax: 2.40,
      halfW: [
        [-2.52, 0.82], [-2.10, 0.98], [-1.60, 1.07], [-1.26, 1.09], [-0.65, 0.96],
        [0.05, 0.92], [0.75, 0.98], [1.36, 1.05], [1.92, 0.97], [2.28, 0.82], [2.40, 0.66],
      ],
      beltY: [
        [-2.52, 0.76], [-2.12, 0.84], [-1.32, 0.94], [-0.68, 0.86],
        [0.0, 0.77], [0.85, 0.80], [1.38, 0.84], [1.90, 0.74], [2.24, 0.54], [2.40, 0.40],
      ],
      centerY: [
        [-2.52, 0.74], [-2.00, 0.84], [-1.30, 0.90], [-0.65, 0.84],
        [0.0, 0.76], [0.85, 0.78], [1.45, 0.70], [1.98, 0.58], [2.30, 0.46], [2.40, 0.36],
      ],
      canopyZ0: -1.52,
      canopyZ1: 0.94,
      canopyPeakY: 1.21,
      canopyW: 0.74,
      wingHeight: 1.38,
      wingWidth: 2.18,
      swanNeck: true,
      dualExhaustCenter: true,
    };
  }
  if (id === 'kitsune' || style === 'drift') {
    // Widebody Japanese Drift Spec Coupe — aggressive flares, upright cabin, taller wing
    return {
      style: 'drift',
      zMin: -2.32,
      zMax: 2.30,
      halfW: [
        [-2.32, 0.92], [-2.00, 1.04], [-1.34, 1.12], [-0.70, 0.98],
        [0.0, 0.95], [0.78, 1.00], [1.34, 1.09], [1.85, 1.00], [2.20, 0.88], [2.30, 0.74],
      ],
      beltY: [
        [-2.32, 0.84], [-1.92, 0.90], [-1.32, 0.96], [-0.60, 0.89],
        [0.20, 0.86], [0.82, 0.86], [1.35, 0.86], [1.90, 0.78], [2.22, 0.62], [2.30, 0.48],
      ],
      centerY: [
        [-2.32, 0.84], [-1.85, 0.90], [-1.25, 0.94], [-0.55, 0.88],
        [0.20, 0.86], [0.86, 0.86], [1.45, 0.80], [1.98, 0.68], [2.24, 0.56], [2.30, 0.44],
      ],
      canopyZ0: -1.16,
      canopyZ1: 0.78,
      canopyPeakY: 1.32,
      canopyW: 0.78,
      wingHeight: 1.50,
      wingWidth: 2.22,
      swanNeck: false,
      dualExhaustCenter: false,
    };
  }
  // Sleek Mid-Engine Exotic GT Coupe (Veloce GT & AI Rivals)
  return {
    style: 'coupe',
    zMin: -2.36,
    zMax: 2.34,
    halfW: [
      [-2.36, 0.88], [-2.05, 0.99], [-1.32, 1.08], [-0.72, 0.98],
      [0.0, 0.94], [0.75, 0.98], [1.36, 1.05], [1.88, 0.97], [2.22, 0.84], [2.34, 0.70],
    ],
    beltY: [
      [-2.36, 0.82], [-2.00, 0.88], [-1.32, 0.95], [-0.66, 0.88],
      [0.10, 0.82], [0.82, 0.84], [1.36, 0.86], [1.85, 0.76], [2.20, 0.59], [2.34, 0.44],
    ],
    centerY: [
      [-2.36, 0.80], [-1.92, 0.88], [-1.32, 0.92], [-0.65, 0.85],
      [0.10, 0.80], [0.86, 0.81], [1.45, 0.74], [1.92, 0.62], [2.24, 0.49], [2.34, 0.40],
    ],
    canopyZ0: -1.24,
    canopyZ1: 0.86,
    canopyPeakY: 1.26,
    canopyW: 0.76,
    wingHeight: 1.38,
    wingWidth: 2.12,
    swanNeck: false,
    dualExhaustCenter: false,
  };
}

/**
 * Builds a silky-smooth closed double-curved lofted automotive body shell with real carved
 * circular wheel-arch cutouts, coke-bottle waist, muscular haunches, and hood valley.
 * Verified outward triangle winding: (b-a) x (d-a) = +ringTangent x +Z = outward normal!
 */
function buildLoftedBodyGeometry(sil) {
  const stations = 46;
  const ringPts = 28;
  const positions = [];
  const uvs = [];
  const indices = [];

  const frontAxleZ = 1.34;
  const rearAxleZ = -1.34;
  const archRFront = 0.47;
  const archRRear = 0.49;

  for (let i = 0; i <= stations; i++) {
    const uZ = i / stations;
    const z = sil.zMin + (sil.zMax - sil.zMin) * uZ;

    const w = evalProfile(sil.halfW, z);
    const belt = evalProfile(sil.beltY, z);
    const center = evalProfile(sil.centerY, z);

    // Circular wheel-arch cutout lifts ONLY the lower outer skirt edge around front & rear axles!
    let archLift = 0;
    const dF = Math.abs(z - frontAxleZ);
    if (dF < archRFront) {
      archLift = Math.max(archLift, Math.sqrt(archRFront * archRFront - dF * dF) * 0.94 + 0.08);
    }
    const dR = Math.abs(z - rearAxleZ);
    if (dR < archRRear) {
      archLift = Math.max(archLift, Math.sqrt(archRRear * archRRear - dR * dR) * 0.95 + 0.08);
    }
    const floorBase = 0.21;
    const skirtY = Math.min(belt - 0.14, floorBase + archLift);

    // Subtle fender flare lip bulge around wheel openings
    const flare =
      Math.exp(-(((z - frontAxleZ) / 0.42) ** 2)) * 0.045 +
      Math.exp(-(((z - rearAxleZ) / 0.46) ** 2)) * 0.06;

    // Cross-section parameter s in [0..1] running CCW around (x, y) viewed from +Z:
    // 0.00 = bottom-center (0, floor) -> 0.25 = right shoulder -> 0.50 = top-center (0, center)
    // -> 0.75 = left shoulder -> 1.00 = bottom-center
    for (let j = 0; j <= ringPts; j++) {
      const s = j / ringPts;
      let x = 0;
      let y = floorBase;

      if (s <= 0.125) {
        // Bottom-center -> right lower sill edge
        const t = s / 0.125;
        x = w * 0.88 * t;
        y = THREE.MathUtils.lerp(floorBase, skirtY, Math.pow(t, 1.8));
      } else if (s <= 0.30) {
        // Right sculpted curved body flank (lower sill -> fender shoulder with sexy bulge!)
        const t = (s - 0.125) / 0.175;
        const flankCurve = Math.sin(t * Math.PI * 0.78);
        x = w * (0.88 + 0.12 * Math.sin(t * Math.PI * 0.5)) + flare * flankCurve - (t > 0.75 ? (t - 0.75) * 0.22 : 0);
        y = THREE.MathUtils.lerp(skirtY, belt, Math.pow(t, 0.88));
      } else if (s <= 0.50) {
        // Right rounded fender crest -> hood / deck center spine (slight muscular valley!)
        const t = (s - 0.30) / 0.20;
        const wShoulder = w * 0.94;
        x = wShoulder * (1.0 - t);
        // Raised fender humps at t=0.18 dipping smoothly into sleek center hood
        const crest = Math.sin(t * Math.PI) * (belt - center) * 0.35 + (1.0 - t * t) * (belt - center);
        y = center + Math.max(0, crest * (1.0 - t));
      } else if (s <= 0.70) {
        // Center spine -> left rounded fender crest
        const t = (s - 0.50) / 0.20;
        const wShoulder = w * 0.94;
        x = -wShoulder * t;
        const u = 1.0 - t;
        const crest = Math.sin(u * Math.PI) * (belt - center) * 0.35 + (1.0 - u * u) * (belt - center);
        y = center + Math.max(0, crest * (1.0 - u));
      } else if (s <= 0.875) {
        // Left sculpted curved body flank -> left lower sill
        const t = 1.0 - (s - 0.70) / 0.175;
        const flankCurve = Math.sin(t * Math.PI * 0.78);
        x = -(w * (0.88 + 0.12 * Math.sin(t * Math.PI * 0.5)) + flare * flankCurve - (t > 0.75 ? (t - 0.75) * 0.22 : 0));
        y = THREE.MathUtils.lerp(skirtY, belt, Math.pow(t, 0.88));
      } else {
        // Left lower sill edge -> bottom-center
        const t = 1.0 - (s - 0.875) / 0.125;
        x = -w * 0.88 * t;
        y = THREE.MathUtils.lerp(floorBase, skirtY, Math.pow(t, 1.8));
      }

      positions.push(x, y, z);
      uvs.push(s * 2.0, uZ * 2.0);
    }
  }

  const stride = ringPts + 1;
  for (let i = 0; i < stations; i++) {
    for (let j = 0; j < ringPts; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const d = (i + 1) * stride + j;
      const c = d + 1;
      indices.push(a, b, c, a, c, d);
    }
  }

  // Cap tail (i = 0, normal -Z) and nose (i = stations, normal +Z)
  const tailCenterIdx = positions.length / 3;
  positions.push(0, 0.54, sil.zMin - 0.02);
  uvs.push(0.5, 0);
  for (let j = 0; j < ringPts; j++) {
    indices.push(tailCenterIdx, j + 1, j);
  }

  const noseBase = stations * stride;
  const noseCenterIdx = positions.length / 3;
  positions.push(0, 0.34, sil.zMax + 0.03);
  uvs.push(0.5, 1);
  for (let j = 0; j < ringPts; j++) {
    indices.push(noseCenterIdx, noseBase + j, noseBase + j + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a silky-smooth double-curved teardrop glass cockpit canopy dome
 * nestled cleanly into the lofted body beltline (zero boxy cabin!).
 */
function buildLoftedCanopyGeometry(sil) {
  const ns = 22;
  const nr = 16;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= ns; i++) {
    const tZ = i / ns;
    const z = sil.canopyZ0 + (sil.canopyZ1 - sil.canopyZ0) * tZ;

    // Height profile: slopes smoothly up fastback -> rounded roof crown -> raked windshield
    const arch = Math.sin(Math.pow(tZ, 0.82) * Math.PI);
    const baseEdgeY = evalProfile(sil.beltY, z) - 0.03;
    const roofY = baseEdgeY + (sil.canopyPeakY - baseEdgeY + 0.04) * Math.pow(arch, 0.72);
    // Planform teardrop taper narrower toward rear & gently rounded across windshield
    const widthFactor = 0.56 + 0.44 * Math.sin(Math.pow(tZ, 0.78) * Math.PI);
    const halfSpan = sil.canopyW * widthFactor;

    for (let j = 0; j <= nr; j++) {
      const a = (j / nr) * Math.PI; // 0 = right edge (+X), PI/2 = roof apex, PI = left edge (-X)
      const x = Math.cos(a) * halfSpan;
      // Smooth tumblehome rounding across side glass & windshield wrap
      const dome = Math.pow(Math.sin(a), 0.76);
      const y = baseEdgeY + (roofY - baseEdgeY) * dome;
      positions.push(x, y, z);
      uvs.push(j / nr, tZ);
    }
  }

  const stride = nr + 1;
  for (let i = 0; i < ns; i++) {
    for (let j = 0; j < nr; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const d = (i + 1) * stride + j;
      const c = d + 1;
      indices.push(a, b, c, a, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Genuine inverted NACA-style cambered airfoil GT3 rear wing blade!
 */
function buildAirfoilWingGeometry(width, chord = 0.44, thickness = 0.068) {
  const s = new THREE.Shape();
  // Cross section in Z-Y plane (leading edge +X -> trailing edge -X before rotating)
  s.moveTo(chord * 0.5, 0.02);
  s.quadraticCurveTo(chord * 0.15, thickness * 0.45, -chord * 0.5, thickness * 0.72);
  s.lineTo(-chord * 0.5, thickness * 0.32);
  s.quadraticCurveTo(chord * 0.1, -thickness * 0.75, chord * 0.5, -0.02);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: width,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.012,
    bevelSegments: 2,
    curveSegments: 14,
  });
  geo.center();
  geo.rotateY(-Math.PI / 2);
  return geo;
}

/**
 * Sculpted LatheGeometry racing tire (rounded tread crown, bulging sidewalls, bead lip!)
 * + deep-dish concave forged rim + 10 Y-spokes + cross-drilled rotor + Brembo caliper.
 */
function buildPhotorealWheel({ radius, width, isRight, assets, tireMat, rimMat, barrelMat, caliperMat, rotorMat, compoundColor = 0xf8fafc }) {
  const pivot = new THREE.Group();
  const spinGrp = new THREE.Group();
  pivot.add(spinGrp);

  const halfW = width * 0.5;
  const rRim = radius * 0.65;
  const profile = [
    new THREE.Vector2(rRim, -halfW * 0.88),
    new THREE.Vector2(radius * 0.83, -halfW * 1.01), // bulging rounded sidewall
    new THREE.Vector2(radius * 0.96, -halfW * 0.96), // curved shoulder
    new THREE.Vector2(radius, -halfW * 0.80),        // flat tread crown edge
    new THREE.Vector2(radius, halfW * 0.80),
    new THREE.Vector2(radius * 0.96, halfW * 0.96),
    new THREE.Vector2(radius * 0.83, halfW * 1.01),
    new THREE.Vector2(rRim, halfW * 0.88),
  ];
  const tireGeo = new THREE.LatheGeometry(profile, 32);
  tireGeo.rotateZ(Math.PI / 2); // align axle along X!
  const tire = new THREE.Mesh(tireGeo, tireMat);
  tire.castShadow = true;
  spinGrp.add(tire);

  // Molded endurance tire sidewall branding ("SOLARIS • GT3 PRO") on outer sidewall!
  const signOut = isRight ? -1 : 1;
  const swRing = new THREE.Mesh(
    new THREE.RingGeometry(rRim * 1.01, radius * 0.95, 32),
    new THREE.MeshBasicMaterial({ map: assets.sidewall, transparent: true, opacity: 0.9, depthWrite: false })
  );
  swRing.position.x = signOut * (halfW * 1.005);
  swRing.rotation.y = isRight ? -Math.PI / 2 : Math.PI / 2;
  spinGrp.add(swRing);

  // Pirelli-style colored compound sidewall ring (Stock White / Street Yellow / Sport Orange / Pro Soft Red!)
  const stripe = new THREE.Mesh(
    new THREE.TorusGeometry(radius * 0.85, 0.011, 6, 32),
    new THREE.MeshBasicMaterial({ color: compoundColor })
  );
  stripe.rotation.y = Math.PI / 2;
  stripe.position.x = signOut * (halfW * 1.008);
  spinGrp.add(stripe);

  // Concave stepped deep-dish forged barrel + polished lip ring
  const barrelProf = [
    new THREE.Vector2(rRim * 0.88, -halfW * 0.78),
    new THREE.Vector2(rRim * 0.88, halfW * 0.78),
    new THREE.Vector2(rRim * 1.01, halfW * 0.86),
    new THREE.Vector2(rRim * 1.01, halfW * 0.94),
    new THREE.Vector2(rRim * 0.92, halfW * 0.90),
    new THREE.Vector2(rRim * 0.84, halfW * 0.25),
    new THREE.Vector2(rRim * 0.84, -halfW * 0.78),
  ];
  const barrelGeo = new THREE.LatheGeometry(barrelProf, 28);
  barrelGeo.rotateZ(Math.PI / 2);
  if (isRight) barrelGeo.rotateY(Math.PI);
  const barrel = new THREE.Mesh(barrelGeo, barrelMat);
  spinGrp.add(barrel);

  // Cross-drilled & slotted metallic steel brake rotor (glows cherry-orange under hard braking!)
  const rotorFace = new THREE.Mesh(
    new THREE.CircleGeometry(radius * 0.49, 28),
    rotorMat
  );
  rotorFace.position.x = signOut * (halfW * 0.26);
  rotorFace.rotation.y = isRight ? -Math.PI / 2 : Math.PI / 2;
  spinGrp.add(rotorFace);

  // 5 concave Y-twin forged spokes (10 tapered angled blades!)
  const hubX = signOut * (halfW * 0.56);
  const outerX = signOut * (halfW * 0.82);
  for (let s = 0; s < 5; s++) {
    const baseAng = (s / 5) * Math.PI * 2;
    for (const spread of [-0.19, 0.19]) {
      const aIn = baseAng;
      const aOut = baseAng + spread;
      const p0 = new THREE.Vector3(hubX, Math.cos(aIn) * radius * 0.16, Math.sin(aIn) * radius * 0.16);
      const p1 = new THREE.Vector3(outerX, Math.cos(aOut) * rRim * 0.95, Math.sin(aOut) * rRim * 0.95);
      const curve = new THREE.LineCurve3(p0, p1);
      const spoke = new THREE.Mesh(new THREE.TubeGeometry(curve, 1, 0.022, 6, false), rimMat);
      spinGrp.add(spoke);
    }
  }

  // Anodized center-lock hex nut & recessed hub
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.095, 0.07, 16), barrelMat);
  hub.rotation.z = Math.PI / 2;
  hub.position.x = hubX - signOut * 0.02;
  const nut = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.062, 0.085, 6), caliperMat);
  nut.rotation.z = Math.PI / 2;
  nut.position.x = hubX + signOut * 0.02;
  spinGrp.add(hub, nut);

  // Stationary sculpted curved 6-piston Brembo brake caliper
  const cal = new THREE.Mesh(
    new THREE.TorusGeometry(radius * 0.44, 0.068, 8, 12, Math.PI * 0.34),
    caliperMat
  );
  cal.rotation.y = Math.PI / 2;
  cal.rotation.z = -0.35;
  cal.position.set(signOut * (halfW * 0.34), 0.0, 0.0);
  pivot.add(cal);

  return { pivot, spinGrp };
}

/**
 * Creates a showroom-grade photorealistic GT/Hypercar mesh with:
 *  - Double-curved lofted bodywork & real circular carved wheel-arch cutouts
 *  - Teardrop physical glass canopy dome + painted A/B/C pillars + flying buttresses
 *  - Detailed interior cockpit (bolster bucket seats, harness, TubeGeometry roll cage, F1 yoke wheel, shift LEDs)
 *  - Recessed clear-lens LED projector headlights + glowing DRL blades
 *  - Honeycomb carbon radiator grille & tail vent fascia + dual hollow heat-blued titanium exhausts
 *  - Cambered airfoil GT3 wing on curved swan-neck uprights + multi-strake diffuser + FIA rain light
 *  - LatheGeometry rounded tires with sidewall lettering, concave forged rims, and glowing drilled brake rotors!
 */
export function createCarMesh(preset, csm = null) {
  const assets = getSharedAssets();
  const sil = getCarSilhouette(preset);
  const root = new THREE.Group();

  // Tight grounded ambient occlusion shadow under car footprint
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(3.05, 5.55),
    new THREE.MeshBasicMaterial({
      map: assets.shadow,
      transparent: true,
      depthWrite: false,
      opacity: 0.85,
    })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.036;
  shadowPlane.userData.skipVelocity = true;
  root.add(shadowPlane);

  // Underglow Neon Kit (real colored ground light pool underneath the car!)
  let underglowMesh = null;
  if (preset.underglowColor) {
    underglowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2.6, 5.1),
      new THREE.MeshBasicMaterial({
        map: assets.shadow,
        color: preset.underglowColor,
        transparent: true,
        opacity: 0.68,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    underglowMesh.rotation.x = -Math.PI / 2;
    underglowMesh.position.y = 0.045;
    underglowMesh.userData.skipVelocity = true;
    root.add(underglowMesh);
  }

  const body = new THREE.Group();
  root.add(body);

  // Materials (with Livery Finish Editor: metallic | satin | matte | chrome)
  const fin = preset.paintFinishMeta || { metalness: 0.76, roughness: 0.16, clearcoat: 1.0, clearcoatRoughness: 0.03, env: 1.48 };
  const paintMat = new THREE.MeshPhysicalMaterial({
    color: preset.color,
    metalness: fin.metalness,
    roughness: fin.roughness,
    clearcoat: fin.clearcoat,
    clearcoatRoughness: fin.clearcoatRoughness,
    reflectivity: 1.0,
    envMapIntensity: fin.env,
  });
  csm?.setupMaterial(paintMat);
  if (fin.clearcoat > 0.2 && !preset.ghostMode) {
    applyClearcoatFlakeShader(paintMat, preset.flakeColor || 0xffe8b0, 640.0, 0.095);
  }

  const accentMat = new THREE.MeshPhysicalMaterial({
    color: preset.accent,
    metalness: 0.25,
    roughness: 0.2,
    clearcoat: 0.9,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.25,
  });
  csm?.setupMaterial(accentMat);

  const carbonMat = new THREE.MeshPhysicalMaterial({
    color: 0x1a1e28,
    map: assets.carbon.map,
    roughness: 0.26,
    metalness: 0.48,
    clearcoat: 0.92,
    clearcoatRoughness: 0.09,
    envMapIntensity: 1.25,
  });
  csm?.setupMaterial(carbonMat);

  const grilleMat = new THREE.MeshStandardMaterial({
    map: assets.grille,
    roughness: 0.75,
    metalness: 0.35,
  });

  const canopyGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0c1424,
    roughness: 0.04,
    metalness: 0.2,
    transparent: true,
    opacity: 0.56,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    reflectivity: 1.0,
    envMapIntensity: 1.85,
  });

  const clearLensMat = new THREE.MeshPhysicalMaterial({
    color: 0xe6f0ff,
    roughness: 0.04,
    metalness: 0.1,
    transparent: true,
    opacity: 0.34,
    clearcoat: 1.0,
    envMapIntensity: 1.6,
  });

  const wheelWellMat = new THREE.MeshStandardMaterial({ color: 0x090b0f, roughness: 0.98, side: THREE.DoubleSide });
  const interiorMat = new THREE.MeshStandardMaterial({ color: 0x171a22, roughness: 0.78 });
  const harnessMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.65 });
  const cageMat = new THREE.MeshStandardMaterial({ color: 0xd4d9e2, metalness: 0.8, roughness: 0.24 });
  const rimMat = new THREE.MeshStandardMaterial({
    color: preset.rimColor !== undefined ? preset.rimColor : 0xe5eaf2,
    roughness: 0.2,
    metalness: preset.rimColor === 0x222630 ? 0.72 : 0.94,
    envMapIntensity: 1.45,
  });
  const barrelMat = new THREE.MeshStandardMaterial({ color: 0x222732, roughness: 0.28, metalness: 0.84, envMapIntensity: 1.2 });
  const caliperMat = new THREE.MeshStandardMaterial({ color: preset.caliper || 0xfacc15, roughness: 0.24, metalness: 0.35 });
  const titaniumMat = new THREE.MeshStandardMaterial({ color: 0x9cb3d6, metalness: 0.95, roughness: 0.16, emissive: 0x1a3358, emissiveIntensity: 0.25 });
  const heatLipMat = new THREE.MeshStandardMaterial({ color: 0x5c8ef7, metalness: 0.92, roughness: 0.18, emissive: 0x1d4ed8, emissiveIntensity: 0.32 });

  const rotorMat = new THREE.MeshStandardMaterial({
    map: assets.rotor,
    roughness: 0.34,
    metalness: 0.9,
    emissive: 0xff3b08,
    emissiveIntensity: 0.0,
  });

  const tireMat = new THREE.MeshStandardMaterial({
    map: assets.tire.map,
    normalMap: assets.tire.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: assets.tire.roughnessMap,
    roughness: 0.88,
    metalness: 0.03,
  });

  const headLedMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff5dc, emissiveIntensity: 3.4 });
  const brakeMat = new THREE.MeshStandardMaterial({ color: 0xff2638, emissive: 0xff0d22, emissiveIntensity: 2.2, roughness: 0.14 });
  const rainLightMat = new THREE.MeshStandardMaterial({ color: 0xff1122, emissive: 0xff1122, emissiveIntensity: 2.4 });

  // 1) SMOOTH LOFTED DOUBLE-CURVED SUPERCAR BODY SHELL
  const bodyGeo = buildLoftedBodyGeometry(sil);
  const hull = new THREE.Mesh(bodyGeo, paintMat);
  hull.castShadow = true;
  hull.receiveShadow = true;
  body.add(hull);

  // Recessed dark matte inner wheel-well liners tucked strictly INSIDE carved arches
  for (const axle of [{ z: 1.34, r: 0.40 }, { z: -1.34, r: 0.42 }]) {
    for (const side of [-1, 1]) {
      const liner = new THREE.Mesh(
        new THREE.CylinderGeometry(axle.r, axle.r, 0.34, 18, 1, true, 0, Math.PI),
        wheelWellMat
      );
      liner.rotation.z = Math.PI / 2;
      liner.position.set(side * 0.78, 0.38, axle.z);
      body.add(liner);
    }
  }

  // 2) SMOOTH TEARDROP GLASS CANOPY + COCKPIT INTERIOR + A/C-PILLAR RAILS
  // Detailed interior visible clearly through the curved physical glass!
  for (const sx of [-0.32, 0.32]) {
    const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.1, 0.46), interiorMat);
    cushion.position.set(sx, 0.62, -0.10);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.56, 0.1), interiorMat);
    back.position.set(sx, 0.86, -0.34);
    back.rotation.x = -0.22;
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.42, 0.12), harnessMat);
    strap.position.set(sx + 0.08, 0.88, -0.33);
    strap.rotation.x = -0.22;
    const strap2 = strap.clone();
    strap2.position.x = sx - 0.08;
    body.add(cushion, back, strap, strap2);
  }
  const dash = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.22, 0.38), interiorMat);
  dash.position.set(0, 0.84, 0.48);
  const consoleBox = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 1.05), carbonMat);
  consoleBox.position.set(0, 0.66, 0.0);
  const yoke = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.04), carbonMat);
  yoke.position.set(-0.32, 0.90, 0.26);
  yoke.rotation.x = -0.25;
  const shiftLedMat = new THREE.MeshStandardMaterial({ color: 0x22d3ee, emissive: 0x06b6d4, emissiveIntensity: 2.2 });
  const shiftLed = new THREE.Mesh(
    new THREE.BoxGeometry(0.22, 0.025, 0.02),
    shiftLedMat
  );
  shiftLed.position.set(-0.32, 0.97, 0.28);
  body.add(dash, consoleBox, yoke, shiftLed);

  // Curved TubeGeometry FIA roll cage inside cockpit
  const hoopCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.52, 0.72, -0.44),
    new THREE.Vector3(-0.46, 1.12, -0.46),
    new THREE.Vector3(0.0, 1.19, -0.46),
    new THREE.Vector3(0.46, 1.12, -0.46),
    new THREE.Vector3(0.52, 0.72, -0.44),
  ]);
  body.add(new THREE.Mesh(new THREE.TubeGeometry(hoopCurve, 16, 0.028, 7, false), cageMat));

  // Teardrop glass dome
  const canopyGeo = buildLoftedCanopyGeometry(sil);
  const canopy = new THREE.Mesh(canopyGeo, canopyGlassMat);
  canopy.castShadow = true;
  body.add(canopy);

  // Painted roof A-pillars & flying buttresses sweeping back from roof crown to rear deck!
  for (const side of [-1, 1]) {
    const aPillar = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * sil.canopyW * 0.88, 0.80, sil.canopyZ1 - 0.08),
      new THREE.Vector3(side * sil.canopyW * 0.72, sil.canopyPeakY - 0.05, 0.26),
      new THREE.Vector3(side * sil.canopyW * 0.68, sil.canopyPeakY - 0.08, -0.44),
      new THREE.Vector3(side * 0.64, 0.92, sil.canopyZ0 - 0.22),
    ]);
    const rail = new THREE.Mesh(new THREE.TubeGeometry(aPillar, 18, 0.044, 7, false), paintMat);
    rail.castShadow = true;
    body.add(rail);

    // Sculpted side mirror on carbon aero stalk
    const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.045, 0.07), carbonMat);
    stalk.position.set(side * 0.90, 0.91, 0.56);
    stalk.rotation.z = side * 0.28;
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 8), paintMat);
    cap.scale.set(1.25, 0.55, 0.82);
    cap.position.set(side * 1.02, 0.96, 0.54);
    body.add(stalk, cap);
  }

  // Sleek low-profile sculpted carbon roof cap flush with canopy dome + radio antenna
  const roofCap = new THREE.Mesh(new THREE.SphereGeometry(0.56, 18, 10), carbonMat);
  roofCap.scale.set(0.76, 0.065, 0.82);
  roofCap.position.set(0, sil.canopyPeakY - 0.02, -0.18);
  body.add(roofCap);

  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.012, 0.30, 6), carbonMat);
  antenna.position.set(0.12, sil.canopyPeakY + 0.16, -0.58);
  antenna.rotation.x = -0.24;
  body.add(antenna);

  // Windshield sponsor sunstrip visor & wiper blade (tintable!)
  const sunstripMat = new THREE.MeshStandardMaterial({
    map: assets.sunstrip,
    color: preset.sunstripColor || 0xffffff,
    roughness: 0.3,
  });
  const sunstrip = new THREE.Mesh(new THREE.PlaneGeometry(1.18, 0.17), sunstripMat);
  sunstrip.position.set(0, sil.canopyPeakY - 0.08, 0.44);
  sunstrip.rotation.x = -1.02;
  body.add(sunstrip);

  const wiper = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.02, 0.50), carbonMat);
  wiper.position.set(0.0, 0.90, 0.72);
  wiper.rotation.x = 0.56;
  body.add(wiper);

  // 3) AERODYNAMIC CARBON KIT (scaled cleanly to match compact starter vs widebody GT3/Hypercar!)
  const wScale = sil.style === 'starter' ? 0.82 : 1.0;
  const splitter = new THREE.Mesh(new THREE.BoxGeometry(2.04 * wScale, 0.055, 0.54 * wScale), carbonMat);
  splitter.position.set(0, 0.185, sil.zMax - 0.18);
  splitter.castShadow = true;
  body.add(splitter);

  // Curved front bumper honeycomb intake grille + visible aluminum intercooler core
  const frontGrille = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.19, 0.12), grilleMat);
  frontGrille.position.set(0, 0.32, sil.zMax - 0.02);
  const cooler = new THREE.Mesh(
    new THREE.BoxGeometry(0.92, 0.12, 0.06),
    new THREE.MeshStandardMaterial({ color: 0x9aa6ba, metalness: 0.9, roughness: 0.25 })
  );
  cooler.position.set(0, 0.31, sil.zMax - 0.04);
  body.add(frontGrille, cooler);

  // Hood extraction vent duct + louvers
  const hoodVent = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.03, 0.48), grilleMat);
  hoodVent.position.set(0, 0.74, 1.50);
  hoodVent.rotation.x = 0.22;
  body.add(hoodVent);

  // Configurable Livery Racing Stripes ('dual' | 'single' | 'side' | 'none')
  const stripeStyle = preset.stripeStyle || 'dual';
  if (stripeStyle === 'dual') {
    for (const off of [-0.14, 0.14]) {
      const sf = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.024, 0.62), accentMat);
      sf.position.set(off, 0.61, 1.98);
      sf.rotation.x = 0.32;
      body.add(sf);
    }
  } else if (stripeStyle === 'single') {
    const sf = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.026, 0.72), accentMat);
    sf.position.set(0, 0.61, 1.95);
    sf.rotation.x = 0.32;
    body.add(sf);
    const sr = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.026, 0.85), accentMat);
    sr.position.set(0, 0.89, sil.zMin + 0.55);
    body.add(sr);
  } else if (stripeStyle === 'side') {
    for (const side of [-1, 1]) {
      const sb = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.11, 2.35), accentMat);
      sb.position.set(side * (sil.style === 'starter' ? 0.89 : 0.96), 0.36, 0.05);
      body.add(sb);
    }
  }

  for (const side of [-1, 1]) {
    // Low carbon aero side skirt blade + subtle rear vortex bargeboard
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.14 * wScale, 0.055, 1.72 * wScale), carbonMat);
    skirt.position.set(side * (sil.style === 'starter' ? 0.80 : 0.92), 0.195, 0.0);
    skirt.castShadow = true;
    body.add(skirt);
    if (sil.style !== 'starter') {
      const barge = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.18, 0.42), carbonMat);
      barge.position.set(side * 0.98, 0.27, -0.56);
      const sideVent = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.22, 0.62), grilleMat);
      sideVent.position.set(side * 0.94, 0.57, -0.46);
      body.add(barge, sideVent);
    }

    if (sil.style === 'gt3' || sil.style === 'drift') {
      const canard = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.026, 0.28), carbonMat);
      canard.position.set(side * 0.94, 0.38, sil.zMax - 0.26);
      canard.rotation.z = side * -0.26;
      canard.rotation.y = side * 0.24;
      body.add(canard);
    }
  }

  // Rear center sharkfin aero stabilizer
  const shark = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.28, 0.88), accentMat);
  shark.position.set(0, 1.09, -1.24);
  shark.rotation.x = -0.18;
  body.add(shark);

  // Rear honeycomb fascia vent + 5-strake carbon diffuser + FIA rain light (outside tail cap!)
  const rearMesh = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.26, 0.06), grilleMat);
  rearMesh.position.set(0, 0.56, sil.zMin - 0.032);
  body.add(rearMesh);

  const diffFloor = new THREE.Mesh(new THREE.BoxGeometry(1.88 * wScale, 0.09, 0.42), carbonMat);
  diffFloor.position.set(0, 0.22, sil.zMin + 0.08);
  body.add(diffFloor);
  for (let s = -2; s <= 2; s++) {
    const strake = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.24, 0.46), carbonMat);
    strake.position.set(s * 0.34 * wScale, 0.28, sil.zMin + 0.04);
    body.add(strake);
  }
  const rainLight = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.04), rainLightMat);
  rainLight.position.set(0, 0.27, sil.zMin - 0.14);
  body.add(rainLight);

  // Anodized red front & rear tow hooks
  const hookMat = new THREE.MeshStandardMaterial({ color: 0xff2233, metalness: 0.65, roughness: 0.28 });
  const fh = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.013, 6, 12), hookMat);
  fh.position.set(0.42, 0.26, sil.zMax + 0.08);
  fh.rotation.x = Math.PI / 2;
  const rh = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.013, 6, 12), hookMat);
  rh.position.set(-0.44, 0.32, sil.zMin - 0.12);
  rh.rotation.x = Math.PI / 2;
  body.add(fh, rh);

  // 4) CONFIGURABLE REAR WING MOD ('swan' | 'high' | 'ducktail' | 'none')
  const wingGrp = new THREE.Group();
  body.add(wingGrp);
  const wingStyle = preset.wingStyle || (sil.swanNeck ? 'swan' : 'swan');
  if (wingStyle === 'ducktail') {
    const lipGeo = buildAirfoilWingGeometry(sil.halfW[1][1] * 1.92, 0.34, 0.09);
    const lip = new THREE.Mesh(lipGeo, paintMat);
    lip.position.set(0, 0.92, sil.zMin + 0.10);
    lip.rotation.x = -0.38;
    lip.castShadow = true;
    wingGrp.add(lip);
  } else if (wingStyle !== 'none') {
    const isHigh = wingStyle === 'high';
    const wWidth = isHigh ? sil.wingWidth + 0.18 : sil.wingWidth;
    const wHeight = isHigh ? sil.wingHeight + 0.22 : sil.wingHeight;
    const wingGeo = buildAirfoilWingGeometry(wWidth, isHigh ? 0.48 : 0.44, 0.07);
    const wing = new THREE.Mesh(wingGeo, carbonMat);
    wing.position.set(0, wHeight, sil.zMin + 0.16);
    wing.castShadow = true;
    wingGrp.add(wing);

    const epShape = new THREE.Shape();
    epShape.moveTo(-0.32, -0.11);
    epShape.lineTo(0.26, -0.10);
    epShape.lineTo(0.18, 0.15);
    epShape.lineTo(-0.24, 0.15);
    epShape.closePath();
    const epGeo = new THREE.ExtrudeGeometry(epShape, { depth: 0.026, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 2 });
    epGeo.center();
    epGeo.rotateY(Math.PI / 2);

    for (const side of [-1, 1]) {
      const endplate = new THREE.Mesh(epGeo, carbonMat);
      endplate.position.set(side * (wWidth * 0.5 + 0.02), wHeight - 0.01, sil.zMin + 0.15);
      const epAccent = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.042, 0.42), paintMat);
      epAccent.position.set(side * (wWidth * 0.5 + 0.02), wHeight + 0.06, sil.zMin + 0.14);
      wingGrp.add(endplate, epAccent);

      const sx = side * 0.46;
      if (wingStyle === 'swan' && sil.swanNeck) {
        const neck = new THREE.CatmullRomCurve3([
          new THREE.Vector3(sx, 0.84, sil.zMin + 0.42),
          new THREE.Vector3(sx, wHeight - 0.05, sil.zMin + 0.38),
          new THREE.Vector3(sx, wHeight + 0.11, sil.zMin + 0.22),
          new THREE.Vector3(sx, wHeight + 0.02, sil.zMin + 0.12),
        ]);
        wingGrp.add(new THREE.Mesh(new THREE.TubeGeometry(neck, 14, 0.032, 6, false), carbonMat));
      } else {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.055, wHeight - 0.84, 0.20), carbonMat);
        strut.position.set(sx, (wHeight + 0.84) * 0.5, sil.zMin + 0.24);
        strut.rotation.x = -0.18;
        wingGrp.add(strut);
      }
    }
  }

  // 5) RECESSED CLEAR-LENS LED PROJECTOR HEADLIGHTS & CURVED OLED TAILLIGHTS
  for (const side of [-1, 1]) {
    const pod = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.32), grilleMat);
    pod.position.set(side * 0.64, 0.52, sil.zMax - 0.24);
    pod.rotation.x = 0.28;
    pod.rotation.y = side * -0.22;

    const proj1 = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), headLedMat);
    proj1.position.set(side * 0.58, 0.54, sil.zMax - 0.14);
    const proj2 = proj1.clone();
    proj2.position.set(side * 0.70, 0.53, sil.zMax - 0.20);

    const drl = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.03, 0.05), headLedMat);
    drl.position.set(side * 0.64, 0.56, sil.zMax - 0.13);
    drl.rotation.y = side * -0.22;

    const lens = new THREE.Mesh(new THREE.SphereGeometry(0.21, 14, 10), clearLensMat);
    lens.scale.set(0.92, 0.24, 0.84);
    lens.position.set(side * 0.63, 0.53, sil.zMax - 0.22);
    lens.rotation.x = 0.28;
    lens.rotation.y = side * -0.22;

    body.add(pod, proj1, proj2, drl, lens);
  }

  // Sculpted wraparound OLED tail lightbar + glowing outer blade rings (cleanly OUTSIDE tail cap!)
  const tailBar = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.068, 0.06), brakeMat);
  tailBar.position.set(0, 0.72, sil.zMin - 0.042);
  body.add(tailBar);
  for (const side of [-1, 1]) {
    const tailRing = new THREE.Mesh(new THREE.TorusGeometry(0.088, 0.022, 8, 18), brakeMat);
    tailRing.position.set(side * 0.62, 0.72, sil.zMin - 0.048);
    body.add(tailRing);
  }

  // 6) HOLLOWED DUAL TITANIUM EXHAUST PIPES WITH HEAT-BLUED RIMS & BOOST FLAMES
  const flames = [];
  const flameMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const boreMat = new THREE.MeshBasicMaterial({ color: 0x050608 });
  const exOffsets = sil.dualExhaustCenter ? [-0.15, 0.15] : [-0.46, 0.46];
  for (const ex of exOffsets) {
    const outer = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.078, 0.22, 16, 1, true), titaniumMat);
    outer.rotation.x = Math.PI / 2;
    outer.position.set(ex, 0.42, sil.zMin - 0.06);
    const lip = new THREE.Mesh(new THREE.TorusGeometry(0.072, 0.012, 8, 16), heatLipMat);
    lip.position.set(ex, 0.42, sil.zMin - 0.17);
    const bore = new THREE.Mesh(new THREE.CircleGeometry(0.066, 14), boreMat);
    bore.rotation.y = Math.PI;
    bore.position.set(ex, 0.42, sil.zMin - 0.10);
    body.add(outer, lip, bore);

    const flameGeo = new THREE.ConeGeometry(0.13, 1.5, 10);
    flameGeo.rotateX(-Math.PI / 2);
    flameGeo.translate(0, 0, -0.75);
    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.position.set(ex, 0.42, sil.zMin - 0.18);
    flame.userData.skipVelocity = true;
    body.add(flame);
    flames.push(flame);
  }

  // VALKYRIE X-1 Hypercar Signature Twin Sharkfin Aero Pods & Tri-Blade Rear Light!
  if (sil.style === 'hyper') {
    for (const side of [-0.52, 0.52]) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.24, 0.96), accentMat);
      fin.position.set(side, 1.04, -1.36);
      fin.rotation.x = -0.14;
      body.add(fin);
    }
    const triBar = new THREE.Mesh(
      new THREE.BoxGeometry(2.04, 0.045, 0.07),
      new THREE.MeshStandardMaterial({ color: 0x22d3ee, emissive: 0x06b6d4, emissiveIntensity: 2.2 })
    );
    triBar.position.set(0, 0.66, sil.zMin - 0.046);
    body.add(triBar);
  }

  // 7) DOOR RACE NUMBER ROUNDELS (supports custom livery number!)
  const numMap = { civica: '99', apex_rs: '08', valkyrie: '00', stratos: '01', veloce: '07', kitsune: '14', helios: '23', 'rival-0': '12', 'rival-1': '28', 'rival-2': '44', 'rival-3': '03', 'rival-4': '18', 'rival-5': '77', 'rival-6': '09' };
  const numStr = (preset.customNum && preset.customNum.trim()) ? preset.customNum.trim().slice(0, 2) : (preset.num || numMap[preset.id] || '01');
  const hexColor = `#${new THREE.Color(preset.color).getHexString()}`;
  const numMat = new THREE.MeshStandardMaterial({ map: createRaceNumberTexture(numStr, hexColor), roughness: 0.28, metalness: 0.08 });
  const doorGeo = new THREE.PlaneGeometry(0.66, 0.42);
  for (const side of [-1, 1]) {
    const decal = new THREE.Mesh(doorGeo, numMat);
    decal.position.set(side * 0.965, 0.56, 0.04);
    decal.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    body.add(decal);
  }

  // 8) PHOTOREALISTIC LATHE WHEELS, FORGED RIMS, SIDEWALL BRANDING & GLOWING BRAKE ROTORS
  const wheelSpinners = [];
  const frontPivots = [];
  const xWheelF = sil.style === 'starter' ? 0.80 : 0.92;
  const xWheelR = sil.style === 'starter' ? 0.82 : 0.95;
  const wheelCoords = [
    { x: xWheelF,  y: 0.37, z: sil.style === 'starter' ? 1.24 : 1.34, front: true,  w: sil.style === 'starter' ? 0.24 : 0.31, r: sil.style === 'starter' ? 0.34 : 0.37 },
    { x: -xWheelF, y: 0.37, z: sil.style === 'starter' ? 1.24 : 1.34, front: true,  w: sil.style === 'starter' ? 0.24 : 0.31, r: sil.style === 'starter' ? 0.34 : 0.37 },
    { x: xWheelR,  y: 0.39, z: sil.style === 'starter' ? -1.24 : -1.34, front: false, w: sil.style === 'starter' ? 0.26 : 0.37, r: sil.style === 'starter' ? 0.35 : 0.39 },
    { x: -xWheelR, y: 0.39, z: sil.style === 'starter' ? -1.24 : -1.34, front: false, w: sil.style === 'starter' ? 0.26 : 0.37, r: sil.style === 'starter' ? 0.35 : 0.39 },
  ];

  for (const wc of wheelCoords) {
    const { pivot, spinGrp } = buildPhotorealWheel({
      radius: wc.r,
      width: wc.w,
      isRight: wc.x < 0,
      assets,
      tireMat,
      rimMat,
      barrelMat,
      caliperMat,
      rotorMat,
      compoundColor: preset.tireCompoundColor || 0xf8fafc,
    });
    pivot.position.set(wc.x, wc.y, wc.z);
    root.add(pivot);
    wheelSpinners.push(spinGrp);
    if (wc.front) frontPivots.push(pivot);
  }

  // Headlight volumetric ground beam cones (lit automatically at Night or in Rain!)
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xfff7dc,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const headBeams = new THREE.Group();
  for (const side of [-1, 1]) {
    const beam = new THREE.Mesh(new THREE.PlaneGeometry(1.85, 16.0), beamMat);
    beam.rotation.x = -Math.PI / 2;
    beam.position.set(side * 0.62, 0.08, sil.zMax + 7.9);
    beam.userData.skipVelocity = true;
    headBeams.add(beam);
  }
  headBeams.visible = false;
  root.add(headBeams);

  // Soft expanding emerald-cyan ground shockwave ring (replaces solid cylinder!)
  const repairRingMat = new THREE.MeshBasicMaterial({
    color: 0x34d399,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const repairRing = new THREE.Mesh(new THREE.RingGeometry(1.9, 2.55, 40), repairRingMat);
  repairRing.rotation.x = -Math.PI / 2;
  repairRing.position.set(0, 0.09, 0);
  repairRing.visible = false;
  repairRing.userData.skipVelocity = true;
  root.add(repairRing);

  const repairRing2Mat = repairRingMat.clone();
  const repairRing2 = new THREE.Mesh(new THREE.RingGeometry(1.4, 1.75, 40), repairRing2Mat);
  repairRing2.rotation.x = -Math.PI / 2;
  repairRing2.position.set(0, 0.14, 0);
  repairRing2.visible = false;
  repairRing2.userData.skipVelocity = true;
  root.add(repairRing2);

  // Holographic ghost override for Practice Mode car-shaped ghost!
  if (preset.ghostMode) {
    const ghostMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.30,
      depthWrite: false,
    });
    root.traverse((obj) => {
      if (obj.isMesh && obj !== shadowPlane && obj !== repairRing && obj !== repairRing2 && obj.parent !== headBeams) {
        obj.material = ghostMat;
        obj.castShadow = false;
        obj.receiveShadow = false;
      }
    });
    shadowPlane.visible = false;
  }

  let rotorHeat = 0;

  const exhaustScale = preset.exhaustScale || 1.0;
  const updateVisuals = ({
    speed,
    steerVisual,
    braking,
    boostActive,
    driftCharge,
    bodyRoll,
    bodyPitch,
    wheelSpin,
    damage = 0,
    impactJolt = 0,
    impactSide = 0,
    repairFlash = 0,
    repairing = false,
    lightsOn = false,
    rpm = 0,
  }) => {
    // Crisp decaying impact jolt instead of permanent jelly wobble!
    const joltWave = impactJolt > 0.01 ? Math.sin(impactJolt * Math.PI * 3.0) * impactJolt : 0;
    const joltRoll = joltWave * 0.095 * (impactSide || 1);
    const joltPitch = -Math.abs(joltWave) * 0.032;
    const suspSag = damage > 0.55 ? (damage - 0.55) * 0.062 : 0; // max ~0.028m
    body.rotation.z = bodyRoll + joltRoll;
    body.rotation.x = bodyPitch + joltPitch;
    body.position.y = (boostActive ? 0.022 : 0) - suspSag;

    // Working cockpit steering yoke & RPM shift LED bar!
    yoke.rotation.z = -steerVisual * 1.1;
    if (rpm > 0.85) {
      shiftLedMat.emissive.setHex(0xff2e43);
      shiftLedMat.emissiveIntensity = 3.8;
    } else if (rpm > 0.62) {
      shiftLedMat.emissive.setHex(0xfacc15);
      shiftLedMat.emissiveIntensity = 2.8;
    } else {
      shiftLedMat.emissive.setHex(0x06b6d4);
      shiftLedMat.emissiveIntensity = 2.0;
    }

    // Keep chassis rigid & believable (zero jelly squishing!): subtle wing skew only at heavy damage!
    const wingBend = damage > 0.5 ? (damage - 0.5) * 0.14 : 0;
    wingGrp.rotation.z = wingBend;
    wingGrp.rotation.x = -wingBend * 0.45;
    wingGrp.position.y = -wingBend * 0.12;

    for (const p of frontPivots) p.rotation.y = -steerVisual * 0.44;
    for (const sp of wheelSpinners) sp.rotation.x = wheelSpin;

    // Reactive brake lights (flicker intermittently only when heavily damaged!)
    const dmgFlicker = damage > 0.68 && Math.sin(performance.now() * 0.028) > 0.58 ? 0.25 : 1.0;
    brakeMat.emissiveIntensity = (braking ? 5.6 : 2.15) * dmgFlicker;
    brakeMat.color.setHex(braking ? 0xff4d5a : 0xff1f33);
    headLedMat.emissiveIntensity = damage > 0.72 ? (Math.sin(performance.now() * 0.022) > 0.2 ? 3.2 : 0.35) : (lightsOn ? 5.2 : 3.4);

    if (headBeams) {
      headBeams.visible = lightsOn && !preset.ghostMode;
      beamMat.opacity = lightsOn ? 0.14 * dmgFlicker : 0;
    }

    // Soft expanding emerald ground shockwave pulse when repaired!
    const rf = Math.max(repairFlash, repairing ? 0.45 + Math.sin(performance.now() * 0.012) * 0.2 : 0);
    if (rf > 0.02 && !preset.ghostMode) {
      const expand = 1.0 + (1.0 - Math.min(1, repairFlash)) * 0.9;
      repairRing.visible = true;
      repairRing2.visible = true;
      repairRingMat.opacity = Math.min(0.68, rf * 0.72);
      repairRing2Mat.opacity = Math.min(0.45, rf * 0.48);
      repairRing.scale.setScalar(repairing ? 0.98 + Math.sin(performance.now() * 0.01) * 0.12 : expand);
      repairRing2.scale.setScalar(repairing ? 0.85 : 0.7 + (1.0 - Math.min(1, repairFlash)) * 1.1);
    } else {
      repairRing.visible = false;
      repairRing2.visible = false;
    }

    const heatTarget = braking && Math.abs(speed) > 16 ? 1.0 : 0.0;
    rotorHeat += (heatTarget - rotorHeat) * 0.14;
    rotorMat.emissiveIntensity = rotorHeat * 1.9;

    const pulse = Math.sin(performance.now() * 0.016) > 0.0 ? 3.2 : 0.35;
    rainLightMat.emissiveIntensity = braking ? 3.9 : pulse;

    if (underglowMesh) {
      underglowMesh.material.opacity = 0.56 + Math.sin(performance.now() * 0.005) * 0.12;
    }

    if (boostActive) {
      flameMat.opacity = 0.88 + Math.random() * 0.12;
      flameMat.color.setHex(exhaustScale > 1.1 ? 0xa855f7 : speed > 66 ? 0x38bdf8 : 0xffaa22);
      const lenScale = (0.95 + Math.random() * 0.6) * exhaustScale;
      for (const fl of flames) fl.scale.set(1, 1, lenScale);
    } else if (driftCharge > 0.35) {
      flameMat.opacity = 0.38;
      flameMat.color.setHex(driftCharge >= 1.0 ? 0x38bdf8 : 0xff8800);
      for (const fl of flames) fl.scale.set(0.65, 0.65, 0.38 + Math.random() * 0.25);
    } else {
      flameMat.opacity = 0;
    }
  };

  return {
    root,
    body,
    updateVisuals,
    velocityMat: createVelocityMaterial(),
    prevRootMatrix: null,
  };
}
