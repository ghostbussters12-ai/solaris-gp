import * as THREE from 'three';
import { CSM } from 'three/examples/jsm/csm/CSM.js';
import {
  CALIPER_COLORS,
  CAMERA_MODES,
  CARS,
  CHAMP_POINTS,
  DEFAULT_MODS,
  DIFFICULTIES,
  GRID_SIZE,
  PAINT_FINISHES,
  PAINT_SWATCHES,
  RIM_FINISHES,
  RIVAL_PRESETS,
  STRIPE_STYLES,
  SUNSTRIP_TINTS,
  TIRE_COMPOUND_COLORS,
  TOTAL_LAPS,
  UNDERGLOW_COLORS,
  UPGRADE_TIERS,
  WING_STYLES,
} from './config.js';
import { buildTrackData } from './tracks.js';
import { buildEnvironment } from './environment.js';
import { createCarMesh } from './carMesh.js';
import { computeAIInput, createCarState, resolveCarCollisions, stepCarPhysics } from './physics.js';
import { ParticleSystem } from './particles.js';
import { VolumetricSmokeSystem } from './volumetricSmoke.js';
import { SkidmarkSystem } from './skidmarks.js';
import { WaterRippleSim } from './waterRipple.js';
import { PostFXPipeline } from './postFX.js';
import { RaceAudio } from './audio.js';
import { Minimap } from './minimap.js';
import { buildStuntPark, stepStuntCar } from './stuntPark.js';
import { getMissionSummary, loadMissionState, recordMissionEvent, saveMissionState } from './missions.js';
import { RainSystem, resolveAtmosphere } from './weather.js';
import { DebrisSystem } from './debris.js';
import { pollGamepad, rumbleGamepad } from './gamepad.js';
import { NetClient } from './netClient.js';
import { InfiniteRoadWorld, getBiomeAtZ, getInfiniteRoadSample, stepInfiniteCar } from './infiniteRoad.js';

const STORAGE_PREFIX = 'solaris_gp_best_';
const MODS_STORAGE_KEY = 'solaris_gp_garage_v2';

export class SolarisGameEngine {
  constructor(canvas, minimapCanvas, callbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks || {};
    this.minimap = new Minimap(minimapCanvas);
    this.audio = new RaceAudio();

    // Renderer (linear pipeline for OutputPass ACES Filmic tone mapping)
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;

    this.scene = new THREE.Scene();
    this.scene.environmentIntensity = 1.15;
    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.4, 1500);

    // Dynamic Reflections (live CubeCamera + PMREM environment map around player car)
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileCubemapShader();
    const gl = this.renderer.getContext();
    const supportsHalfCube =
      this.renderer.capabilities.isWebGL2 &&
      Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    this.cubeRT = new THREE.WebGLCubeRenderTarget(128, {
      type: supportsHalfCube ? THREE.HalfFloatType : THREE.UnsignedByteType,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
    });
    this.cubeCamera = new THREE.CubeCamera(0.8, 1200, this.cubeRT);
    this.currentEnvRT = null;
    this.frameCounter = 0;

    // GPU Ripple Simulation (ping-pong 2D wave equation)
    this.rippleSim = new WaterRippleSim(this.renderer, 128);

    // Post-FX pipeline (Per-Object Motion Blur + Heat Haze + God Rays + OutputPass)
    this.postFX = new PostFXPipeline(this.renderer, this.scene, this.camera);
    this.qualityMode = 'ultra'; // 'ultra' | 'balanced'

    // State
    this.mode = 'menu';
    this.selectedTrackId = 'coastal';
    this.selectedDifficultyId = 'pro';
    this.gameMode = 'race'; // 'race' | 'practice' | 'stunt' | 'elimination' | 'drift' | 'cup' | 'split'
    this.reverseTrack = false;
    this.timeOfDay = 'auto';
    this.weather = 'dry';
    this.hardcoreDamage = false;
    this.roamingStuntAI = true;
    this.showRacingLine = false;
    this.manualGears = false;
    this.manualGear = 1;
    this.hudVisible = true;
    this.rewindBuffer = [];
    this.rewindSampleTimer = 0;
    this.sectorBest = [null, null, null];
    this.lastSectorIdx = 0;
    this.sectorStartTime = 0;
    this.sectorDelta = null;
    this.sectorDeltaTimer = 0;
    this.atmosphere = null;
    this.elimTimer = 22.0;
    this.eliminatedSet = new Set();
    this.driftScore = 0;
    this.cupOrder = ['coastal', 'alpine', 'desert', 'neon', 'sakura'];
    this.cupRound = 0;
    this.cupPoints = {};
    this.rain = null;
    this.debris = null;
    this.net = new NetClient();
    this.onlineName = 'DRIVER';
    this.onlineRoomCode = null;
    this.onlineAiFill = true;
    this.onlineInfinite = false;
    this.infiniteRoad = null;
    this.lastBiomeId = '';
    this.remoteStates = new Map();
    this.netSendTimer = 0;
    this.net.onEvent((ev) => this.handleNetEvent(ev));
    this.photoOrbit = { yaw: 0.6, pitch: 0.25, dist: 9.2, fov: 56, tilt: 0, exposure: 1.06, dragging: false, lx: 0, ly: 0 };
    this.camera2 = new THREE.PerspectiveCamera(62, (window.innerWidth * 0.5) / window.innerHeight, 0.4, 1500);
    this.cam2Pos = new THREE.Vector3();
    this.cam2Look = new THREE.Vector3();
    this.cam2Init = false;
    this.keys2 = { up: false, down: false, left: false, right: false, drift: false, nitro: false };
    this.garage = this.loadGarage();
    this.mods = this.garage.mods;
    this.selectedCarId = this.garage.activeCarId || 'civica'; // Start with simplest car CIVICA S!
    this.missionState = loadMissionState();
    // Give new players a small $500 starter welcome purse to buy their first mod!
    if (this.missionState.credits === 0 && Object.keys(this.missionState.completed).length === 0 && !this.garage.welcomed) {
      this.missionState.credits = 500;
      this.garage.welcomed = true;
      saveMissionState(this.missionState);
      this.saveGarage();
    }
    this.hitstopTimer = 0;
    this.stuntPark = null;
    this.comboPts = 0;
    this.comboMult = 1;
    this.comboTimer = 0;
    this.photoMode = false;
    this.lookBack = false;
    this.slipstreamActive = false;
    this.nearMissCooldown = 0;
    this.ghostMesh = null;
    this.ghostRecording = [];
    this.ghostBestPath = null;
    this.ghostSampleTimer = 0;
    this.lapHistory = [];
    this.lapDelta = null;
    this.lapDeltaTimer = 0;
    this.cameraModeIdx = 0;

    this.track = null;
    this.env = null;
    this.csm = null;
    this.particles = null;
    this.volumetricSmoke = null;
    this.skidmarks = null;
    this.cars = [];
    this.carMeshes = [];
    this.sunDir = new THREE.Vector3(0.55, 0.22, -0.8).normalize();

    this.raceTime = 0;
    this.countdownTimer = 0;
    this.countdownStage = 0;
    this.menuTime = 0;
    this.bannerTimer = 0;
    this.bannerText = '';
    this.bannerColor = 'gold';
    this.lastFrameTime = performance.now();
    this.accumulator = 0;
    this.screenShake = 0;
    this.rafId = null;

    this.camPos = new THREE.Vector3();
    this.camLook = new THREE.Vector3();
    this.camInitialized = false;

    this.keys = { up: false, down: false, left: false, right: false, drift: false, nitro: false };
    this.touch = { throttle: false, brake: false, left: false, right: false, drift: false, nitro: false };

    this.onResize = this.handleResize.bind(this);
    this.onKeyDown = this.handleKeyDown.bind(this);
    this.onKeyUp = this.handleKeyUp.bind(this);
    this.onPointerDown = this.handlePointerDown.bind(this);
    this.onPointerMove = this.handlePointerMove.bind(this);
    this.onPointerUp = this.handlePointerUp.bind(this);
    this.onWheel = this.handleWheel.bind(this);

    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('wheel', this.onWheel, { passive: true });

