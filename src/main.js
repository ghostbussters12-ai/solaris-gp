import './style.css';
import {
  CALIPER_COLORS,
  CARS,
  DIFFICULTIES,
  PAINT_FINISHES,
  PAINT_SWATCHES,
  RIM_FINISHES,
  STRIPE_STYLES,
  SUNSTRIP_TINTS,
  TRACK_THEMES,
  UNDERGLOW_COLORS,
  UPGRADE_TIERS,
  WING_STYLES,
} from './game/config.js';
import { SolarisGameEngine } from './game/engine.js';

function formatTime(sec, compact = false) {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) {
    return compact ? '--:--.--' : '--:--.---';
  }
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const frac = compact
    ? String(Math.floor((sec % 1) * 100)).padStart(2, '0')
    : String(Math.floor((sec % 1) * 1000)).padStart(3, '0');
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${frac}`;
}

function posSuffix(rank) {
  if (rank === 1) return 'ST';
  if (rank === 2) return 'ND';
  if (rank === 3) return 'RD';
  return 'TH';
}

const el = (id) => document.getElementById(id);

const menuOverlay = el('menu-overlay');
const hudOverlay = el('hud-overlay');
const countdownOverlay = el('countdown-overlay');
const countdownText = el('countdown-text');
const countdownDots = Array.from(el('countdown-lights').querySelectorAll('.light-dot'));
const pauseOverlay = el('pause-overlay');
const finishOverlay = el('finish-overlay');
const speedLines = el('speed-lines');
const damageFlash = el('damage-flash');

const trackSelector = el('track-selector');
const carSelector = el('car-selector');
const modeSelector = el('mode-selector');
const diffSelector = el('diff-selector');
const gfxSelector = el('gfx-selector');
const btnToggleGfx = el('btn-toggle-gfx');
const btnRaceLabel = el('btn-race-label');
const btnBuyCar = el('btn-buy-car');
const shopMsg = el('shop-msg');
const btnRepair = el('btn-repair');
const hudDmgTitle = el('hud-dmg-title');
const hudDmgPct = el('hud-dmg-pct');
const dmgFill = el('dmg-fill');
const repairHint = el('repair-hint');
const btnReverse = el('btn-reverse');
const btnWeather = el('btn-weather');
const btnDamageMode = el('btn-damage-mode');
const btnRacingLine = el('btn-racing-line');
const btnGears = el('btn-gears');
const btnStuntAi = el('btn-stunt-ai');
const hudSector = el('hud-sector');
const todSelector = el('tod-selector');
const btnNextCup = el('btn-next-cup');
const splitDivider = el('split-divider');
const photoToolbar = el('photo-toolbar');
const carStatsEl = el('car-stats');
const bestLapPill = el('best-lap-pill');

const tabSetup = el('tab-setup');
const tabMods = el('tab-mods');
const tabMissions = el('tab-missions');
const tabOnline = el('tab-online');
const tabNetDot = el('tab-net-dot');
const panelSetup = el('panel-setup');
const panelMods = el('panel-mods');
const panelMissions = el('panel-missions');
const panelOnline = el('panel-online');
const tabCredits = el('tab-credits');
const missionsCredits = el('missions-credits');
const missionsBestScore = el('missions-best-score');
const missionsListEl = el('missions-list');

const hudPosCard = el('hud-pos-card');
const hudPracticeCard = el('hud-practice-card');
const hudModeBadge = el('hud-mode-badge');
const hudCombo = el('hud-combo');
const comboPtsEl = el('combo-pts');
const comboMultEl = el('combo-mult');
const hudSlipstream = el('hud-slipstream');
const hudMissionPill = el('hud-mission-pill');
const mpTitle = el('mp-title');
const mpProg = el('mp-prog');
const mpFill = el('mp-fill');
const hudLapHistory = el('hud-lap-history');
const hudLapTotal = el('hud-lap-total');
const hudPos = el('hud-pos');
const hudPosSuffix = el('hud-pos-suffix');
const hudPosTotal = el('hud-pos-total');
const hudDiff = el('hud-diff');
const hudLap = el('hud-lap');
const hudTime = el('hud-time');
const hudLapTime = el('hud-lap-time');
const hudBestLap = el('hud-best-lap');
const hudTrackName = el('hud-track-name');
const hudBanner = el('hud-banner');
const hudWrongWay = el('hud-wrong-way');
const hudSpeed = el('hud-speed');
const hudGear = el('hud-gear');
const rpmArc = el('rpm-arc');
const nitroFill = el('nitro-fill');
const driftMeter = el('drift-meter');
const driftFill = el('drift-fill');
const driftLabel = el('drift-label');

const btnMute = el('btn-mute');
const btnCam = el('btn-cam');
const btnPause = el('btn-pause');

const rpmLen = rpmArc.getTotalLength();
rpmArc.style.strokeDasharray = `${rpmLen}`;
rpmArc.style.strokeDashoffset = `${rpmLen}`;

const trackList = Object.values(TRACK_THEMES);
let selectedTrack = trackList[0].id;
let selectedCar = 'civica';
let selectedMode = 'race';
let selectedDiff = 'pro';
let selectedGfx = 'ultra';
let lastHistoryKey = '';
let countdownHideTimer = null;

function setModeUI(mode) {
  menuOverlay.classList.toggle('hidden', mode !== 'menu');
  pauseOverlay.classList.toggle('hidden', mode !== 'paused');
  finishOverlay.classList.toggle('hidden', mode !== 'finished');

  const showHud = mode === 'racing' || mode === 'countdown' || mode === 'paused';
  hudOverlay.classList.toggle('hidden', !showHud);

  if (mode === 'countdown') {
    if (countdownHideTimer) clearTimeout(countdownHideTimer);
    countdownOverlay.classList.remove('hidden');
  } else if (mode === 'racing') {
    // Keep GO! visible briefly, then fade out cleanly
    if (countdownHideTimer) clearTimeout(countdownHideTimer);
    countdownHideTimer = setTimeout(() => {
      countdownOverlay.classList.add('hidden');
    }, 650);
  } else {
    if (countdownHideTimer) clearTimeout(countdownHideTimer);
    countdownOverlay.classList.add('hidden');
  }

  if (mode !== 'racing') {
    speedLines.style.opacity = '0';
    damageFlash.style.opacity = '0';
  }
}

function updateCountdownUI({ text, lights }) {
  countdownText.textContent = text;
  countdownText.classList.toggle('go', lights === 'go');
  countdownText.classList.remove('pop');
  void countdownText.offsetWidth;
  countdownText.classList.add('pop');

  countdownDots.forEach((dot, idx) => {
    dot.classList.remove('red', 'green');
    if (lights === 'go') dot.classList.add('green');
    else if (typeof lights === 'number' && idx < lights) dot.classList.add('red');
  });
}

function renderStandings({ standings, newRecord, difficulty, isCup, cupRound, cupTotal, cupDone, driftScore }) {
  const playerRow = standings.find((r) => r.isPlayer);
  const rank = playerRow ? playerRow.rank : standings.length;
  el('finish-headline').textContent = driftScore !== null && driftScore !== undefined
    ? `${driftScore.toLocaleString()} PTS`
    : `${rank}${posSuffix(rank)} PLACE`;
  el('finish-badge').textContent = isCup
    ? `CUP ROUND ${cupRound}/${cupTotal} • ${cupDone ? 'FINAL STANDINGS' : 'POINTS UPDATED'}`
    : `${difficulty || 'PRO'} • ${rank === 1 ? 'VICTORY' : rank <= 3 ? 'PODIUM FINISH' : 'CHECKERED FLAG'}`;
  el('finish-record').classList.toggle('hidden', !newRecord);
  if (btnNextCup) btnNextCup.classList.toggle('hidden', !isCup || cupDone);
  el('btn-race-again').classList.toggle('hidden', Boolean(isCup && !cupDone));

  const table = el('standings-table');
  table.innerHTML = standings
    .map(
      (r) => `
      <div class="standing-row ${r.isPlayer ? 'is-player' : ''}">
        <div class="st-rank">${r.rank}</div>
        <div class="st-driver">
          <span class="st-swatch" style="background:${r.color}"></span>
          <span>${r.name}${r.isPlayer ? ' (YOU)' : ''}</span>
        </div>
        <div class="st-time">${r.finishTime !== null ? formatTime(r.finishTime) : 'OUT'}</div>
        <div class="st-gap">${isCup ? `${r.cupPts} PTS` : (r.rank === 1 ? 'LEADER' : r.gap !== null ? `+${r.gap.toFixed(2)}s` : '--')}</div>
      </div>`
    )
    .join('');
}

let lastHudBanner = '';

const engine = new SolarisGameEngine(el('game-canvas'), el('minimap-canvas'), {
  onModeChange: setModeUI,
  onCountdown: updateCountdownUI,
  onTrackLoaded: ({ track, bestLap }) => {
    hudTrackName.textContent = track.name;
    bestLapPill.querySelector('span').textContent = formatTime(bestLap);
  },
  onMuteToggle: (muted) => {
    btnMute.classList.toggle('muted', muted);
    btnMute.textContent = muted ? 'MUTE' : 'SFX';
  },
  onMissionsUpdate: renderMissionsUI,
  onOnlineUpdate: renderOnlineUI,
  onHudToggle: (visible) => {
    hudOverlay.style.opacity = visible ? '1' : '0';
  },
  onPhotoModeChange: (active) => {
    if (photoToolbar) photoToolbar.classList.toggle('hidden', !active);
  },
  onFinish: renderStandings,
  onHudUpdate: (data) => {
    const isPractice = data.gameMode === 'practice';
    const isStunt = data.gameMode === 'stunt';
    const isElim = data.gameMode === 'elimination';
    const isDrift = data.gameMode === 'drift';
    const isCup = data.gameMode === 'cup';
    const isOnline = data.gameMode === 'online';
    const isInf = data.gameMode === 'infinite';
    if (splitDivider) splitDivider.classList.toggle('hidden', !data.isSplit);
    hudPosCard.classList.toggle('hidden', isPractice || isStunt || isDrift || isInf);
    hudPracticeCard.classList.toggle('hidden', !isPractice && !isStunt && !isElim && !isDrift && !isCup && !isOnline && !isInf);
    if (hudModeBadge) {
      hudModeBadge.textContent = isInf
        ? `${data.biomeName || 'HIGHWAY'}${data.roomCode ? ` • ${data.roomCode}` : ''} (${data.onlineCount || 1}P)`
        : isStunt
          ? `★ ${data.starsLeft} LEFT`
          : isElim
            ? `KO ${data.elimTimer}s (${data.carsLeft})`
            : isDrift
              ? `${(data.driftScore || 0).toLocaleString()} PTS`
              : isCup
                ? `CUP R${data.cupRound}/${data.cupTotal}`
                : isOnline
                  ? `${data.roomCode || 'LIVE'} ${data.onlinePing !== null ? `${data.onlinePing}ms` : ''}`
                  : 'PRACTICE';
    }
    hudDiff.classList.toggle('hidden', isPractice || isStunt || isDrift || isInf);

    hudPos.textContent = String(data.rank);
    hudPosSuffix.textContent = posSuffix(data.rank);
    if (hudPosTotal) hudPosTotal.textContent = `/ ${data.totalCars || 8}`;
    if (hudDiff) hudDiff.textContent = data.difficulty || 'PRO';
    if (isInf) {
      hudLap.textContent = (data.distanceKm || 0).toFixed(2);
      if (hudLapTotal) hudLapTotal.textContent = 'KM';
      hudTrackName.textContent = data.biomeName || 'HIGHWAY';
    } else if (isStunt) {
      const bs = data.bestStuntScore || 0;
      hudLap.textContent = bs >= 1000 ? `${(bs / 1000).toFixed(1)}K` : String(bs);
      if (hudLapTotal) hudLapTotal.textContent = 'BEST';
    } else {
      hudLap.textContent = String(data.lap);
      if (hudLapTotal) hudLapTotal.textContent = `/ ${data.totalLaps}`;
    }

    // Combo score multiplier pill
    if (data.comboPts > 0) {
      hudCombo.classList.remove('hidden');
      comboPtsEl.textContent = `${data.comboPts}`;
      comboMultEl.textContent = `×${data.comboMult}`;
    } else {
      hudCombo.classList.add('hidden');
    }
    hudSlipstream.classList.toggle('hidden', !data.slipstream);

    // Compact active mission tracker
    if (data.activeMission) {
      const m = data.activeMission;
      hudMissionPill.classList.remove('hidden');
      mpTitle.textContent = `★ ${m.title}`;
      const fmt = m.target % 1 !== 0 ? m.current.toFixed(1) : Math.floor(m.current);
      mpProg.textContent = `${fmt}/${m.target}`;
      mpFill.style.width = `${Math.min(100, Math.round((m.current / m.target) * 100))}%`;
    } else {
      hudMissionPill.classList.add('hidden');
    }

    if (isPractice && data.lapHistory && data.lapHistory.length > 0) {
      const hKey = data.lapHistory.map((h) => `${h.lap}:${h.time.toFixed(2)}:${h.pb}`).join('|');
      if (hKey !== lastHistoryKey) {
        lastHistoryKey = hKey;
        hudLapHistory.classList.remove('hidden');
        hudLapHistory.innerHTML = data.lapHistory
          .map(
            (h) => `<div class="lap-hist-row ${h.pb ? 'is-pb' : ''}"><span>L${h.lap}</span><b>${formatTime(h.time, true)}${h.pb ? ' ★' : ''}</b></div>`
          )
          .join('');
      }
    } else if (!isPractice || !data.lapHistory?.length) {
      hudLapHistory.classList.add('hidden');
      lastHistoryKey = '';
    }
    hudTime.textContent = formatTime(data.raceTime, true);
    hudLapTime.textContent = formatTime(data.lapTime, true);
    hudBestLap.textContent = formatTime(data.bestLap, true);

    hudSpeed.textContent = String(data.kmh);
    hudGear.textContent = data.kmh < 2 ? 'N' : String(data.gear);

    const offset = rpmLen * (1 - Math.max(0, Math.min(1, data.rpm)));
    rpmArc.style.strokeDashoffset = `${offset}`;

    nitroFill.style.width = `${Math.round(data.nitro)}%`;
    nitroFill.classList.toggle('boosting', data.boosting);

    // Drift charge indicator
    if (data.drifting || data.driftCharge > 0.05) {
      driftMeter.classList.remove('hidden');
      const pct = Math.min(100, Math.round((data.driftCharge / 1.15) * 100));
      driftFill.style.width = `${pct}%`;
      const tier = data.driftCharge >= 1.1 ? 'tier2' : data.driftCharge >= 0.55 ? 'tier1' : 'base';
      driftFill.dataset.tier = tier;
      driftLabel.textContent = tier === 'tier2' ? 'SUPER BOOST!' : tier === 'tier1' ? 'MINI TURBO' : 'DRIFTING';
    } else {
      driftMeter.classList.add('hidden');
    }

    // Wrong way
    hudWrongWay.classList.toggle('hidden', !data.wrongWay);

    // Live Sector Split Delta (S1/S2/S3!)
    if (hudSector) {
      if (data.sectorDelta) {
        const sd = data.sectorDelta;
        const sign = sd.delta > 0 ? '+' : '';
        hudSector.textContent = `${sd.label} ${sd.delta === 0 ? 'SET' : `${sign}${sd.delta.toFixed(2)}s`}`;
        hudSector.dataset.state = sd.purple ? 'purple' : sd.delta <= 0 ? 'green' : 'red';
        hudSector.classList.remove('hidden');
      } else {
        hudSector.classList.add('hidden');
      }
    }

    // Banner callout
    if (data.banner) {
      const key = `${data.banner.text}|${data.banner.color}`;
      if (key !== lastHudBanner) {
        hudBanner.textContent = data.banner.text;
        hudBanner.dataset.color = data.banner.color;
        hudBanner.classList.remove('hidden');
        hudBanner.classList.remove('pop-in');
        void hudBanner.offsetWidth;
        hudBanner.classList.add('pop-in');
        lastHudBanner = key;
      }
    } else if (lastHudBanner) {
      hudBanner.classList.add('hidden');
      lastHudBanner = '';
    }

    // Subtle speed lines above ~175 km/h or while boosting
    const lineAlpha = data.boosting ? 0.55 : Math.max(0, (data.kmh - 165) / 140) * 0.42;
    speedLines.style.opacity = lineAlpha.toFixed(2);
    const dmgPct = data.damage || 0;
    const integrity = Math.max(0, 100 - dmgPct);
    const isRepairing = Boolean(data.repairing);
    if (hudDmgPct) hudDmgPct.textContent = `${integrity}%`;
    if (hudDmgTitle) hudDmgTitle.textContent = isRepairing ? 'REPAIRING' : 'CHASSIS';
    if (dmgFill) {
      dmgFill.style.width = `${integrity}%`;
      dmgFill.dataset.state = isRepairing ? 'repair' : integrity < 30 ? 'crit' : integrity < 65 ? 'warn' : 'ok';
    }
    if (btnRepair) {
      btnRepair.classList.toggle('needs-repair', !isRepairing && dmgPct > 0);
      btnRepair.classList.toggle('is-repairing', isRepairing);
    }
    if (repairHint) {
      const showHint = !isRepairing && dmgPct > 0;
      repairHint.classList.toggle('hidden', !showHint);
      if (showHint) {
        repairHint.textContent = data.repairCooldown > 0 ? `WAIT ${data.repairCooldown.toFixed(1)}s` : '[F] REPAIR';
      }
    }
    damageFlash.style.opacity = Math.max(data.wallFlash * 0.42, dmgPct > 78 ? 0.12 : 0).toFixed(2);
  },
});

let shopMsgTimer = null;
function showShopMsg(text, isOk = false) {
  shopMsg.textContent = text;
  shopMsg.dataset.ok = isOk ? '1' : '0';
  shopMsg.classList.remove('hidden');
  if (shopMsgTimer) clearTimeout(shopMsgTimer);
  shopMsgTimer = setTimeout(() => shopMsg.classList.add('hidden'), 2800);
}

function renderSelectors() {
  trackSelector.innerHTML = trackList
    .map(
      (t) =>
        `<button class="pill-btn ${t.id === selectedTrack ? 'active' : ''}" data-track="${t.id}">${t.shortName || t.name}</button>`
    )
    .join('');

  const ownedCars = engine.garage.ownedCars;
  carSelector.innerHTML = CARS.map((c) => {
    const owned = ownedCars.includes(c.id);
    const active = c.id === selectedCar;
    const badge = owned ? (c.id === engine.garage.activeCarId ? '✓' : 'OWNED') : `$${c.price.toLocaleString()}`;
    return `
      <button class="pill-btn car-pill ${active ? 'active' : ''} ${owned ? '' : 'locked'}" data-car="${c.id}">
        <span class="car-dot" style="background:#${c.color.toString(16).padStart(6, '0')}"></span>
        <span>${c.name}</span>
        <small>${badge}</small>
      </button>`;
  }).join('');

  diffSelector.innerHTML = DIFFICULTIES.map(
    (d) => `
      <button class="pill-btn ${d.id === selectedDiff ? 'active' : ''}" data-diff="${d.id}">
        <span>${d.name}</span>
        <small>${d.tag}</small>
      </button>`
  ).join('');

  const mods = engine.mods;
  const maxU = engine.garage.maxUpgrades;
  const renderTier = (id, key) => {
    const unlocked = maxU[key] || 0;
    el(id).innerHTML = UPGRADE_TIERS.map((t) => {
      const owned = t.level <= unlocked;
      const lbl = owned ? t.label : `${t.label} $${t.price}`;
      return `<button class="pill-btn sm-pill ${mods[key] === t.level ? 'active' : ''} ${owned ? '' : 'locked'}" data-mod-key="${key}" data-mod-val="${t.level}">${lbl}</button>`;
    }).join('');
  };
  renderTier('mod-engine', 'engine');
  renderTier('mod-tires', 'tires');
  renderTier('mod-aero', 'aero');
  renderTier('mod-brakes', 'brakes');
  renderTier('mod-exhaust', 'exhaust');

  el('mod-paint').innerHTML = PAINT_SWATCHES.map((s) => {
    const owned = engine.garage.ownedPaints.includes(s.id) || s.price === 0;
    const bg = s.hex !== null ? `#${s.hex.toString(16).padStart(6, '0')}` : 'linear-gradient(135deg,#dc1e35,#1d4ed8,#facc15)';
    return `<button class="swatch-btn ${mods.paintId === s.id ? 'active' : ''} ${owned ? '' : 'locked'}" title="${s.name}${owned ? '' : ` ($${s.price})`}" data-paint="${s.id}" style="background:${bg}"></button>`;
  }).join('');

  el('mod-wing').innerHTML = WING_STYLES.map((w) => {
    const owned = engine.garage.ownedWings.includes(w.id) || w.price === 0;
    return `<button class="pill-btn sm-pill ${mods.wingStyle === w.id ? 'active' : ''} ${owned ? '' : 'locked'}" data-wing="${w.id}">${w.name}${owned ? '' : ` $${w.price}`}</button>`;
  }).join('');

  el('mod-rims').innerHTML = RIM_FINISHES.map((r) => {
    const owned = engine.garage.ownedRims.includes(r.id) || r.price === 0;
    return `<button class="pill-btn sm-pill ${mods.rimFinish === r.id ? 'active' : ''} ${owned ? '' : 'locked'}" data-rim="${r.id}">${r.name}${owned ? '' : ` $${r.price}`}</button>`;
  }).join('');

  el('mod-underglow').innerHTML = UNDERGLOW_COLORS.map((u) => {
    const owned = engine.garage.ownedUnderglow.includes(u.id) || u.price === 0;
    return `<button class="pill-btn sm-pill ${mods.underglow === u.id ? 'active' : ''} ${owned ? '' : 'locked'}" data-underglow="${u.id}">${u.name}${owned ? '' : ` $${u.price}`}</button>`;
  }).join('');

  el('mod-calipers').innerHTML = CALIPER_COLORS.map((c) => {
    const owned = engine.garage.ownedCalipers.includes(c.id) || c.price === 0;
    return `<button class="pill-btn sm-pill ${mods.caliperId === c.id ? 'active' : ''} ${owned ? '' : 'locked'}" data-caliper="${c.id}">${c.name}${owned ? '' : ` $${c.price}`}</button>`;
  }).join('');

  el('mod-finish').innerHTML = PAINT_FINISHES.map(
    (f) => `<button class="pill-btn sm-pill ${(mods.paintFinish || 'metallic') === f.id ? 'active' : ''}" data-finish="${f.id}">${f.name}</button>`
  ).join('');
  el('mod-stripes').innerHTML = STRIPE_STYLES.map(
    (s) => `<button class="pill-btn sm-pill ${(mods.stripeStyle || 'dual') === s.id ? 'active' : ''}" data-stripes="${s.id}">${s.name}</button>`
  ).join('');
  el('mod-sunstrip').innerHTML = SUNSTRIP_TINTS.map(
    (s) => `<button class="pill-btn sm-pill ${(mods.sunstripId || 'dark') === s.id ? 'active' : ''}" data-sunstrip="${s.id}">${s.name}</button>`
  ).join('');
  const numInput = el('mod-number');
  if (numInput && document.activeElement !== numInput) numInput.value = mods.customNum || '';

  const baseCar = CARS.find((c) => c.id === selectedCar) || CARS[0];
  const car = engine.getModifiedPlayerPreset(baseCar);
  carStatsEl.innerHTML = Object.entries(car.stats)
    .map(
      ([label, val]) => `
      <div class="stat-item">
        <span class="stat-name">${label.toUpperCase()}</span>
        <div class="stat-track"><div class="stat-fill" style="width:${val}%"></div></div>
      </div>`
    )
    .join('');

  const isOwned = ownedCars.includes(selectedCar);
  btnBuyCar.classList.toggle('hidden', isOwned);
  if (!isOwned) {
    btnBuyCar.textContent = `BUY ${baseCar.name} — $${baseCar.price.toLocaleString()}`;
  }

  btnRaceLabel.textContent =
    selectedMode === 'infinite'
      ? 'START ROAD TRIP'
      : selectedMode === 'stunt'
        ? 'ENTER STUNT PARK'
      : selectedMode === 'practice'
        ? 'START PRACTICE'
        : selectedMode === 'cup'
          ? 'START CUP'
          : selectedMode === 'elimination'
            ? 'START KNOCKOUT'
            : selectedMode === 'drift'
              ? 'DRIFT ATTACK'
              : selectedMode === 'split'
                ? 'START 2P RACE'
                : 'RACE';
  bestLapPill.querySelector('span').textContent = formatTime(engine.getBestLap(selectedTrack));
}

