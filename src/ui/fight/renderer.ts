import { hurtboxes } from '../../core/fight/collision';
import type { Weapon } from '../../core/fight/gauntlet';
import { MOVES, phases } from '../../core/fight/moves';
import { BONE_LIST, JOINTS, lerpV, type Joints, type Vec } from '../../core/fight/skeleton';
import { attackInfo, type FighterId, type FighterState, type FightState } from '../../core/fight/sim';
import { seededRng } from '../../core/textgen/generate';
import { FIGHTER_COLORS, toScreen, type Camera, type FighterView, type Particle, type Skin } from './skin';
import type { Arena } from './arenas';
import { asciiSkin } from './skins/ascii';
import { classicSkin } from './skins/classic';
import { doodleSkin } from './skins/doodle';

export const SKINS: readonly Skin[] = [doodleSkin, classicSkin, asciiSkin];

export interface RenderOptions {
  skin: Skin;
  /** Debug overlays. */
  skeleton: boolean;
  hitboxes: boolean;
  /** 0–1 from settings (0 when reduced motion is on). */
  shake: number;
  flash: number;
  /** Body colour overrides per fighter, e.g. a stronger enemy. */
  colors?: Partial<Record<FighterId, string>>;
  weapons?: Partial<Record<FighterId, Weapon | null>>;
  /** Scenery behind the fight; skins with their own scenery (ASCII) ignore it. */
  arena?: Arena;
  /** Share of the canvas height (0–1) covered from the top by overlaid text; the fighters are framed below it. */
  top?: number;
}

/** The floor line, as a share of the canvas height from the top. */
export const GROUND = 0.86;
/** Pixels per metre: 2.6 m of height below any overlaid text (`top`, 0–1), and at least 3.6 m of width (tall phone
 * arenas). */
export const cameraScale = (w: number, h: number, top: number) => Math.min((h * (1 - top)) / 2.6, w / 3.6);

const TRAIL_LEN = 10;
/** The camera rises once a fighter is this high (m), by this share of the extra height. */
const CAM_RISE_FROM = 0.3;
const CAM_RISE = 0.8;
/** Impact frame: a few ticks of inverted picture on big hits, at most once per this many ticks (≤ 3 per second). */
const IMPACT_TICKS = 3;
const IMPACT_COOLDOWN = 21;

/**
 * Draws a fight state with a skin and owns every presentation-only effect: camera, shake, zoom punch, hit flash,
 * trails and particles. It reads the sim state and never writes it.
 */
export class FightRenderer {
  private trauma = 0;
  private punch = 0;
  private screenFlash = 0;
  private flash: Record<FighterId, number> = { 0: 0, 1: 0 };
  private trails: Record<FighterId, Vec[]> = { 0: [], 1: [] };
  private particles: Particle[] = [];
  private camX = 0;
  /** How far the camera has risen (metres) to keep a launched fighter in frame. */
  private camY = 0;
  /** The camera leans toward a big impact (world x), by `focus` 1 → 0. */
  private focusX = 0;
  private focus = 0;
  private impact = 0;
  private impactCooldown = 0;
  private rng = seededRng(7);
  /** Eased weapon swing per fighter: 0 at rest, below 0 drawn back, 1 swung through. */
  private swing: Record<FighterId, number> = { 0: 0, 1: 0 };
  /** Whether each fighter was mid-jump last tick, for the landing dust. */
  private jumping: Record<FighterId, boolean> = { 0: false, 1: false };

