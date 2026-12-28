import * as THREE from 'three';
import { GRID_SIZE, TRACK_THEMES } from './config.js';

const TRACK_CONTROL_POINTS = {
  coastal: [
    // Start/finish straight heading -Z along x = 0
    [0, 2.0, 125],
    [0, 2.0, 55],
    [0, 2.0, -25],
    [0, 2.0, -110],
    // Turn 1: fast right sweeper
    [22, 2.5, -195],
    [98, 4.0, -242],
    // Turn 2: climbing coastal cliff bend
    [188, 9.5, -222],
    [248, 15.0, -155],
    // Turn 3: sweeping S-curves overlooking the bay
    [234, 17.5, -62],
    [182, 12.0, 0],
    [206, 7.5, 68],
    // Turn 4: wide seaside hairpin
    [268, 4.5, 142],
    [232, 2.8, 218],
    [150, 2.0, 238],
    // Turn 5: fast arc back onto start straight
    [72, 2.0, 212],
    [12, 2.0, 172],
  ],
  alpine: [
    // Start/finish straight heading -Z along x = 0
    [0, 4.0, 128],
    [0, 4.0, 52],
    [0, 4.0, -28],
    [0, 4.0, -118],
    // Turn 1: uphill sweeping left
    [-38, 7.5, -208],
    [-128, 15.5, -242],
    // Turn 2: high alpine ridge crest
    [-225, 24.0, -198],
    [-262, 26.5, -104],
    // Turn 3: technical mountain switchback
    [-186, 20.5, -26],
    [-232, 13.5, 56],
    [-266, 8.5, 146],
    // Turn 4: valley bowl hairpin
    [-198, 4.8, 226],
    [-104, 4.0, 242],
    // Turn 5: fast downhill blast onto main straight
    [-24, 4.0, 196],
  ],
  desert: [
    // Long blistering red-rock canyon straight heading -Z
    [0, 2.0, 145],
    [0, 2.0, 65],
    [0, 2.0, -25],
    [0, 2.0, -125],
    // Wide high-speed canyon sweeper right
    [45, 5.0, -225],
    [155, 10.0, -255],
    [255, 14.0, -195],
    // Red-rock mesa fast S-curves
    [285, 12.0, -90],
    [215, 7.0, -15],
    [255, 5.0, 85],
    // Wide sandy desert bowl hairpin
    [275, 3.0, 185],
    [185, 2.0, 245],
    [85, 2.0, 232],
    [18, 2.0, 198],
  ],
  neon: [
    // Waterfront midnight expressway straight heading -Z
    [0, 1.8, 135],
    [0, 1.8, 55],
    [0, 1.8, -30],
    [0, 1.8, -115],
    // Fast dockside 90-deg sweep right
    [35, 1.8, -205],
    [135, 2.5, -225],
    [235, 6.0, -205],
    // Elevated harbor overpass & tight chicane
    [265, 11.0, -105],
    [195, 9.5, -25],
    [250, 6.0, 65],
    // Harbor promenade wide hairpin
    [245, 2.2, 165],
    [155, 1.8, 215],
    [55, 1.8, 200],
    [12, 1.8, 175],
  ],
  sakura: [
    // Flowing spring highland straight heading -Z
    [0, 5.0, 132],
    [0, 5.0, 52],
    [0, 5.0, -32],
    [0, 5.0, -120],
    // Sweeping hill climb left
    [-52, 10.5, -210],
    [-145, 17.5, -238],
    // Cherry blossom ridge ess-curve
    [-235, 21.0, -172],
    [-255, 18.0, -72],
    [-178, 14.0, 0],
    [-238, 10.5, 88],
    // Wide tea-garden hairpin sweeping back downhill
    [-228, 7.0, 188],
    [-132, 5.5, 232],
    [-42, 5.0, 208],
    [-8, 5.0, 176],
  ],
};

function wrapIndex(i, n) {
  return ((i % n) + n) % n;
}

/**
 * Builds a uniformly arc-length-sampled closed track spline with smooth
 * tangents, right vectors, curvature, banking, and fast spatial query helpers.
 */