function renderMissionsUI(data) {
  if (!data) return;
  tabCredits.textContent = `$${data.credits.toLocaleString()}`;
  missionsCredits.textContent = `$${data.credits.toLocaleString()}`;
  missionsBestScore.textContent = data.bestStuntScore.toLocaleString();
  missionsListEl.innerHTML = data.list
    .map((m) => {
      const pct = Math.min(100, Math.round((m.current / m.target) * 100));
      const curStr = m.target % 1 !== 0 ? m.current.toFixed(1) : Math.floor(m.current);
      return `
      <div class="mission-row ${m.done ? 'done' : ''}">
        <div class="m-info">
          <div class="m-title">${m.done ? '✓ ' : ''}${m.title} <small>${m.mode}</small></div>
          <div class="m-desc">${m.desc}</div>
          <div class="m-bar"><div style="width:${pct}%"></div></div>
        </div>
        <div class="m-meta">
          <span class="m-prog">${curStr}/${m.target}</span>
          <span class="m-reward">+$${m.reward.toLocaleString()}</span>
        </div>
      </div>`;
    })
    .join('');
}

function switchDockTab(which) {
  tabSetup.classList.toggle('active', which === 'setup');
  tabMods.classList.toggle('active', which === 'mods');
  tabMissions.classList.toggle('active', which === 'missions');
  if (tabOnline) tabOnline.classList.toggle('active', which === 'online');
  panelSetup.classList.toggle('hidden', which !== 'setup');
  panelMods.classList.toggle('hidden', which !== 'mods');
  panelMissions.classList.toggle('hidden', which !== 'missions');
  if (panelOnline) panelOnline.classList.toggle('hidden', which !== 'online');
  if (which === 'missions') renderMissionsUI(engine.getMissions());
  if (which === 'online') {
    renderOnlineUI({ net: engine.getOnlineSnapshot() });
    refreshLeaderboardUI();
  }
}

