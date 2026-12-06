import type { Vec } from '../../../core/fight/skeleton';
import { BONES } from '../../../core/fight/skeleton';
import { DRAW_ORDER, toScreen, type Camera, type FighterView, type Skin } from '../skin';
import { classicSkin, drawWeapon } from './classic';

/** Messy pen doodles: shaky, double-stroked figures whose lines redraw with a fresh wobble every few ticks. */
const HIT_INK = '#d8282b';
/** Lines redraw with fresh wobble every this many ticks ("line boil"), like hand-drawn animation frames. */
const BOIL = 4;
/** Drawn this much smaller than the sim body, shrunk toward the ground so the feet stay planted. Hitboxes keep full size. */
const SIZE = 0.85;
/** Upper body slides down toward the pelvis by this share of the torso, for a stubbier figure. Drawing only. */
const SHORT_TORSO = 0.25;
const UPPER = new Set(['chest', 'neck', 'head', 'elbowF', 'elbowB', 'handF', 'handB']);

/** Deterministic noise in [-1, 1]: same frame and seed always wobble the same way, so a paused fight holds still. */
function noise(frame: number, seed: number) {
  const s = Math.sin(frame * 127.1 + seed * 311.7) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

/** A bowed line with wobbly ends that over- or undershoots its joints, as a hurried pen would draw it. */
function scribble(ctx: CanvasRenderingContext2D, p: Vec, q: Vec, j: number, frame: number, seed: number) {
  const n = (k: number) => noise(frame, seed * 7 + k) * j;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const s0 = noise(frame, seed * 7 + 7) * 0.12;
  const s1 = 1 + noise(frame, seed * 7 + 8) * 0.12;
  const mx = (p.x + q.x) / 2 + n(1) * 2;
  const my = (p.y + q.y) / 2 + n(2) * 2;
  ctx.beginPath();
  ctx.moveTo(p.x + dx * s0 + n(3), p.y + dy * s0 + n(4));
  ctx.quadraticCurveTo(mx, my, p.x + dx * s1 + n(5), p.y + dy * s1 + n(6));
  ctx.stroke();
}

/**
 * Head: a quick pen loop that goes round a bit more than once, its radius drifting so the ends don't meet,
 * plus a thinner second pass. No face.
 */
function head(ctx: CanvasRenderingContext2D, cam: Camera, f: FighterView, frame: number) {
  const h = toScreen(cam, f.joints.head);
  const r = BONES.headR * SIZE * cam.scale;
  const width = ctx.lineWidth;
  for (const [pass, turns, w] of [
    [0, 1.25, 1],
    [1, 1.1, 0.55],
  ] as const) {
    const N = 24;
    const start = noise(frame, 80 + pass) * Math.PI;
    const drift = noise(frame, 82 + pass) * 0.22;
    ctx.lineWidth = width * w;
    ctx.beginPath();
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const a = start + t * turns * Math.PI * 2;
      const k = 1 + drift * (t - 0.5) + noise(frame, 90 + pass * 30 + (i % 6)) * 0.06;
      const x = h.x + Math.cos(a) * r * k;
      const y = h.y + Math.sin(a) * r * k * 0.95;
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
    ctx.stroke();
  }
}

export const doodleSkin: Skin = {
  id: 'doodle',
  name: 'Doodle',

  background: classicSkin.background,

  fighter(ctx, cam, view) {
    const { pelvis, chest } = view.joints;
    const base = pelvis.x;
    const dx = (chest.x - pelvis.x) * SHORT_TORSO;
    const dy = (chest.y - pelvis.y) * SHORT_TORSO;
    const joints = Object.fromEntries(
      Object.entries(view.joints).map(([k, p]) => {
        const q = UPPER.has(k) ? { x: p.x - dx, y: p.y - dy } : p;
        return [k, { x: base + (q.x - base) * SIZE, y: q.y * SIZE }];
      }),
    ) as FighterView['joints'];
    const f = { ...view, joints };
    const frame = Math.floor(f.tick / BOIL);
    const ink = f.flash > 0.5 ? HIT_INK : f.color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = ink;
    const j = 0.02 * cam.scale;
    DRAW_ORDER.forEach(([a, b], i) => {
      const p = toScreen(cam, f.joints[a]);
      const q = toScreen(cam, f.joints[b]);
      // Two passes of uneven weight, like a pen going over the line twice.
      ctx.lineWidth = 0.024 * cam.scale;
      scribble(ctx, p, q, j, frame, i);
      ctx.lineWidth = 0.012 * cam.scale;
      scribble(ctx, p, q, j * 1.6, frame, i + 40);
    });
    ctx.lineWidth = 0.016 * cam.scale;
    head(ctx, cam, f, frame);
    const wj = 0.045 * cam.scale;
    if (f.weapon)
      drawWeapon(ctx, cam, f, f.weapon, (p, seed) => ({
        x: p.x + noise(frame, 200 + seed * 2) * wj,
        y: p.y + noise(frame, 201 + seed * 2) * wj,
      }));
  },

  // Effects match the classic look; only the figures are scribbled.
  trail: classicSkin.trail,

  particle: classicSkin.particle,
};
