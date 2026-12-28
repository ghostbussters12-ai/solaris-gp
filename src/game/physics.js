import * as THREE from 'three';
import { TOTAL_LAPS } from './config.js';

/**
 * Creates a physics/race state object for a car positioned on a starting grid slot.
 */
export function createCarState(spec, slot, isPlayer, index) {
  return {
    id: spec.id || `car-${index}`,
    name: spec.name,
    color: spec.color,
    isPlayer,
    spec,
    x: slot.position.x,
    y: slot.position.y,
    z: slot.position.z,
    yaw: slot.yaw,
    vx: 0,
    vz: 0,
    speed: 0,          // signed forward speed (m/s)
    vLat: 0,           // lateral slip velocity (m/s)
    steerVisual: 0,
    wheelSpin: 0,
    bodyRoll: 0,
    bodyPitch: 0,
    onCurb: false,
    onOffroad: false,
    damage: 0,
    crashCooldown: 0,
    impactJolt: 0,
    impactSide: 0,
    spinVel: 0,
    stunTimer: 0,
    hitByPlayerTimer: 0,
    takedownRewarded: false,
    repairFlash: 0,
    repairing: false,
    repairCooldown: 0,
    wallHitIntensity: 0,
    wallHitPoint: null,
    // Drift / boost
    drifting: false,
    driftDir: 0,
    driftCharge: 0,    // 0 .. 1.5
    boostTimer: 0,
    boostKind: 'none', // 'nitro' | 'drift' | 'launch'
    nitro: 100,        // 0 .. 100
    // Track & race progress
    sIdx: slot.sIdx,
    floatIdx: slot.sIdx,
    lateral: slot.lateral,
    bank: 0,
    pitchSlope: 0,
    wrongWay: false,
    lap: 1,
    maxCheckpoint: 0, // 0..3 gates must be crossed in sequence to prevent reverse lap cheating
    progress: 0,      // normalized lap progress [0, 1)
    totalProgress: -0.02, // sortable rank metric across laps
    lapStartTime: 0,
    lastLapTime: null,
    bestLapTime: null,
    finished: false,
    finishTime: null,
    // AI fields
    aiPace: spec.basePace || 0.9,
    aiLane: spec.lanePref || 0,
    aiTargetLane: spec.lanePref || 0,
    aiLaneTimer: 0,
    aiAggression: 0.5 + (index * 0.14) % 0.45,
    braking: false,
    // Transient particle emit events
    events: { smoke: 0, sparks: 0, driftTier: 0, boostJustFired: false, curbThump: false, collision: 0, wallScrape: 0, collisionPoint: null },
  };
}

function normalizeAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Updates a single car's arcade-simcade driving physics, drift charge, nitro,
 * spline grounding, barrier reflection, and lap checkpoint tracking.
 */
