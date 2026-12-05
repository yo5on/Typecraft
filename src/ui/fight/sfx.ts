import type { Weapon } from '../../core/fight/gauntlet';
import { MOVES } from '../../core/fight/moves';
import { ARENA_HALF } from '../../core/fight/ragdoll';
import type { FighterId, FighterState, FightState } from '../../core/fight/sim';

/** Random factor in [1 - a, 1 + a], so repeated sounds never come out identical. */
const vary = (a: number) => 1 + (Math.random() * 2 - 1) * a;

/** Stereo position for a world x: never hard left/right, it sounds unnatural. */
const panAt = (x: number) => Math.max(-0.7, Math.min(0.7, (x / ARENA_HALF) * 0.7));

/** Whether this fighter is swinging the weapon in their lead hand right now (as the renderer draws it). */
const leadHandStrike = (f: FighterState) =>
  f.action.kind === 'attack' && MOVES[f.action.move].limb === 'handF';

/**
 * Fight sound effects, synthesised with WebAudio (no audio files): whooshes on every strike, layered thump +
 * slap + crack on hits, weapon-specific impacts (blade clang, axe chop, stick knock, spear tink), a bass boom on
 * heavy hits and a big finisher on a knockout. Panned to where things happen, with a short room reverb.
 * Presentation only: it reads sim state and never touches the sim.
 */
