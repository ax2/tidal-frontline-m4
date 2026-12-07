/**
 * 音频：全部程序合成（Web Audio）。
 * 包含环境音（海浪/海风）、三套程序化音乐（菜单/战斗/Boss）与全部音效。
 */
import type { TowerId } from '../config/towers';

export type MusicMode = 'none' | 'menu' | 'battle' | 'boss';

export interface AudioSettings { master: number; music: number; sfx: number; }

const NOTE = (n: number) => 440 * Math.pow(2, (n - 69) / 12);

interface Theme {
  bpm: number;
  /** 每小节 16 步；4 小节循环 */
  chords: number[][];
  bass: (bar: number, step: number) => number | null;
  arp: (bar: number, step: number) => number | null;
  kick: number[];
  snare: number[];
  hat: number[];
  padGain: number;
  bassGain: number;
  arpGain: number;
  wave: OscillatorType;
  bassWave: OscillatorType;
}

const A_MINOR_PROG = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]; // Am F C G
const BATTLE_PROG = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [52, 55, 59]];  // Am F C Em
const BOSS_PROG = [[57, 60, 64], [58, 62, 65], [57, 60, 64], [52, 56, 59]];    // Am Bb Am E

const THEMES: Record<'menu' | 'battle' | 'boss', Theme> = {
  menu: {
    bpm: 84, chords: A_MINOR_PROG,
    bass: (bar, step) => (step % 8 === 0 ? A_MINOR_PROG[bar][0] - 12 : null),
    arp: (bar, step) => (step % 2 === 0 ? A_MINOR_PROG[bar][(step / 2) % 3] + 12 : null),
    kick: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    snare: [], hat: [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0],
    padGain: 0.05, bassGain: 0.07, arpGain: 0.045, wave: 'triangle', bassWave: 'sine'
  },
  battle: {
    bpm: 124, chords: BATTLE_PROG,
    bass: (bar, step) => (step % 2 === 0 ? BATTLE_PROG[bar][0] - 12 + (step % 8 === 6 ? 7 : 0) : null),
    arp: (bar, step) => (step % 2 === 0 ? BATTLE_PROG[bar][(step / 2) % 3] + (step % 8 >= 4 ? 12 : 0) : null),
    kick: [1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0],
    snare: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0],
    hat: [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 1],
    padGain: 0.03, bassGain: 0.085, arpGain: 0.04, wave: 'sawtooth', bassWave: 'sawtooth'
  },
  boss: {
    bpm: 146, chords: BOSS_PROG,
    bass: (bar, step) => BOSS_PROG[bar][0] - 12 + (step % 4 === 3 ? 12 : 0),
    arp: (bar, step) => BOSS_PROG[bar][step % 3] + 12 + (step % 8 >= 4 ? 12 : 0),
    kick: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0],
    snare: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1],
    hat: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    padGain: 0.035, bassGain: 0.1, arpGain: 0.04, wave: 'square', bassWave: 'sawtooth'
  }
};

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicGain!: GainNode;
  private sfxGain!: GainNode;
  private ambGain!: GainNode;
  private noiseBuf!: AudioBuffer;
  private settings: AudioSettings = { master: 0.8, music: 0.6, sfx: 0.8 };
  private mode: MusicMode = 'none';
  private timer: number | null = null;
  private step = 0;
  private nextTime = 0;
  private lastPlay = new Map<string, number>();
  private voices = 0;
  private muted = false;
  private suspended = false;
  /** 战斗强度：0 = 准备阶段（鼓点收起），1 = 战斗中 */
  intensity = 0;

  get ready() { return !!this.ctx; }
  get contextState() { return this.ctx?.state ?? 'none'; }

  /** 首次用户交互后调用。 */
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended' && !this.suspended) void this.ctx.resume(); return; }
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
    } catch { return; }
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.settings.master;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 6; comp.attack.value = 0.004; comp.release.value = 0.2;
    this.master.connect(comp).connect(ctx.destination);
    this.musicGain = ctx.createGain(); this.musicGain.gain.value = this.settings.music * 0.9;
    this.sfxGain = ctx.createGain(); this.sfxGain.gain.value = this.settings.sfx;
    this.ambGain = ctx.createGain(); this.ambGain.gain.value = this.settings.sfx * 0.5;
    this.musicGain.connect(this.master);
    this.sfxGain.connect(this.master);
    this.ambGain.connect(this.master);
    // 噪声缓冲
    const len = ctx.sampleRate * 2;
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.startAmbient();
    this.timer = window.setInterval(() => this.tick(), 90);
    if (ctx.state === 'suspended') void ctx.resume();
  }

  setSettings(s: Partial<AudioSettings>) {
    Object.assign(this.settings, s);
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.muted ? 0 : this.settings.master, t, 0.05);
    this.musicGain.gain.setTargetAtTime(this.settings.music * 0.9, t, 0.05);
    this.sfxGain.gain.setTargetAtTime(this.settings.sfx, t, 0.05);
    this.ambGain.gain.setTargetAtTime(this.settings.sfx * 0.5, t, 0.05);
  }

  setMuted(m: boolean) { this.muted = m; this.setSettings({}); }

  /** 暂停 / 切后台：挂起整个音频。 */
  suspend() {
    this.suspended = true;
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend();
  }

  resume() {
    this.suspended = false;
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  /* ------------------------------ 环境音 ------------------------------ */

  private startAmbient() {
    const ctx = this.ctx!;
    // 海浪：低通噪声 + 缓慢起伏
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf; src.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 520;
    const g = ctx.createGain(); g.gain.value = 0.16;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.13;
    const lfoGain = ctx.createGain(); lfoGain.gain.value = 0.1;
    lfo.connect(lfoGain).connect(g.gain);
    const lfo2 = ctx.createOscillator(); lfo2.frequency.value = 0.21;
    const lfo2Gain = ctx.createGain(); lfo2Gain.gain.value = 180;
    lfo2.connect(lfo2Gain).connect(lp.frequency);
    src.connect(lp).connect(g).connect(this.ambGain);
    src.start(); lfo.start(); lfo2.start();
    // 海风：带通噪声
    const src2 = ctx.createBufferSource();
    src2.buffer = this.noiseBuf; src2.loop = true; src2.playbackRate.value = 0.6;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1400; bp.Q.value = 0.7;
    const g2 = ctx.createGain(); g2.gain.value = 0.035;
    const lfo3 = ctx.createOscillator(); lfo3.frequency.value = 0.07;
    const lfo3g = ctx.createGain(); lfo3g.gain.value = 500;
    lfo3.connect(lfo3g).connect(bp.frequency);
    src2.connect(bp).connect(g2).connect(this.ambGain);
    src2.start(); lfo3.start();
  }

  /* ------------------------------ 音乐 ------------------------------ */

  setMusic(mode: MusicMode) {
    if (this.mode === mode) return;
    this.mode = mode;
    this.step = 0;
    if (this.ctx) this.nextTime = this.ctx.currentTime + 0.1;
  }

  private tick() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    if (this.mode === 'none') { this.nextTime = ctx.currentTime + 0.1; return; }
    const theme = THEMES[this.mode];
    const stepDur = 60 / theme.bpm / 4;
    if (this.nextTime < ctx.currentTime) this.nextTime = ctx.currentTime + 0.05;
    while (this.nextTime < ctx.currentTime + 0.3) {
      this.scheduleStep(theme, this.step, this.nextTime, stepDur);
      this.nextTime += stepDur;
      this.step++;
    }
  }

  private scheduleStep(th: Theme, step: number, t: number, sd: number) {
    const bar = Math.floor(step / 16) % 4;
    const s = step % 16;
    const drums = this.mode !== 'menu' ? (this.intensity > 0.5 || this.mode === 'boss' ? 1 : 0.35) : 0.6;
    // 铺底和弦
    if (s === 0) {
      for (const n of th.chords[bar]) this.tone({ type: th.wave, f: NOTE(n), dur: sd * 16, gain: th.padGain, attack: 0.25, release: 0.6, when: t, dest: this.musicGain, lp: 900 });
    }
    const b = th.bass(bar, s);
    if (b != null) this.tone({ type: th.bassWave, f: NOTE(b), dur: sd * 1.7, gain: th.bassGain, attack: 0.005, release: 0.08, when: t, dest: this.musicGain, lp: this.mode === 'boss' ? 700 : 420 });
    const a = th.arp(bar, s);
    if (a != null && (this.mode !== 'battle' || this.intensity > 0.3)) {
      this.tone({ type: 'triangle', f: NOTE(a), dur: sd * 1.4, gain: th.arpGain, attack: 0.005, release: 0.1, when: t, dest: this.musicGain });
    }
    if (th.kick[s] && drums > 0) this.kick(t, 0.5 * drums);
    if (th.snare[s] && drums > 0) this.noise({ dur: 0.14, gain: 0.16 * drums, hp: 1200, when: t, dest: this.musicGain });
    if (th.hat[s] && drums > 0) this.noise({ dur: 0.04, gain: 0.05 * drums, hp: 6000, when: t, dest: this.musicGain });
  }

  /* ------------------------------ 合成基础 ------------------------------ */

  private tone(o: { type: OscillatorType; f: number; f1?: number; dur: number; gain: number; attack?: number; release?: number; when?: number; dest?: AudioNode; lp?: number }) {
    const ctx = this.ctx!;
    const t = o.when ?? ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = o.type;
    osc.frequency.setValueAtTime(o.f, t);
    if (o.f1) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), t + o.dur);
    const g = ctx.createGain();
    const a = o.attack ?? 0.005;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(o.gain, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(a + 0.01, o.dur));
    let node: AudioNode = osc;
    if (o.lp) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = o.lp;
      node = osc.connect(f);
    }
    node.connect(g).connect(o.dest ?? this.sfxGain);
    osc.start(t);
    osc.stop(t + o.dur + 0.05);
  }

  private noise(o: { dur: number; gain: number; hp?: number; lp?: number; when?: number; dest?: AudioNode; f1?: number }) {
    const ctx = this.ctx!;
    const t = o.when ?? ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.8 + Math.random() * 0.5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(o.gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    let node: AudioNode = src;
    if (o.hp) { const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = o.hp; node = node.connect(f); }
    if (o.lp) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(o.lp, t); if (o.f1) f.frequency.exponentialRampToValueAtTime(o.f1, t + o.dur); node = node.connect(f); }
    node.connect(g).connect(o.dest ?? this.sfxGain);
    src.start(t, Math.random());
    src.stop(t + o.dur + 0.05);
  }

  private kick(t: number, gain: number) {
    this.tone({ type: 'sine', f: 150, f1: 42, dur: 0.16, gain, when: t, dest: this.musicGain });
  }

  /** 限流：同名音效最小间隔 + 全局并发上限。 */
  private gate(key: string, minGap: number): boolean {
    if (!this.ctx || this.ctx.state !== 'running') return false;
    const now = this.ctx.currentTime;
    const last = this.lastPlay.get(key) ?? -1;
    if (now - last < minGap) return false;
    if (this.voices > 26 && minGap < 0.2) return false;
    this.lastPlay.set(key, now);
    this.voices++;
    window.setTimeout(() => { this.voices = Math.max(0, this.voices - 1); }, 400);
    return true;
  }

  private pitch() { return 0.94 + Math.random() * 0.12; }

  /* ------------------------------ 音效 ------------------------------ */

  shot(type: TowerId) {
    const p = this.pitch();
    if (type === 'rapid') {
      if (!this.gate('rapid', 0.055)) return;
      this.noise({ dur: 0.05, gain: 0.11, hp: 2500 });
      this.tone({ type: 'square', f: 620 * p, f1: 210, dur: 0.05, gain: 0.05 });
    } else if (type === 'mortar') {
      if (!this.gate('mortar', 0.12)) return;
      this.tone({ type: 'sine', f: 190 * p, f1: 55, dur: 0.24, gain: 0.3 });
      this.noise({ dur: 0.16, gain: 0.16, lp: 1200 });
    } else if (type === 'frost') {
      if (!this.gate('frost', 0.09)) return;
      this.noise({ dur: 0.2, gain: 0.09, hp: 3500 });
      this.tone({ type: 'triangle', f: 1500 * p, f1: 900, dur: 0.14, gain: 0.035 });
    } else if (type === 'tesla') {
      if (!this.gate('tesla', 0.1)) return;
      this.tone({ type: 'sawtooth', f: 240 * p, f1: 1400, dur: 0.12, gain: 0.07 });
      this.noise({ dur: 0.11, gain: 0.1, hp: 4200 });
    } else if (type === 'rail') {
      if (!this.gate('rail', 0.15)) return;
      this.tone({ type: 'sawtooth', f: 1400 * p, f1: 90, dur: 0.28, gain: 0.16 });
      this.noise({ dur: 0.22, gain: 0.2, hp: 900, lp: 6000, f1: 500 });
      this.tone({ type: 'sine', f: 80, f1: 35, dur: 0.3, gain: 0.25 });
    }
  }

  hit() { if (this.gate('hit', 0.06)) this.noise({ dur: 0.04, gain: 0.05, hp: 3000 }); }

  explosion(big = false) {
    if (!this.gate(big ? 'boomBig' : 'boom', big ? 0.2 : 0.09)) return;
    const p = this.pitch();
    if (big) {
      this.tone({ type: 'sine', f: 110 * p, f1: 26, dur: 0.75, gain: 0.5 });
      this.noise({ dur: 0.7, gain: 0.38, lp: 2600, f1: 240 });
      this.noise({ dur: 0.35, gain: 0.2, hp: 1800 });
    } else {
      this.tone({ type: 'sine', f: 140 * p, f1: 42, dur: 0.3, gain: 0.26 });
      this.noise({ dur: 0.26, gain: 0.2, lp: 2200, f1: 320 });
    }
  }

  freeze() { if (this.gate('freeze', 0.12)) { this.noise({ dur: 0.3, gain: 0.12, hp: 5000 }); this.tone({ type: 'sine', f: 2200, f1: 1300, dur: 0.25, gain: 0.05 }); } }
  shatter() { if (this.gate('shatter', 0.1)) { this.noise({ dur: 0.22, gain: 0.2, hp: 3200 }); this.tone({ type: 'triangle', f: 2600, f1: 700, dur: 0.16, gain: 0.09 }); } }
  shieldBreak() { if (this.gate('shield', 0.12)) { this.tone({ type: 'square', f: 1700, f1: 300, dur: 0.25, gain: 0.1 }); this.noise({ dur: 0.2, gain: 0.14, hp: 2600 }); } }
  kill(big = false) { if (this.gate(big ? 'killBig' : 'kill', big ? 0.3 : 0.07)) { this.tone({ type: 'square', f: (big ? 220 : 420) * this.pitch(), f1: big ? 60 : 130, dur: big ? 0.6 : 0.12, gain: big ? 0.22 : 0.07 }); if (big) this.noise({ dur: 0.7, gain: 0.3, lp: 1800, f1: 200 }); } }

  build() { if (this.gate('build', 0.1)) { this.tone({ type: 'triangle', f: 330, f1: 660, dur: 0.16, gain: 0.14 }); this.noise({ dur: 0.14, gain: 0.1, hp: 1800 }); window.setTimeout(() => this.ctx && this.tone({ type: 'triangle', f: 660, f1: 990, dur: 0.14, gain: 0.1 }), 90); } }
  upgrade() {
    if (!this.gate('upgrade', 0.15)) return;
    [523, 659, 784, 1047].forEach((f, i) => window.setTimeout(() => this.ctx && this.tone({ type: 'triangle', f, dur: 0.18, gain: 0.11 }), i * 70));
    this.noise({ dur: 0.4, gain: 0.07, hp: 4000 });
  }
  sell() { if (this.gate('sell', 0.1)) { this.tone({ type: 'triangle', f: 700, f1: 320, dur: 0.2, gain: 0.11 }); this.noise({ dur: 0.15, gain: 0.08, hp: 1500 }); } }
  error() { if (this.gate('error', 0.2)) { this.tone({ type: 'square', f: 180, f1: 140, dur: 0.16, gain: 0.09 }); } }
  click() { if (this.gate('click', 0.04)) this.tone({ type: 'triangle', f: 880 * this.pitch(), dur: 0.05, gain: 0.06 }); }
  coin() { if (this.gate('coin', 0.08)) { this.tone({ type: 'square', f: 1320, dur: 0.05, gain: 0.04 }); window.setTimeout(() => this.ctx && this.tone({ type: 'square', f: 1760, dur: 0.07, gain: 0.04 }), 50); } }

  skill(id: 'airstrike' | 'freeze' | 'repair') {
    if (!this.gate('skill' + id, 0.3)) return;
    if (id === 'airstrike') {
      this.tone({ type: 'sawtooth', f: 900, f1: 180, dur: 1.0, gain: 0.1 });
      this.noise({ dur: 1.0, gain: 0.12, lp: 1400, f1: 400 });
    } else if (id === 'freeze') {
      this.tone({ type: 'sine', f: 1800, f1: 300, dur: 0.5, gain: 0.14 });
      this.noise({ dur: 0.5, gain: 0.16, hp: 4000 });
    } else {
      [392, 523, 659].forEach((f, i) => window.setTimeout(() => this.ctx && this.tone({ type: 'sine', f, dur: 0.25, gain: 0.12 }), i * 80));
    }
  }

  baseHit() { if (this.gate('baseHit', 0.15)) { this.tone({ type: 'sawtooth', f: 160, f1: 50, dur: 0.35, gain: 0.2 }); this.noise({ dur: 0.3, gain: 0.16, lp: 900 }); } }
  waveStart() { if (this.gate('wave', 0.3)) { [392, 523].forEach((f, i) => window.setTimeout(() => this.ctx && this.tone({ type: 'triangle', f, dur: 0.22, gain: 0.12 }), i * 110)); } }
  waveEnd() { if (this.gate('waveEnd', 0.3)) { [523, 659, 784].forEach((f, i) => window.setTimeout(() => this.ctx && this.tone({ type: 'triangle', f, dur: 0.2, gain: 0.1 }), i * 90)); } }
  bossWarn() { if (this.gate('bossWarn', 0.6)) { for (let i = 0; i < 3; i++) window.setTimeout(() => this.ctx && this.tone({ type: 'sawtooth', f: 110, f1: 82, dur: 0.35, gain: 0.2 }), i * 260); this.noise({ dur: 1.0, gain: 0.12, lp: 500 }); } }
  tide() { if (this.gate('tide', 0.5)) this.noise({ dur: 2.2, gain: 0.2, lp: 900, f1: 250 }); }
  victory() { if (this.gate('victory', 1)) [523, 659, 784, 1047, 1319].forEach((f, i) => window.setTimeout(() => this.ctx && this.tone({ type: 'triangle', f, dur: 0.35, gain: 0.14 }), i * 130)); }
  defeat() { if (this.gate('defeat', 1)) [392, 330, 262, 196].forEach((f, i) => window.setTimeout(() => this.ctx && this.tone({ type: 'sawtooth', f, dur: 0.45, gain: 0.13 }), i * 190)); }
  perk() { if (this.gate('perk', 0.3)) [659, 880, 1175].forEach((f, i) => window.setTimeout(() => this.ctx && this.tone({ type: 'sine', f, dur: 0.22, gain: 0.11 }), i * 80)); }

  dispose() {
    if (this.timer != null) window.clearInterval(this.timer);
    this.timer = null;
    if (this.ctx) void this.ctx.close();
    this.ctx = null;
  }
}