  /** Call once per sim tick, after `step`. Effects advance with the sim, so pause and frame-step freeze them too. */
  tick(s: Readonly<FightState>) {
    for (const e of s.events) {
      if (e.kind === 'hit') {
        // A flurry builds: each letter in a long string shakes and sparks a little more than the last.
        const build = Math.min(e.combo, 12) / 12;
        this.trauma = Math.min(1, this.trauma + (e.heavy ? 0.6 : e.light ? 0.1 + 0.12 * build : 0.32));
        if (e.heavy) this.punch = 1;
        else if (!e.light) this.punch = Math.max(this.punch, 0.4);
        else this.punch = Math.max(this.punch, 0.25 * build);
        this.flash[e.attacker === 0 ? 1 : 0] = 1;
        // Every letter throws a full starburst, growing through a flurry.
        const n = e.heavy ? 18 : e.light ? 10 + Math.round(6 * build) : 12;
        for (let i = 0; i < n; i++) {
          const a = (this.rng() - 0.5) * 1.6;
          const speed = 3 + this.rng() * (e.heavy ? 8 : 6);
          this.add(
            'spark',
            e.at,
            e.dir * Math.cos(a) * speed,
            Math.sin(a) * speed + 1,
            10 + this.rng() * 8,
            0,
            e.zone,
          );
        }
        this.add('ring', e.at, 0, 0, e.light ? 9 : 12, e.heavy ? 0.6 : e.light ? 0.3 : 0.4, e.zone);
        // The attacker drives off the floor: dust kicked back from the front foot.
        const foot = s.fighters[e.attacker].joints.footF;
        this.add('dust', foot, -e.dir * (0.6 + this.rng() * 0.6), 0.3, 18, e.light ? 0.05 : 0.08, null);
        // Crossed streaks through the point of contact, along the blow.
        const tilt = (this.rng() - 0.5) * 0.8;
        this.add(
          'slash',
          e.at,
          e.dir * Math.cos(tilt),
          Math.sin(tilt),
          e.light ? 6 : 9,
          e.heavy ? 1.1 : e.light ? 0.55 : 0.75,
          e.zone,
        );
        if (e.heavy || (!e.light && e.combo >= 3))
          this.add('slash', e.at, e.dir * Math.cos(tilt + 1.3), Math.sin(tilt + 1.3), 7, 0.5, e.zone);
        if (e.heavy || e.counter) {
          this.focusX = e.at.x;
          this.focus = 1;
          this.startImpact();
        }
      } else if (e.kind === 'block') {
        // A dull clack: few short sparks bouncing back toward the attacker, a small ring, little shake.
        this.trauma = Math.min(1, this.trauma + 0.15);
        for (let i = 0; i < 5; i++) {
          const a = (this.rng() - 0.5) * 2.4;
          const speed = 1.5 + this.rng() * 2;
          this.add('spark', e.at, -e.dir * Math.cos(a) * speed, Math.sin(a) * speed + 0.5, 8, 0, null);
        }
        this.add('ring', e.at, 0, 0, 8, 0.2, null);
      } else if (e.kind === 'evade') {
        const f = s.fighters[e.fighter];
        this.add('dust', f.joints.footB, -f.facing * 0.8, 0.3, 22, 0.05, null);
        this.add('dust', f.joints.footF, -f.facing * 0.5, 0.2, 18, 0.04, null);
      } else if (e.kind === 'ko') {
        this.trauma = 1;
        this.punch = 1.6;
        this.screenFlash = 1;
        this.focus = 1;
        this.startImpact();
      }
    }
    if (this.impact > 0) this.impact--;
    if (this.impactCooldown > 0) this.impactCooldown--;
    this.focus *= 0.94;
    const frozen = s.hitstop > 0;
    this.trauma = Math.max(0, this.trauma - (frozen ? 0.01 : 0.04));
    this.punch *= 0.88;
    this.screenFlash = Math.max(0, this.screenFlash - 0.08);
    for (const id of [0, 1] as const) this.flash[id] = Math.max(0, this.flash[id] - 0.1);

    for (const f of s.fighters) {
      // Dust from skidding feet and from ragdoll joints hitting the floor.
      if (Math.abs(f.vx) > 1.5 && s.tick % 2 === 0)
        this.add('dust', f.joints.footF, -f.vx * 0.1, 0.4, 20, 0.05, null);
      // Dust kicked up by a jump's take-off and landing.
      const jumping = f.action.kind === 'jump';
      if (jumping !== this.jumping[f.id]) {
        this.jumping[f.id] = jumping;
        for (const dir of [-1, 1]) this.add('dust', { x: f.x, y: 0 }, dir * 1.2, 0.3, 22, 0.07, null);
      }
      if (f.ragdoll) {
        for (const k of JOINTS) {
          const fell = f.prevJoints[k].y - f.joints[k].y;
          if (f.joints[k].y < 0.06 && fell > 0.03)
            this.add('dust', f.joints[k], 0, 0.6, 24, 0.06 + fell, null);
        }
      }
      if (frozen) continue;
      this.swing[f.id] += (swingTarget(f) - this.swing[f.id]) * 0.35;
      const info = attackInfo(f);
      const trail = this.trails[f.id];
      if (info?.striking) trail.push({ ...f.joints[info.limb] });
      else trail.shift();
      if (trail.length > TRAIL_LEN) trail.shift();
    }

    for (const p of this.particles) {
      p.life--;
      if (p.kind === 'slash') continue; // vx/vy is its direction; it stays put.
      p.x += p.vx / 60;
      p.y = Math.max(0, p.y + p.vy / 60);
      if (p.kind === 'spark') p.vy -= 0.25;
      if (p.kind === 'dust') p.vx *= 0.92;
    }
    this.particles = this.particles.filter((p) => p.life > 0);

    const mid = (s.fighters[0].joints.pelvis.x + s.fighters[1].joints.pelvis.x) / 2;
    const target = mid + (this.focusX - mid) * 0.35 * this.focus;
    this.camX += (target - this.camX) * (this.focus > 0.5 ? 0.25 : 0.08);
    // Rise with a juggle, a little behind it, and settle back once both are down.
    const high = Math.max(0, ...s.fighters.map((f) => (f.ragdoll ? 0 : f.y))) - CAM_RISE_FROM;
    this.camY += (Math.max(0, high) * CAM_RISE - this.camY) * 0.1;
  }