export class FightSfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private mix: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private drive: WaveShaperNode | null = null;

  /** Browsers start audio suspended until a user gesture: call from a key or pointer handler. */
  unlock() {
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ?? (window as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      const ctx = new Ctor();
      const master = ctx.createGain();
      // A gentle limiter keeps stacked hits from clipping.
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.ratio.value = 8;
      comp.attack.value = 0.002;
      master.connect(comp).connect(ctx.destination);

      // Short gym-like room: a decaying stereo noise impulse, mixed in low so hits get space without mud.
      const mix = ctx.createGain();
      mix.connect(master);
      const room = ctx.createConvolver();
      const irLen = Math.floor(ctx.sampleRate * 0.7);
      const ir = ctx.createBuffer(2, irLen, ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        const d = ir.getChannelData(c);
        for (let i = 0; i < irLen; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / irLen, 3.5);
      }
      room.buffer = ir;
      const wet = ctx.createGain();
      wet.gain.value = 0.22;
      mix.connect(room).connect(wet).connect(master);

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
      drive.connect(mix);
      Object.assign(this, { ctx, master, mix, noise, drive });
    }
    if (this.ctx!.state === 'suspended') void this.ctx!.resume();
  }

  get running() {
    return this.ctx?.state === 'running';
  }

  /** Plays the sounds for one sim step's events. `volume` 0–1 (settings.sfx). */
  play(sim: FightState, volume: number, weapons: Partial<Record<FighterId, Weapon | null>> = {}) {
    const ctx = this.ctx;
    const events = sim.events;
    if (!ctx || !this.master || ctx.state !== 'running' || volume <= 0 || !events.length) return;
    this.master.gain.value = volume;
    const t = ctx.currentTime + 0.005;
    for (const e of events) {
      if (e.kind === 'release') {
        const f = sim.fighters[e.fighter];
        const armed = !e.light && weapons[e.fighter] && MOVES[e.move].limb === 'handF';
        const heavy = (MOVES[e.move].heavy && !e.light) || !!armed;
        const pitch = (e.fighter === 0 ? 1 : 0.85) * (armed ? 0.7 : 1);
        this.whoosh(t, heavy, pitch, e.light ? 0.45 : armed ? 1.25 : 1, panAt(f.x));
      } else if (e.kind === 'hit') {
        const weapon = MOVES[e.move].limb === 'handF' ? weapons[e.attacker] : null;
        this.hit(t, e.heavy, e.combo, e.counter, e.light, e.zone === 'head', panAt(e.at.x));
        if (weapon) this.weaponHit(t, weapon, panAt(e.at.x), 1);
      } else if (e.kind === 'block') {
        const att = (1 - e.fighter) as FighterId;
        const weapon = leadHandStrike(sim.fighters[att]) ? weapons[att] : null;
        this.block(t, panAt(e.at.x));
        if (weapon) this.weaponHit(t, weapon, panAt(e.at.x), 0.6);
      } else if (e.kind === 'evade') this.whoosh(t, false, 1.5, 1, panAt(sim.fighters[e.fighter].x));
      else if (e.kind === 'ko') this.ko(t, panAt(sim.fighters[e.fighter].x));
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

  /** Routes a voice to `dest` (the clean mix or the drive) at a stereo position. */
  private send(node: AudioNode, pan: number, dest: AudioNode = this.mix!) {
    const p = this.ctx!.createStereoPanner();
    p.pan.value = pan;
    node.connect(p).connect(dest);
  }

  private osc(type: OscillatorType, t: number, dur: number) {
    const o = this.ctx!.createOscillator();
    o.type = type;
    o.start(t);
    o.stop(t + dur + 0.05);
    return o;
  }

  private filter(type: BiquadFilterType, freq: number, q = 1) {
    const f = this.ctx!.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }

  /** Air cut by a limb: band-passed noise sweeping upward. */
  private whoosh(t: number, heavy: boolean, pitch: number, level: number, pan: number) {
    const dur = (heavy ? 0.22 : 0.13) * vary(0.1);
    pitch *= vary(0.08);
    const f = this.filter('bandpass', (heavy ? 500 : 900) * pitch, 1.2);
    f.frequency.setValueAtTime((heavy ? 500 : 900) * pitch, t);
    f.frequency.exponentialRampToValueAtTime((heavy ? 2200 : 3800) * pitch, t + dur);
    this.send(
      this.noiseSrc(t, dur)
        .connect(f)
        .connect(this.env(t, (heavy ? 0.35 : 0.22) * level, dur * 0.6, dur)),
      pan,
    );
  }

  /** A punch landing: a low body thump, a fleshy mid slap, a sharp crack on top, and on heavy hits a bass boom. */
  private hit(
    t: number,
    heavy: boolean,
    combo: number,
    counter: boolean,
    light: boolean,
    head: boolean,
    pan: number,
  ) {
    // Letter hits are quick snaps: same layers, quieter and shorter, so the word's finisher stands out.
    const v = (light ? 0.5 : 1) * vary(0.1);
    // Each combo hit pitches up a little, so long strings climb; heads ring brighter than bodies.
    const up = (1 + Math.min(combo, 8) * 0.045) * (head ? 1.15 : 0.92) * vary(0.05);

    const thump = this.osc('sine', t, 0.2);
    thump.frequency.setValueAtTime(190 * up, t);
    thump.frequency.exponentialRampToValueAtTime(55, t + 0.12);
    this.send(thump.connect(this.env(t, 0.9 * v, 0.003, light ? 0.09 : 0.16)), pan, this.drive!);

    this.send(
      this.noiseSrc(t, 0.05)
        .connect(this.filter('bandpass', 1100 * up, 0.9))
        .connect(this.env(t, 0.7 * v, 0.001, 0.05)),
      pan,
    );

    this.send(
      this.noiseSrc(t, 0.06)
        .connect(this.filter('highpass', 1800 * up))
        .connect(this.env(t, (head ? 0.65 : 0.45) * v, 0.001, 0.06)),
      pan,
    );

    this.send(
      this.noiseSrc(t, 0.1)
        .connect(this.filter('lowpass', 1400))
        .connect(this.env(t, 0.6 * v, 0.002, 0.1)),
      pan,
      this.drive!,
    );

    if (heavy || counter) this.boom(t, counter ? 0.9 : 0.7, 0.35, pan);
    if (counter) this.ring(t + 0.01, 1320, 0.25, pan);
  }

  /** The held weapon meeting its target, on top of the hit or block. */
  private weaponHit(t: number, weapon: Weapon, pan: number, level: number) {
    if (weapon === 'sword') {
      this.metal(t, 1150 * vary(0.04), 0.45, 0.16 * level, pan);
      this.send(
        this.noiseSrc(t, 0.12)
          .connect(this.filter('highpass', 4500))
          .connect(this.env(t, 0.35 * level, 0.002, 0.12)),
        pan,
      );
    } else if (weapon === 'spear') {
      this.metal(t, 1900 * vary(0.04), 0.2, 0.1 * level, pan);
    } else if (weapon === 'axe') {
      // A heavy, crunchy chop: low wooden body plus a gritty mid burst.
      this.knock(t, 150 * vary(0.05), 0.12, 0.6 * level, pan);
      this.send(
        this.noiseSrc(t, 0.09)
          .connect(this.filter('bandpass', 500, 1.5))
          .connect(this.env(t, 0.8 * level, 0.001, 0.09)),
        pan,
        this.drive!,
      );
      this.metal(t, 700 * vary(0.04), 0.25, 0.06 * level, pan);
    } else {
      // Stick: a hollow wooden clack, two resonances.
      this.knock(t, 520 * vary(0.06), 0.07, 0.35 * level, pan);
      this.knock(t, 1240 * vary(0.06), 0.05, 0.2 * level, pan);
    }
  }

  /** Struck metal: a few inharmonic partials, the higher ones dying first. */
  private metal(t: number, base: number, dur: number, peak: number, pan: number) {
    [1, 2.76, 5.4, 8.93].forEach((r, i) => {
      const d = dur / (1 + i * 0.6);
      const o = this.osc('sine', t, d);
      o.frequency.value = base * r;
      this.send(o.connect(this.env(t, peak / (1 + i * 0.5), 0.001, d)), pan);
    });
  }

  /** A short wooden resonance. */
  private knock(t: number, freq: number, dur: number, peak: number, pan: number) {
    const o = this.osc('triangle', t, dur);
    o.frequency.setValueAtTime(freq * 1.2, t);
    o.frequency.exponentialRampToValueAtTime(freq, t + 0.015);
    this.send(o.connect(this.env(t, peak, 0.001, dur)), pan);
  }

  private boom(t: number, peak: number, dur: number, pan: number) {
    const o = this.osc('triangle', t, dur);
    o.frequency.setValueAtTime(110 * vary(0.05), t);
    o.frequency.exponentialRampToValueAtTime(32, t + dur);
    // Bass stays near the centre so it hits both speakers.
    this.send(o.connect(this.env(t, peak, 0.004, dur)), pan * 0.3, this.drive!);
  }

  private ring(t: number, freq: number, dur: number, pan: number) {
    const o = this.osc('sine', t, dur);
    o.frequency.value = freq;
    this.send(o.connect(this.env(t, 0.12, 0.002, dur)), pan);
  }

  /** Guard hit: a dull, short knock with a leathery slap. */
  private block(t: number, pan: number) {
    const o = this.osc('square', t, 0.07);
    o.frequency.setValueAtTime(420 * vary(0.05), t);
    o.frequency.exponentialRampToValueAtTime(260, t + 0.05);
    this.send(o.connect(this.filter('lowpass', 1600)).connect(this.env(t, 0.25, 0.002, 0.07)), pan);
    this.send(
      this.noiseSrc(t, 0.04)
        .connect(this.filter('bandpass', 2500 * vary(0.08)))
        .connect(this.env(t, 0.3, 0.001, 0.04)),
      pan,
    );
  }

  /** Knockout finisher: a long sub boom, a noise blast and a fading high ring. */
  private ko(t: number, pan: number) {
    this.boom(t, 1, 0.9, pan);
    const lp = this.filter('lowpass', 5000);
    lp.frequency.setValueAtTime(5000, t);
    lp.frequency.exponentialRampToValueAtTime(200, t + 0.8);
    this.send(
      this.noiseSrc(t, 0.8)
        .connect(lp)
        .connect(this.env(t, 0.6, 0.004, 0.8)),
      pan * 0.5,
      this.drive!,
    );
    this.ring(t + 0.02, 1760, 0.9, pan);
    this.ring(t + 0.02, 2640, 0.6, pan);
    // The body hitting the canvas a beat later.
    this.boom(t + 0.45, 0.6, 0.3, pan);
    this.send(
      this.noiseSrc(t + 0.45, 0.15)
        .connect(this.filter('lowpass', 700))
        .connect(this.env(t + 0.45, 0.5, 0.003, 0.15)),
      pan,
      this.drive!,
    );
  }
}