export function stepCarPhysics(car, input, track, dt, raceTime, racingActive, totalLaps = TOTAL_LAPS, opts = null) {
  const wetness = opts?.wetness || 0;
  const hardcore = Boolean(opts?.hardcore);
  car.events.smoke = 0;
  car.events.sparks = 0;
  car.events.driftTier = 0;
  car.events.boostJustFired = false;
  car.events.curbThump = false;
  car.events.collision = 0;
  car.events.wallScrape = 0;
  car.events.collisionPoint = null;
  car.wallHitIntensity = Math.max(0, car.wallHitIntensity - dt * 4.2);
  car.crashCooldown = Math.max(0, (car.crashCooldown || 0) - dt);
  car.impactJolt = Math.max(0, (car.impactJolt || 0) - dt * 3.4);
  car.stunTimer = Math.max(0, (car.stunTimer || 0) - dt);
  car.hitByPlayerTimer = Math.max(0, (car.hitByPlayerTimer || 0) - dt);
  car.repairFlash = Math.max(0, (car.repairFlash || 0) - dt * 1.9);
  car.repairCooldown = Math.max(0, (car.repairCooldown || 0) - dt);
  car.repairing = false;

  const spec = car.spec;
  const maxSpdBase = spec.maxSpeed || 63;
  const accelBase = spec.accel || 29;
  const brakeBase = spec.brake || 42;
  const baseGrip = spec.grip || 9.0;
  const turnRateBase = spec.turnRate || 2.35;
  const driftGrip = spec.driftGrip || 3.0;
  const driftTurnBonus = spec.driftTurnBonus || 1.4;
  const nitroMul = spec.nitroPower || 1.25;

  // Input sanitization (zeroed when waiting for countdown / paused)
  const throttle = racingActive && !car.finished ? input.throttle : 0;
  const brake = racingActive && !car.finished ? input.brake : 0;
  const steer = racingActive && !car.finished ? input.steer : 0;
  const handbrake = racingActive && !car.finished ? input.drift : false;
  const nitroWant = racingActive && !car.finished ? input.nitro : false;

  // Smooth steering visual
  car.steerVisual = THREE.MathUtils.lerp(car.steerVisual, steer, Math.min(1, dt * 11));
  car.braking = brake > 0.1 || (throttle < 0 && car.speed > 4);

  // Nitro boost logic (manual Shift hold)
  const nitroActive = nitroWant && car.nitro > 4 && car.speed > 8 && throttle >= 0;
  if (nitroActive) {
    car.nitro = Math.max(0, car.nitro - dt * 34);
    car.boostTimer = Math.max(car.boostTimer, 0.12);
    car.boostKind = 'nitro';
  } else if (racingActive && !car.finished) {
    // Passive gentle recharge + faster recharge while drifting!
    const recharge = car.drifting ? 15.5 : 4.2;
    car.nitro = Math.min(100, car.nitro + dt * recharge);
  }

  if (car.boostTimer > 0) {
    car.boostTimer = Math.max(0, car.boostTimer - dt);
  } else {
    car.boostKind = 'none';
  }

  // Forward & Right unit vectors from car yaw (heading +Z rotated by yaw around Y)
  const sinY = Math.sin(car.yaw);
  const cosY = Math.cos(car.yaw);
  const fwdX = sinY;
  const fwdZ = cosY;
  // Right vector in world XZ when heading (sinY, cosY): fwd × up = (-cosY, 0, sinY)
  const rightX = -cosY;
  const rightZ = sinY;

  // Decompose world velocity into car local frame
  let vFwd = car.vx * fwdX + car.vz * fwdZ;
  let vLat = car.vx * rightX + car.vz * rightZ;

  // Initiate / sustain / release DRIFT
  const absSpeed = Math.abs(vFwd);
  const canDrift = handbrake && absSpeed > 18 && !car.onOffroad;
  if (canDrift && !car.drifting) {
    if (Math.abs(steer) > 0.2) {
      car.drifting = true;
      car.driftDir = steer > 0 ? 1 : -1;
      car.driftCharge = Math.max(car.driftCharge, 0.05);
    }
  } else if (car.drifting) {
    if (!handbrake || absSpeed < 12) {
      // Release drift -> award mini-turbo boost if charged!
      if (car.driftCharge >= 1.1) {
        car.boostTimer = Math.max(car.boostTimer, 1.35);
        car.boostKind = 'drift';
        car.events.boostJustFired = true;
        car.events.driftTier = 2;
      } else if (car.driftCharge >= 0.55) {
        car.boostTimer = Math.max(car.boostTimer, 0.85);
        car.boostKind = 'drift';
        car.events.boostJustFired = true;
        car.events.driftTier = 1;
      }
      car.drifting = false;
      car.driftDir = 0;
      car.driftCharge = 0;
    } else {
      // Build drift charge faster when committing into the turn
      const commit = steer * car.driftDir > 0 ? 1.25 : 0.72;
      car.driftCharge = Math.min(1.5, car.driftCharge + dt * 0.85 * commit);
      car.events.smoke = 1.0;
      car.events.sparks = car.driftCharge >= 0.55 ? (car.driftCharge >= 1.1 ? 2 : 1) : 0;
    }
  }

  // Surface modifiers (+ damage slows BOTH player in hardcore AND damaged AI rivals in all modes!)
  const dmg = car.damage || 0;
  const isStunned = (car.stunTimer || 0) > 0;
  const dmgSpeedMul = (hardcore || !car.isPlayer) && dmg > 0.30
    ? Math.max(0.58, 1.0 - (dmg - 0.30) * 0.62)
    : (dmg > 0.75 ? 0.85 : 1.0);
  let topSpeed = maxSpdBase * dmgSpeedMul * (isStunned ? 0.72 : 1.0);
  let accelRate = accelBase * ((hardcore || !car.isPlayer) && dmg > 0.4 ? 0.76 : 1.0) * (isStunned ? 0.25 : 1.0);
  const wetBrakeMul = 1.0 - wetness * 0.22;
  const wetGripMul = 1.0 - wetness * 0.28;
  if (car.boostTimer > 0) {
    topSpeed *= car.boostKind === 'nitro' ? nitroMul : 1.19;
    accelRate *= 1.55;
  }
  if (car.onOffroad) {
    topSpeed *= 0.68;
    accelRate *= 0.72;
  } else if (car.onCurb) {
    topSpeed *= 0.96;
  }
  if (car.drifting) {
    topSpeed *= 0.95;
  }

  // Longitudinal throttle / braking / reverse / aerodynamic drag
  if (car.finished) {
    // Gentle coast-down after checkered flag
    vFwd *= Math.exp(-dt * 1.1);
  } else if (throttle > 0) {
    // Crisp low-end torque curve
    const speedRatio = Math.min(1, Math.max(0, vFwd / topSpeed));
    const torque = 1.0 - speedRatio * 0.42;
    vFwd += throttle * accelRate * torque * dt;
    if (vFwd > topSpeed) {
      vFwd = THREE.MathUtils.lerp(vFwd, topSpeed, Math.min(1, dt * 4.5));
    }
  } else if (brake > 0) {
    if (vFwd > 1.2) {
      vFwd -= brake * brakeBase * wetBrakeMul * dt;
    } else {
      vFwd -= brake * 18 * dt;
      if (vFwd < -18) vFwd = -18;
    }
  } else {
    // Natural rolling resistance
    const drag = car.onOffroad ? 2.4 : 0.75;
    if (Math.abs(vFwd) < 0.25) vFwd = 0;
    else vFwd -= Math.sign(vFwd) * (drag * 4.5 + Math.abs(vFwd) * drag * 0.25) * dt;
  }

  // Steering & yaw dynamics (positive steer = RIGHT => decreases yaw in RH Y-up!)
  const speedSteerFactor = THREE.MathUtils.clamp(absSpeed / 14, 0, 1);
  const highSpeedStability = THREE.MathUtils.lerp(1.0, 0.76, THREE.MathUtils.clamp((absSpeed - 28) / 42, 0, 1));
  const revSign = vFwd >= -0.5 ? 1 : -1;

  let turnCmd = steer + (hardcore && dmg > 0.4 ? (car.impactSide || 1) * (dmg - 0.4) * 0.22 : 0);
  let yawRate = 0;
  if (car.drifting) {
    // Committed drift angle with player modulation (countersteer widens, lean-in tightens!)
    turnCmd = car.driftDir * 0.62 + steer * 0.75;
    yawRate = -turnCmd * turnRateBase * driftTurnBonus * speedSteerFactor * 0.92;
  } else {
    yawRate = -turnCmd * turnRateBase * speedSteerFactor * highSpeedStability * revSign;
  }
  car.yaw = normalizeAngle(car.yaw + (yawRate + (car.spinVel || 0)) * dt);
  // Smoothly damp impact spin angular velocity (slower decay while stunned so fishtails look real!)
  if (Math.abs(car.spinVel || 0) > 0.01) {
    car.spinVel *= Math.exp(-(isStunned ? 2.4 : 6.0) * dt);
    if (Math.abs(car.spinVel) > 0.75) {
      car.events.smoke = Math.max(car.events.smoke, 0.85);
      car.events.sparks = Math.max(car.events.sparks, 1);
    }
  } else {
    car.spinVel = 0;
  }

  // Subtle lateral grip & slip damping (lower grip while stunned/spinning or in Rain!)
  const grip = (car.drifting || isStunned ? driftGrip * (isStunned ? 0.65 : 1.0) : car.onOffroad ? baseGrip * 0.55 : baseGrip) * wetGripMul;
  if (car.drifting) {
    // Slight intentional outward slide during drift for juicy arcade feel
    vLat -= car.driftDir * Math.min(10, absSpeed * 0.16) * dt * 2.2;
  }
  vLat *= Math.exp(-grip * dt);

  // Also emit light smoke on extreme grip cornering
  if (!car.drifting && Math.abs(vLat) > 6.5 && absSpeed > 20) {
    car.events.smoke = 0.45;
  }

  // Recombine velocity along updated heading
  const nSin = Math.sin(car.yaw);
  const nCos = Math.cos(car.yaw);
  const nRightX = -nCos;
  const nRightZ = nSin;
  car.vx = nSin * vFwd + nRightX * vLat;
  car.vz = nCos * vFwd + nRightZ * vLat;
  car.speed = vFwd;
  car.vLat = vLat;

  // Integrate world position
  car.x += car.vx * dt;
  car.z += car.vz * dt;

  // Query spline projection & snap cleanly onto track surface
  const prevFloat = car.floatIdx;
  const sample = track.findNearest(car.x, car.z, car.sIdx);
  car.sIdx = sample.idx;
  car.floatIdx = sample.floatIdx;
  car.lateral = sample.lateral;
  car.bank = sample.bank;

  // Surface states
  const absLat = Math.abs(car.lateral);
  const wasOnCurb = car.onCurb;
  car.onCurb = absLat > track.halfWidth - 0.15 && absLat <= track.halfWidth + 1.15;
  car.onOffroad = absLat > track.halfWidth + 1.15;
  if (car.onCurb && !wasOnCurb && absSpeed > 14) {
    car.events.curbThump = true;
  }

  // Barrier collision reflection with realistic glancing physics & cooldown gating!
  const maxLat = track.barrierOffset - 1.25;
  if (absLat > maxLat) {
    const sign = Math.sign(car.lateral);
    const excess = absLat - maxLat;
    const flatLen = Math.hypot(sample.right.x, sample.right.z) || 1;
    const rx = sample.right.x / flatLen;
    const rz = sample.right.z / flatLen;

    car.x -= rx * sign * (excess + 0.04);
    car.z -= rz * sign * (excess + 0.04);
    car.lateral = sign * (maxLat - 0.04);

    // Velocity along outward wall normal
    const vOut = (car.vx * rx + car.vz * rz) * sign;
    const hitPt = new THREE.Vector3(car.x + rx * sign * 1.05, car.y + 0.55, car.z + rz * sign * 1.05);
    car.wallHitPoint = hitPt;

    if (vOut > 0.4) {
      // Glancing bounce (no pinballing!) + angle-proportional tangential scrub
      const bounce = vOut < 4.5 ? 1.04 : 1.18;
      car.vx -= rx * sign * vOut * bounce;
      car.vz -= rz * sign * vOut * bounce;
      const scrub = 1.0 - THREE.MathUtils.clamp((vOut - 2.0) / 55, 0.015, 0.24);
      car.vx *= scrub;
      car.vz *= scrub;
      car.speed = car.vx * nSin + car.vz * nCos;
      car.events.sparks = Math.max(car.events.sparks, 1);

      if (vOut < 4.5) {
        // Gentle rail rub — sparks & subtle scrape sound only, no crunch/hitstop spam
        if (absSpeed > 8) car.events.wallScrape = Math.min(1, absSpeed / 40);
      } else if ((car.crashCooldown || 0) <= 0) {
        const intensity = THREE.MathUtils.clamp((vOut - 3.2) / 22, 0.2, 1.0);
        car.wallHitIntensity = Math.max(car.wallHitIntensity, intensity);
        car.events.collision = intensity;
        car.events.collisionPoint = hitPt;
        car.crashCooldown = 0.44;
        car.impactJolt = Math.max(car.impactJolt || 0, intensity);
        car.impactSide = -sign;
      }
    } else if (absSpeed > 10) {
      // Sliding gently flush against guardrail
      car.vx *= 0.992;
      car.vz *= 0.992;
      car.speed = car.vx * nSin + car.vz * nCos;
      car.events.sparks = Math.max(car.events.sparks, 0.6);
      car.events.wallScrape = Math.min(0.6, absSpeed / 55);
    }

    // Guide nose cleanly parallel to barrier instead of pinning into the wall
    const tanYaw = Math.atan2(sample.tan.x, sample.tan.z);
    const diff = normalizeAngle(tanYaw - car.yaw);
    if (Math.abs(diff) > 0.22 && vOut > 1.0) {
      const deflect = Math.min(Math.abs(diff) * 0.45, Math.max(0.08, vOut * 0.025));
      car.yaw = normalizeAngle(car.yaw + Math.sign(diff) * deflect);
    } else if (Math.abs(diff) > 0.35) {
      car.yaw = normalizeAngle(car.yaw + Math.sign(diff) * dt * 2.8);
    }
  }

  // Smooth elevation & slope pitch matching road geometry
  const nextSampleHeight = sample.height;
  car.y = THREE.MathUtils.lerp(car.y, nextSampleHeight, Math.min(1, dt * 28));
  const roadPitch = Math.atan2(sample.tan.y, Math.hypot(sample.tan.x, sample.tan.z));
  car.pitchSlope = THREE.MathUtils.lerp(car.pitchSlope, -roadPitch, Math.min(1, dt * 12));

  // Dynamic suspension body roll (lean outward in turns) & squat/dive
  const targetRoll = THREE.MathUtils.clamp(-yawRate * absSpeed * 0.0022 - vLat * 0.007, -0.14, 0.14);
  const targetPitch = car.braking
    ? 0.045
    : car.boostTimer > 0
      ? -0.042
      : throttle > 0
        ? -0.024
        : 0;
  car.bodyRoll = THREE.MathUtils.lerp(car.bodyRoll, targetRoll, Math.min(1, dt * 10));
  car.bodyPitch = THREE.MathUtils.lerp(car.bodyPitch, targetPitch, Math.min(1, dt * 8));

  // Wheel rotation
  car.wheelSpin += (vFwd / 0.39) * dt;

  // Wrong-way check
  const dotTan = nSin * sample.tan.x + nCos * sample.tan.z;
  car.wrongWay = racingActive && !car.finished && dotTan < -0.35 && absSpeed > 3.5;

  // Strict 4-sector lap checkpoint progression
  const newProgress = track.getProgress(car.floatIdx);
  const oldProgress = track.getProgress(prevFloat);
  car.progress = newProgress;

  // Advance sequential gates: 0 -> [0.2..0.45] -> [0.45..0.7] -> [0.7..0.95] -> wrap across 0
  if (newProgress >= 0.2 && newProgress < 0.48 && car.maxCheckpoint === 0) car.maxCheckpoint = 1;
  else if (newProgress >= 0.48 && newProgress < 0.74 && car.maxCheckpoint === 1) car.maxCheckpoint = 2;
  else if (newProgress >= 0.74 && newProgress < 0.99 && car.maxCheckpoint === 2) car.maxCheckpoint = 3;

  const crossedFinishForward = oldProgress > 0.85 && newProgress < 0.15;
  let lapCompleted = false;
  if (racingActive && crossedFinishForward && car.maxCheckpoint === 3 && !car.finished) {
    const lapTime = raceTime - car.lapStartTime;
    car.lastLapTime = lapTime;
    if (car.bestLapTime === null || lapTime < car.bestLapTime) {
      car.bestLapTime = lapTime;
    }
    car.lapStartTime = raceTime;
    car.maxCheckpoint = 0;
    lapCompleted = true;

    if (car.lap >= totalLaps) {
      car.finished = true;
      car.finishTime = raceTime;
    } else {
      car.lap += 1;
    }
  }

  // Handle start-line pre-race negative offset gracefully
  const lapBase = car.finished ? totalLaps + 0.5 : car.lap - 1;
  const effectiveProg =
    car.lap === 1 && car.maxCheckpoint === 0 && newProgress > 0.8 ? newProgress - 1.0 : newProgress;
  car.totalProgress = lapBase + effectiveProg;

  return { lapCompleted };
}

