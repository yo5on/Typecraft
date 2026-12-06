import type { Weapon } from '../../../core/fight/gauntlet';
import { BONES } from '../../../core/fight/skeleton';
import { DRAW_ORDER, FIGHTER_COLORS, toScreen, type Camera, type FighterView, type Skin } from '../skin';

/** Clean white-on-dark stick figures with round joints. */
export const classicSkin: Skin = {
  id: 'classic',
  name: 'Classic Stickman',

  background(ctx, cam) {
    const g = ctx.createLinearGradient(0, 0, 0, cam.h);
    g.addColorStop(0, '#13161b');
    g.addColorStop(1, '#0b0d10');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, cam.w, cam.h);
    // Floor line with tick marks every metre, so camera motion and knockback read clearly.
    ctx.strokeStyle = '#353b46';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, cam.groundY + cam.oy);
    ctx.lineTo(cam.w, cam.groundY + cam.oy);
    ctx.stroke();
    ctx.fillStyle = '#262b33';
    for (let m = -6; m <= 6; m++) {
      const p = toScreen(cam, { x: m, y: 0 });
      ctx.fillRect(p.x - 1, p.y + 6, 2, 8);
    }
  },

  fighter(ctx, cam, f) {
    const w = 0.065 * cam.scale;
    const base = f.color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [a, b, side] of DRAW_ORDER) {
      const p = toScreen(cam, f.joints[a]);
      const q = toScreen(cam, f.joints[b]);
      ctx.strokeStyle = f.flash > 0.5 ? '#ffffff' : base;
      ctx.globalAlpha = side === 'far' ? 0.6 : 1;
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    const h = toScreen(cam, f.joints.head);
    ctx.fillStyle = f.flash > 0.5 ? '#ffffff' : base;
    ctx.beginPath();
    ctx.arc(h.x, h.y, BONES.headR * cam.scale, 0, Math.PI * 2);
    ctx.fill();
    if (f.weapon) drawWeapon(ctx, cam, f, f.weapon);
  },

  trail(ctx, cam, points, fighter) {
    // A smear: a thick tapered streak in the fighter's colour with a bright core, like a drawn motion arc.
    ctx.lineCap = 'round';
    for (const [color, width, alpha] of [
      [FIGHTER_COLORS[fighter], 0.16, 0.55],
      ['#ffffff', 0.05, 0.85],
    ] as const) {
      for (let i = 1; i < points.length; i++) {
        const p = toScreen(cam, points[i - 1]!);
        const q = toScreen(cam, points[i]!);
        const k = i / points.length;
        ctx.strokeStyle = color;
        ctx.globalAlpha = k * k * alpha;
        ctx.lineWidth = k * width * cam.scale;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(q.x, q.y);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  },

  particle(ctx, cam, p) {
    const s = toScreen(cam, p);
    const k = p.life / p.max;
    ctx.globalAlpha = k;
    if (p.kind === 'ring') {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3 * k;
      ctx.beginPath();
      ctx.arc(s.x, s.y, (1 - k) * p.size * cam.scale, 0, Math.PI * 2);
      ctx.stroke();
    } else if (p.kind === 'slash') {
      // Shoots out to full length in a couple of ticks, then thins to nothing.
      const len = Math.hypot(p.vx, p.vy) || 1;
      const ux = p.vx / len;
      const uy = -p.vy / len;
      const half = p.size * cam.scale * 0.5 * Math.min(1, (1 - k) * 4 + 0.3);
      ctx.fillStyle = p.zone === 'head' ? '#fff3d6' : '#ffffff';
      const w = 0.035 * cam.scale * k;
      ctx.beginPath();
      ctx.moveTo(s.x - ux * half, s.y - uy * half);
      ctx.lineTo(s.x - uy * w, s.y + ux * w);
      ctx.lineTo(s.x + ux * half, s.y + uy * half);
      ctx.lineTo(s.x + uy * w, s.y - ux * w);
      ctx.closePath();
      ctx.fill();
    } else if (p.kind === 'spark') {
      ctx.strokeStyle = p.zone === 'head' ? '#ffe2a8' : '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(s.x - p.vx * 0.03 * cam.scale, s.y + p.vy * 0.03 * cam.scale);
      ctx.stroke();
    } else {
      ctx.fillStyle = '#6b727d';
      ctx.beginPath();
      ctx.arc(s.x, s.y, p.size * cam.scale * k, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  },
};

const WOOD = '#8b5a2b';
const STEEL = '#d9e2ec';
const STEEL_EDGE = '#8a97a6';

/**
 * Weapon angle above the forward horizontal, in radians: raised at rest, swung down to forward on a strike.
 * Set from the facing, not the forearm, so the weapon reads as a held object and always leans toward the foe.
 */
const GRIP: Record<Weapon, { rest: number; attack: number }> = {
  stick: { rest: 0.35, attack: 0.05 },
  axe: { rest: 1.3, attack: 0.2 },
  sword: { rest: 1.05, attack: 0.1 },
  spear: { rest: 0.12, attack: 0 },
};

/** Draws a weapon in the lead fist, in world units (metres) along its own axis. */
export function drawWeapon(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  f: FighterView,
  weapon: Weapon,
  /** Optional hand-drawn wobble: nudges each screen point; `seed` differs per point so they shake independently. */
  mess?: (p: { x: number; y: number }, seed: number) => { x: number; y: number },
) {
  const hand = f.joints.handF;
  const g = GRIP[weapon];
  const a = Math.min(1.5, g.rest + (g.attack - g.rest) * (f.swing ?? 0));
  const ux = Math.cos(a) * f.facing;
  const uy = Math.sin(a);
  // Edge side: perpendicular, toward the opponent.
  const nx = uy * f.facing;
  const ny = -ux * f.facing;
  /** Point k metres along the weapon from the fist, and j metres to its edge side. */
  let seed = 0;
  const P = (k: number, j = 0) => {
    const p = toScreen(cam, { x: hand.x + ux * k + nx * j, y: hand.y + uy * k + ny * j });
    return mess ? mess(p, seed++) : p;
  };
  const flash = f.flash > 0.5;
  const px = cam.scale;

  const line = (k0: number, k1: number, width: number, color: string) => {
    ctx.strokeStyle = flash ? '#ffffff' : color;
    ctx.lineCap = 'round';
    // A messy pen goes over the line a second time, thinner and a bit off.
    for (const w of mess ? [width, width * 0.5] : [width]) {
      const p = P(k0);
      const q = P(k1);
      ctx.lineWidth = w * px;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.stroke();
    }
  };
  const shape = (pts: { x: number; y: number }[], fill: string, edge: string) => {
    ctx.fillStyle = flash ? '#ffffff' : fill;
    ctx.strokeStyle = flash ? '#ffffff' : edge;
    ctx.lineWidth = Math.max(1, 0.008 * px);
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    if (mess) {
      // Second, looser outline pass.
      ctx.beginPath();
      pts.map((p) => mess(p, seed++)).forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
      ctx.stroke();
    }
  };

  if (weapon === 'sword') {
    line(-0.12, 0.02, 0.035, '#5a3a1e'); // hilt
    line(-0.13, -0.13, 0.05, '#c9a227'); // pommel
    const gl = P(0.04, -0.09);
    const gr = P(0.04, 0.09);
    ctx.strokeStyle = flash ? '#ffffff' : '#c9a227';
    ctx.lineWidth = 0.025 * px;
    ctx.beginPath();
    ctx.moveTo(gl.x, gl.y);
    ctx.lineTo(gr.x, gr.y);
    ctx.stroke(); // cross guard
    shape([P(0.05, -0.025), P(0.7, -0.022), P(0.8, 0), P(0.7, 0.022), P(0.05, 0.025)], STEEL, STEEL_EDGE);
  } else if (weapon === 'axe') {
    line(-0.12, 0.62, 0.035, WOOD);
    // Head: a flared blade off the handle near its top, curved cutting edge toward the opponent.
    const top = P(0.6, 0.02);
    const bot = P(0.44, 0.02);
    const edgeTop = P(0.68, 0.2);
    const edgeBot = P(0.36, 0.2);
    const bulge = P(0.52, 0.26);
    ctx.fillStyle = flash ? '#ffffff' : STEEL;
    ctx.strokeStyle = flash ? '#ffffff' : STEEL_EDGE;
    ctx.lineWidth = Math.max(1, 0.008 * px);
    ctx.beginPath();
    ctx.moveTo(top.x, top.y);
    ctx.lineTo(edgeTop.x, edgeTop.y);
    ctx.quadraticCurveTo(bulge.x, bulge.y, edgeBot.x, edgeBot.y);
    ctx.lineTo(bot.x, bot.y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    shape([P(0.47, -0.02), P(0.57, -0.02), P(0.55, -0.07), P(0.49, -0.07)], STEEL_EDGE, STEEL_EDGE); // back spike
  } else if (weapon === 'stick') {
    line(-0.55, 0.6, 0.03, WOOD);
    line(-0.58, -0.5, 0.04, '#6b4420'); // bound ends
    line(0.55, 0.63, 0.04, '#6b4420');
  } else {
    line(-0.45, 0.9, 0.028, WOOD);
    line(0.86, 0.9, 0.04, '#6b4420'); // binding under the head
    shape([P(0.9, -0.035), P(1.0, -0.04), P(1.12, 0), P(1.0, 0.04), P(0.9, 0.035)], STEEL, STEEL_EDGE);
  }
  // Fist over the grip, so the hand clearly holds the weapon.
  const h = toScreen(cam, hand);
  ctx.fillStyle = flash ? '#ffffff' : f.color;
  ctx.beginPath();
  ctx.arc(h.x, h.y, 0.045 * px, 0, Math.PI * 2);
  ctx.fill();
}