  private startImpact() {
    if (this.impactCooldown > 0) return;
    this.impact = IMPACT_TICKS;
    this.impactCooldown = IMPACT_COOLDOWN;
  }

  private add(
    kind: Particle['kind'],
    at: Vec,
    vx: number,
    vy: number,
    life: number,
    size: number,
    zone: Particle['zone'],
  ) {
    this.particles.push({ kind, x: at.x, y: at.y, vx, vy, life, max: life, size, zone });
  }

  /** `alpha` (0–1) interpolates between the last two ticks, so slow motion stays smooth. */
  draw(ctx: CanvasRenderingContext2D, s: Readonly<FightState>, alpha: number, o: RenderOptions) {
    const { width: w, height: h } = ctx.canvas;
    const amp = this.trauma ** 2 * 0.035 * h * o.shake;
    const t = s.tick + alpha;
    const cam: Camera = {
      cx: this.camX,
      scale: cameraScale(w, h, o.top ?? 0) * (1 + 0.07 * this.punch * o.shake),
      w,
      h,
      groundY: h * GROUND,
      ox: amp * Math.sin(t * 2.9) * Math.cos(t * 1.3),
      oy: amp * Math.cos(t * 3.7) + this.camY * cameraScale(w, h, o.top ?? 0),
    };
    // On a light paper arena the fighters take its ink colours, and the white effects flip to dark ink.
    const ink = o.arena && !o.skin.ownScenery ? o.arena.ink : undefined;
    const fx = ink ? 'difference' : 'source-over';
    ctx.save();
    if (o.arena && !o.skin.ownScenery) o.arena.draw(ctx, cam, s.tick);
    else o.skin.background(ctx, cam, s.tick);
    for (const p of this.particles) if (p.kind === 'dust') o.skin.particle(ctx, cam, p);

    // The attacker is drawn last so its strike overlaps the defender.
    const order = [...s.fighters].sort(
      (a, b) => Number(a.action.kind === 'attack') - Number(b.action.kind === 'attack'),
    );
    for (const f of order) {
      let joints = interpolate(f.prevJoints, f.joints, alpha);
      if (s.hitstop > 0 && this.flash[f.id] > 0) joints = offset(joints, Math.sin(s.tick * 2.3) * 0.015);
      ctx.globalCompositeOperation = fx;
      if (this.trails[f.id].length > 1) o.skin.trail(ctx, cam, this.trails[f.id], f.id);
      ctx.globalCompositeOperation = 'source-over';
      const view: FighterView = {
        id: f.id,
        joints,
        facing: f.facing,
        action: f.action.kind,
        flash: this.flash[f.id] * o.flash,
        color: ink?.[f.id] ?? o.colors?.[f.id] ?? FIGHTER_COLORS[f.id],
        tick: t,
        swing: this.swing[f.id],
        // A knocked-out fighter drops it.
        weapon: f.ragdoll ? undefined : (o.weapons?.[f.id] ?? undefined),
      };
      o.skin.fighter(ctx, cam, view);
    }
    ctx.globalCompositeOperation = fx;
    for (const p of this.particles) if (p.kind !== 'dust') o.skin.particle(ctx, cam, p);
    ctx.globalCompositeOperation = 'source-over';

    if (o.skeleton || o.hitboxes) drawDebug(ctx, cam, s, alpha, o);
    if (this.screenFlash > 0 && o.flash > 0) {
      ctx.fillStyle = `rgb(255 255 255 / ${this.screenFlash * 0.3 * o.flash})`;
      ctx.fillRect(0, 0, w, h);
    }
    if (this.impact > 0 && o.flash > 0) {
      // Impact frame: the picture inverts for a moment, like a drawn hit frame. Fainter at lower flash settings.
      ctx.globalCompositeOperation = 'difference';
      ctx.fillStyle = `rgb(255 255 255 / ${o.flash})`;
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.restore();
  }
}

/**
 * Where the weapon should be in a lead-hand attack: drawn back through the windup, swung through on the strike,
 * eased back over the recovery. Kicks and rear-hand moves leave it at rest.
 */
function swingTarget(f: Readonly<FighterState>): number {
  const a = f.action;
  if (a.kind !== 'attack' || MOVES[a.move].limb !== 'handF') return 0;
  const ph = phases(MOVES[a.move]);
  if (a.t < ph.strikeAt) return -0.35 * (a.t / Math.max(1, ph.strikeAt));
  if (a.t < ph.recoverAt) return 1;
  return 1 - (a.t - ph.recoverAt) / Math.max(1, ph.end - ph.recoverAt);
}

function interpolate(a: Joints, b: Joints, t: number): Joints {
  const out = {} as Joints;
  for (const k of JOINTS) out[k] = lerpV(a[k], b[k], t);
  return out;
}

function offset(j: Joints, dx: number): Joints {
  const out = {} as Joints;
  for (const k of JOINTS) out[k] = { x: j[k].x + dx, y: j[k].y };
  return out;
}

/** Skin-independent overlays: bones and joints, hurtboxes (green) and hitboxes (red when live). */
function drawDebug(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  s: Readonly<FightState>,
  alpha: number,
  o: RenderOptions,
) {
  ctx.lineWidth = 1.5;
  for (const f of s.fighters) {
    const j = interpolate(f.prevJoints, f.joints, alpha);
    if (o.skeleton) {
      ctx.strokeStyle = '#5cc8b8';
      for (const [a, b] of BONE_LIST) {
        const p = toScreen(cam, j[a]);
        const q = toScreen(cam, j[b]);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(q.x, q.y);
        ctx.stroke();
      }
      ctx.fillStyle = '#ffcb6b';
      for (const k of JOINTS) {
        const p = toScreen(cam, j[k]);
        ctx.fillRect(p.x - 3, p.y - 3, 6, 6);
      }
    }
    if (o.hitboxes && !f.ragdoll) {
      ctx.strokeStyle = '#7cc495';
      for (const c of hurtboxes(f.joints)) capsule(ctx, cam, c.a, c.b, c.r);
      const info = attackInfo(f);
      if (info) {
        ctx.strokeStyle = info.live ? '#e5776f' : '#6b727d';
        const tip = f.joints[info.limb];
        capsule(ctx, cam, f.prevJoints[info.limb], tip, info.radius);
      }
    }
  }
}

function capsule(ctx: CanvasRenderingContext2D, cam: Camera, a: Vec, b: Vec, r: number) {
  const p = toScreen(cam, a);
  const q = toScreen(cam, b);
  const rp = r * cam.scale;
  const ang = Math.atan2(q.y - p.y, q.x - p.x);
  ctx.beginPath();
  ctx.arc(q.x, q.y, rp, ang - Math.PI / 2, ang + Math.PI / 2);
  ctx.arc(p.x, p.y, rp, ang + Math.PI / 2, ang + (Math.PI * 3) / 2);
  ctx.closePath();
  ctx.stroke();
}