function renderOnlineUI(payload) {
  const net = payload?.net || engine.getOnlineSnapshot();
  if (tabNetDot) tabNetDot.classList.toggle('on', Boolean(net.connected));
  const statusEl = el('net-status');
  const lobbyActions = el('net-lobby-actions');
  const roomView = el('net-room-view');
  if (el('net-url') && !el('net-url').value) el('net-url').value = net.wsUrl;
  if (payload?.event === 'error' && payload.message && statusEl) {
    statusEl.textContent = `⚠ ${payload.message}`;
    statusEl.dataset.state = 'err';
  } else if (statusEl) {
    statusEl.textContent = net.connected
      ? `Connected (${net.pingMs !== null ? `${net.pingMs} ms` : 'live'})`
      : 'Offline — start `npm run server` or enter a live server URL.';
    statusEl.dataset.state = net.connected ? 'ok' : '';
  }
  const hasRoom = Boolean(net.room);
  if (lobbyActions) lobbyActions.classList.toggle('hidden', !net.connected || hasRoom);
  if (roomView) roomView.classList.toggle('hidden', !hasRoom);
  if (hasRoom) {
    const r = net.room;
    el('room-code-label').textContent = r.code;
    el('room-ping').textContent = net.pingMs !== null ? `${net.pingMs} ms` : '-- ms';
    el('room-players').innerHTML = (r.players || [])
      .map(
        (p) => `<div class="rp-row"><span><i style="background:#${(p.color || 0xffffff).toString(16).padStart(6, '0')}"></i>${p.name}${p.id === r.hostId ? ' (HOST)' : ''}${p.id === net.id ? ' (YOU)' : ''}</span><b class="${p.ready ? 'ok' : ''}">${p.ready ? 'READY' : 'WAIT'}</b></div>`
      )
      .join('');
    el('btn-room-start')?.classList.toggle('hidden', r.hostId !== net.id);
  }
}