export function buildTrackData(trackId, reverse = false) {
  const theme = TRACK_THEMES[trackId] || TRACK_THEMES.coastal;
  const baseCoords = TRACK_CONTROL_POINTS[trackId] || TRACK_CONTROL_POINTS.coastal;
  const ordered = reverse ? [...baseCoords].reverse() : baseCoords;
  const rawPts = ordered.map(([x, y, z]) => new THREE.Vector3(x, y, z));

  const curve = new THREE.CatmullRomCurve3(rawPts, true, 'catmullrom', 0.48);
  const totalLength = curve.getLength();
  const count = theme.samples;

  const points = [];
  const tangents = [];
  const rights = [];
  const ups = [];
  const curvatures = [];
  const banks = [];
  const distances = [];

  for (let i = 0; i < count; i++) {
    const u = i / count;
    points.push(curve.getPointAt(u));
    distances.push(u * totalLength);
  }

  const worldUp = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i < count; i++) {
    const prev = points[wrapIndex(i - 1, count)];
    const next = points[wrapIndex(i + 1, count)];
    const t = new THREE.Vector3().subVectors(next, prev).normalize();
    tangents.push(t);

    const r = new THREE.Vector3().crossVectors(t, worldUp).normalize();
    rights.push(r);
  }

  // Signed horizontal curvature (positive = turning right, negative = turning left)
  const rawCurv = new Array(count).fill(0);
  const stepDist = totalLength / count;
  for (let i = 0; i < count; i++) {
    const tPrev = tangents[wrapIndex(i - 2, count)];
    const tNext = tangents[wrapIndex(i + 2, count)];
    const crossY = tPrev.x * tNext.z - tPrev.z * tNext.x;
    // In XZ with Y-up: turning right (+X when heading -Z) gives crossY > 0
    // Check: tPrev=(0,0,-1), tNext=(0.1,0,-0.995) => 0 - (-1)(0.1) = +0.1
    const angle = Math.asin(Math.max(-1, Math.min(1, crossY)));
    rawCurv[i] = angle / (4 * stepDist);
  }

  // Smooth curvature over window to drive banking, curbs, and AI braking smoothly
  for (let i = 0; i < count; i++) {
    let sum = 0;
    const win = 4;
    for (let k = -win; k <= win; k++) {
      sum += rawCurv[wrapIndex(i + k, count)];
    }
    const c = sum / (win * 2 + 1);
    curvatures.push(c);

    // Subtle inward banking for sweeping corners (kept gentle so start straight is flat)
    const bank = THREE.MathUtils.clamp(c * 4.5, -0.09, 0.09);
    banks.push(bank);

    // Adjust right & up vectors subtly for banking
    const r = rights[i].clone();
    const u = new THREE.Vector3().crossVectors(r, tangents[i]).normalize();
    const bankRot = new THREE.Quaternion().setFromAxisAngle(tangents[i], bank);
    r.applyQuaternion(bankRot).normalize();
    u.applyQuaternion(bankRot).normalize();
    rights[i] = r;
    ups.push(u);
  }

  // Compute bounding box for minimap and terrain sizing
  const bounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity, minY: Infinity, maxY: -Infinity };
  for (const p of points) {
    if (p.x < bounds.minX) bounds.minX = p.x;
    if (p.x > bounds.maxX) bounds.maxX = p.x;
    if (p.z < bounds.minZ) bounds.minZ = p.z;
    if (p.z > bounds.maxZ) bounds.maxZ = p.z;
    if (p.y < bounds.minY) bounds.minY = p.y;
    if (p.y > bounds.maxY) bounds.maxY = p.y;
  }
  const centerX = (bounds.minX + bounds.maxX) * 0.5;
  const centerZ = (bounds.minZ + bounds.maxZ) * 0.5;

  // Place start/finish well down the flat main straight so all 8 staggered grid slots fit comfortably!
  const startIndex = reverse ? Math.round(count * 0.895) : Math.round(count * 0.105);

  const track = {
    id: theme.id,
    reverse,
    theme,
    curve,
    count,
    stepDist,
    totalLength,
    startIndex,
    points,
    tangents,
    rights,
    ups,
    curvatures,
    banks,
    distances,
    bounds,
    center: new THREE.Vector3(centerX, 0, centerZ),
    halfWidth: theme.halfWidth,
    shoulderWidth: theme.shoulderWidth,
    barrierOffset: theme.barrierOffset,
    wrapIndex: (i) => wrapIndex(i, count),
  };

  // Precompute 8-car staggered 2x4 starting grid slots behind startIndex
  track.gridSlots = [];
  for (let slot = 0; slot < GRID_SIZE; slot++) {
    const row = Math.floor(slot / 2);
    const col = slot % 2 === 0 ? -1 : 1;
    const distBehind = 8.5 + row * 8.6 + (col > 0 ? 1.8 : 0);
    const idxOffset = Math.round(distBehind / stepDist);
    const sIdx = wrapIndex(startIndex - idxOffset, count);
    const lateral = col * 3.15;
    const p = points[sIdx].clone().addScaledVector(rights[sIdx], lateral);
    const t = tangents[sIdx];
    const yaw = Math.atan2(t.x, t.z);
    track.gridSlots.push({ sIdx, position: p, lateral, yaw, tangent: t.clone() });
  }

  // Fast nearest spline query (local window first, full fallback if far)
  track.findNearest = (x, z, hintIdx = -1) => {
    let bestIdx = 0;
    let bestDistSq = Infinity;

    if (hintIdx >= 0 && hintIdx < count) {
      const window = 26;
      for (let k = -window; k <= window; k++) {
        const i = wrapIndex(hintIdx + k, count);
        const p = points[i];
        const dx = x - p.x;
        const dz = z - p.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = i;
        }
      }
      // If within generous distance, accept local match
      if (bestDistSq < 36 * 36) {
        return sampleAt(track, bestIdx, x, z);
      }
    }

    // Full scan fallback
    for (let i = 0; i < count; i++) {
      const p = points[i];
      const dx = x - p.x;
      const dz = z - p.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }
    return sampleAt(track, bestIdx, x, z);
  };

  // Sample exact interpolated frame at continuous float index
  track.sampleFloat = (floatIdx) => {
    const wrapped = ((floatIdx % count) + count) % count;
    const i0 = Math.floor(wrapped);
    const i1 = wrapIndex(i0 + 1, count);
    const f = wrapped - i0;
    const pos = new THREE.Vector3().lerpVectors(points[i0], points[i1], f);
    const tan = new THREE.Vector3().lerpVectors(tangents[i0], tangents[i1], f).normalize();
    const right = new THREE.Vector3().lerpVectors(rights[i0], rights[i1], f).normalize();
    const up = new THREE.Vector3().lerpVectors(ups[i0], ups[i1], f).normalize();
    const curv = THREE.MathUtils.lerp(curvatures[i0], curvatures[i1], f);
    const bank = THREE.MathUtils.lerp(banks[i0], banks[i1], f);
    return { pos, tan, right, up, curv, bank };
  };

  // Normalized progress from startIndex in [0, 1)
  track.getProgress = (floatIdx) => {
    const rel = ((floatIdx - startIndex) % count + count) % count;
    return rel / count;
  };

  return track;
}