/**
 * Generates intelligent competitive racing inputs for AI rival cars.
 */
export function computeAIInput(car, allCars, track, dt, playerCar, difficulty = null) {
  // AI physically loses control when stunned/spun out by a collision!
  if ((car.stunTimer || 0) > 0) {
    return {
      throttle: 0.08,
      brake: Math.abs(car.speed) > 22 ? 0.42 : 0.0,
      steer: 0,
      drift: true,
      nitro: false,
    };
  }

  car.aiLaneTimer -= dt;
  if (car.aiLaneTimer <= 0) {
    car.aiLaneTimer = 1.6 + Math.random() * 2.2;
    car.aiTargetLane = (car.spec.lanePref || 0) + (Math.random() - 0.5) * 4.2;
  }

  // Side-to-side overtaking & clean pack spacing for 8-car field
  let avoidOffset = 0;
  for (const other of allCars) {
    if (other === car) continue;
    const dx = other.x - car.x;
    const dz = other.z - car.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 16 && dist > 0.1) {
      const fwdDot = dx * Math.sin(car.yaw) + dz * Math.cos(car.yaw);
      if (fwdDot > -0.5) {
        const latDiff = car.lateral - other.lateral;
        avoidOffset += (latDiff >= 0 ? 1 : -1) * 4.0 * (1 - dist / 16);
      }
    }
  }
  const desiredLane = THREE.MathUtils.clamp(
    car.aiTargetLane + avoidOffset,
    -(track.halfWidth - 2.1),
    track.halfWidth - 2.1
  );
  car.aiLane = THREE.MathUtils.lerp(car.aiLane, desiredLane, Math.min(1, dt * 2.8));

  const lookAheadDist = THREE.MathUtils.clamp(14 + Math.abs(car.speed) * 0.38, 14, 34);
  const lookIdx = car.floatIdx + lookAheadDist / track.stepDist;
  const targetFrame = track.sampleFloat(lookIdx);
  const targetX = targetFrame.pos.x + targetFrame.right.x * car.aiLane;
  const targetZ = targetFrame.pos.z + targetFrame.right.z * car.aiLane;

  const desiredYaw = Math.atan2(targetX - car.x, targetZ - car.z);
  const angleErr = normalizeAngle(desiredYaw - car.yaw);
  const steer = THREE.MathUtils.clamp(-angleErr * 2.4, -1, 1);

  let maxCurv = 0;
  for (const step of [5, 11, 18, 25]) {
    const f = track.sampleFloat(car.floatIdx + step);
    maxCurv = Math.max(maxCurv, Math.abs(f.curv));
  }

  // Difficulty scaling & balanced rubber-banding
  const paceMul = difficulty?.paceMul ?? 0.96;
  const cornerCapMul = difficulty?.cornerCapMul ?? 0.98;
  const rbUp = difficulty?.rubberBandUp ?? 0.075;
  const rbDown = difficulty?.rubberBandDown ?? 0.055;
  const nitroChance = difficulty?.aiNitroChance ?? 0.65;

  let pace = car.aiPace * paceMul;
  if (playerCar && !playerCar.finished) {
    const gap = playerCar.totalProgress - car.totalProgress;
    if (gap > 0.08) pace += Math.min(rbUp, gap * 0.35);
    else if (gap < -0.11) pace -= Math.min(rbDown, -gap * 0.25);
  }

  // Damaged AI visibly loses top pace and recovers more cautiously
  const dmg = car.damage || 0;
  if (dmg > 0.30) {
    pace *= Math.max(0.62, 1.0 - (dmg - 0.30) * 0.55);
  }
  const cornerSpeedCap = (maxCurv > 0.022 ? 33 : maxCurv > 0.015 ? 43 : maxCurv > 0.01 ? 52 : 70) * cornerCapMul;
  const desiredSpeed = Math.min(car.spec.maxSpeed * pace, cornerSpeedCap * (0.94 + car.aiAggression * 0.1));

  let throttle = 1;
  let brake = 0;
  if (car.speed > desiredSpeed + 3.5) {
    throttle = 0;
    brake = THREE.MathUtils.clamp((car.speed - desiredSpeed) / 14, 0.2, 0.85);
  } else if (car.speed > desiredSpeed) {
    throttle = 0.35;
  }

  const drift = maxCurv > 0.017 && Math.abs(angleErr) > 0.24 && car.speed > 26;
  const nitro =
    nitroChance > 0 &&
    maxCurv < 0.006 &&
    Math.abs(angleErr) < 0.12 &&
    car.nitro > (78 - nitroChance * 22) &&
    playerCar &&
    playerCar.totalProgress > car.totalProgress + 0.03;

  return { throttle, brake, steer, drift, nitro };
}