async function refreshLeaderboardUI() {
  const lbList = el('lb-list');
  const lbl = el('lb-track-label');
  const key = `${selectedTrack}${engine.reverseTrack ? '_rev' : ''}`;
  if (lbl) lbl.textContent = key.toUpperCase();
  if (!lbList) return;
  try {
    const res = await engine.getLeaderboard(key);
    const entries = res.entries || [];
    lbList.innerHTML = entries.length
      ? entries.map((e, i) => `<div class="lb-row"><span>#${i + 1} ${e.name}</span><b>${formatTime(e.timeSec)}</b></div>`).join('')
      : 'No records yet — finish a lap!';
  } catch {
    lbList.textContent = 'Start `npm run server` or connect to a live URL for global laps.';
  }
}

tabSetup.addEventListener('click', () => switchDockTab('setup'));
tabMods.addEventListener('click', () => switchDockTab('mods'));
tabMissions.addEventListener('click', () => switchDockTab('missions'));
if (tabOnline) tabOnline.addEventListener('click', () => switchDockTab('online'));

el('btn-net-connect')?.addEventListener('click', async () => {
  const url = el('net-url')?.value.trim();
  const name = el('net-name')?.value.trim() || 'DRIVER';
  const statusEl = el('net-status');
  if (statusEl) statusEl.textContent = 'Connecting...';
  try {
    await engine.connectOnline(url, name);
    refreshLeaderboardUI();
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = `⚠ ${err.message}`;
      statusEl.dataset.state = 'err';
    }
  }
});
el('btn-room-create')?.addEventListener('click', () => engine.createOnlineRoom(el('net-name')?.value, false));
el('btn-room-endless')?.addEventListener('click', () => engine.createOnlineRoom(el('net-name')?.value, true));
el('btn-room-join')?.addEventListener('click', () => engine.joinOnlineRoom(el('net-room-code')?.value, el('net-name')?.value));
el('btn-room-leave')?.addEventListener('click', () => engine.leaveOnlineRoom());
el('btn-room-ready')?.addEventListener('click', () => engine.toggleOnlineReady());
el('btn-room-start')?.addEventListener('click', () => engine.startOnlineRace());
el('btn-lb-refresh')?.addEventListener('click', () => refreshLeaderboardUI());