    this.loadWorld(this.selectedTrackId, this.selectedCarId);
    this.loop = this.tick.bind(this);
    this.rafId = requestAnimationFrame(this.loop);
  }

  loadGarage() {
    const def = {
      welcomed: false,
      activeCarId: 'civica',
      ownedCars: ['civica'],
      ownedPaints: ['stock'],
      ownedWings: ['none'],
      ownedRims: ['alloy'],
      ownedUnderglow: ['off'],
      ownedCalipers: ['stock'],
      maxUpgrades: { engine: 0, tires: 0, aero: 0, brakes: 0, exhaust: 0 },
      mods: { ...DEFAULT_MODS },
    };
    try {
      const raw = JSON.parse(localStorage.getItem(MODS_STORAGE_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        return {
          ...def,
          ...raw,
          ownedCars: Array.isArray(raw.ownedCars) && raw.ownedCars.includes('civica') ? raw.ownedCars : ['civica'],
          maxUpgrades: { ...def.maxUpgrades, ...(raw.maxUpgrades || {}) },
          mods: { ...DEFAULT_MODS, ...(raw.mods || {}) },
        };
      }
    } catch {
      // Ignore storage error
    }
    return def;
  }

  saveGarage() {
    this.garage.mods = this.mods;
    try {
      localStorage.setItem(MODS_STORAGE_KEY, JSON.stringify(this.garage));
    } catch {
      // Ignore storage error
    }
  }

  buyOrEquipCar(carId) {
    const car = CARS.find((c) => c.id === carId);
    if (!car) return { ok: false, reason: 'Invalid car' };
    this.selectedCarId = carId;
    if (this.garage.ownedCars.includes(carId)) {
      this.garage.activeCarId = carId;
      this.saveGarage();
      this.loadWorld(this.selectedTrackId, carId);
      return { ok: true, equipped: true };
    }
    // Just preview locked car in 3D showcase!
    this.loadWorld(this.selectedTrackId, carId);
    return { ok: false, previewOnly: true, price: car.price };
  }

  purchaseCar(carId) {
    const car = CARS.find((c) => c.id === carId);
    if (!car) return { ok: false };
    if (this.garage.ownedCars.includes(carId)) {
      this.garage.activeCarId = carId;
      this.selectedCarId = carId;
      this.saveGarage();
      this.loadWorld(this.selectedTrackId, carId);
      return { ok: true };
    }
    if (this.missionState.credits < car.price) {
      this.audio.playDenied();
      return { ok: false, need: car.price - this.missionState.credits };
    }
    this.missionState.credits -= car.price;
    this.garage.ownedCars.push(carId);
    this.garage.activeCarId = carId;
    this.selectedCarId = carId;
    saveMissionState(this.missionState);
    this.saveGarage();
    this.audio.playBuyChime();
    this.loadWorld(this.selectedTrackId, carId);
    this.callbacks.onMissionsUpdate?.(this.getMissions());
    return { ok: true, bought: true };
  }

  buyOrEquipUpgrade(key, level) {
    const tier = UPGRADE_TIERS[level];
    if (!tier) return { ok: false };
    const unlocked = this.garage.maxUpgrades[key] || 0;
    if (level <= unlocked) {
      this.mods = { ...this.mods, [key]: level };
      this.saveGarage();
      this.loadWorld(this.selectedTrackId, this.selectedCarId);
      return { ok: true };
    }
    if (this.missionState.credits < tier.price) {
      this.audio.playDenied();
      return { ok: false, need: tier.price - this.missionState.credits };
    }
    this.missionState.credits -= tier.price;
    this.garage.maxUpgrades[key] = Math.max(unlocked, level);
    this.mods = { ...this.mods, [key]: level };
    saveMissionState(this.missionState);
    this.saveGarage();
    this.audio.playBuyChime();
    this.loadWorld(this.selectedTrackId, this.selectedCarId);
    this.callbacks.onMissionsUpdate?.(this.getMissions());
    return { ok: true, bought: true };
  }

  buyOrEquipVisual(kind, id) {
    const map = {
      paintId: { list: PAINT_SWATCHES, ownedKey: 'ownedPaints' },
      wingStyle: { list: WING_STYLES, ownedKey: 'ownedWings' },
      rimFinish: { list: RIM_FINISHES, ownedKey: 'ownedRims' },
      underglow: { list: UNDERGLOW_COLORS, ownedKey: 'ownedUnderglow' },
      caliperId: { list: CALIPER_COLORS, ownedKey: 'ownedCalipers' },
    };
    const cfg = map[kind];
    if (!cfg) return { ok: false };
    const item = cfg.list.find((x) => x.id === id);
    if (!item) return { ok: false };
    const owned = this.garage[cfg.ownedKey] || [];
    if (owned.includes(id) || item.price === 0) {
      this.mods = { ...this.mods, [kind]: id };
      this.saveGarage();
      this.loadWorld(this.selectedTrackId, this.selectedCarId);
      return { ok: true };
    }
    if (this.missionState.credits < item.price) {
      this.audio.playDenied();
      return { ok: false, need: item.price - this.missionState.credits };
    }
    this.missionState.credits -= item.price;
    this.garage[cfg.ownedKey] = [...owned, id];
    this.mods = { ...this.mods, [kind]: id };
    saveMissionState(this.missionState);
    this.saveGarage();
    this.audio.playBuyChime();
    this.loadWorld(this.selectedTrackId, this.selectedCarId);
    this.callbacks.onMissionsUpdate?.(this.getMissions());
    return { ok: true, bought: true };
  }

  getModifiedPlayerPreset(basePreset) {
    const eng = UPGRADE_TIERS[this.mods.engine] || UPGRADE_TIERS[0];
    const tir = UPGRADE_TIERS[this.mods.tires] || UPGRADE_TIERS[0];
    const aer = UPGRADE_TIERS[this.mods.aero] || UPGRADE_TIERS[0];
    const brk = UPGRADE_TIERS[this.mods.brakes] || UPGRADE_TIERS[0];
    const exh = UPGRADE_TIERS[this.mods.exhaust] || UPGRADE_TIERS[0];
    const paint = PAINT_SWATCHES.find((p) => p.id === this.mods.paintId);
    const fin = PAINT_FINISHES.find((f) => f.id === this.mods.paintFinish) || PAINT_FINISHES[0];
    const strip = STRIPE_STYLES.find((s) => s.id === this.mods.stripeStyle) || STRIPE_STYLES[0];
    const sunst = SUNSTRIP_TINTS.find((s) => s.id === this.mods.sunstripId) || SUNSTRIP_TINTS[0];
    const rim = RIM_FINISHES.find((r) => r.id === this.mods.rimFinish) || RIM_FINISHES[0];
    const ug = UNDERGLOW_COLORS.find((u) => u.id === this.mods.underglow);
    const cal = CALIPER_COLORS.find((c) => c.id === this.mods.caliperId);
    return {
      ...basePreset,
      color: paint && paint.hex !== null ? paint.hex : basePreset.color,
      paintFinishMeta: fin,
      stripeStyle: strip.id,
      sunstripColor: sunst.color,
      customNum: this.mods.customNum || '',
      wingStyle: WING_STYLES.some((w) => w.id === this.mods.wingStyle) ? this.mods.wingStyle : 'none',
      rimColor: rim.color,
      underglowColor: ug && ug.hex !== null ? ug.hex : null,
      caliper: cal && cal.hex !== null ? cal.hex : basePreset.caliper,
      tireCompoundColor: TIRE_COMPOUND_COLORS[this.mods.tires] || TIRE_COMPOUND_COLORS[0],
      armorMul: brk.armorMul,
      exhaustScale: exh.exhaustMul,
      maxSpeed: basePreset.maxSpeed * eng.speedMul,
      accel: basePreset.accel * eng.accelMul * exh.exhaustMul,
      grip: basePreset.grip * tir.gripMul,
      brake: basePreset.brake * tir.brakeMul * brk.brakeMul,
      driftTurnBonus: basePreset.driftTurnBonus * aer.driftMul,
      nitroPower: basePreset.nitroPower * aer.nitroMul,
      stats: {
        speed: Math.min(100, basePreset.stats.speed + eng.statBonus),
        accel: Math.min(100, basePreset.stats.accel + eng.statBonus + Math.round(exh.statBonus * 0.5)),
        handling: Math.min(100, basePreset.stats.handling + tir.statBonus + Math.round(brk.statBonus * 0.4)),
        drift: Math.min(100, basePreset.stats.drift + aer.statBonus),
      },
    };
  }

  setGameMode(gm) {
    const valid = ['race', 'practice', 'stunt', 'elimination', 'drift', 'cup', 'split', 'online', 'infinite'];
    this.gameMode = valid.includes(gm) ? gm : 'race';
  }

  handleNetEvent(ev) {
    if (ev.type === 'player_state') {
      this.remoteStates.set(ev.id, { d: ev.d, at: performance.now() });
      return;
    }
    if (ev.type === 'remote_hit') {
      const player = this.getPlayerCar();
      if (!player || this.mode !== 'racing') return;
      player.vx += ev.ix || 0;
      player.vz += ev.iz || 0;
      player.spinVel = THREE.MathUtils.clamp((player.spinVel || 0) + (ev.spin || 0), -5.8, 5.8);
      player.damage = Math.min(1, (player.damage || 0) + (ev.dmg || 0) * (player.spec.armorMul || 1.0));
      player.impactJolt = 0.85;
      player.wallHitIntensity = 0.85;
      this.audio.playCrashCrunch(0.75);
      rumbleGamepad(0, 0.8, 0.55, 160);
      this.particles?.emitDebris(player.x, player.y + 0.4, player.z, player.color, 0.75);
      this.debris?.emitParts(player.x, player.y + 0.2, player.z, player.color, 3, player.y);
      this.screenShake = Math.max(this.screenShake, 0.55);
      this.showBanner('HIT BY RIVAL! ([F] REPAIR)', 'red', 1.2);
      return;
    }
    if (ev.type === 'player_left') {
      this.remoteStates.delete(ev.id);
      const rc = this.cars.find((c) => c.netId === ev.id);
      if (rc) rc.disconnected = true;
      this.callbacks.onOnlineUpdate?.({ event: 'update', net: this.getOnlineSnapshot() });
      return;
    }
    if (ev.type === 'race_start' && ev.room) {
      const s = ev.room.settings;
      this.onlineRoomCode = ev.room.code || null;
      this.onlineInfinite = s.mode === 'infinite';
      this.gameMode = s.mode === 'infinite' ? 'infinite' : 'online';
      this.selectedTrackId = s.trackId || 'coastal';
      this.reverseTrack = Boolean(s.reverse);
      this.weather = s.weather === 'rain' ? 'rain' : 'dry';
      this.timeOfDay = s.timeOfDay || 'auto';
      this.hardcoreDamage = Boolean(s.hardcore);
      this.onlineAiFill = s.mode === 'infinite' ? false : s.aiFill !== false;
      this.remoteStates.clear();
      this.callbacks.onOnlineUpdate?.({ event: 'race_start', net: this.getOnlineSnapshot() });
      this.startRace(false);
      return;
    }
    this.callbacks.onOnlineUpdate?.({ event: ev.type, message: ev.message, net: this.getOnlineSnapshot() });
  }

  getOnlineSnapshot() {
    return {
      connected: this.net.connected,
      wsUrl: this.net.wsUrl,
      id: this.net.id,
      pingMs: this.net.pingMs,
      room: this.net.room,
      name: this.onlineName,
    };
  }

  async connectOnline(wsUrl, name) {
    if (name && name.trim()) this.onlineName = name.trim().slice(0, 16);
    await this.net.connect(wsUrl || this.net.wsUrl);
    this.callbacks.onOnlineUpdate?.({ event: 'status', net: this.getOnlineSnapshot() });
    return this.getOnlineSnapshot();
  }

  createOnlineRoom(name, isInfinite = false) {
    if (name && name.trim()) this.onlineName = name.trim().slice(0, 16);
    const baseCar = CARS.find((c) => c.id === this.selectedCarId) || CARS[0];
    const preset = this.getModifiedPlayerPreset(baseCar);
    this.onlineInfinite = Boolean(isInfinite);
    this.net.createRoom({
      name: this.onlineName,
      carId: this.selectedCarId,
      color: preset.color,
      settings: {
        mode: isInfinite ? 'infinite' : 'race',
        trackId: this.selectedTrackId,
        reverse: this.reverseTrack,
        weather: this.weather,
        timeOfDay: this.timeOfDay,
        aiFill: isInfinite ? false : this.onlineAiFill,
        hardcore: this.hardcoreDamage,
      },
    });
  }

  joinOnlineRoom(code, name) {
    if (name && name.trim()) this.onlineName = name.trim().slice(0, 16);
    const baseCar = CARS.find((c) => c.id === this.selectedCarId) || CARS[0];
    const preset = this.getModifiedPlayerPreset(baseCar);
    this.net.joinRoom({
      code: String(code || '').trim().toUpperCase(),
      name: this.onlineName,
      carId: this.selectedCarId,
      color: preset.color,
    });
  }

  leaveOnlineRoom() {
    this.net.leaveRoom();
    this.callbacks.onOnlineUpdate?.({ event: 'room_left', net: this.getOnlineSnapshot() });
  }

  toggleOnlineReady() {
    const me = this.net.room?.players?.find((p) => p.id === this.net.id);
    if (!me) return;
    const baseCar = CARS.find((c) => c.id === this.selectedCarId) || CARS[0];
    const preset = this.getModifiedPlayerPreset(baseCar);
    this.net.setReady(!me.ready, this.selectedCarId, preset.color);
  }

  startOnlineRace() {
    this.net.startRace();
  }

  syncOnlineSettings() {
    if (this.net.room && this.net.room.hostId === this.net.id) {
      this.net.updateSettings({
        trackId: this.selectedTrackId,
        reverse: this.reverseTrack,
        weather: this.weather,
        timeOfDay: this.timeOfDay,
        aiFill: this.onlineAiFill,
        hardcore: this.hardcoreDamage,
      });
    }
  }

  async getLeaderboard(trackId = this.selectedTrackId) {
    return this.net.fetchLeaderboard(trackId);
  }

  setLiveryOption(key, value) {
    this.mods = { ...this.mods, [key]: value };
    this.saveGarage();
    this.loadWorld(this.selectedTrackId, this.selectedCarId);
  }

  setTrackOptions({ reverse, timeOfDay, weather, hardcore, roamingAI, racingLine, manualGears } = {}) {
    let reload = false;
    if (typeof reverse === 'boolean' && reverse !== this.reverseTrack) { this.reverseTrack = reverse; reload = true; }
    if (timeOfDay && timeOfDay !== this.timeOfDay) { this.timeOfDay = timeOfDay; reload = true; }
    if (weather && weather !== this.weather) { this.weather = weather; reload = true; }
    if (typeof hardcore === 'boolean') this.hardcoreDamage = hardcore;
    if (typeof roamingAI === 'boolean' && roamingAI !== this.roamingStuntAI) { this.roamingStuntAI = roamingAI; reload = true; }
    if (typeof racingLine === 'boolean') {
      this.showRacingLine = racingLine;
      if (this.env?.racingLineMesh) this.env.racingLineMesh.visible = racingLine;
    }
    if (typeof manualGears === 'boolean') {
      this.manualGears = manualGears;
      this.manualGear = 1;
    }
    if (reload) this.loadWorld(this.selectedTrackId, this.selectedCarId);
  }

  toggleRacingLine() {
    this.showRacingLine = !this.showRacingLine;
    if (this.env?.racingLineMesh) this.env.racingLineMesh.visible = this.showRacingLine;
    this.showBanner(`RACING LINE: ${this.showRacingLine ? 'ON' : 'OFF'}`, 'cyan', 1.0);
  }

  rewindPlayer() {
    if (this.mode !== 'racing' || this.gameMode === 'online') return;
    const car = this.getPlayerCar();
    if (!car || this.rewindBuffer.length < 4) {
      this.showBanner('NO REWIND DATA YET', 'gold', 0.9);
      return;
    }
    // Jump ~2.4 seconds back in history (buffer sampled at 10Hz => ~24 slots back)
    const targetIdx = Math.max(0, this.rewindBuffer.length - 25);
    const snap = this.rewindBuffer[targetIdx];
    this.rewindBuffer.length = targetIdx;
    car.x = snap.x;
    car.y = snap.y;
    car.z = snap.z;
    car.yaw = snap.yaw;
    car.vx = snap.vx;
    car.vz = snap.vz;
    car.speed = snap.speed;
    car.damage = snap.damage;
    car.nitro = snap.nitro;
    car.sIdx = snap.sIdx;
    car.floatIdx = snap.floatIdx;
    car.lap = snap.lap;
    car.maxCheckpoint = snap.maxCheckpoint;
    car.airborne = snap.airborne;
    car.vy = snap.vy;
    car.spinVel = 0;
    car.stunTimer = 0;
    car.impactJolt = 0;
    car.events.collision = 0;
    this.audio.playLapChime(false);
    this.particles?.emitRepairBurst(car.x, car.y, car.z, 18);
    this.showBanner('◄◄ REWIND (-2.4s)!', 'cyan', 1.25);
  }

  setPhotoParam(key, val) {
    if (key in this.photoOrbit) this.photoOrbit[key] = Number(val);
    if (key === 'exposure') this.renderer.toneMappingExposure = Number(val);
  }

  resetPhotoView() {
    this.photoOrbit.yaw = 0.6;
    this.photoOrbit.pitch = 0.25;
    this.photoOrbit.dist = 9.2;
    this.photoOrbit.fov = 56;
    this.photoOrbit.tilt = 0;
    this.photoOrbit.exposure = 1.06;
    this.renderer.toneMappingExposure = 1.06;
  }

  capturePhoto() {
    this.renderer.render(this.scene, this.camera);
    const link = document.createElement('a');
    link.download = `solaris-gp-${Date.now()}.png`;
    link.href = this.renderer.domElement.toDataURL('image/png');
    link.click();
    this.showBanner('📸 PHOTO SAVED!', 'green', 1.4);
  }

  getMissions() {
    return {
      credits: this.missionState.credits,
      bestStuntScore: this.missionState.bestStuntScore,
      list: getMissionSummary(this.missionState),
    };
  }

  triggerMission(eventType, value = 1, isAdditive = false) {
    const doneList = recordMissionEvent(this.missionState, eventType, value, isAdditive);
    for (const m of doneList) {
      this.audio.playMissionComplete();
      const p = this.getPlayerCar();
      if (p) this.particles?.emitConfettiBurst(p.x, p.y + 1.5, p.z);
      this.showBanner(`★ MISSION: ${m.title} (+$${m.reward})`, 'gold', 3.2);
      this.callbacks.onMissionsUpdate?.(this.getMissions());
    }
  }

  addComboPoints(pts, label = '', color = 'cyan') {
    if (pts <= 0) return;
    this.comboPts += pts;
    this.comboMult = Math.min(5, 1 + Math.floor(this.comboPts / 400));
    this.comboTimer = 2.6;
    if (label) this.showBanner(`${label} +${pts}`, color, 1.15);
  }

  bankCombo() {
    if (this.comboPts <= 0) return;
    const total = Math.round(this.comboPts * this.comboMult);
    this.missionState.credits += Math.round(total * 0.15);
    if (total > this.missionState.bestStuntScore) {
      this.missionState.bestStuntScore = total;
    }
    saveMissionState(this.missionState);
    this.triggerMission('combo_max', total, false);
    this.callbacks.onMissionsUpdate?.(this.getMissions());
    this.comboPts = 0;
    this.comboMult = 1;
    this.comboTimer = 0;
  }

  getDifficulty() {
    return DIFFICULTIES.find((d) => d.id === this.selectedDifficultyId) || DIFFICULTIES[1];
  }

  setDifficulty(diffId) {
    this.selectedDifficultyId = DIFFICULTIES.some((d) => d.id === diffId) ? diffId : 'pro';
    this.showBanner(`AI: ${this.getDifficulty().name}`, 'gold', 1.1);
  }

  setQuality(mode) {
    this.qualityMode = mode === 'balanced' ? 'balanced' : 'ultra';
    this.postFX.setEnabled(this.qualityMode === 'ultra');
    if (this.qualityMode === 'ultra') {
      this.renderer.shadowMap.enabled = true;
      this.updateDynamicReflections(true);
    }
    this.showBanner(`GRAPHICS: ${this.qualityMode.toUpperCase()}`, 'cyan', 1.1);
  }

  getBestLap(trackId) {
    try {
      const val = parseFloat(localStorage.getItem(STORAGE_PREFIX + trackId));
      return Number.isFinite(val) && val > 5 ? val : null;
    } catch {
      return null;
    }
  }

  saveBestLap(trackId, timeSec) {
    const prev = this.getBestLap(trackId);
    if (prev === null || timeSec < prev) {
      try {
        localStorage.setItem(STORAGE_PREFIX + trackId, String(timeSec));
      } catch {
        // Ignore storage errors
      }
      return true;
    }
    return false;
  }

  clearScene() {
    this.track = null;
    this.env = null;
    this.stuntPark = null;
    if (this.infiniteRoad) {
      this.infiniteRoad.dispose();
      this.infiniteRoad = null;
    }
    this.ghostMesh = null;
    if (this.csm) {
      this.csm.dispose();
      for (const light of this.csm.lights) {
        this.scene.remove(light);
        if (light.target) this.scene.remove(light.target);
      }
      this.csm = null;
    }
    if (this.particles) {
      this.particles.dispose();
      this.particles = null;
    }
    if (this.volumetricSmoke) {
      this.volumetricSmoke.dispose();
      this.volumetricSmoke = null;
    }
    if (this.skidmarks) {
      this.skidmarks.dispose();
      this.skidmarks = null;
    }
    if (this.rain) {
      this.rain.dispose();
      this.rain = null;
    }
    if (this.debris) {
      this.debris.dispose();
      this.debris = null;
    }
    for (const cm of this.carMeshes) {
      if (cm.velocityMat) cm.velocityMat.dispose();
    }
    while (this.scene.children.length > 0) {
      const obj = this.scene.children[0];
      this.scene.remove(obj);
      obj.traverse?.((child) => {
        if (child.geometry) child.geometry.dispose();
        if (child.material) {
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          for (const m of mats) {
            if (m.map && !m.map.userData?.shared) m.map.dispose();
            if (m.normalMap && !m.normalMap.userData?.shared) m.normalMap.dispose();
            if (m.roughnessMap && !m.roughnessMap.userData?.shared) m.roughnessMap.dispose();
            if (m.aoMap && !m.aoMap.userData?.shared) m.aoMap.dispose();
            m.dispose();
          }
        }
      });
    }
    this.cars = [];
    this.carMeshes = [];
  }

  loadWorld(trackId, carId) {
    this.selectedTrackId = trackId;
    this.selectedCarId = carId;
    this.clearScene();

    const isInfinite = this.gameMode === 'infinite';
    this.track = buildTrackData(trackId, this.reverseTrack);
    const isStunt = this.gameMode === 'stunt';
    const baseTheme = isStunt || isInfinite
      ? {
          id: isInfinite ? 'infinite' : 'stunt',
          name: isInfinite ? 'ENDLESS ROAD' : 'STUNT ARENA',
          skyTop: 0x1d4e89,
          skyMid: 0xee8555,
          skyHorizon: 0xffd28a,
          sunDirection: [0.45, 0.32, -0.83],
          sunColor: 0xfff4c4,
          fogColor: 0xdbe6f0,
          hemiSky: 0xffe4c4,
          hemiGround: 0x3b4859,
          sunIntensity: 2.4,
          ambientIntensity: 0.78,
        }
      : this.track.theme;
    const theme = resolveAtmosphere(baseTheme, this.timeOfDay, this.weather);
    this.atmosphere = theme;
    this.track.theme = theme;
    this.sunDir.set(...theme.sunDirection).normalize();
    this.audio.setEngineProfile(carId);

    // Cascaded Shadow Maps (3 cascades, practical split)
    this.csm = new CSM({
      maxFar: isStunt || isInfinite ? 280 : 260,
      cascades: 3,
      mode: 'practical',
      parent: this.scene,
      shadowMapSize: 1024,
      lightDirection: this.sunDir.clone().negate(),
      lightIntensity: theme.sunIntensity,
      shadowBias: -0.00025,
      camera: this.camera,
    });
    for (const l of this.csm.lights) {
      l.color.setHex(theme.sunColor);
    }

    if (isInfinite) {
      this.infiniteRoad = new InfiniteRoadWorld(this.scene, this.csm, theme);
      this.lastBiomeId = 'highway';
      this.env = { puddleZones: [], driftZones: [], repairZones: [], boostPads: [], update: () => {}, setCountdownLights: () => {} };
    } else if (isStunt) {
      this.stuntPark = buildStuntPark(this.scene, this.csm, this.rippleSim, theme);
      this.env = { puddleZones: this.stuntPark.puddleZones || [], driftZones: [], update: () => {}, setCountdownLights: () => {} };
    } else {
      this.env = buildEnvironment(this.scene, this.track, {
        csm: this.csm,
        rippleSim: this.rippleSim,
        maxAnisotropy: this.renderer.capabilities.getMaxAnisotropy(),
        driftMode: this.gameMode === 'drift',
        wetness: theme.wetness,
      });
      if (this.env?.racingLineMesh) this.env.racingLineMesh.visible = this.showRacingLine;
    }
    this.rain = new RainSystem(this.scene, 680);
    this.rain.setEnabled(Boolean(theme.isRain));
    this.debris = new DebrisSystem(this.scene, 42);
    this.particles = new ParticleSystem(this.scene, 260);
    this.skidmarks = new SkidmarkSystem(this.scene, 420);
    this.volumetricSmoke = new VolumetricSmokeSystem(
      this.scene,
      this.sunDir,
      theme.sunColor,
      theme.id === 'coastal' ? 0x5c5b75 : 0x3b4460,
      96
    );
    this.postFX.setTheme(theme.sunColor);
    if (!isStunt && !isInfinite) this.minimap.setTrack(this.track);

    const basePlayerPreset = CARS.find((c) => c.id === carId) || CARS[0];
    const playerPreset = this.getModifiedPlayerPreset(basePlayerPreset);
    const diff = this.getDifficulty();

    if (isInfinite) {
      // STRICTLY ZERO BOT / AI CARS! Single car solo OR real online human players exploring together!
      const players = this.net.connected && this.net.room && this.net.room.settings?.mode === 'infinite'
        ? (this.net.room.players || [])
        : [{ id: this.net.id || 'solo', name: this.onlineName || 'DRIVER', carId, color: playerPreset.color, slot: 0 }];
      players.forEach((p, idx) => {
        const isMe = !this.net.connected || !this.net.room || p.id === this.net.id;
        const laneOff = (idx % 2 === 0 ? -1 : 1) * (players.length > 1 ? 3.4 : 0);
        const rowOff = Math.floor(idx / 2) * 7.5;
        const sm = getInfiniteRoadSample(rowOff);
        const pBase = CARS.find((c) => c.id === p.carId) || basePlayerPreset;
        const spec = isMe
          ? { ...playerPreset, name: p.name || this.onlineName }
          : { ...pBase, name: p.name || 'EXPLORER', color: p.color ?? pBase.color, accent: 0xffffff, customNum: String(idx + 1).padStart(2, '0') };
        const state = createCarState(spec, {
          sIdx: 0,
          position: new THREE.Vector3(sm.x + sm.rx * laneOff, sm.y, sm.z),
          lateral: laneOff,
          yaw: Math.PI,
        }, isMe, idx);
        if (!isMe) {
          state.isRemote = true;
          state.netId = p.id;
        }
        const mesh = createCarMesh(spec, this.csm);
        mesh.root.rotation.order = 'YXZ';
        this.scene.add(mesh.root);
        this.cars.push(state);
        this.carMeshes.push(mesh);
      });
    } else if (isStunt) {
      const stuntSlot = {
        sIdx: 0,
        position: new THREE.Vector3(0, 0, 18),
        lateral: 0,
        yaw: Math.PI,
      };
      const pState = createCarState({ ...playerPreset, name: playerPreset.name }, stuntSlot, true, 0);
      pState.airborne = false;
      pState.vy = 0;
      pState.airTime = 0;
      pState.inLoop = false;
      pState.loopProgress = 0;
      const pMesh = createCarMesh(playerPreset, this.csm);
      pMesh.root.rotation.order = 'YXZ';
      this.scene.add(pMesh.root);
      this.cars.push(pState);
      this.carMeshes.push(pMesh);

      // Optional 4 roaming AI stunt cars cruising & drifting across the Stunt Park!
      if (this.roamingStuntAI) {
        const roamStarts = [[-22, 10], [22, 10], [-85, -45], [90, 50]];
        roamStarts.forEach(([rx, rz], ri) => {
          const rv = RIVAL_PRESETS[ri % RIVAL_PRESETS.length];
          const rSpec = { ...basePlayerPreset, ...rv, maxSpeed: 42, id: `stunt-ai-${ri}` };
          const rState = createCarState(rSpec, { sIdx: 0, position: new THREE.Vector3(rx, 0, rz), lateral: 0, yaw: Math.PI }, false, ri + 1);
          rState.roamPhase = ri * 1.55;
          rState.roamTarget = ri;
          const rMesh = createCarMesh(rSpec, this.csm);
          rMesh.root.rotation.order = 'YXZ';
          this.scene.add(rMesh.root);
          this.cars.push(rState);
          this.carMeshes.push(rMesh);
        });
      }
    } else if (this.gameMode === 'practice') {
      // Solo practice: clean empty track + REAL car-shaped holographic Ghost Car!
      const pState = createCarState({ ...playerPreset, name: playerPreset.name }, this.track.gridSlots[0], true, 0);
      const pMesh = createCarMesh(playerPreset, this.csm);
      pMesh.root.rotation.order = 'YXZ';
      this.scene.add(pMesh.root);
      this.cars.push(pState);
      this.carMeshes.push(pMesh);

      if (this.ghostBestPath && this.ghostBestPath.trackId === trackId && this.ghostBestPath.samples.length > 10) {
        const gMesh = createCarMesh({ ...playerPreset, ghostMode: true }, null);
        gMesh.root.rotation.order = 'YXZ';
        gMesh.root.position.set(pState.x, pState.y, pState.z);
        this.scene.add(gMesh.root);
        this.ghostMesh = gMesh.root;
      }
    } else if (this.gameMode === 'online' && this.net.room) {
      // Online Multiplayer Grid: room players in assigned slots + optional AI backfill!
      const players = this.net.room.players || [];
      const usedSlots = new Set();
      players.forEach((p, idx) => {
        const slot = Math.min(GRID_SIZE - 1, p.slot ?? idx);
        usedSlots.add(slot);
        const isMe = p.id === this.net.id;
        const pBase = CARS.find((c) => c.id === p.carId) || CARS[0];
        const spec = isMe
          ? { ...playerPreset, name: p.name || this.onlineName }
          : { ...pBase, name: p.name || 'RIVAL', color: p.color ?? pBase.color, accent: 0xffffff, customNum: String(slot + 1).padStart(2, '0'), maxSpeed: pBase.maxSpeed };
        const state = createCarState(spec, this.track.gridSlots[slot], isMe, slot);
        if (!isMe) {
          state.isRemote = true;
          state.netId = p.id;
        }
        const mesh = createCarMesh(spec, this.csm);
        mesh.root.rotation.order = 'YXZ';
        this.scene.add(mesh.root);
        this.cars.push(state);
        this.carMeshes.push(mesh);
      });
      if (this.onlineAiFill) {
        let rIdx = 0;
        for (let slot = 0; slot < GRID_SIZE; slot++) {
          if (usedSlots.has(slot)) continue;
          const rival = RIVAL_PRESETS[rIdx % RIVAL_PRESETS.length];
          const spec = { ...basePlayerPreset, ...rival, detailed: rival.style === 'gt3', flakeColor: 0xe2e8f0, maxSpeed: 64.0 };
          const state = createCarState(spec, this.track.gridSlots[slot], false, slot);
          const mesh = createCarMesh(spec, this.csm);
          mesh.root.rotation.order = 'YXZ';
          this.scene.add(mesh.root);
          this.cars.push(state);
          this.carMeshes.push(mesh);
          rIdx++;
        }
      }
    } else if (this.gameMode === 'split') {
      // 2-Player Local Split-Screen: P1 (WASD) left viewport, P2 (Arrows) right viewport + 4 AI rivals!
      const p1Slot = this.track.gridSlots[0];
      const p2Slot = this.track.gridSlots[1];
      const p1 = createCarState({ ...playerPreset, name: 'P1' }, p1Slot, true, 0);
      const m1 = createCarMesh(playerPreset, this.csm);
      m1.root.rotation.order = 'YXZ';
      this.scene.add(m1.root);
      this.cars.push(p1);
      this.carMeshes.push(m1);

      const p2Preset = { ...basePlayerPreset, color: 0x06b6d4, accent: 0xffffff, customNum: '02', name: 'P2' };
      const p2 = createCarState(p2Preset, p2Slot, false, 1);
      p2.isP2 = true;
      const m2 = createCarMesh(p2Preset, this.csm);
      m2.root.rotation.order = 'YXZ';
      this.scene.add(m2.root);
      this.cars.push(p2);
      this.carMeshes.push(m2);

      for (let slot = 2; slot < 6; slot++) {
        const rival = RIVAL_PRESETS[(slot - 2) % RIVAL_PRESETS.length];
        const spec = { ...basePlayerPreset, ...rival, detailed: rival.style === 'gt3', flakeColor: 0xe2e8f0, maxSpeed: 64.0 };
        const state = createCarState(spec, this.track.gridSlots[slot], false, slot);
        const mesh = createCarMesh(spec, this.csm);
        mesh.root.rotation.order = 'YXZ';
        this.scene.add(mesh.root);
        this.cars.push(state);
        this.carMeshes.push(mesh);
      }
    } else {
      const playerSlot = Math.min(GRID_SIZE - 1, diff.playerStartSlot ?? GRID_SIZE - 1);
      let rivalIdx = 0;
      for (let slot = 0; slot < GRID_SIZE; slot++) {
        if (slot === playerSlot) {
          const pState = createCarState({ ...playerPreset, name: playerPreset.name }, this.track.gridSlots[slot], true, slot);
          const pMesh = createCarMesh(playerPreset, this.csm);
          pMesh.root.rotation.order = 'YXZ';
          this.scene.add(pMesh.root);
          this.cars.push(pState);
          this.carMeshes.push(pMesh);
        } else {
          const rival = RIVAL_PRESETS[rivalIdx % RIVAL_PRESETS.length];
          const spec = {
            ...basePlayerPreset,
            detailed: rival.style === 'gt3',
            style: rival.style,
            num: rival.num,
            id: rival.id || `rival-${rivalIdx}`,
            name: rival.name,
            color: rival.color,
            accent: rival.accent,
            flakeColor: 0xe2e8f0,
            caliper: rival.caliper,
            basePace: rival.basePace,
            lanePref: rival.lanePref,
            maxSpeed: 64.8,
          };
          const state = createCarState(spec, this.track.gridSlots[slot], false, slot);
          const mesh = createCarMesh(spec, this.csm);
          mesh.root.rotation.order = 'YXZ';
          this.scene.add(mesh.root);
          this.cars.push(state);
          this.carMeshes.push(mesh);
          rivalIdx++;
        }
      }
    }

    this.syncCarMeshes();
    this.csm.updateFrustums();
    this.csm.update();
    this.env.setCountdownLights(0);
    this.camInitialized = false;
    this.cam2Init = false;
    this.raceTime = 0;
    this.elimTimer = 22.0;
    this.eliminatedSet.clear();
    this.driftScore = 0;
    this.rewindBuffer = [];
    this.rewindSampleTimer = 0;
    this.manualGear = 1;
    this.lastSectorIdx = 0;
    this.sectorStartTime = 0;
    this.sectorDelta = null;
    this.sectorDeltaTimer = 0;
    this.bannerTimer = 0;
    this.screenShake = 0;

    // Seed live reflections immediately on track/car load!
    this.updateDynamicReflections(true);

    this.callbacks.onTrackLoaded?.({
      track: theme,
      bestLap: isStunt ? null : this.getBestLap(this.selectedTrackId),
    });
    this.callbacks.onMissionsUpdate?.(this.getMissions());
  }

  /**
   * Captures the live 3D environment (sky, sun, gantry, grandstands, trees, rivals)
   * into a CubeCamera around the player car and assigns it as the scene's PBR environment map.
   */
  updateDynamicReflections(force = false) {
    if (!force && this.qualityMode === 'balanced') return;
    const playerIdx = this.cars.findIndex((c) => c.isPlayer);
    if (playerIdx < 0) return;
    const pCar = this.cars[playerIdx];
    const pMesh = this.carMeshes[playerIdx];
    if (!pMesh) return;

    pMesh.root.visible = false;
    this.cubeCamera.position.set(pCar.x, pCar.y + 1.45, pCar.z);
    this.cubeCamera.update(this.renderer, this.scene);
    pMesh.root.visible = true;

    const nextEnv = this.pmrem.fromCubemap(this.cubeRT.texture);
    if (this.currentEnvRT) this.currentEnvRT.dispose();
    this.currentEnvRT = nextEnv;
    this.scene.environment = nextEnv.texture;
  }

  getPlayerCar() {
    return this.cars.find((c) => c.isPlayer) || this.cars[this.cars.length - 1];
  }

  startRace(keepCup = false) {
    this.audio.unlock();
    // Always race with an owned car (revert to active owned car if previewing a locked one!)
    if (!this.garage.ownedCars.includes(this.selectedCarId)) {
      this.selectedCarId = this.garage.activeCarId || 'civica';
    }
    if (this.gameMode === 'cup' && !keepCup) {
      this.cupRound = 0;
      this.cupPoints = {};
      this.selectedTrackId = this.cupOrder[0];
    }
    this.lapHistory = [];
    this.lapDelta = null;
    this.lapDeltaTimer = 0;
    this.comboPts = 0;
    this.comboMult = 1;
    this.comboTimer = 0;
    this.photoMode = false;
    this.ghostRecording = [];
    this.ghostSampleTimer = 0;
    this.loadWorld(this.selectedTrackId, this.selectedCarId);
    this.raceTime = 0;
    this.camInitialized = false;
    this.cam2Init = false;

    if (this.gameMode === 'practice' || this.gameMode === 'stunt' || this.gameMode === 'drift' || this.gameMode === 'infinite') {
      // Practice, Drift, Infinite Road & Stunt Park launch cleanly on instant green!
      this.mode = 'racing';
      this.env.setCountdownLights('go');
      this.audio.playCountdown(true);
      this.callbacks.onModeChange?.('racing');
      this.showBanner(
        this.gameMode === 'infinite'
          ? 'ENDLESS ROAD — HIGHWAY → JUNGLE → VILLAGE → TOWN → CITY'
          : this.gameMode === 'stunt'
            ? 'STUNT PARK — GO CRAZY!'
            : this.gameMode === 'drift'
              ? 'DRIFT CHAMPIONSHIP!'
              : 'FREE PRACTICE — UNLIMITED LAPS',
        'cyan',
        2.4
      );
      return;
    }

    this.mode = 'countdown';
    this.countdownTimer = 0;
    this.countdownStage = 0;
    this.callbacks.onModeChange?.('countdown');
    this.callbacks.onCountdown?.({ text: '3', lights: 1 });
    this.env.setCountdownLights(1);
    this.audio.playCountdown(false);
    this.countdownStage = 1;
  }

  returnToMenu() {
    this.mode = 'menu';
    this.audio.updateContinuous({ active: false });
    this.loadWorld(this.selectedTrackId, this.selectedCarId);
    this.callbacks.onModeChange?.('menu');
  }

  togglePause() {
    if (this.mode === 'racing' || this.mode === 'countdown') {
      this._prePauseMode = this.mode;
      this.mode = 'paused';
      this.audio.updateContinuous({ active: false });
      this.callbacks.onModeChange?.('paused');
    } else if (this.mode === 'paused') {
      this.mode = this._prePauseMode || 'racing';
      this.lastFrameTime = performance.now();
      this.callbacks.onModeChange?.(this.mode);
    }
  }

  cycleCamera() {
    this.cameraModeIdx = (this.cameraModeIdx + 1) % CAMERA_MODES.length;
    this.showBanner(`CAM: ${CAMERA_MODES[this.cameraModeIdx]}`, 'blue', 1.1);
    return CAMERA_MODES[this.cameraModeIdx];
  }

  toggleMute() {
    this.audio.unlock();
    return this.audio.toggleMute();
  }

  repairPlayerCar() {
    if (this.mode !== 'racing') return;
    const car = this.getPlayerCar();
    if (!car) return;
    if ((car.damage || 0) <= 0.005) {
      car.repairFlash = 0.55;
      this.showBanner('CHASSIS ALREADY 100%', 'green', 1.0);
      return;
    }
    if (this.gameMode === 'race' && (car.repairCooldown || 0) > 0) {
      this.audio.playDenied();
      this.showBanner(`REPAIR READY IN ${car.repairCooldown.toFixed(1)}s`, 'gold', 0.9);
      return;
    }
    car.damage = 0;
    car.impactJolt = 0;
    car.spinVel = 0;
    car.stunTimer = 0;
    car.wallHitIntensity = 0;
    car.events.collision = 0;
    car.events.collisionPoint = null;
    car.events.wallScrape = 0;
    car.crashCooldown = 0.35;
    car.repairFlash = 1.0;
    car.repairCooldown = this.gameMode === 'race' ? 2.5 : 0;
    this.audio.playRepairChime();
    this.particles.emitRepairBurst(car.x, car.y, car.z, 26);
    this.showBanner('✓ CHASSIS REPAIRED!', 'green', 1.4);
  }

  resetPlayerToTrack() {
    if (this.mode !== 'racing') return;
    const car = this.getPlayerCar();
    if (this.gameMode === 'infinite') {
      const sm = getInfiniteRoadSample(car.z);
      car.x = sm.x;
      car.y = sm.y;
      car.yaw = Math.PI;
      car.pitchSlope = -sm.pitch;
      car.vx = 0;
      car.vz = 0;
      car.speed = 0;
    } else if (this.gameMode === 'stunt') {
      car.x = 0;
      car.y = 0;
      car.z = 18;
      car.yaw = Math.PI;
      car.pitchSlope = 0;
      car.vy = 0;
      car.airborne = false;
      car.inLoop = false;
      car.vx = 0;
      car.vz = 0;
      car.speed = 0;
    } else {
      const s = this.track.sampleFloat(car.floatIdx);
      car.x = s.pos.x;
      car.y = s.pos.y;
      car.z = s.pos.z;
      car.yaw = Math.atan2(s.tan.x, s.tan.z);
      car.vx = 0;
      car.vz = 0;
      car.speed = 0;
      car.vLat = 0;
      car.drifting = false;
      car.driftCharge = 0;
    }
    car.damage = 0;
    car.impactJolt = 0;
    car.spinVel = 0;
    car.stunTimer = 0;
    car.wallHitIntensity = 0;
    car.crashCooldown = 0.45;
    car.events.collision = 0;
    car.events.collisionPoint = null;
    car.events.wallScrape = 0;
    car.repairFlash = 1.0;
    this.hitstopTimer = 0;
    this.audio.playRepairChime();
    this.particles.emitRepairBurst(car.x, car.y, car.z, 22);
    this.showBanner(this.gameMode === 'stunt' ? '✓ REPAIRED & RESET' : '✓ REPAIRED & RESET', 'green', 1.3);
  }

  showBanner(text, color = 'gold', duration = 1.6) {
    this.bannerText = text;
    this.bannerColor = color;
    this.bannerTimer = duration;
  }

  setTouchInput(key, pressed) {
    this.audio.unlock();
    if (key in this.touch) this.touch[key] = pressed;
  }

  nextCupRound() {
    this.cupRound++;
    if (this.cupRound >= this.cupOrder.length) {
      this.cupRound = 0;
      this.cupPoints = {};
    }
    this.selectedTrackId = this.cupOrder[this.cupRound];
    this.startRace(true);
  }

  handlePointerDown(e) {
    if (!this.photoMode || e.target?.closest?.('.photo-toolbar')) return;
    this.photoOrbit.dragging = true;
    this.photoOrbit.lx = e.clientX;
    this.photoOrbit.ly = e.clientY;
  }

  handlePointerMove(e) {
    if (!this.photoMode || !this.photoOrbit.dragging) return;
    const dx = e.clientX - this.photoOrbit.lx;
    const dy = e.clientY - this.photoOrbit.ly;
    this.photoOrbit.lx = e.clientX;
    this.photoOrbit.ly = e.clientY;
    this.photoOrbit.yaw -= dx * 0.007;
    this.photoOrbit.pitch = THREE.MathUtils.clamp(this.photoOrbit.pitch + dy * 0.005, 0.06, 1.15);
  }

  handlePointerUp() {
    this.photoOrbit.dragging = false;
  }

  handleWheel(e) {
    if (!this.photoMode) return;
    this.photoOrbit.dist = THREE.MathUtils.clamp(this.photoOrbit.dist + e.deltaY * 0.01, 4.2, 22.0);
  }

  handleResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const pr = Math.min(window.devicePixelRatio || 1, 2);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.camera2.aspect = (w * 0.5) / h;
    this.camera2.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(pr);
    this.postFX.resize(w, h, pr);
    this.csm?.updateFrustums();
  }

  handleKeyDown(e) {
    const code = e.code;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
      e.preventDefault();
    }
    this.audio.unlock();

    if (this.gameMode === 'split') {
      if (code === 'KeyW') this.keys.up = true;
      if (code === 'KeyS') this.keys.down = true;
      if (code === 'KeyA') this.keys.left = true;
      if (code === 'KeyD') this.keys.right = true;
      if (code === 'Space') this.keys.drift = true;
      if (code === 'ShiftLeft' || code === 'KeyE') this.keys.nitro = true;
      if (code === 'ArrowUp') this.keys2.up = true;
      if (code === 'ArrowDown') this.keys2.down = true;
      if (code === 'ArrowLeft') this.keys2.left = true;
      if (code === 'ArrowRight') this.keys2.right = true;
      if (code === 'Slash' || code === 'Numpad0' || code === 'Enter') this.keys2.drift = true;
      if (code === 'ShiftRight') this.keys2.nitro = true;
    } else {
      if (code === 'ArrowUp' || code === 'KeyW') this.keys.up = true;
      if (code === 'ArrowDown' || code === 'KeyS') this.keys.down = true;
      if (code === 'ArrowLeft' || code === 'KeyA') this.keys.left = true;
      if (code === 'ArrowRight' || code === 'KeyD') this.keys.right = true;
      if (code === 'Space') this.keys.drift = true;
      if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'KeyE') this.keys.nitro = true;
    }

    if (code === 'KeyC' && !e.repeat) this.cycleCamera();
    if (code === 'KeyF' && !e.repeat) this.repairPlayerCar();
    if (code === 'KeyR' && !e.repeat) this.resetPlayerToTrack();
    if ((code === 'KeyZ' || code === 'Backspace') && !e.repeat) {
      e.preventDefault();
      this.rewindPlayer();
    }
    if (code === 'KeyL' && !e.repeat) this.toggleRacingLine();
    if (code === 'KeyU' && !e.repeat && this.mode === 'racing') {
      this.hudVisible = !this.hudVisible;
      this.callbacks.onHudToggle?.(this.hudVisible);
    }
    if (this.manualGears && !e.repeat) {
      if (code === 'Period' && this.manualGear < 6) { this.manualGear++; this.audio.playBoostPop(); }
      if (code === 'Comma' && this.manualGear > 1) { this.manualGear--; this.audio.playHorn(); }
    }
    if (code === 'KeyH' && !e.repeat) this.audio.playHorn();
    if (code === 'KeyV' && !e.repeat && this.mode === 'racing') {
      this.photoMode = !this.photoMode;
      this.callbacks.onPhotoModeChange?.(this.photoMode);
      this.showBanner(this.photoMode ? 'PHOTO FREEZE — DRAG TO ORBIT' : 'RESUME ACTION', 'cyan', 1.4);
    }
    if (code === 'KeyB' || code === 'KeyQ') this.lookBack = true;
    if (code === 'KeyM' && !e.repeat) this.callbacks.onMuteToggle?.(this.toggleMute());
    if ((code === 'Escape' || code === 'KeyP') && !e.repeat) this.togglePause();
  }

  handleKeyUp(e) {
    const code = e.code;
    if (code === 'KeyW') this.keys.up = false;
    if (code === 'KeyS') this.keys.down = false;
    if (code === 'KeyA') this.keys.left = false;
    if (code === 'KeyD') this.keys.right = false;
    if (code === 'ArrowUp') { this.keys2.up = false; if (this.gameMode !== 'split') this.keys.up = false; }
    if (code === 'ArrowDown') { this.keys2.down = false; if (this.gameMode !== 'split') this.keys.down = false; }
    if (code === 'ArrowLeft') { this.keys2.left = false; if (this.gameMode !== 'split') this.keys.left = false; }
    if (code === 'ArrowRight') { this.keys2.right = false; if (this.gameMode !== 'split') this.keys.right = false; }
    if (code === 'Slash' || code === 'Numpad0' || code === 'Enter') this.keys2.drift = false;
    if (code === 'ShiftRight') { this.keys2.nitro = false; if (this.gameMode !== 'split') this.keys.nitro = false; }
    if (code === 'Space') this.keys.drift = false;
    if (code === 'ShiftLeft' || code === 'KeyE') this.keys.nitro = false;
    if (code === 'KeyB' || code === 'KeyQ') this.lookBack = false;
  }

  getPlayerInput() {
    const gp = pollGamepad(0);
    if (gp?.camPressed) this.cycleCamera();
    if (gp?.repairPressed) this.repairPlayerCar();
    if (gp?.pausePressed) this.togglePause();

    const throttle = Math.max(this.keys.up || this.touch.throttle ? 1 : 0, gp?.throttle || 0);
    const brake = Math.max(this.keys.down || this.touch.brake ? 1 : 0, gp?.brake || 0);
    let steer = 0;
    if (this.keys.right || this.touch.right) steer += 1;
    if (this.keys.left || this.touch.left) steer -= 1;
    if (gp && Math.abs(gp.steer) > Math.abs(steer)) steer = gp.steer;
    return {
      throttle,
      brake,
      steer,
      drift: this.keys.drift || this.touch.drift || Boolean(gp?.drift),
      nitro: this.keys.nitro || this.touch.nitro || Boolean(gp?.nitro),
    };
  }

  getP2Input() {
    const gp2 = pollGamepad(1);
    let steer = 0;
    if (this.keys2.right) steer += 1;
    if (this.keys2.left) steer -= 1;
    if (gp2 && Math.abs(gp2.steer) > Math.abs(steer)) steer = gp2.steer;
    return {
      throttle: Math.max(this.keys2.up ? 1 : 0, gp2?.throttle || 0),
      brake: Math.max(this.keys2.down ? 1 : 0, gp2?.brake || 0),
      steer,
      drift: this.keys2.drift || Boolean(gp2?.drift),
      nitro: this.keys2.nitro || Boolean(gp2?.nitro),
    };
  }

  computeRpmAndGear(car) {
    const absSpdKmh = Math.abs(car.speed) * 3.6;
    const gearTops = [48, 86, 128, 170, 212, 265];
    let gear = 1;
    if (this.manualGears && car.isPlayer) {
      gear = THREE.MathUtils.clamp(this.manualGear, 1, 6);
    } else {
      for (let i = 0; i < gearTops.length; i++) {
        if (absSpdKmh > gearTops[i] && gear < 6) gear = i + 2;
      }
    }
    const prevTop = gear === 1 ? 0 : gearTops[gear - 2];
    const curTop = gearTops[gear - 1];
    const rpm = THREE.MathUtils.clamp((absSpdKmh - prevTop * 0.65) / (curTop - prevTop * 0.65), 0.14, 1.0);
    return { gear, rpm, kmh: Math.round(absSpdKmh) };
  }

  stepSimulation(dt) {
    const player = this.getPlayerCar();

    if (this.mode === 'countdown') {
      this.countdownTimer += dt;
      if (this.countdownTimer >= 0.95 && this.countdownStage === 1) {
        this.countdownStage = 2;
        this.env.setCountdownLights(2);
        this.audio.playCountdown(false);
        this.callbacks.onCountdown?.({ text: '2', lights: 2 });
      } else if (this.countdownTimer >= 1.9 && this.countdownStage === 2) {
        this.countdownStage = 3;
        this.env.setCountdownLights(3);
        this.audio.playCountdown(false);
        this.callbacks.onCountdown?.({ text: '1', lights: 3 });
      } else if (this.countdownTimer >= 2.85 && this.countdownStage === 3) {
        this.countdownStage = 4;
        this.env.setCountdownLights('go');
        this.audio.playCountdown(true);
        this.callbacks.onCountdown?.({ text: 'GO!', lights: 'go' });
        this.mode = 'racing';
        this.callbacks.onModeChange?.('racing');

        const pIn = this.getPlayerInput();
        if (pIn.throttle > 0) {
          player.boostTimer = 0.65;
          player.boostKind = 'launch';
          this.showBanner('PERFECT LAUNCH!', 'cyan', 1.2);
        }
      }
      const pIn = this.getPlayerInput();
      if (pIn.throttle > 0 && Math.random() < 0.22) {
        const s = Math.sin(player.yaw);
        const c = Math.cos(player.yaw);
        this.volumetricSmoke?.emit(player.x - s * 2.7, player.y, player.z - c * 2.7, 0.16, 0.35);
      }
      this.audio.updateContinuous({
        active: true,
        speedRatio: 0.05,
        rpm: pIn.throttle > 0 ? 0.68 + Math.random() * 0.08 : 0.18,
        throttle: pIn.throttle,
        drifting: false,
        boosting: false,
        onCurb: false,
      });
      return;
    }

    if (this.mode !== 'racing' && this.mode !== 'finished') return;

    this.raceTime += dt;
    if (this.bannerTimer > 0) this.bannerTimer = Math.max(0, this.bannerTimer - dt);
    if (this.lapDeltaTimer > 0) this.lapDeltaTimer = Math.max(0, this.lapDeltaTimer - dt);
    if (this.sectorDeltaTimer > 0) this.sectorDeltaTimer = Math.max(0, this.sectorDeltaTimer - dt);
    if (this.nearMissCooldown > 0) this.nearMissCooldown = Math.max(0, this.nearMissCooldown - dt);

    // Forza-style 10Hz Rewind History Ring Buffer (6s rolling window!)
    if (this.mode === 'racing' && this.gameMode !== 'online' && player) {
      this.rewindSampleTimer += dt;
      if (this.rewindSampleTimer >= 0.1) {
        this.rewindSampleTimer = 0;
        this.rewindBuffer.push({
          x: player.x, y: player.y, z: player.z, yaw: player.yaw,
          vx: player.vx, vz: player.vz, speed: player.speed,
          damage: player.damage || 0, nitro: player.nitro,
          sIdx: player.sIdx, floatIdx: player.floatIdx,
          lap: player.lap, maxCheckpoint: player.maxCheckpoint,
          airborne: Boolean(player.airborne), vy: player.vy || 0,
        });
        if (this.rewindBuffer.length > 60) this.rewindBuffer.shift();
      }
    }

    // Live combo bank timer
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.bankCombo();
    }

    const playerInput = this.getPlayerInput();

    // INFINITE ROAD MODE (Highway -> Jungle -> Village -> Small Town -> City, ZERO bots/AI!)
    if (this.gameMode === 'infinite' && this.infiniteRoad) {
      const physOpts = { wetness: this.atmosphere?.wetness || 0, hardcore: this.hardcoreDamage };
      stepInfiniteCar(player, playerInput, dt, physOpts);

      // Interpolate remote human explorers if in an online room
      for (let i = 0; i < this.cars.length; i++) {
        const c = this.cars[i];
        if (!c.isRemote || c.disconnected) continue;
        const snap = this.remoteStates.get(c.netId);
        if (snap) {
          const age = Math.min(0.25, (performance.now() - snap.at) / 1000);
          const d = snap.d;
          const k = Math.min(1, dt * 14);
          c.x = THREE.MathUtils.lerp(c.x, d.x + d.vx * age, k);
          c.y = THREE.MathUtils.lerp(c.y, d.y, k);
          c.z = THREE.MathUtils.lerp(c.z, d.z + d.vz * age, k);
          let dy = d.yaw - c.yaw;
          while (dy > Math.PI) dy -= Math.PI * 2;
          while (dy < -Math.PI) dy += Math.PI * 2;
          c.yaw += dy * k;
          c.vx = d.vx; c.vz = d.vz; c.speed = d.speed;
          c.steerVisual = THREE.MathUtils.lerp(c.steerVisual, d.steer, k);
          c.braking = d.brake; c.boostTimer = d.boost ? 0.2 : 0; c.drifting = d.drift; c.damage = d.damage;
          c.wheelSpin += (c.speed / 0.39) * dt;
          c.events.collision = 0; c.events.wallScrape = 0;
        }
      }

      if (this.cars.length > 1) {
        resolveCarCollisions(this.cars);
        for (const c of this.cars) {
          if (c.isRemote && (c.hitByPlayerTimer || 0) > 3.55 && c.events.collision > 0.18) {
            c.hitByPlayerTimer = 3.0;
            const dx = c.x - player.x, dz = c.z - player.z;
            const inv = 1 / Math.max(0.2, Math.hypot(dx, dz));
            const push = Math.min(26, 6 + c.events.collision * 18);
            this.net.sendCollision(c.netId, dx * inv * push, dz * inv * push, (c.spinVel || 0) * 0.85, c.events.collision * 0.28);
          }
        }
      }

      // Broadcast online exploration telemetry (~25Hz)
      if (this.net.connected && this.net.room) {
        this.netSendTimer += dt;
        if (this.netSendTimer >= 0.04) {
          this.netSendTimer = 0;
          this.net.sendState({
            x: player.x, y: player.y, z: player.z, yaw: player.yaw,
            vx: player.vx, vz: player.vz, speed: player.speed,
            steer: player.steerVisual, pitch: player.pitchSlope, bank: player.bank,
            brake: player.braking, boost: player.boostTimer > 0, drift: player.drifting,
            damage: player.damage || 0, lap: 1, prog: player.progress,
          });
        }
      }

      // Biome crossing celebration & discovery credits!
      const { biome } = getBiomeAtZ(player.z);
      if (biome.id !== this.lastBiomeId) {
        this.lastBiomeId = biome.id;
        this.missionState.credits += 200;
        saveMissionState(this.missionState);
        this.audio.playLapChime(false);
        this.showBanner(`ENTERING: ${biome.label} (+$200)`, 'gold', 2.4);
      }

      // Roadside emerald '+' repair service pads along the endless highway
      for (const rp of this.infiniteRoad.getActiveRepairPads()) {
        if (Math.hypot(player.x - rp.x, player.z - rp.z) < rp.r) {
          if ((player.damage || 0) > 0.01 || rp.cooldown <= 0) {
            player.damage = 0; player.impactJolt = 0; player.spinVel = 0; player.repairFlash = 1.0; player.repairing = true;
            if (rp.cooldown <= 0) {
              rp.cooldown = 3.0;
              this.audio.playRepairChime();
              this.particles.emitRepairBurst(player.x, player.y, player.z, 24);
              this.showBanner('✓ ROADSIDE REPAIRED!', 'green', 1.3);
            }
          }
        }
        if (rp.cooldown > 0) rp.cooldown = Math.max(0, rp.cooldown - dt);
      }

      // Impact audio/debris & smoke
      if (player.events.wallScrape > 0.1) this.audio.playWallScrape(player.events.wallScrape);
      if (player.events.collision > 0.16) {
        const col = player.events.collision;
        player.damage = Math.min(1, (player.damage || 0) + col * 0.2 * (player.spec.armorMul || 1.0));
        const pt = player.events.collisionPoint || player;
        this.audio.playCrashCrunch(col);
        this.particles.emitDebris(pt.x, pt.y + 0.25, pt.z, player.color, col);
        if (col > 0.42) this.debris?.emitParts(pt.x, pt.y + 0.2, pt.z, player.color, 4, player.y);
        this.screenShake = Math.max(this.screenShake, col * 0.55);
      }
      if ((player.damage || 0) > 0.36 && Math.random() < 0.38) {
        const s = Math.sin(player.yaw), c = Math.cos(player.yaw);
        this.volumetricSmoke?.emit(player.x + s * 1.4, player.y + 0.82, player.z + c * 1.4, 0.3 + player.damage * 0.38, player.damage > 0.65 ? 0.55 : 0.12);
      }
      if (player.events.smoke > 0.1 && Math.random() < 0.6) {
        const s = Math.sin(player.yaw), c = Math.cos(player.yaw);
        this.volumetricSmoke?.emit(player.x - s * 1.5, player.y, player.z - c * 1.5, player.events.smoke, 0.2);
      }
      const { rpm } = this.computeRpmAndGear(player);
      this.audio.updateContinuous({
        active: true,
        speedRatio: Math.min(1, Math.abs(player.speed) / player.spec.maxSpeed),
        rpm,
        throttle: playerInput.throttle,
        drifting: player.drifting,
        boosting: player.boostTimer > 0,
        onCurb: false,
      });
      return;
    }

    // STUNT PARK OPEN-WORLD MODE
    if (this.gameMode === 'stunt' && this.stuntPark) {
      const physOpts = { wetness: this.atmosphere?.wetness || 0, hardcore: this.hardcoreDamage };
      const ev = stepStuntCar(player, playerInput, this.stuntPark, dt, physOpts);
      if (player.drifting) this.addComboPoints(Math.round(dt * 260));
      if (ev.boostPadHit) {
        this.audio.playBoostPop();
        rumbleGamepad(0, 0.25, 0.45, 90);
        this.addComboPoints(100, 'TURBO PAD!', 'cyan');
      }
      if (ev.starCollected > 0) {
        this.audio.playStarPickup();
        this.addComboPoints(300 * ev.starCollected, 'STAR!', 'gold');
        this.triggerMission('stars_total', ev.starCollected, true);
      }
      if (ev.ringPassed) {
        this.audio.playRingPass();
        this.addComboPoints(500, 'AIR RING!', 'cyan');
      }
      if (ev.cratesHit > 0) {
        this.audio.playCrateSmash();
        this.addComboPoints(120 * ev.cratesHit, 'SMASH!', 'gold');
        this.triggerMission('crates_total', ev.cratesHit, true);
      }
      if (ev.glassHit) {
        this.audio.playCrateSmash();
        this.debris?.emitParts(ev.glassHit.x, ev.glassHit.y, ev.glassHit.z, 0x7dd3fc, 7, 0, true);
        this.addComboPoints(260, 'GLASS SHATTER!', 'cyan');
      }
      if (ev.checkpointHit) {
        this.audio.playLapChime(false);
        this.addComboPoints(400, 'GATE CHECKPOINT!', 'green');
      }
      if (ev.loopCompleted) {
        this.audio.playFinishFanfare();
        this.particles.emitConfettiBurst(player.x, player.y + 1.5, player.z);
        this.addComboPoints(1000, '360° LOOP-DE-LOOP!', 'cyan');
        this.triggerMission('loop_count', 1, true);
      }
      if (ev.airLandedSec > 0.7) {
        const pts = Math.round(ev.airLandedSec * 320);
        this.addComboPoints(pts, `AIR TIME ${ev.airLandedSec.toFixed(1)}s`, 'gold');
        this.triggerMission('air_time_max', ev.airLandedSec, false);
        this.screenShake = Math.max(this.screenShake, Math.min(0.45, ev.airLandedSec * 0.14));
      }
      if (ev.wallScrape > 0.1) {
        this.audio.playWallScrape(ev.wallScrape);
      }
      if (ev.wallImpact > 0.16) {
        const dmgGain = ev.wallImpact * 0.22 * (player.spec.armorMul || 1.0);
        player.damage = Math.min(1, (player.damage || 0) + dmgGain);
        const pt = player.events.collisionPoint || player;
        this.audio.playCrashCrunch(ev.wallImpact);
        rumbleGamepad(0, ev.wallImpact * 0.85, ev.wallImpact * 0.6, 170);
        this.particles.emitDebris(pt.x, pt.y + 0.35, pt.z, player.color, ev.wallImpact);
        if (ev.wallImpact > 0.42) this.debris?.emitParts(pt.x, pt.y + 0.2, pt.z, player.color, 4, player.y);
        this.screenShake = Math.max(this.screenShake, ev.wallImpact * 0.65);
        if (ev.wallImpact > 0.48) {
          this.showBanner('IMPACT! ([F] REPAIR / + PAD)', 'red', 1.25);
        }
      }
      // Step optional roaming AI stunt cars along figure-8 proving ground loop!
      for (let i = 1; i < this.cars.length; i++) {
        const ai = this.cars[i];
        ai.roamPhase = (ai.roamPhase || 0) + dt * 0.32;
        const tx = Math.sin(ai.roamPhase) * 190;
        const tz = Math.sin(ai.roamPhase * 2) * 140;
        const desiredYaw = Math.atan2(tx - ai.x, tz - ai.z);
        let diff = desiredYaw - ai.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const aiIn = (ai.stunTimer || 0) > 0
          ? { throttle: 0.05, brake: 0.35, steer: 0, drift: true, nitro: false }
          : { throttle: 0.72, brake: 0, steer: THREE.MathUtils.clamp(-diff * 2.2, -1, 1), drift: Math.abs(diff) > 0.45, nitro: false };
        stepStuntCar(ai, aiIn, this.stuntPark, dt, physOpts);
      }
      if (this.cars.length > 1) {
        resolveCarCollisions(this.cars);
        for (let i = 0; i < this.cars.length; i++) {
          const c = this.cars[i];
          if (c.events.collision > 0.16) {
            const col = c.events.collision;
            const dmgScale = c.isPlayer ? 0.18 : 0.32;
            c.damage = Math.min(1, (c.damage || 0) + col * dmgScale * (c.spec.armorMul || 1.0));
            const pt = c.events.collisionPoint || c;
            this.particles.emitDebris(pt.x, pt.y + 0.2, pt.z, c.color, col);
            this.debris?.emitParts(pt.x, pt.y + 0.2, pt.z, c.color, c.isPlayer ? 3 : 5, c.y);
            if (c.isPlayer) {
              this.audio.playCrashCrunch(col);
              rumbleGamepad(0, col * 0.85, col * 0.6, 150);
              this.screenShake = Math.max(this.screenShake, col * 0.55);
            } else if ((c.hitByPlayerTimer || 0) > 0 && col > 0.32) {
              if (c.damage >= 0.82 && !c.takedownRewarded) {
                c.takedownRewarded = true;
                c.stunTimer = 2.4;
                player.nitro = Math.min(100, player.nitro + 30);
                this.addComboPoints(450, '★ TAKEDOWN!', 'gold');
              } else {
                this.addComboPoints(180, 'SHUNT!', 'cyan');
              }
            }
          }
          if (!c.isPlayer && (c.damage || 0) > 0.30 && Math.random() < 0.32) {
            const s = Math.sin(c.yaw), co = Math.cos(c.yaw);
            this.volumetricSmoke?.emit(c.x + s * 1.4, c.y + 0.82, c.z + co * 1.4, 0.3 + c.damage * 0.4, c.damage > 0.65 ? 0.6 : 0.15);
          }
        }
      }
      if (ev.repaired) {
        this.audio.playRepairChime();
        this.particles.emitRepairBurst(player.x, player.y, player.z, 26);
        this.showBanner('✓ 100% REPAIRED!', 'green', 1.45);
      }
      // Inject live wake ripples inside Stunt Park Splash Lagoon!
      const pZones = this.stuntPark.puddleZones || [];
      for (const pz of pZones) {
        const dx = player.x - pz.x, dz = player.z - pz.z;
        if (Math.abs(dx) < pz.w * 0.5 && Math.abs(dz) < pz.l * 0.5 && player.y < 1.8) {
          this.rippleSim.addDrop(dx / pz.w + 0.5, dz / pz.l + 0.5, 0.075, 0.92);
          if (Math.random() < 0.45) this.volumetricSmoke?.emit(player.x, 0.3, player.z, 0.42, 0.0);
        }
      }
      // Progressive hood steam -> thick engine smoke above 38% damage
      if ((player.damage || 0) > 0.38 && Math.random() < 0.38) {
        const s = Math.sin(player.yaw), c = Math.cos(player.yaw);
        this.volumetricSmoke?.emit(player.x + s * 1.4, player.y + 0.82, player.z + c * 1.4, 0.28 + player.damage * 0.38, player.damage > 0.68 ? 0.55 : 0.12);
      }
      if (player.events.smoke > 0.1 || player.events.sparks > 0 || player.boostTimer > 0) {
        const s = Math.sin(player.yaw), c = Math.cos(player.yaw);
        if (player.events.smoke > 0.1 && Math.random() < 0.65) {
          this.volumetricSmoke?.emit(player.x - s * 1.4, player.y, player.z - c * 1.4, player.events.smoke, 0.25);
        }
        if (player.events.sparks > 0 && Math.random() < 0.7) {
          this.particles.emitSparks(player.x - s * 1.4, player.y + 0.1, player.z - c * 1.4, player.events.sparks);
        }
      }
      const kmh = Math.round(Math.abs(player.speed) * 3.6);
      if (kmh > (this.missionState.progress.speed_demon || 0)) {
        this.triggerMission('top_speed', kmh, false);
      }
      // On-Track Circuit Turbo Boost Pads (Mario Kart / Burnout surge!)
    for (const bp of this.env?.boostPads || []) {
      if (Math.hypot(player.x - bp.x, player.z - bp.z) < bp.r) {
        if (player.boostTimer < 0.7) {
          this.audio.playBoostPop();
          this.showBanner('⚡ TURBO PAD!', 'cyan', 0.9);
          this.screenShake = Math.max(this.screenShake, 0.22);
        }
        player.boostTimer = 1.15;
        player.nitro = Math.min(100, player.nitro + 18);
      }
    }

    // Back-Straight Speed Trap Camera!
    const trap = this.env?.speedTrap;
    if (trap) {
      if (trap.cooldown > 0) trap.cooldown = Math.max(0, trap.cooldown - dt);
      else if (Math.hypot(player.x - trap.x, player.z - trap.z) < trap.r && Math.abs(player.speed) > 22) {
        trap.cooldown = 8.0;
        const kmhTrap = Math.round(Math.abs(player.speed) * 3.6);
        const bonus = Math.max(50, Math.round(kmhTrap * 0.6));
        this.missionState.credits += bonus;
        saveMissionState(this.missionState);
        this.audio.playStarPickup();
        this.showBanner(`📷 SPEED TRAP: ${kmhTrap} KM/H (+$${bonus})`, 'gold', 1.8);
      }
    }

    // Live F1/GT Sector Splits (S1 / S2 / S3 delta under timer!)
    const curSec = Math.floor(player.progress * 3) % 3;
    if (curSec !== this.lastSectorIdx && this.raceTime > 2.5) {
      const prevSec = this.lastSectorIdx;
      const split = this.raceTime - this.sectorStartTime;
      this.sectorStartTime = this.raceTime;
      this.lastSectorIdx = curSec;
      const best = this.sectorBest[prevSec];
      if (best === null || split < best) {
        this.sectorDelta = { label: `S${prevSec + 1}`, delta: best !== null ? split - best : 0, purple: true };
        this.sectorBest[prevSec] = split;
      } else {
        this.sectorDelta = { label: `S${prevSec + 1}`, delta: split - best, purple: false };
      }
      this.sectorDeltaTimer = 2.6;
    }

    const { rpm } = this.computeRpmAndGear(player);
      this.audio.updateContinuous({
        active: true,
        speedRatio: Math.min(1, Math.abs(player.speed) / player.spec.maxSpeed),
        rpm,
        throttle: playerInput.throttle,
        drifting: player.drifting,
        boosting: player.boostTimer > 0,
        onCurb: false,
      });
      return;
    }

    const puddles = this.env?.puddleZones || [];
    const isPractice = this.gameMode === 'practice';
    const isElim = this.gameMode === 'elimination';
    const isDrift = this.gameMode === 'drift';
    const isSplit = this.gameMode === 'split';
    const effectiveLaps = isPractice || isElim ? 9999 : TOTAL_LAPS;
    const physOpts = { wetness: this.atmosphere?.wetness || 0, hardcore: this.hardcoreDamage };

    // Practice Mode Ghost Recorder & Car-Shaped Holographic Playback!
    if (isPractice) {
      this.ghostSampleTimer += dt;
      if (this.ghostSampleTimer >= 0.1) {
        this.ghostSampleTimer = 0;
        this.ghostRecording.push({ x: player.x, y: player.y, z: player.z, yaw: player.yaw });
      }
      if (this.ghostMesh && this.ghostBestPath?.samples?.length) {
        const lapElapsed = this.raceTime - player.lapStartTime;
        const gIdx = Math.min(this.ghostBestPath.samples.length - 1, Math.floor(lapElapsed / 0.1));
        const gs = this.ghostBestPath.samples[gIdx];
        this.ghostMesh.position.set(gs.x, gs.y, gs.z);
        this.ghostMesh.rotation.y = gs.yaw;
      }
    }

    // Elimination / Knockout countdown timer (every 22s knocks out last-place active car!)
    if (isElim && this.mode === 'racing') {
      this.elimTimer -= dt;
      if (this.elimTimer <= 0) {
        const activeCars = this.cars.filter((c) => !this.eliminatedSet.has(c.id));
        if (activeCars.length > 1) {
          activeCars.sort((a, b) => a.totalProgress - b.totalProgress);
          const knocked = activeCars[0];
          this.eliminatedSet.add(knocked.id);
          knocked.finished = true;
          this.volumetricSmoke?.emit(knocked.x, knocked.y + 0.8, knocked.z, 1.0, 0.8);
          this.debris?.emitParts(knocked.x, knocked.y + 0.4, knocked.z, knocked.color, 6, knocked.y);
          if (knocked.isPlayer) {
            this.showBanner('ELIMINATED!', 'red', 2.4);
            this.handleRaceFinish();
            return;
          } else {
            this.showBanner(`${knocked.name} KNOCKED OUT!`, 'gold', 2.0);
          }
          if (activeCars.length - 1 <= 1) {
            this.showBanner('★ LAST CAR STANDING!', 'green', 2.4);
            this.handleRaceFinish();
            return;
          }
        }
        this.elimTimer = 22.0;
      }
    }

    // Drift Championship clipping zone gates scoring!
    if (isDrift) {
      for (const dz of this.env?.driftZones || []) {
        if (dz.cooldown > 0) { dz.cooldown = Math.max(0, dz.cooldown - dt); continue; }
        if (player.drifting && Math.hypot(player.x - dz.x, player.z - dz.z) < dz.r) {
          dz.cooldown = 6.0;
          this.driftScore += 500 * this.comboMult;
          this.audio.playRingPass();
          this.addComboPoints(500, 'CLIPPING ZONE!', 'gold');
        }
      }
      if (player.drifting) this.driftScore += Math.round(dt * Math.abs(player.speed) * 4.5);
    }

    // Slipstream / Drafting & Near-Miss bonuses in 8-car Race!
    this.slipstreamActive = false;
    if (!isPractice && this.mode === 'racing') {
      const pSin = Math.sin(player.yaw), pCos = Math.cos(player.yaw);
      for (const other of this.cars) {
        if (other.isPlayer) continue;
        const dx = other.x - player.x;
        const dz = other.z - player.z;
        const fwd = dx * pSin + dz * pCos;
        const lat = Math.abs(dx * -pCos + dz * pSin);
        if (fwd > 4 && fwd < 24 && lat < 2.9 && player.speed > 28) {
          this.slipstreamActive = true;
          player.vx += pSin * 5.2 * dt;
          player.vz += pCos * 5.2 * dt;
          player.nitro = Math.min(100, player.nitro + dt * 10);
        }
        if (this.nearMissCooldown <= 0 && Math.abs(fwd) < 3.6 && lat > 2.3 && lat < 4.5 && Math.abs(player.speed) > 26) {
          this.nearMissCooldown = 1.6;
          player.nitro = Math.min(100, player.nitro + 12);
          this.addComboPoints(150, 'NEAR MISS!', 'cyan');
        }
      }
    }

    const kmhCheck = Math.round(Math.abs(player.speed) * 3.6);
    if (kmhCheck > (this.missionState.progress.speed_demon || 0)) {
      this.triggerMission('top_speed', kmhCheck, false);
    }
    if (player.drifting) this.addComboPoints(Math.round(dt * 200));

    const diff = this.getDifficulty();
    const isOnline = this.gameMode === 'online';
    const p2Input = isSplit ? this.getP2Input() : null;
    for (let i = 0; i < this.cars.length; i++) {
      const car = this.cars[i];
      if (this.eliminatedSet.has(car.id) || car.disconnected) continue;
      if (car.isRemote) {
        // Smooth dead-reckoning interpolation for remote online racers!
        const snap = this.remoteStates.get(car.netId);
        if (snap) {
          const age = Math.min(0.25, (performance.now() - snap.at) / 1000);
          const d = snap.d;
          const predX = d.x + d.vx * age;
          const predZ = d.z + d.vz * age;
          const k = Math.min(1, dt * 14);
          car.x = THREE.MathUtils.lerp(car.x, predX, k);
          car.y = THREE.MathUtils.lerp(car.y, d.y, k);
          car.z = THREE.MathUtils.lerp(car.z, predZ, k);
          let dy = d.yaw - car.yaw;
          while (dy > Math.PI) dy -= Math.PI * 2;
          while (dy < -Math.PI) dy += Math.PI * 2;
          car.yaw += dy * k;
          car.vx = d.vx;
          car.vz = d.vz;
          car.speed = d.speed;
          car.steerVisual = THREE.MathUtils.lerp(car.steerVisual, d.steer, k);
          car.pitchSlope = THREE.MathUtils.lerp(car.pitchSlope, d.pitch, k);
          car.bank = THREE.MathUtils.lerp(car.bank, d.bank, k);
          car.braking = d.brake;
          car.boostTimer = d.boost ? 0.2 : 0;
          car.drifting = d.drift;
          car.damage = d.damage;
          car.lap = d.lap;
          car.totalProgress = d.prog;
          car.wheelSpin += (car.speed / 0.39) * dt;
          car.events.collision = 0;
          car.events.wallScrape = 0;
          car.crashCooldown = Math.max(0, (car.crashCooldown || 0) - dt);
        }
        continue;
      }
      const input = car.isPlayer ? playerInput : (car.isP2 ? p2Input : computeAIInput(car, this.cars, this.track, dt, player, diff));
      const { lapCompleted } = stepCarPhysics(car, input, this.track, dt, this.raceTime, true, effectiveLaps, physOpts);
      // Rain tire spray behind every car!
      if (this.atmosphere?.isRain && Math.abs(car.speed) > 12 && Math.random() < 0.35) {
        const s = Math.sin(car.yaw), c = Math.cos(car.yaw);
        this.volumetricSmoke?.emit(car.x - s * 1.9, car.y + 0.15, car.z - c * 1.9, 0.32, 0.0);
      }

      // Inject live wake ripples when cars blast across track puddles!
      if (Math.abs(car.speed) > 6 && puddles.length > 0) {
        for (const pz of puddles) {
          const dx = car.x - pz.x;
          const dz = car.z - pz.z;
          if (dx * dx + dz * dz < pz.r * pz.r) {
            const c = Math.cos(-pz.yaw);
            const s = Math.sin(-pz.yaw);
            const lx = dx * c - dz * s;
            const lz = dx * s + dz * c;
            const u = lx / pz.w + 0.5;
            const v = lz / pz.l + 0.5;
            this.rippleSim.addDrop(u, v, 0.08, 0.72);
            if (Math.random() < 0.35) {
              this.volumetricSmoke?.emit(car.x, car.y, car.z, 0.35, 0.0);
            }
          }
        }
      }

      // Emit Volumetric Billowy Smoke + Crisp Drift Sparks
      if (car.events.smoke > 0.1 || car.events.sparks > 0 || car.boostTimer > 0) {
        const sinY = Math.sin(car.yaw);
        const cosY = Math.cos(car.yaw);
        const rx = -cosY;
        const rz = sinY;
        for (const side of [-1, 1]) {
          const wx = car.x - sinY * 1.45 + rx * side * 0.95;
          const wz = car.z - cosY * 1.45 + rz * side * 0.95;
          if (car.events.smoke > 0.1 && Math.random() < 0.65) {
            this.volumetricSmoke?.emit(wx, car.y, wz, car.events.smoke, car.events.sparks > 0 ? 0.65 : 0.0);
          }
          if ((car.drifting || (car.braking && Math.abs(car.speed) > 18)) && Math.random() < 0.85) {
            this.skidmarks?.stamp(wx, car.y, wz, car.yaw, car.pitchSlope, car.bank, Math.max(0.8, Math.abs(car.speed) * 0.032));
          }
          if (car.events.sparks > 0 && Math.random() < 0.65) {
            this.particles.emitSparks(wx, car.y, wz, car.events.sparks);
          }
        }
        if (car.boostTimer > 0 && Math.random() < 0.4) {
          this.volumetricSmoke?.emit(car.x - sinY * 2.5, car.y + 0.2, car.z - cosY * 2.5, 0.48, 1.0);
        }
      }

      if (car.wallHitIntensity > 0.15 && car.wallHitPoint) {
        this.particles.emitSparks(car.wallHitPoint.x, car.wallHitPoint.y, car.wallHitPoint.z, 1);
      }

      if (car.isPlayer) {
        if (car.events.boostJustFired) {
          this.audio.playBoostPop();
          this.showBanner(car.events.driftTier >= 2 ? 'SUPER DRIFT BOOST!' : 'DRIFT BOOST!', 'cyan', 1.15);
          this.screenShake = Math.max(this.screenShake, 0.25);
        }
        if (lapCompleted) {
          const lt = car.lastLapTime;
          if (isPractice && lt) {
            const prevBest = this.getBestLap(this.selectedTrackId);
            const isNewPB = this.saveBestLap(this.selectedTrackId, lt);
            this.lapDelta = prevBest !== null ? lt - prevBest : 0;
            this.lapDeltaTimer = 3.2;
            this.lapHistory.unshift({ lap: car.lap - 1, time: lt, pb: isNewPB });
            if (this.lapHistory.length > 5) this.lapHistory.pop();
            if (isNewPB) {
              this.ghostBestPath = { trackId: this.selectedTrackId, samples: [...this.ghostRecording] };
              this.missionState.credits += 350;
              saveMissionState(this.missionState);
              this.callbacks.onMissionsUpdate?.(this.getMissions());
              this.audio.playFinishFanfare();
              this.particles.emitConfettiBurst(car.x, car.y + 1.4, car.z);
              this.showBanner('★ NEW PB! (+$350)', 'gold', 2.4);
            } else {
              this.audio.playLapChime(false);
              const dSign = this.lapDelta > 0 ? '+' : '';
              this.showBanner(`LAP ${car.lap - 1} (${dSign}${this.lapDelta.toFixed(2)}s)`, this.lapDelta <= 0 ? 'cyan' : 'red', 2.0);
            }
            this.ghostRecording = [];
          } else if (car.finished) {
            this.handleRaceFinish();
          } else {
            const isFinal = car.lap === TOTAL_LAPS;
            this.audio.playLapChime(isFinal);
            this.showBanner(isFinal ? 'FINAL LAP!' : `LAP ${car.lap} / ${TOTAL_LAPS}`, isFinal ? 'red' : 'gold', 2.0);
          }
        }
      }
    }

    resolveCarCollisions(this.cars);

    // Consolidated SAME-FRAME crash & repair pass (catches BOTH barrier & car-to-car hits!)
    for (let i = 0; i < this.cars.length; i++) {
      const car = this.cars[i];
      if (car.isPlayer && car.events.wallScrape > 0.1) {
        this.audio.playWallScrape(car.events.wallScrape);
      }
      if (car.events.collision > 0.16) {
        const col = car.events.collision;
        // Struck rivals take full realistic damage & visibly slow/smoke/spin out!
        const dmgScale = car.isPlayer ? 0.20 : 0.32;
        car.damage = Math.min(1, (car.damage || 0) + col * dmgScale * (car.spec.armorMul || 1.0));
        const pt = car.events.collisionPoint || car;
        if (car.isPlayer) {
          this.audio.playCrashCrunch(col);
          rumbleGamepad(0, col * 0.85, col * 0.6, 160);
          this.particles.emitDebris(pt.x, pt.y + 0.15, pt.z, car.color, col);
          if (col > 0.38) this.debris?.emitParts(pt.x, pt.y + 0.15, pt.z, car.color, 4, car.y);
          this.screenShake = Math.max(this.screenShake, col * 0.62);
          if (col > 0.48) {
            this.showBanner('CRASH! ([F] REPAIR / PIT BAY)', 'red', 1.3);
          }
        } else {
          const dSq = (car.x - player.x) ** 2 + (car.z - player.z) ** 2;
          if (dSq < 2500) {
            this.particles.emitDebris(pt.x, pt.y + 0.15, pt.z, car.color, col * 0.9);
            if (col > 0.32) this.debris?.emitParts(pt.x, pt.y + 0.15, pt.z, car.color, 4, car.y);
          }
          // Reward hitting/spinning/takedown on rivals!
          if ((car.hitByPlayerTimer || 0) > 0 && col > 0.28) {
            if (car.damage >= 0.82 && !car.takedownRewarded) {
              car.takedownRewarded = true;
              car.stunTimer = 2.4;
              player.nitro = Math.min(100, player.nitro + 35);
              this.missionState.credits += 450;
              saveMissionState(this.missionState);
              this.audio.playFinishFanfare();
              this.addComboPoints(450, `TAKEDOWN! ${car.name} (+$450)`, 'gold');
            } else if (col > 0.30) {
              this.addComboPoints(180, `SHUNTED ${car.name}!`, 'cyan');
            }
          }
        }
      }
      // Progressive hood steam -> thick engine smoke on damaged cars (player & AI!)
      if ((car.damage || 0) > 0.30 && Math.random() < (car.isPlayer ? 0.4 : 0.34)) {
        const s = Math.sin(car.yaw), c = Math.cos(car.yaw);
        this.volumetricSmoke?.emit(car.x + s * 1.45, car.y + 0.82, car.z + c * 1.45, 0.30 + car.damage * 0.42, car.damage > 0.62 ? 0.62 : 0.14);
      }
      // Forward online collision impulses when we strike a remote player!
      if (isOnline && car.isRemote && (car.hitByPlayerTimer || 0) > 3.55 && car.events.collision > 0.18) {
        car.hitByPlayerTimer = 3.0;
        const dx = car.x - player.x, dz = car.z - player.z;
        const inv = 1 / Math.max(0.2, Math.hypot(dx, dz));
        const push = Math.min(26, 6 + car.events.collision * 18);
        this.net.sendCollision(car.netId, dx * inv * push, dz * inv * push, (car.spinVel || 0) * 0.85, car.events.collision * 0.28);
      }
    }

    // Broadcast local player telemetry at ~25Hz in Online Mode!
    if (isOnline && this.net.connected && this.net.room) {
      this.netSendTimer += dt;
      if (this.netSendTimer >= 0.04) {
        this.netSendTimer = 0;
        this.net.sendState({
          x: player.x, y: player.y, z: player.z, yaw: player.yaw,
          vx: player.vx, vz: player.vz, speed: player.speed,
          steer: player.steerVisual, pitch: player.pitchSlope, bank: player.bank,
          brake: player.braking, boost: player.boostTimer > 0, drift: player.drifting,
          damage: player.damage || 0, lap: player.lap, prog: player.totalProgress,
        });
      }
    }

    // On-Track Emerald Pit Repair Service Bay (smooth rapid drive-through repair!)
    const repZones = this.env?.repairZones || [];
    for (const rz of repZones) {
      const n = this.track.count;
      const inRange =
        rz.startIdx <= rz.endIdx
          ? player.sIdx >= rz.startIdx && player.sIdx <= rz.endIdx
          : player.sIdx >= rz.startIdx || player.sIdx <= rz.endIdx;
      const inLane = player.lateral >= rz.latMin && player.lateral <= rz.latMax;
      if (inRange && inLane && n > 0 && (player.damage || 0) > 0.005) {
        player.repairing = true;
        player.damage = Math.max(0, player.damage - dt * 0.72);
        player.impactJolt = 0;
        if (Math.random() < 0.45) {
          this.particles.emitRepairBurst(player.x, player.y, player.z, 3);
        }
        if (player.damage <= 0.005) {
          player.damage = 0;
          player.repairFlash = 1.0;
          this.audio.playRepairChime();
          this.particles.emitRepairBurst(player.x, player.y, player.z, 22);
          this.showBanner('✓ 100% REPAIRED!', 'green', 1.4);
        } else if (this.bannerTimer <= 0.2) {
          this.showBanner('PIT REPAIRING...', 'green', 0.45);
        }
      }
    }

    // On-Track Circuit Turbo Boost Pads (Mario Kart / Burnout surge!)
    for (const bp of this.env?.boostPads || []) {
      if (Math.hypot(player.x - bp.x, player.z - bp.z) < bp.r) {
        if (player.boostTimer < 0.7) {
          this.audio.playBoostPop();
          this.showBanner('⚡ TURBO PAD!', 'cyan', 0.9);
          this.screenShake = Math.max(this.screenShake, 0.22);
        }
        player.boostTimer = 1.15;
        player.nitro = Math.min(100, player.nitro + 18);
      }
    }

    // Back-Straight Speed Trap Camera!
    const trap = this.env?.speedTrap;
    if (trap) {
      if (trap.cooldown > 0) trap.cooldown = Math.max(0, trap.cooldown - dt);
      else if (Math.hypot(player.x - trap.x, player.z - trap.z) < trap.r && Math.abs(player.speed) > 22) {
        trap.cooldown = 8.0;
        const kmhTrap = Math.round(Math.abs(player.speed) * 3.6);
        const bonus = Math.max(50, Math.round(kmhTrap * 0.6));
        this.missionState.credits += bonus;
        saveMissionState(this.missionState);
        this.audio.playStarPickup();
        this.showBanner(`📷 SPEED TRAP: ${kmhTrap} KM/H (+$${bonus})`, 'gold', 1.8);
      }
    }

    // Live F1/GT Sector Splits (S1 / S2 / S3 delta under timer!)
    const curSec = Math.floor(player.progress * 3) % 3;
    if (curSec !== this.lastSectorIdx && this.raceTime > 2.5) {
      const prevSec = this.lastSectorIdx;
      const split = this.raceTime - this.sectorStartTime;
      this.sectorStartTime = this.raceTime;
      this.lastSectorIdx = curSec;
      const best = this.sectorBest[prevSec];
      if (best === null || split < best) {
        this.sectorDelta = { label: `S${prevSec + 1}`, delta: best !== null ? split - best : 0, purple: true };
        this.sectorBest[prevSec] = split;
      } else {
        this.sectorDelta = { label: `S${prevSec + 1}`, delta: split - best, purple: false };
      }
      this.sectorDeltaTimer = 2.6;
    }

    const { rpm } = this.computeRpmAndGear(player);
    this.audio.updateContinuous({
      active: this.mode === 'racing',
      speedRatio: Math.min(1, Math.abs(player.speed) / player.spec.maxSpeed),
      rpm,
      throttle: playerInput.throttle,
      drifting: player.drifting,
      boosting: player.boostTimer > 0,
      onCurb: player.onCurb,
    });
  }

  handleRaceFinish() {
    this.mode = 'finished';
    this.audio.playFinishFanfare();
    const player = this.getPlayerCar();
    this.particles.emitConfettiBurst(player.x, player.y + 1.5, player.z);

    let newRecord = false;
    if (player.bestLapTime !== null) {
      newRecord = this.saveBestLap(this.selectedTrackId, player.bestLapTime);
      if (this.net.connected) {
        this.net.submitLapRecord({
          track: `${this.selectedTrackId}${this.reverseTrack ? '_rev' : ''}`,
          name: this.onlineName || 'DRIVER',
          carId: this.selectedCarId,
          timeSec: player.bestLapTime,
        }).catch(() => {});
      }
    }
    if (this.gameMode === 'online' && this.net.connected) {
      this.net.sendFinished(player.finishTime ?? this.raceTime, player.bestLapTime);
    }

    const standings = [...this.cars]
      .sort((a, b) => {
        if (a.finished && b.finished) return a.finishTime - b.finishTime;
        if (a.finished) return -1;
        if (b.finished) return 1;
        return b.totalProgress - a.totalProgress;
      })
      .map((c, idx) => ({
        rank: idx + 1,
        name: c.name,
        color: `#${c.color.toString(16).padStart(6, '0')}`,
        isPlayer: c.isPlayer,
        finishTime: c.finished ? c.finishTime : null,
        bestLap: c.bestLapTime,
        gap: null,
      }));

    const leaderTime = standings[0]?.finishTime ?? null;
    for (let i = 1; i < standings.length; i++) {
      standings[i].gap =
        standings[i].finishTime !== null && leaderTime !== null
          ? standings[i].finishTime - leaderTime
          : null;
    }

    const pRank = standings.find((s) => s.isPlayer)?.rank ?? 8;
    const isCup = this.gameMode === 'cup';
    if (isCup) {
      standings.forEach((s, i) => {
        this.cupPoints[s.name] = (this.cupPoints[s.name] || 0) + (CHAMP_POINTS[i] || 2);
      });
    }
    const cupDone = isCup && this.cupRound >= this.cupOrder.length - 1;
    const prize = (pRank === 1 ? 2500 : pRank === 2 ? 1600 : pRank === 3 ? 1000 : 400) + (cupDone && pRank === 1 ? 12000 : 0);
    this.missionState.credits += prize;
    saveMissionState(this.missionState);
    if (pRank <= 3) this.triggerMission('podium_count', 1, true);
    if (pRank === 1 && (this.selectedDifficultyId === 'pro' || this.selectedDifficultyId === 'legend')) {
      this.triggerMission('pro_win', 1, true);
    }
    this.bankCombo();
    this.callbacks.onMissionsUpdate?.(this.getMissions());

    this.callbacks.onFinish?.({
      standings: standings.map((s) => ({ ...s, cupPts: isCup ? (this.cupPoints[s.name] || 0) : null })),
      newRecord,
      trackId: this.selectedTrackId,
      difficulty: this.getDifficulty().name,
      isCup,
      cupRound: this.cupRound + 1,
      cupTotal: this.cupOrder.length,
      cupDone,
      driftScore: this.gameMode === 'drift' ? this.driftScore : null,
    });
    this.callbacks.onModeChange?.('finished');
  }

  syncCarMeshes() {
    const lightsOn = Boolean(this.atmosphere?.isNight || this.atmosphere?.isRain);
    for (let i = 0; i < this.cars.length; i++) {
      const car = this.cars[i];
      const mesh = this.carMeshes[i];
      mesh.root.visible = !this.eliminatedSet.has(car.id) && !car.disconnected;
      mesh.root.position.set(car.x, car.y, car.z);
      mesh.root.rotation.y = car.yaw;
      mesh.root.rotation.x = car.pitchSlope;
      mesh.root.rotation.z = car.bank;
      const { rpm } = this.computeRpmAndGear(car);

      mesh.updateVisuals({
        speed: car.speed,
        steerVisual: car.steerVisual,
        braking: car.braking,
        boostActive: car.boostTimer > 0,
        driftCharge: car.driftCharge,
        bodyRoll: car.bodyRoll,
        bodyPitch: car.bodyPitch,
        wheelSpin: car.wheelSpin,
        damage: car.damage || 0,
        impactJolt: car.impactJolt || 0,
        impactSide: car.impactSide || 0,
        repairFlash: car.repairFlash || 0,
        repairing: Boolean(car.repairing),
        lightsOn,
        rpm,
      });
    }
  }

  updateCamera(dt) {
    const player = this.getPlayerCar();
    if (!player) return;

    if (this.mode === 'menu') {
      this.menuTime += dt;
      // Start at a dramatic hero front-3/4 angle showcasing nose, LEDs, grille, wheels & interior!
      const angle = this.menuTime * 0.28 + Math.PI - 0.62;
      const radius = 8.8;
      const targetPos = new THREE.Vector3(
        player.x + Math.sin(angle) * radius,
        player.y + 2.35 + Math.sin(this.menuTime * 0.5) * 0.28,
        player.z + Math.cos(angle) * radius
      );
      const look = new THREE.Vector3(player.x, player.y + 0.12, player.z);
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 48, Math.min(1, dt * 4));
      this.camera.updateProjectionMatrix();
      this.camera.position.copy(targetPos);
      this.camera.lookAt(look);
      return;
    }

    if (this.mode === 'finished') {
      this.menuTime += dt;
      const ang = this.menuTime * 0.72;
      const desired = new THREE.Vector3(
        player.x + Math.sin(ang) * 9.0,
        player.y + 2.9,
        player.z + Math.cos(ang) * 9.0
      );
      this.camera.position.lerp(desired, Math.min(1, dt * 3.5));
      this.camera.lookAt(player.x, player.y + 0.95, player.z);
      return;
    }

    if (this.photoMode) {
      const po = this.photoOrbit;
      const cx = player.x + Math.sin(po.yaw) * Math.cos(po.pitch) * po.dist;
      const cy = player.y + Math.sin(po.pitch) * po.dist + 0.65;
      const cz = player.z + Math.cos(po.yaw) * Math.cos(po.pitch) * po.dist;
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, po.fov, 0.25);
      this.camera.updateProjectionMatrix();
      this.camera.position.set(cx, cy, cz);
      this.camera.lookAt(player.x, player.y + 0.9, player.z);
      if (Math.abs(po.tilt) > 0.001) this.camera.rotateZ(po.tilt);
      return;
    }

    const sinY = Math.sin(player.yaw);
    const cosY = Math.cos(player.yaw);
    if (player.inLoop && this.stuntPark) {
      // Dramatic wide side-3/4 broadcast camera so the entire upside-down 360° loop is crystal clear!
      const L = this.stuntPark.loop;
      const desiredPos = new THREE.Vector3(L.x + 42, L.radius + 6, L.z + 20);
      const desiredLook = new THREE.Vector3(L.x, L.radius + 1, L.z);
      this.camPos.lerp(desiredPos, Math.min(1, dt * 6.0));
      this.camLook.lerp(desiredLook, Math.min(1, dt * 8.0));
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
      return;
    }

    if (this.lookBack) {
      this.camera.position.set(player.x + sinY * 7.8, player.y + 3.2, player.z + cosY * 7.8);
      this.camera.lookAt(player.x - sinY * 14, player.y + 1.0, player.z - cosY * 14);
      return;
    }
    const camMode = CAMERA_MODES[this.cameraModeIdx];
    const targetNear = camMode === 'COCKPIT' ? 0.12 : 0.4;
    if (this.camera.near !== targetNear) {
      this.camera.near = targetNear;
      this.camera.updateProjectionMatrix();
    }

    const speedRatio = Math.min(1, Math.abs(player.speed) / player.spec.maxSpeed);
    const boostFov = player.boostTimer > 0 ? 11.5 : 0;
    const targetFov = (camMode === 'HOOD' ? 68 : camMode === 'COCKPIT' ? 72 : 58) + speedRatio * 14 + boostFov;
    this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 6.5));
    this.camera.updateProjectionMatrix();

    let desiredPos;
    let desiredLook;

    if (camMode === 'COCKPIT') {
      // Driver eye position directly behind the LEFT steering yoke (local x = -0.32, z = -0.18 looking at yoke z = +0.26)!
      // Using right = (-cosY, 0, sinY): local x = -0.32 is along +right * 0.32!
      const rx = -cosY;
      const rz = sinY;
      desiredPos = new THREE.Vector3(player.x + sinY * -0.18 + rx * 0.32, player.y + 1.14, player.z + cosY * -0.18 + rz * 0.32);
      desiredLook = new THREE.Vector3(player.x + sinY * 22 + rx * 0.32, player.y + 1.00 - player.pitchSlope * 14, player.z + cosY * 22 + rz * 0.32);
    } else if (camMode === 'HOOD') {
      desiredPos = new THREE.Vector3(player.x + sinY * 0.92, player.y + 1.54, player.z + cosY * 0.92);
      desiredLook = new THREE.Vector3(player.x + sinY * 34, player.y + 1.18 - player.pitchSlope * 18, player.z + cosY * 34);
    } else if (camMode === 'BROADCAST') {
      desiredPos = new THREE.Vector3(player.x - sinY * 16.5, player.y + 12.2, player.z - cosY * 16.5);
      desiredLook = new THREE.Vector3(player.x + sinY * 10, player.y + 0.8, player.z + cosY * 10);
    } else {
      const dist = 8.4 + speedRatio * 1.4 + (player.boostTimer > 0 ? 0.65 : 0);
      const height = 3.65 + speedRatio * 0.35;
      const latLag = player.drifting ? -player.driftDir * 1.15 : 0;
      const rightX = -cosY;
      const rightZ = sinY;
      desiredPos = new THREE.Vector3(
        player.x - sinY * dist + rightX * latLag,
        player.y + height,
        player.z - cosY * dist + rightZ * latLag
      );
      desiredLook = new THREE.Vector3(player.x + sinY * 11, player.y + 1.35, player.z + cosY * 11);
    }

    if (!this.camInitialized || camMode === 'HOOD' || camMode === 'COCKPIT') {
      this.camPos.copy(desiredPos);
      this.camLook.copy(desiredLook);
      this.camInitialized = true;
    } else {
      const followLerp = Math.min(1, dt * (player.boostTimer > 0 ? 11.5 : 8.5));
      this.camPos.lerp(desiredPos, followLerp);
      this.camLook.lerp(desiredLook, Math.min(1, dt * 13));
    }

    let sx = 0;
    let sy = 0;
    if (this.screenShake > 0.01) {
      sx = (Math.random() - 0.5) * this.screenShake * 0.45;
      sy = (Math.random() - 0.5) * this.screenShake * 0.45;
      this.screenShake = Math.max(0, this.screenShake - dt * 2.2);
    } else if (player.onCurb && Math.abs(player.speed) > 15) {
      sx = (Math.random() - 0.5) * 0.04;
      sy = (Math.random() - 0.5) * 0.04;
    }

    this.camera.position.set(this.camPos.x + sx, this.camPos.y + sy, this.camPos.z);
    this.camera.lookAt(this.camLook);

    // P2 Split-Screen follow camera
    const p2 = this.cars.find((c) => c.isP2);
    if (p2 && this.gameMode === 'split') {
      const s2 = Math.sin(p2.yaw), c2 = Math.cos(p2.yaw);
      const d2 = new THREE.Vector3(p2.x - s2 * 8.6, p2.y + 3.6, p2.z - c2 * 8.6);
      const l2 = new THREE.Vector3(p2.x + s2 * 10, p2.y + 1.3, p2.z + c2 * 10);
      if (!this.cam2Init) { this.cam2Pos.copy(d2); this.cam2Look.copy(l2); this.cam2Init = true; }
      else { this.cam2Pos.lerp(d2, Math.min(1, dt * 9)); this.cam2Look.lerp(l2, Math.min(1, dt * 13)); }
      this.camera2.position.copy(this.cam2Pos);
      this.camera2.lookAt(this.cam2Look);
    }
  }

  emitHud() {
    if (this.mode !== 'racing' && this.mode !== 'countdown' && this.mode !== 'paused') return;
    const player = this.getPlayerCar();
    if (!player) return;

    const sorted = [...this.cars].sort((a, b) => b.totalProgress - a.totalProgress);
    const rank = sorted.indexOf(player) + 1;
    const { gear, rpm, kmh } = this.computeRpmAndGear(player);

    if (this.gameMode === 'infinite' && this.infiniteRoad) {
      this.minimap.renderInfiniteRoad(player, this.cars, getInfiniteRoadSample, this.infiniteRoad.getActiveRepairPads());
    } else if (this.gameMode === 'stunt' && this.stuntPark) {
      this.minimap.renderStuntPark(this.stuntPark, player);
    } else {
      this.minimap.render(this.cars);
    }

    const activeMission = getMissionSummary(this.missionState).find((m) => !m.done) || null;
    this.callbacks.onHudUpdate?.({
      gameMode: this.gameMode,
      rank,
      totalCars: this.cars.length,
      difficulty: this.getDifficulty().name,
      lap: this.gameMode === 'practice' ? player.lap : Math.min(TOTAL_LAPS, player.lap),
      totalLaps: this.gameMode === 'practice' ? '∞' : TOTAL_LAPS,
      lapDelta: this.lapDeltaTimer > 0 ? this.lapDelta : null,
      sectorDelta: this.sectorDeltaTimer > 0 ? this.sectorDelta : null,
      manualGears: this.manualGears,
      showRacingLine: this.showRacingLine,
      lapHistory: this.lapHistory,
      comboPts: this.comboPts,
      comboMult: this.comboMult,
      credits: this.missionState.credits,
      bestStuntScore: this.missionState.bestStuntScore,
      slipstream: this.slipstreamActive,
      damage: Math.round((player.damage || 0) * 100),
      repairing: Boolean(player.repairing),
      repairCooldown: player.repairCooldown || 0,
      elimTimer: this.gameMode === 'elimination' ? Math.max(0, Math.ceil(this.elimTimer)) : null,
      carsLeft: this.cars.length - this.eliminatedSet.size,
      driftScore: this.gameMode === 'drift' ? this.driftScore : null,
      cupRound: this.gameMode === 'cup' ? this.cupRound + 1 : null,
      cupTotal: this.cupOrder.length,
      isSplit: this.gameMode === 'split',
      reverseTrack: this.reverseTrack,
      weather: this.weather,
      hardcore: this.hardcoreDamage,
      onlinePing: this.gameMode === 'online' || (this.gameMode === 'infinite' && this.net.connected) ? this.net.pingMs : null,
      roomCode: this.gameMode === 'online' || (this.gameMode === 'infinite' && this.net.room) ? (this.net.room?.code || this.onlineRoomCode) : null,
      distanceKm: this.gameMode === 'infinite' ? Math.max(0, -player.z) / 1000 : null,
      biomeName: this.gameMode === 'infinite' ? getBiomeAtZ(player.z).biome.name : null,
      onlineCount: this.cars.filter((c) => !c.disconnected).length,
      starsLeft: this.stuntPark ? this.stuntPark.stars.filter((s) => !s.collected).length : 0,
      activeMission,
      raceTime: this.raceTime,
      lapTime: this.raceTime - player.lapStartTime,
      bestLap: player.bestLapTime ?? this.getBestLap(this.selectedTrackId),
      kmh,
      gear,
      rpm,
      nitro: player.nitro,
      boosting: player.boostTimer > 0,
      drifting: player.drifting,
      driftCharge: player.driftCharge,
      wrongWay: player.wrongWay,
      banner: this.bannerTimer > 0 ? { text: this.bannerText, color: this.bannerColor } : null,
      wallFlash: player.wallHitIntensity,
    });
  }

  tick(now) {
    this.rafId = requestAnimationFrame(this.loop);
    const rawDt = (now - this.lastFrameTime) / 1000;
    this.lastFrameTime = now;
    const dt = Math.min(rawDt, 0.05);
    const timeSec = now * 0.001;

    if (this.mode !== 'paused' && !this.photoMode) {
      // Dramatic micro-hitstop slow-motion jolt on heavy crashes!
      const timeScale = this.hitstopTimer > 0 ? 0.25 : 1.0;
      if (this.hitstopTimer > 0) this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
      const scaledDt = dt * timeScale;

      const fixedStep = 1 / 60;
      this.accumulator = Math.min(this.accumulator + scaledDt, 0.1);
      while (this.accumulator >= fixedStep) {
        this.stepSimulation(fixedStep);
        this.accumulator -= fixedStep;
      }

      this.syncCarMeshes();
      this.particles?.update(scaledDt);
      this.debris?.update(scaledDt);
      this.volumetricSmoke?.update(scaledDt, timeSec);
      const pc = this.getPlayerCar();
      if (pc && this.atmosphere?.isRain) {
        this.rain?.update(scaledDt, pc.x, pc.y, pc.z, pc.vx, pc.vz);
        if (Math.random() < 0.7) this.rippleSim?.addDrop(Math.random(), Math.random(), 0.04, 0.35);
      }
      this.rippleSim?.step(timeSec);
      this.stuntPark?.update(scaledDt, timeSec);
      if (pc && this.infiniteRoad) this.infiniteRoad.update(pc.z, timeSec);
      this.env?.update(timeSec);
      this.updateCamera(dt);
      this.csm?.update();

      // Periodically refresh live CubeCamera reflections around player car
      this.frameCounter++;
      const interval = this.mode === 'menu' ? 8 : 12;
      if (this.frameCounter % interval === 0) {
        this.updateDynamicReflections(false);
      }
    } else if (this.photoMode) {
      this.updateCamera(dt);
    }

    if (this.gameMode === 'split' && (this.mode === 'racing' || this.mode === 'countdown' || this.mode === 'paused')) {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const half = Math.floor(w * 0.5);
      this.renderer.setScissorTest(true);
      this.camera.aspect = half / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setViewport(0, 0, half, h);
      this.renderer.setScissor(0, 0, half, h);
      this.renderer.render(this.scene, this.camera);

      this.camera2.aspect = (w - half) / h;
      this.camera2.updateProjectionMatrix();
      this.renderer.setViewport(half, 0, w - half, h);
      this.renderer.setScissor(half, 0, w - half, h);
      this.renderer.render(this.scene, this.camera2);
      this.renderer.setScissorTest(false);
      this.renderer.setViewport(0, 0, w, h);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    } else {
      this.postFX.render({
        timeSec,
        sunDir: this.sunDir,
        playerCar: this.getPlayerCar(),
        carMeshes: this.carMeshes,
        qualityMode: this.qualityMode,
      });
    }
    this.emitHud();
  }

  dispose() {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('wheel', this.onWheel);
    this.clearScene();
    this.net?.disconnect();
    if (this.currentEnvRT) this.currentEnvRT.dispose();
    this.cubeRT.dispose();
    this.pmrem.dispose();
    this.rippleSim.dispose();
    this.postFX.dispose();
    this.renderer.dispose();
  }
}
