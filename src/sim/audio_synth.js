// Cozy Procedural WebAudio ASMR Cat & Living-Room Synthesizer v3.0 (3D spatial attenuation)
// Adds: gentle afternoon room-air breeze (Day) / cozy hushed night warmth (Night),
// richer dual-harmonic breath-modulated purr, tactile velvet petting/combing noise,
// happy greeting trill/chirp, soft meow, cushioned rug paw steps & wool yarn bounce!

export class CatAudio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.purrGain = null;
    this.purrBreathGain = null;
    this.rubGain = null;
    this.rubFilter = null;
    this.ambGain = null;
    this.ambFilter = null;
    this.noiseBuf = null;
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    const sr = this.ctx.sampleRate;
    const len = sr * 3;
    this.noiseBuf = this.ctx.createBuffer(1, len, sr);
    const data = this.noiseBuf.getChannelData(0);
    // Soft pink-ish filtered noise seed for cozy non-harsh texture
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + w * 0.029;
      b1 = 0.985 * b1 + w * 0.032;
      b2 = 0.950 * b2 + w * 0.048;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + w * 0.18) * 1.4));
    }

    // 1. Rich realistic feline purr (24.5Hz + 49Hz chest resonance + soft breathy throat airflow)
    this.purrGain = this.ctx.createGain();
    this.purrGain.gain.value = 0.0;
    this.purrGain.connect(this.ctx.destination);

    const o1 = this.ctx.createOscillator();
    o1.type = 'sawtooth'; o1.frequency.value = 24.8;
    const o2 = this.ctx.createOscillator();
    o2.type = 'triangle'; o2.frequency.value = 49.6;
    const o3 = this.ctx.createOscillator();
    o3.type = 'sine'; o3.frequency.value = 74.0;
    const g3 = this.ctx.createGain(); g3.gain.value = 0.25;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 130; lp.Q.value = 1.9;
    o1.connect(lp); o2.connect(lp); o3.connect(g3); g3.connect(lp);
    lp.connect(this.purrGain);
    o1.start(); o2.start(); o3.start();

    const pns = this.ctx.createBufferSource();
    pns.buffer = this.noiseBuf; pns.loop = true;
    const plp = this.ctx.createBiquadFilter();
    plp.type = 'bandpass'; plp.frequency.value = 180; plp.Q.value = 1.2;
    this.purrBreathGain = this.ctx.createGain();
    this.purrBreathGain.gain.value = 0.0;
    pns.connect(plp); plp.connect(this.purrBreathGain); this.purrBreathGain.connect(this.ctx.destination);
    pns.start();

    // 2. Anisotropic fur petting / silky combing brush noise
    const ns = this.ctx.createBufferSource();
    ns.buffer = this.noiseBuf; ns.loop = true;
    this.rubFilter = this.ctx.createBiquadFilter();
    this.rubFilter.type = 'bandpass'; this.rubFilter.frequency.value = 540; this.rubFilter.Q.value = 1.3;
    this.rubGain = this.ctx.createGain();
    this.rubGain.gain.value = 0.0;
    ns.connect(this.rubFilter); this.rubFilter.connect(this.rubGain); this.rubGain.connect(this.ctx.destination);
    ns.start();

    // 3. Cozy subtle living-room air tone (warm hush at night, sunlit room tone in day)
    const amb = this.ctx.createBufferSource();
    amb.buffer = this.noiseBuf; amb.loop = true;
    this.ambFilter = this.ctx.createBiquadFilter();
    this.ambFilter.type = 'lowpass'; this.ambFilter.frequency.value = 340;
    this.ambGain = this.ctx.createGain();
    this.ambGain.gain.value = 0.015;
    amb.connect(this.ambFilter); this.ambFilter.connect(this.ambGain); this.ambGain.connect(this.ctx.destination);
    amb.start();
  }

  update(t, purrLevel, rubLevel, rubFreq, camDist, nightMix = 0) {
    if (!this.ctx || !this.enabled) {
      if (this.ctx && this.purrGain) {
        const now = this.ctx.currentTime;
        this.purrGain.gain.setTargetAtTime(0, now, 0.08);
        this.purrBreathGain.gain.setTargetAtTime(0, now, 0.08);
        this.rubGain.gain.setTargetAtTime(0, now, 0.06);
        this.ambGain.gain.setTargetAtTime(0, now, 0.12);
      }
      return;
    }
    const atten = Math.min(1.0, 1.4 / Math.max(0.50, camDist));
    // Authentic inhale-exhale purr pulse
    const breath = 0.50 + 0.50 * Math.sin(t * 2.1);
    const now = this.ctx.currentTime;
    this.purrGain.gain.setTargetAtTime(purrLevel * (0.62 + 0.38 * breath) * 0.15 * atten, now, 0.12);
    this.purrBreathGain.gain.setTargetAtTime(purrLevel * breath * 0.045 * atten, now, 0.14);
    this.rubGain.gain.setTargetAtTime(rubLevel * 0.10 * atten, now, 0.05);
    this.rubFilter.frequency.setTargetAtTime(rubFreq, now, 0.05);
    this.ambFilter.frequency.setTargetAtTime(380 - nightMix * 160, now, 0.4);
    this.ambGain.gain.setTargetAtTime(0.018 - nightMix * 0.005, now, 0.4);
  }

  // Adorable soft greeting chirp/trill ("mrrp!")
  trill() {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const lfo = this.ctx.createOscillator();
    const lfoG = this.ctx.createGain();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(360, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.22);
    lfo.frequency.value = 28; lfoG.gain.value = 32;
    lfo.connect(lfoG); lfoG.connect(osc.frequency);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.055, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
    osc.connect(g); g.connect(this.ctx.destination);
    osc.start(now); lfo.start(now);
    osc.stop(now + 0.28); lfo.stop(now + 0.28);
  }

  meow(pitch = 560, dur = 0.36, vol = 0.085) {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const f = this.ctx.createBiquadFilter();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(pitch * 0.86, now);
    osc.frequency.exponentialRampToValueAtTime(pitch * 1.18, now + dur * 0.34);
    osc.frequency.exponentialRampToValueAtTime(pitch * 0.72, now + dur);
    f.type = 'bandpass'; f.frequency.value = 1120; f.Q.value = 1.8;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(f); f.connect(g); g.connect(this.ctx.destination);
    osc.start(now); osc.stop(now + dur + 0.02);
  }

  pawStep(onRug = true) {
    if (!this.ctx || !this.enabled || !this.noiseBuf) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = onRug ? 240 : 620;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(onRug ? 0.030 : 0.042, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.058);
    src.connect(f); f.connect(g); g.connect(this.ctx.destination);
    src.start(now); src.stop(now + 0.062);
  }

  yarnBounce(speed = 1.0) {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(145, now); o.frequency.exponentialRampToValueAtTime(68, now + 0.09);
    g.gain.setValueAtTime(Math.min(0.065, speed * 0.035), now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);
    o.connect(g); g.connect(this.ctx.destination);
    o.start(now); o.stop(now + 0.10);
  }
}
