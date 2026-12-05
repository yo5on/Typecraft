import { MOVES } from '../../core/fight/moves';
import type { FightEvent } from '../../core/fight/sim';

/**
 * Fight sound effects, synthesised with WebAudio (no audio files): whooshes on every strike, layered thump +
 * crack on hits, a bass boom on heavy hits and a big finisher on a knockout. Presentation only: it reads sim
 * events and never touches the sim.
 */
export class FightSfx {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private drive: WaveShaperNode | null = null;

  /** Browsers start audio suspended until a user gesture: call from a key or pointer handler. */
  unlock() {
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ?? (window as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      const ctx = new Ctor();
      const out = ctx.createGain();
      // A gentle limiter keeps stacked hits from clipping.
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.ratio.value = 8;
      out.connect(comp).connect(ctx.destination);
      const len = ctx.sampleRate;
      const noise = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      const drive = ctx.createWaveShaper();
      const curve = new Float32Array(256);
      for (let i = 0; i < 256; i++) {
        const x = (i / 255) * 2 - 1;
        curve[i] = Math.tanh(x * 3);
      }
      drive.curve = curve;
      drive.connect(out);
      Object.assign(this, { ctx, out, noise, drive });
    }
    if (this.ctx!.state === 'suspended') void this.ctx!.resume();
  }

  get running() {
    return this.ctx?.state === 'running';
  }

  /** Plays the sounds for one sim step's events. `volume` 0–1 (settings.sfx). */
  play(events: readonly FightEvent[], volume: number) {
    const ctx = this.ctx;
    if (!ctx || !this.out || ctx.state !== 'running' || volume <= 0 || !events.length) return;
    this.out.gain.value = volume;
    const t = ctx.currentTime + 0.005;
    for (const e of events) {
      if (e.kind === 'release')
        this.whoosh(t, MOVES[e.move].heavy && !e.light, e.fighter === 0 ? 1 : 0.85, e.light ? 0.45 : 1);
      else if (e.kind === 'hit') this.hit(t, e.heavy, e.combo, e.counter, e.light);
      else if (e.kind === 'block') this.block(t);
      else if (e.kind === 'evade') this.whoosh(t, false, 1.5, 1);
      else if (e.kind === 'ko') this.ko(t);
    }
  }

  private noiseSrc(t: number, dur: number) {
    const src = this.ctx!.createBufferSource();
    src.buffer = this.noise;
    // A random slice of the buffer, so repeated hits don't sound identical.
    src.start(t, Math.random() * 0.5, dur + 0.05);
    return src;
  }

  private env(t: number, peak: number, attack: number, dur: number) {
    const g = this.ctx!.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    return g;
  }

  /** Air cut by a limb: band-passed noise sweeping upward. */
  private whoosh(t: number, heavy: boolean, pitch: number, level: number) {
    const ctx = this.ctx!;
    const dur = heavy ? 0.22 : 0.13;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.2;
    f.frequency.setValueAtTime((heavy ? 500 : 900) * pitch, t);
    f.frequency.exponentialRampToValueAtTime((heavy ? 2200 : 3800) * pitch, t + dur);
    this.noiseSrc(t, dur)
      .connect(f)
      .connect(this.env(t, (heavy ? 0.35 : 0.22) * level, dur * 0.6, dur))
      .connect(this.out!);
  }

  /** A punch landing: a low body thump, a sharp crack on top, and on heavy hits a driven bass boom. */
  private hit(t: number, heavy: boolean, combo: number, counter: boolean, light: boolean) {
    const ctx = this.ctx!;
    // Letter hits are quick snaps: same layers, quieter and shorter, so the word's finisher stands out.
    const v = light ? 0.5 : 1;
    // Each combo hit pitches up a little, so long strings climb.
    const up = 1 + Math.min(combo, 8) * 0.045;

    const thump = ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(190 * up, t);
    thump.frequency.exponentialRampToValueAtTime(55, t + 0.12);
    thump.connect(this.env(t, 0.9 * v, 0.003, light ? 0.09 : 0.16)).connect(this.drive!);
    thump.start(t);
    thump.stop(t + 0.2);

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1800 * up;
    this.noiseSrc(t, 0.06)
      .connect(hp)
      .connect(this.env(t, 0.55 * v, 0.001, 0.06))
      .connect(this.out!);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1400;
    this.noiseSrc(t, 0.1)
      .connect(lp)
      .connect(this.env(t, 0.6 * v, 0.002, 0.1))
      .connect(this.drive!);

    if (heavy || counter) this.boom(t, counter ? 0.9 : 0.7, 0.35);
    if (counter) this.ring(t + 0.01, 1320, 0.25);
  }

  private boom(t: number, peak: number, dur: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(110, t);
    o.frequency.exponentialRampToValueAtTime(32, t + dur);
    o.connect(this.env(t, peak, 0.004, dur)).connect(this.drive!);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private ring(t: number, freq: number, dur: number) {
    const o = this.ctx!.createOscillator();
    o.type = 'sine';
    o.frequency.value = freq;
    o.connect(this.env(t, 0.12, 0.002, dur)).connect(this.out!);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  /** Guard hit: a dull, short knock. */
  private block(t: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.setValueAtTime(420, t);
    o.frequency.exponentialRampToValueAtTime(260, t + 0.05);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1600;
    o.connect(lp)
      .connect(this.env(t, 0.25, 0.002, 0.07))
      .connect(this.out!);
    o.start(t);
    o.stop(t + 0.1);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2500;
    this.noiseSrc(t, 0.04)
      .connect(bp)
      .connect(this.env(t, 0.3, 0.001, 0.04))
      .connect(this.out!);
  }

  /** Knockout finisher: a long sub boom, a noise blast and a fading high ring. */
  private ko(t: number) {
    const ctx = this.ctx!;
    this.boom(t, 1, 0.9);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(5000, t);
    lp.frequency.exponentialRampToValueAtTime(200, t + 0.8);
    this.noiseSrc(t, 0.8)
      .connect(lp)
      .connect(this.env(t, 0.6, 0.004, 0.8))
      .connect(this.drive!);
    this.ring(t + 0.02, 1760, 0.9);
    this.ring(t + 0.02, 2640, 0.6);
  }
}
