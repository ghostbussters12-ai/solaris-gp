/**
 * Procedural Web Audio racing sound engine.
 * Synthesizes multi-harmonic engine tone with automatic gear shifts, tire screech,
 * nitro jet rush, curb rumble, impacts, and race event chimes.
 */
export class RaceAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.initialized = false;
    this.engOsc1 = null;
    this.engOsc2 = null;
    this.engFilter = null;
    this.engGain = null;
    this.screechGain = null;
    this.screechFilter = null;
    this.boostGain = null;
    this.lastCurbTime = 0;
    this.lastCrashTime = 0;
    this.lastScrapeTime = 0;
    this.engineProfile = 'v8';
    this.prevThrottle = 0;
    this.lastBovTime = 0;
  }

  setEngineProfile(carId = 'veloce') {
    if (carId === 'civica') this.engineProfile = 'i4turbo';
    else if (carId === 'valkyrie' || carId === 'stratos') this.engineProfile = 'v12';
    else if (carId === 'kitsune') this.engineProfile = 'i6turbo';
    else this.engineProfile = 'v8';
  }

  unlock() {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.ctx = new AudioCtx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.34;
      this.master.connect(this.ctx.destination);

      // Engine harmonic pair
      this.engFilter = this.ctx.createBiquadFilter();
      this.engFilter.type = 'lowpass';
      this.engFilter.frequency.value = 320;
      this.engFilter.Q.value = 2.6;

      this.engGain = this.ctx.createGain();
      this.engGain.gain.value = 0.0;

      this.engOsc1 = this.ctx.createOscillator();
      this.engOsc1.type = 'sawtooth';
      this.engOsc1.frequency.value = 68;

      this.engOsc2 = this.ctx.createOscillator();
      this.engOsc2.type = 'triangle';
      this.engOsc2.frequency.value = 136;

      this.engOsc1.connect(this.engFilter);
      this.engOsc2.connect(this.engFilter);
      this.engFilter.connect(this.engGain);
      this.engGain.connect(this.master);
      this.engOsc1.start();
      this.engOsc2.start();

      // Shared white noise buffer for tires & nitro jet
      const bufSize = this.ctx.sampleRate * 2;
      const noiseBuf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;

      const screechSrc = this.ctx.createBufferSource();
      screechSrc.buffer = noiseBuf;
      screechSrc.loop = true;
      this.screechFilter = this.ctx.createBiquadFilter();
      this.screechFilter.type = 'bandpass';
      this.screechFilter.frequency.value = 1400;
      this.screechFilter.Q.value = 5.5;
      this.screechGain = this.ctx.createGain();
      this.screechGain.gain.value = 0;
      screechSrc.connect(this.screechFilter);
      this.screechFilter.connect(this.screechGain);
      this.screechGain.connect(this.master);
      screechSrc.start();

      const boostSrc = this.ctx.createBufferSource();
      boostSrc.buffer = noiseBuf;
      boostSrc.loop = true;
      const boostFilter = this.ctx.createBiquadFilter();
      boostFilter.type = 'bandpass';
      boostFilter.frequency.value = 460;
      boostFilter.Q.value = 0.85;
      this.boostGain = this.ctx.createGain();
      this.boostGain.gain.value = 0;
      boostSrc.connect(boostFilter);
      boostFilter.connect(this.boostGain);
      this.boostGain.connect(this.master);
      boostSrc.start();

      this.initialized = true;
    } catch {
      // Silently ignore audio block
    }
  }

  setMuted(mute) {
    this.muted = mute;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(mute ? 0 : 0.34, this.ctx.currentTime, 0.04);
    }
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  updateContinuous({ active, speedRatio, rpm, throttle, drifting, boosting, onCurb }) {
    if (!this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;
    if (!active) {
      this.engGain.gain.setTargetAtTime(0, now, 0.12);
      this.screechGain.gain.setTargetAtTime(0, now, 0.08);
      this.boostGain.gain.setTargetAtTime(0, now, 0.08);
      return;
    }

    const p = this.engineProfile;
    const baseF = p === 'i4turbo' ? 74 : p === 'i6turbo' ? 68 : p === 'v12' ? 92 : 52;
    const spanF = p === 'i4turbo' ? 165 : p === 'i6turbo' ? 190 : p === 'v12' ? 285 : 148;
    const harm2 = p === 'v12' ? 1.502 : p === 'i6turbo' ? 2.005 : p === 'i4turbo' ? 2.0 : 1.498;
    const freq = baseF + rpm * spanF + (boosting ? 32 : 0);
    this.engOsc1.frequency.setTargetAtTime(freq, now, 0.032);
    this.engOsc2.frequency.setTargetAtTime(freq * harm2, now, 0.032);
    this.engFilter.frequency.setTargetAtTime((p === 'v12' ? 420 : 240) + rpm * 920 + (throttle > 0 ? 240 : 0), now, 0.045);
    this.engGain.gain.setTargetAtTime(0.15 + Math.max(throttle, 0.2) * 0.14, now, 0.05);

    // Turbo blow-off valve hiss when lifting off high throttle on turbo cars!
    if ((p === 'i4turbo' || p === 'i6turbo') && this.prevThrottle > 0.5 && throttle < 0.1 && rpm > 0.58 && now - this.lastBovTime > 0.7) {
      this.lastBovTime = now;
      this.playTone(2200, 0.08, 'sine', 0.06);
      setTimeout(() => this.playTone(1750, 0.11, 'sine', 0.045), 45);
    }
    this.prevThrottle = throttle;

    const screechTarget = drifting ? Math.min(0.22, 0.09 + speedRatio * 0.12) : 0;
    this.screechGain.gain.setTargetAtTime(screechTarget, now, 0.06);
    this.screechFilter.frequency.setTargetAtTime(1180 + speedRatio * 540, now, 0.05);

    this.boostGain.gain.setTargetAtTime(boosting ? 0.24 : 0, now, 0.06);

    if (onCurb && speedRatio > 0.18 && now - this.lastCurbTime > 0.065) {
      this.lastCurbTime = now;
      this.playTone(92, 0.04, 'triangle', 0.12);
    }
  }

  playTone(freq, duration, type = 'sine', volume = 0.25) {
    if (!this.initialized || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(volume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playCountdown(go = false) {
    if (go) {
      this.playTone(880, 0.36, 'triangle', 0.32);
      setTimeout(() => this.playTone(1320, 0.34, 'triangle', 0.22), 55);
    } else {
      this.playTone(440, 0.18, 'sine', 0.24);
    }
  }

  playCollision(intensity = 0.6) {
    if (!this.initialized || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
    g.gain.setValueAtTime(Math.min(0.32, 0.1 + intensity * 0.24), now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  playBoostPop() {
    if (!this.initialized || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(180, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.18);
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  playLapChime(isFinal = false) {
    if (isFinal) {
      this.playTone(660, 0.14, 'triangle', 0.24);
      setTimeout(() => this.playTone(880, 0.14, 'triangle', 0.24), 110);
      setTimeout(() => this.playTone(1174, 0.28, 'triangle', 0.28), 220);
    } else {
      this.playTone(587, 0.14, 'triangle', 0.2);
      setTimeout(() => this.playTone(880, 0.22, 'triangle', 0.22), 95);
    }
  }

  playFinishFanfare() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, idx) => {
      setTimeout(() => this.playTone(f, 0.34, 'triangle', 0.24), idx * 105);
    });
  }

  playHorn() {
    this.playTone(415, 0.22, 'sawtooth', 0.14);
    this.playTone(523, 0.22, 'sawtooth', 0.12);
  }

  playStarPickup() {
    this.playTone(880, 0.1, 'sine', 0.2);
    setTimeout(() => this.playTone(1320, 0.16, 'triangle', 0.22), 65);
  }

  playRingPass() {
    this.playTone(587, 0.12, 'triangle', 0.22);
    setTimeout(() => this.playTone(880, 0.14, 'triangle', 0.24), 70);
    setTimeout(() => this.playTone(1174, 0.22, 'triangle', 0.22), 140);
  }

  playCrateSmash() {
    this.playTone(115, 0.12, 'sawtooth', 0.2);
    this.playTone(72, 0.16, 'triangle', 0.22);
  }

  /**
   * Layered realistic metallic crunch + chassis thud + glass/debris crackle on impacts.
   */
  playCrashCrunch(intensity = 0.7) {
    if (!this.initialized || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastCrashTime < 0.22) return;
    this.lastCrashTime = now;
    const amt = Math.min(1, Math.max(0.22, intensity));

    // Heavy sub-bass chassis thud
    const sub = this.ctx.createOscillator();
    const subG = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(118, now);
    sub.frequency.exponentialRampToValueAtTime(30, now + 0.22);
    subG.gain.setValueAtTime(0.3 * amt, now);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    sub.connect(subG);
    subG.connect(this.master);
    sub.start(now);
    sub.stop(now + 0.26);

    // Filtered metallic noise crunch burst
    const bufSize = Math.floor(this.ctx.sampleRate * 0.24);
    const nb = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
    const d = nb.getChannelData(0);
    for (let i = 0; i < bufSize; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufSize * 0.32));
    const src = this.ctx.createBufferSource();
    src.buffer = nb;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 920 + amt * 880;
    bp.Q.value = 1.4;
    const ng = this.ctx.createGain();
    ng.gain.value = 0.32 * amt;
    src.connect(bp);
    bp.connect(ng);
    ng.connect(this.master);
    src.start(now);
  }

  playWallScrape(intensity = 0.4) {
    if (!this.initialized || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastScrapeTime < 0.14) return;
    this.lastScrapeTime = now;
    const amt = Math.min(1, Math.max(0.15, intensity));
    const bufSize = Math.floor(this.ctx.sampleRate * 0.12);
    const nb = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
    const d = nb.getChannelData(0);
    for (let i = 0; i < bufSize; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / bufSize);
    const src = this.ctx.createBufferSource();
    src.buffer = nb;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2100;
    bp.Q.value = 2.4;
    const ng = this.ctx.createGain();
    ng.gain.value = 0.12 * amt;
    src.connect(bp);
    bp.connect(ng);
    ng.connect(this.master);
    src.start(now);
  }

  playRepairChime() {
    if (!this.initialized || !this.ctx || this.muted) return;
    // Crisp pneumatic confirm + ascending emerald harmonic chime
    this.playTone(523.25, 0.11, 'triangle', 0.22);
    setTimeout(() => this.playTone(659.25, 0.12, 'triangle', 0.22), 75);
    setTimeout(() => this.playTone(783.99, 0.14, 'triangle', 0.22), 145);
    setTimeout(() => this.playTone(1046.5, 0.26, 'sine', 0.26), 215);
  }

  playBuyChime() {
    this.playTone(660, 0.1, 'triangle', 0.2);
    setTimeout(() => this.playTone(990, 0.18, 'triangle', 0.24), 70);
  }

  playDenied() {
    this.playTone(190, 0.14, 'sawtooth', 0.16);
    setTimeout(() => this.playTone(140, 0.16, 'sawtooth', 0.15), 90);
  }

  playMissionComplete() {
    [587.33, 739.99, 880, 1174.66].forEach((f, idx) => {
      setTimeout(() => this.playTone(f, 0.28, 'triangle', 0.26), idx * 90);
    });
  }
}
