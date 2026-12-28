// Procedural WebAudio ASMR Cat Synthesizer (3D distance-attenuated)
// Breath-modulated purr (24.5Hz + 49Hz), anisotropic fur brush/comb noise, cute meow chirp, soft rug paw step & yarn bounce!

export class CatAudio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.purrGain = null;
    this.rubGain = null;
    this.rubFilter = null;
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
    const len = sr * 2;
    this.noiseBuf = this.ctx.createBuffer(1, len, sr);
    const data = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    // Purr oscillator bank (24.5 Hz fundamental + 49 Hz warmth + bandpassed breath noise)
    this.purrGain = this.ctx.createGain();
    this.purrGain.gain.value = 0.0;
    this.purrGain.connect(this.ctx.destination);

    const o1 = this.ctx.createOscillator();
    o1.type = 'sawtooth'; o1.frequency.value = 24.5;
    const o2 = this.ctx.createOscillator();
    o2.type = 'triangle'; o2.frequency.value = 49.0;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 115; lp.Q.value = 2.2;
    o1.connect(lp); o2.connect(lp); lp.connect(this.purrGain);
    o1.start(); o2.start();

    // Rubbing / combing anisotropic filtered noise
    const ns = this.ctx.createBufferSource();
    ns.buffer = this.noiseBuf; ns.loop = true;
    this.rubFilter = this.ctx.createBiquadFilter();
    this.rubFilter.type = 'bandpass'; this.rubFilter.frequency.value = 520; this.rubFilter.Q.value = 1.6;
    this.rubGain = this.ctx.createGain();
    this.rubGain.gain.value = 0.0;
    ns.connect(this.rubFilter); this.rubFilter.connect(this.rubGain); this.rubGain.connect(this.ctx.destination);
    ns.start();
  }

  update(t, purrLevel, rubLevel, rubFreq, camDist) {
    if (!this.ctx || !this.enabled) return;
    const atten = Math.min(1.0, 1.35 / Math.max(0.55, camDist));
    const breath = 0.55 + 0.45 * Math.sin(t * 2.15);
    const now = this.ctx.currentTime;
    this.purrGain.gain.setTargetAtTime(purrLevel * breath * 0.14 * atten, now, 0.12);
    this.rubGain.gain.setTargetAtTime(rubLevel * 0.095 * atten, now, 0.05);
    this.rubFilter.frequency.setTargetAtTime(rubFreq, now, 0.05);
  }

  meow(pitch = 560, dur = 0.34, vol = 0.09) {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const f = this.ctx.createBiquadFilter();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(pitch * 0.88, now);
    osc.frequency.exponentialRampToValueAtTime(pitch * 1.18, now + dur * 0.32);
    osc.frequency.exponentialRampToValueAtTime(pitch * 0.72, now + dur);
    f.type = 'bandpass'; f.frequency.value = 1150; f.Q.value = 2.0;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.045);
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
    f.type = 'lowpass'; f.frequency.value = onRug ? 260 : 640;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(onRug ? 0.032 : 0.045, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
    src.connect(f); f.connect(g); g.connect(this.ctx.destination);
    src.start(now); src.stop(now + 0.06);
  }

  yarnBounce(speed = 1.0) {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(160, now); o.frequency.exponentialRampToValueAtTime(75, now + 0.08);
    g.gain.setValueAtTime(Math.min(0.08, speed * 0.04), now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
    o.connect(g); g.connect(this.ctx.destination);
    o.start(now); o.stop(now + 0.09);
  }
}