modeSelector.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-mode]');
  if (!btn) return;
  selectedMode = btn.dataset.mode;
  modeSelector.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('active', b.dataset.mode === selectedMode));
  engine.setGameMode(selectedMode);
  engine.loadWorld(selectedTrack, selectedCar);
  renderSelectors();
});

panelMods.addEventListener('click', (e) => {
  const tierBtn = e.target.closest('[data-mod-key]');
  if (tierBtn) {
    const res = engine.buyOrEquipUpgrade(tierBtn.dataset.modKey, Number(tierBtn.dataset.modVal));
    if (!res.ok) showShopMsg(`Need $${res.need.toLocaleString()} more points — win races, stunts & missions!`);
    else if (res.bought) showShopMsg(`Purchased & equipped ${tierBtn.dataset.modKey.toUpperCase()} upgrade!`, true);
    renderSelectors();
    return;
  }
  const paintBtn = e.target.closest('[data-paint]');
  if (paintBtn) {
    const res = engine.buyOrEquipVisual('paintId', paintBtn.dataset.paint);
    if (!res.ok) showShopMsg(`Need $${res.need.toLocaleString()} more points to unlock this paint!`);
    else if (res.bought) showShopMsg('Paint unlocked & applied!', true);
    renderSelectors();
    return;
  }
  const wingBtn = e.target.closest('[data-wing]');
  if (wingBtn) {
    const res = engine.buyOrEquipVisual('wingStyle', wingBtn.dataset.wing);
    if (!res.ok) showShopMsg(`Need $${res.need.toLocaleString()} more points to unlock this wing!`);
    else if (res.bought) showShopMsg('Wing unlocked & mounted!', true);
    renderSelectors();
    return;
  }
  const rimBtn = e.target.closest('[data-rim]');
  if (rimBtn) {
    const res = engine.buyOrEquipVisual('rimFinish', rimBtn.dataset.rim);
    if (!res.ok) showShopMsg(`Need $${res.need.toLocaleString()} more points to unlock these rims!`);
    else if (res.bought) showShopMsg('Rims unlocked & fitted!', true);
    renderSelectors();
    return;
  }
  const ugBtn = e.target.closest('[data-underglow]');
  if (ugBtn) {
    const res = engine.buyOrEquipVisual('underglow', ugBtn.dataset.underglow);
    if (!res.ok) showShopMsg(`Need $${res.need.toLocaleString()} more points for Underglow!`);
    else if (res.bought) showShopMsg('Underglow neon installed!', true);
    renderSelectors();
    return;
  }
  const calBtn = e.target.closest('[data-caliper]');
  if (calBtn) {
    const res = engine.buyOrEquipVisual('caliperId', calBtn.dataset.caliper);
    if (!res.ok) showShopMsg(`Need $${res.need.toLocaleString()} more points for Calipers!`);
    else if (res.bought) showShopMsg('Caliper color painted!', true);
    renderSelectors();
    return;
  }
  const finBtn = e.target.closest('[data-finish]');
  if (finBtn) { engine.setLiveryOption('paintFinish', finBtn.dataset.finish); renderSelectors(); return; }
  const stBtn = e.target.closest('[data-stripes]');
  if (stBtn) { engine.setLiveryOption('stripeStyle', stBtn.dataset.stripes); renderSelectors(); return; }
  const ssBtn = e.target.closest('[data-sunstrip]');
  if (ssBtn) { engine.setLiveryOption('sunstripId', ssBtn.dataset.sunstrip); renderSelectors(); }
});

