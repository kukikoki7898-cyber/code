// 효과음과 BGM (WebAudio로 합성)
export class Sound {
  ctx: AudioContext | null = null;
  sfx = true;
  bgm = true;
  private bgmTimer: number | null = null;
  private bgmGain: GainNode | null = null;

  private ensure(): AudioContext | null {
    if (!this.ctx) {
      try { this.ctx = new (window.AudioContext || (window as any).webkitAudioContext)(); } catch { return null; }
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  }
  unlock() { this.ensure(); if (this.bgm) this.startBgm(); }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, when = 0, slide?: number) {
    const c = this.ensure();
    if (!c || !this.sfx) return;
    const t = c.currentTime + when;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(c.destination);
    o.start(t); o.stop(t + dur + 0.02);
  }
  screech() {
    const c = this.ensure();
    if (!c || !this.sfx) return;
    const len = 0.45, buf = c.createBuffer(1, c.sampleRate * len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    const src = c.createBufferSource(); src.buffer = buf;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 9;
    f.frequency.setValueAtTime(2600, c.currentTime); f.frequency.exponentialRampToValueAtTime(1300, c.currentTime + len);
    const g = c.createGain(); g.gain.value = 0.35;
    src.connect(f).connect(g).connect(c.destination);
    src.start();
  }
  horn() { this.tone(392, 0.18, 'square', 0.05); this.tone(330, 0.22, 'square', 0.05, 0.02); }
  click() { this.tone(880, 0.05, 'triangle', 0.05); }
  build() { this.tone(523, 0.08, 'triangle', 0.08); this.tone(784, 0.12, 'triangle', 0.07, 0.07); }
  error() { this.tone(220, 0.15, 'sawtooth', 0.04, 0, 160); }
  chime() { [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.35, 'sine', 0.07, i * 0.11)); }
  late() { this.tone(660, 0.1, 'triangle', 0.04); this.tone(520, 0.14, 'triangle', 0.04, 0.09); }
  coin() { this.tone(988, 0.08, 'square', 0.04); this.tone(1319, 0.2, 'square', 0.04, 0.07); }

  startBgm() {
    const c = this.ensure();
    if (!c || this.bgmTimer != null) return;
    this.bgmGain = c.createGain();
    this.bgmGain.gain.value = 0.035;
    this.bgmGain.connect(c.destination);
    const scale = [392, 440, 523, 587, 659, 784];
    const prog = [0, 2, 4, 2, 1, 3, 5, 3];
    let step = 0;
    const tick = () => {
      if (!this.ctx || !this.bgmGain) return;
      const t = this.ctx.currentTime;
      const root = scale[prog[Math.floor(step / 4) % prog.length]];
      const notes = [root, root * 1.25, root * 1.5, root * 2];
      const f = notes[[0, 2, 1, 3][step % 4]];
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = 'triangle'; o.frequency.value = f / 2;
      g.gain.setValueAtTime(0.9, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
      o.connect(g).connect(this.bgmGain); o.start(t); o.stop(t + 0.55);
      step++;
    };
    this.bgmTimer = window.setInterval(tick, 300);
  }
  stopBgm() {
    if (this.bgmTimer != null) window.clearInterval(this.bgmTimer);
    this.bgmTimer = null;
    this.bgmGain?.disconnect();
    this.bgmGain = null;
  }
}