function sampleAt(track, idx, x, z) {
  const { points, tangents, rights, ups, count, stepDist, curvatures, banks } = track;
  const p = points[idx];
  const t = tangents[idx];
  const dx = x - p.x;
  const dz = z - p.z;
  // Project onto tangent to compute fractional index between segments
  const along = dx * t.x + dz * t.z;
  const floatIdx = ((idx + along / stepDist) % count + count) % count;
  const i0 = Math.floor(floatIdx);
  const i1 = wrapIndex(i0 + 1, count);
  const f = floatIdx - i0;

  const pos = new THREE.Vector3().lerpVectors(points[i0], points[i1], f);
  const tan = new THREE.Vector3().lerpVectors(tangents[i0], tangents[i1], f).normalize();
  const right = new THREE.Vector3().lerpVectors(rights[i0], rights[i1], f).normalize();
  const up = new THREE.Vector3().lerpVectors(ups[i0], ups[i1], f).normalize();
  const curv = THREE.MathUtils.lerp(curvatures[i0], curvatures[i1], f);
  const bank = THREE.MathUtils.lerp(banks[i0], banks[i1], f);

  const rx = x - pos.x;
  const rz = z - pos.z;
  // Signed lateral distance relative to horizontal right vector
  const rightFlatLen = Math.hypot(right.x, right.z) || 1;
  const lateral = (rx * right.x + rz * right.z) / rightFlatLen;
  // Road surface height accounting for subtle banking slope
  const height = pos.y + right.y * lateral;

  return { idx, floatIdx, pos, tan, right, up, lateral, height, curv, bank };
}