const modNumber = el('mod-number');
if (modNumber) {
  modNumber.addEventListener('change', () => {
    engine.setLiveryOption('customNum', modNumber.value.replace(/[^0-9A-Za-z]/g, '').slice(0, 2).toUpperCase());
    renderSelectors();
  });
}

if (btnReverse) btnReverse.addEventListener('click', () => {
  const next = !engine.reverseTrack;
  engine.setTrackOptions({ reverse: next });
  btnReverse.textContent = next ? 'DIR: REVERSE' : 'DIR: NORMAL';
  btnReverse.classList.toggle('active', next);
});
if (btnWeather) btnWeather.addEventListener('click', () => {
  const next = engine.weather === 'dry' ? 'rain' : 'dry';
  engine.setTrackOptions({ weather: next });
  btnWeather.textContent = `WX: ${next.toUpperCase()}`;
  btnWeather.classList.toggle('active', next === 'rain');
});
if (btnDamageMode) btnDamageMode.addEventListener('click', () => {
  const next = !engine.hardcoreDamage;
  engine.setTrackOptions({ hardcore: next });
  btnDamageMode.textContent = next ? 'DMG: HARDCORE' : 'DMG: ARCADE';
  btnDamageMode.classList.toggle('active', next);
});
if (btnRacingLine) btnRacingLine.addEventListener('click', () => {
  const next = !engine.showRacingLine;
  engine.setTrackOptions({ racingLine: next });
  btnRacingLine.textContent = next ? 'LINE: ON' : 'LINE: OFF';
  btnRacingLine.classList.toggle('active', next);
});
if (btnGears) btnGears.addEventListener('click', () => {
  const next = !engine.manualGears;
  engine.setTrackOptions({ manualGears: next });
  btnGears.textContent = next ? 'GEAR: MANUAL' : 'GEAR: AUTO';
  btnGears.classList.toggle('active', next);
});
if (btnStuntAi) btnStuntAi.addEventListener('click', () => {
  const next = !engine.roamingStuntAI;
  engine.setTrackOptions({ roamingAI: next });
  btnStuntAi.textContent = next ? 'STUNT AI: ON' : 'STUNT AI: OFF';
  btnStuntAi.classList.toggle('active', next);
});
if (todSelector) todSelector.addEventListener('click', (e) => {
  const b = e.target.closest('[data-tod]');
  if (!b) return;
  todSelector.querySelectorAll('[data-tod]').forEach((x) => x.classList.toggle('active', x === b));
  engine.setTrackOptions({ timeOfDay: b.dataset.tod });
});
if (btnNextCup) btnNextCup.addEventListener('click', () => engine.nextCupRound());