/**
 * Realistic asymmetric car-to-car collision resolution:
 * - Ramming car keeps momentum while the struck car gets shoved, spun out (spinVel),
 *   momentarily stunned (AI cannot snap back onto rails!), damaged, and tagged for takedowns!
 */
export function resolveCarCollisions(cars) {
  const minDist = 2.65;
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i];
      const b = cars[j];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist && distSq > 0.0001) {
        const dist = Math.sqrt(distSq);
        const nx = dx / dist;
        const nz = dz / dist;
        const overlap = (minDist - dist) * 0.56;

        // Forward vectors determine WHO is ramming vs WHO is struck on the side/rear!
        const aSin = Math.sin(a.yaw), aCos = Math.cos(a.yaw);
        const bSin = Math.sin(b.yaw), bCos = Math.cos(b.yaw);
        const aAttack = Math.max(0, aSin * nx + aCos * nz);        // A nose pointed into B
        const bAttack = Math.max(0, -(bSin * nx + bCos * nz));     // B nose pointed into A
        // Higher share goes to the victim (rammer keeps authority, victim gets shoved hard!)
        const aRecoil = THREE.MathUtils.clamp(0.45 + (bAttack - aAttack) * 0.38, 0.25, 0.95);
        const bRecoil = THREE.MathUtils.clamp(0.45 + (aAttack - bAttack) * 0.38, 0.25, 0.95);

        a.x -= nx * overlap * (aRecoil * 1.4);
        a.z -= nz * overlap * (aRecoil * 1.4);
        b.x += nx * overlap * (bRecoil * 1.4);
        b.z += nz * overlap * (bRecoil * 1.4);

        const rvx = b.vx - a.vx;
        const rvz = b.vz - a.vz;
        const velAlongNormal = rvx * nx + rvz * nz;
        if (velAlongNormal < 0) {
          const closing = -velAlongNormal;
          const totalImpulse = closing * 1.38;
          a.vx -= nx * totalImpulse * aRecoil;
          a.vz -= nz * totalImpulse * aRecoil;
          b.vx += nx * totalImpulse * bRecoil;
          b.vz += nz * totalImpulse * bRecoil;
          // Slight lateral slide boost so side-shunts visibly drift sideways off line!
          if (closing >= 2.8) {
            b.vx += nx * Math.min(10, closing * 0.38) * bRecoil;
            b.vz += nz * Math.min(10, closing * 0.38) * bRecoil;
            a.vx -= nx * Math.min(8, closing * 0.28) * aRecoil;
            a.vz -= nz * Math.min(8, closing * 0.28) * aRecoil;
          }
          a.speed = a.vx * aSin + a.vz * aCos;
          b.speed = b.vx * bSin + b.vz * bCos;

          const midPt = new THREE.Vector3((a.x + b.x) * 0.5, (a.y + b.y) * 0.5 + 0.58, (a.z + b.z) * 0.5);
          a.events.sparks = Math.max(a.events.sparks, 1);
          b.events.sparks = Math.max(b.events.sparks, 1);

          // Tag victim if hit by player so wall-slam or heavy wreck rewards a TAKEDOWN!
          if (a.isPlayer && !b.isPlayer) b.hitByPlayerTimer = 3.8;
          if (b.isPlayer && !a.isPlayer) a.hitByPlayerTimer = 3.8;

          if (closing >= 2.6) {
            // Compute persistent angular spin-out torque (side hits spin the victim hard!)
            const crossA = aSin * nz - aCos * nx;
            const crossB = bSin * nz - bCos * nx;
            const tx = -nz, tz = nx;
            const fallbackDir = Math.sign(rvx * tx + rvz * tz) || 1;
            const baseSpin = THREE.MathUtils.clamp((closing - 1.5) * 0.26, 0.7, 5.2);

            const spinA = (Math.sign(crossA) || fallbackDir) * baseSpin * (aRecoil * 1.15) * (a.isPlayer ? 0.55 : 1.0);
            const spinB = -(Math.sign(crossB) || fallbackDir) * baseSpin * (bRecoil * 1.15) * (b.isPlayer ? 0.55 : 1.0);
            a.spinVel = THREE.MathUtils.clamp((a.spinVel || 0) + spinA, -5.8, 5.8);
            b.spinVel = THREE.MathUtils.clamp((b.spinVel || 0) + spinB, -5.8, 5.8);

            const intensity = THREE.MathUtils.clamp((closing - 1.8) / 18, 0.22, 1.0);
            const stunGain = (car) => (car.isPlayer ? 0 : THREE.MathUtils.clamp(0.45 + intensity * 1.25, 0.45, 1.65));

            if ((a.crashCooldown || 0) <= 0) {
              const aInt = THREE.MathUtils.clamp(intensity * (0.6 + aRecoil * 0.7), 0.18, 1.0);
              a.events.collision = Math.max(a.events.collision, aInt);
              a.events.collisionPoint = midPt;
              a.wallHitIntensity = Math.max(a.wallHitIntensity, aInt * 0.85);
              a.crashCooldown = 0.36;
              a.impactJolt = Math.max(a.impactJolt || 0, aInt);
              a.impactSide = Math.sign(nx * -aCos + nz * aSin) || 1;
              if (!a.isPlayer && aRecoil > 0.36) a.stunTimer = Math.max(a.stunTimer || 0, stunGain(a));
            }
            if ((b.crashCooldown || 0) <= 0) {
              const bInt = THREE.MathUtils.clamp(intensity * (0.6 + bRecoil * 0.7), 0.18, 1.0);
              b.events.collision = Math.max(b.events.collision, bInt);
              b.events.collisionPoint = midPt;
              b.wallHitIntensity = Math.max(b.wallHitIntensity, bInt * 0.85);
              b.crashCooldown = 0.36;
              b.impactJolt = Math.max(b.impactJolt || 0, bInt);
              b.impactSide = -Math.sign(nx * -bCos + nz * bSin) || -1;
              if (!b.isPlayer && bRecoil > 0.36) b.stunTimer = Math.max(b.stunTimer || 0, stunGain(b));
            }
          } else {
            a.events.wallScrape = Math.max(a.events.wallScrape, 0.35);
            b.events.wallScrape = Math.max(b.events.wallScrape, 0.35);
          }
        }
      }
    }
  }
}