el('ph-fov')?.addEventListener('input', (e) => engine.setPhotoParam('fov', e.target.value));
el('ph-exp')?.addEventListener('input', (e) => engine.setPhotoParam('exposure', e.target.value));
el('ph-tilt')?.addEventListener('input', (e) => engine.setPhotoParam('tilt', e.target.value));
el('btn-ph-reset')?.addEventListener('click', () => {
  engine.resetPhotoView();
  if (el('ph-fov')) el('ph-fov').value = 56;
  if (el('ph-exp')) el('ph-exp').value = 1.06;
  if (el('ph-tilt')) el('ph-tilt').value = 0;
});
el('btn-ph-snap')?.addEventListener('click', () => engine.capturePhoto());
el('btn-ph-exit')?.addEventListener('click', () => {
  engine.photoMode = false;
  photoToolbar?.classList.add('hidden');
});

btnBuyCar.addEventListener('click', () => {
  const res = engine.purchaseCar(selectedCar);
  if (!res.ok && res.need) {
    showShopMsg(`Need $${res.need.toLocaleString()} more points to buy this car!`);
  } else if (res.bought) {
    showShopMsg('New car purchased & parked in your garage!', true);
  }
  renderSelectors();
});

trackSelector.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-track]');
  if (!btn) return;
  selectedTrack = btn.dataset.track;
  engine.loadWorld(selectedTrack, selectedCar);
  renderSelectors();
});

carSelector.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-car]');
  if (!btn) return;
  selectedCar = btn.dataset.car;
  const res = engine.buyOrEquipCar(selectedCar);
  if (res.previewOnly) {
    showShopMsg(`Previewing locked car — $${res.price.toLocaleString()} to unlock!`);
  }
  renderSelectors();
});

function syncGfxUI() {
  gfxSelector.querySelectorAll('[data-gfx]').forEach((b) => {
    b.classList.toggle('active', b.dataset.gfx === selectedGfx);
  });
  btnToggleGfx.textContent = `FX: ${selectedGfx.toUpperCase()}`;
}

diffSelector.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-diff]');
  if (!btn) return;
  selectedDiff = btn.dataset.diff;
  engine.setDifficulty(selectedDiff);
  engine.loadWorld(selectedTrack, selectedCar);
  renderSelectors();
});

gfxSelector.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-gfx]');
  if (!btn) return;
  selectedGfx = btn.dataset.gfx;
  engine.setQuality(selectedGfx);
  syncGfxUI();
});

btnToggleGfx.addEventListener('click', () => {
  selectedGfx = selectedGfx === 'ultra' ? 'balanced' : 'ultra';
  engine.setQuality(selectedGfx);
  syncGfxUI();
});

el('btn-race').addEventListener('click', () => engine.startRace());
el('btn-resume').addEventListener('click', () => engine.togglePause());
el('btn-restart-pause').addEventListener('click', () => engine.startRace());
el('btn-menu-pause').addEventListener('click', () => engine.returnToMenu());
el('btn-race-again').addEventListener('click', () => engine.startRace());
el('btn-finish-menu').addEventListener('click', () => engine.returnToMenu());
el('btn-next-track').addEventListener('click', () => {
  const nextIdx = (trackList.findIndex((t) => t.id === selectedTrack) + 1) % trackList.length;
  selectedTrack = trackList[nextIdx].id;
  engine.loadWorld(selectedTrack, selectedCar);
  renderSelectors();
  engine.startRace();
});

btnCam.addEventListener('click', () => engine.cycleCamera());
if (btnRepair) btnRepair.addEventListener('click', () => engine.repairPlayerCar());
btnMute.addEventListener('click', () => {
  const muted = engine.toggleMute();
  btnMute.classList.toggle('muted', muted);
  btnMute.textContent = muted ? 'MUTE' : 'SFX';
});
btnPause.addEventListener('click', () => engine.togglePause());

// Touch device support
if (window.matchMedia('(pointer: coarse)').matches) {
  el('touch-controls').classList.remove('hidden');
}
document.querySelectorAll('[data-touch]').forEach((btn) => {
  const key = btn.dataset.touch;
  const press = (ev) => {
    ev.preventDefault();
    engine.setTouchInput(key, true);
    btn.classList.add('pressed');
  };
  const release = (ev) => {
    ev.preventDefault();
    engine.setTouchInput(key, false);
    btn.classList.remove('pressed');
  };
  btn.addEventListener('pointerdown', press);
  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointerleave', release);
  btn.addEventListener('pointercancel', release);
});

selectedCar = engine.selectedCarId;
renderSelectors();
renderMissionsUI(engine.getMissions());
syncGfxUI();
setModeUI('menu');
