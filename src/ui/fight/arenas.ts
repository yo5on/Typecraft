import type { Camera } from './skin';

/**
 * Arenas: the scenery behind the fight, separate from skins so any painted skin can stand in any arena.
 * Kept dark and low-contrast, so light fighters and the text prompt stay the brightest things on screen.
 * Layers scroll with the camera at their own depth (1 = moves with the fighters, 0 = fixed to the screen).
 */
export interface Arena {
  id: string;
  name: string;
  draw(ctx: CanvasRenderingContext2D, cam: Camera, tick: number): void;
}

/** Stable pseudo-random 0–1 per index, so scenery doesn't flicker between frames. */
const rand = (i: number) => {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
};

/** Screen x of world x on a layer at `depth`. */
const sx = (cam: Camera, x: number, depth: number) =>
  cam.w / 2 + (x - cam.cx * depth) * cam.scale + cam.ox * depth;
/** Screen y of a height (metres above the floor). */
const sy = (cam: Camera, y: number) => cam.groundY - y * cam.scale + cam.oy;

/** World x range visible on a layer at `depth`, for repeating scenery. */
function span(cam: Camera, depth: number): [number, number] {
  const half = cam.w / 2 / cam.scale;
  return [cam.cx * depth - half - 2, cam.cx * depth + half + 2];
}

function sky(ctx: CanvasRenderingContext2D, cam: Camera, top: string, bottom: string) {
  const g = ctx.createLinearGradient(0, 0, 0, cam.groundY);
  g.addColorStop(0, top);
  g.addColorStop(1, bottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, cam.w, cam.h);
}

function floor(ctx: CanvasRenderingContext2D, cam: Camera, fill: string, edge: string) {
  const y = sy(cam, 0);
  ctx.fillStyle = fill;
  ctx.fillRect(0, y, cam.w, cam.h - y);
  ctx.strokeStyle = edge;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, y);
  ctx.lineTo(cam.w, y);
  ctx.stroke();
}

/** Seams every `step` metres on the floor, so camera motion and knockback read clearly. */
function seams(ctx: CanvasRenderingContext2D, cam: Camera, step: number, color: string) {
  const [a, b] = span(cam, 1);
  const y = sy(cam, 0);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = Math.floor(a / step) * step; x <= b; x += step) {
    const px = sx(cam, x, 1);
    ctx.moveTo(px, y + 2);
    ctx.lineTo(px + (px - cam.w / 2) * 0.15, cam.h); // a little perspective
  }
  ctx.stroke();
}

const dojo: Arena = {
  id: 'dojo',
  name: 'Dojo',
  draw(ctx, cam) {
    sky(ctx, cam, '#22170f', '#2c1e14');
    // Paper wall panels between dark posts, with a faint lattice.
    const depth = 0.6;
    const [a, b] = span(cam, depth);
    const top = sy(cam, 2.4);
    const low = sy(cam, 0.35);
    for (let x = Math.floor(a / 1.6) * 1.6; x <= b; x += 1.6) {
      const l = sx(cam, x, depth);
      const r = sx(cam, x + 1.6, depth);
      ctx.fillStyle = '#33251a';
      ctx.fillRect(l, top, r - l, low - top);
      ctx.strokeStyle = '#3d2d20';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let k = 1; k < 4; k++) {
        const gx = l + ((r - l) * k) / 4;
        ctx.moveTo(gx, top);
        ctx.lineTo(gx, low);
      }
      for (let k = 1; k < 5; k++) {
        const gy = top + ((low - top) * k) / 5;
        ctx.moveTo(l, gy);
        ctx.lineTo(r, gy);
      }
      ctx.stroke();
      ctx.fillStyle = '#1a110b';
      ctx.fillRect(l - 0.05 * cam.scale, top - 0.1 * cam.scale, 0.1 * cam.scale, low - top + 0.1 * cam.scale);
    }
    ctx.fillStyle = '#1a110b';
    ctx.fillRect(0, top - 0.12 * cam.scale, cam.w, 0.1 * cam.scale);
    floor(ctx, cam, '#2a1d13', '#4a3424');
    seams(ctx, cam, 0.8, 'rgb(0 0 0 / 0.35)');
  },
};

const rooftop: Arena = {
  id: 'rooftop',
  name: 'Rooftop',
  draw(ctx, cam, tick) {
    sky(ctx, cam, '#070a14', '#151b30');
    // Stars, fixed to the sky, slowly twinkling.
    for (let i = 0; i < 60; i++) {
      const x = rand(i) * cam.w;
      const y = rand(i + 100) * cam.groundY * 0.55;
      ctx.globalAlpha = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(tick * 0.03 + i));
      ctx.fillStyle = '#c9d3ff';
      ctx.fillRect(x, y, 1.5, 1.5);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#d9dcc8';
    ctx.beginPath();
    ctx.arc(cam.w * 0.82, cam.groundY * 0.2, 0.22 * cam.scale, 0, Math.PI * 2);
    ctx.fill();
    // Two skyline layers; the nearer one has lit windows.
    for (const [depth, color, lit] of [
      [0.15, '#10152a', false],
      [0.4, '#0b0f1e', true],
    ] as const) {
      const [a, b] = span(cam, depth);
      for (let n = Math.floor(a / 0.9); n * 0.9 <= b; n++) {
        const w = 0.5 + rand(n * 3 + depth * 10) * 0.6;
        // Low enough to leave open sky (and the moon) above the fighters.
        const hgt = (lit ? 0.3 : 0.6) + rand(n * 7 + depth * 10) * (lit ? 0.8 : 1.0);
        const l = sx(cam, n * 0.9, depth);
        const t = sy(cam, hgt + 0.5);
        ctx.fillStyle = color;
        ctx.fillRect(l, t, w * cam.scale, sy(cam, 0) - t);
        if (!lit) continue;
        ctx.fillStyle = 'rgb(245 199 106 / 0.35)';
        for (let wy = 0.2; wy < hgt; wy += 0.3)
          for (let wx = 0.08; wx < w - 0.1; wx += 0.18)
            if (rand(n * 131 + wy * 17 + wx * 29) > 0.72)
              ctx.fillRect(l + wx * cam.scale, sy(cam, hgt + 0.5 - wy), 0.07 * cam.scale, 0.1 * cam.scale);
      }
    }
    floor(ctx, cam, '#14171e', '#2f3440');
    seams(ctx, cam, 1.2, 'rgb(255 255 255 / 0.04)');
  },
};

const rain: Arena = {
  id: 'rain',
  name: 'Rain street',
  draw(ctx, cam, tick) {
    sky(ctx, cam, '#0b1115', '#142027');
    // Far lamp posts with a soft glow.
    const depth = 0.5;
    const [a, b] = span(cam, depth);
    for (let x = Math.floor(a / 3) * 3; x <= b; x += 3) {
      const px = sx(cam, x, depth);
      const top = sy(cam, 2.3);
      ctx.fillStyle = '#1b262d';
      ctx.fillRect(px - 0.03 * cam.scale, top, 0.06 * cam.scale, sy(cam, 0) - top);
      const glow = ctx.createRadialGradient(px, top, 0, px, top, 0.7 * cam.scale);
      glow.addColorStop(0, 'rgb(150 200 220 / 0.22)');
      glow.addColorStop(1, 'rgb(150 200 220 / 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(px - 0.7 * cam.scale, top - 0.7 * cam.scale, 1.4 * cam.scale, 1.4 * cam.scale);
    }
    floor(ctx, cam, '#0e1519', '#24323a');
    // Wet floor: faint streaks of reflected light.
    ctx.fillStyle = 'rgb(150 200 220 / 0.06)';
    for (let i = 0; i < 8; i++) {
      const x = sx(cam, (rand(i + 7) - 0.5) * 12, 1);
      ctx.fillRect(x, sy(cam, 0) + 6 + rand(i) * 30, (0.4 + rand(i + 3)) * cam.scale, 2);
    }
    // Rain: slanted streaks falling through the whole scene.
    ctx.strokeStyle = 'rgb(170 195 215 / 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    const len = 0.25 * cam.scale;
    for (let i = 0; i < 90; i++) {
      const x = ((rand(i) * (cam.w + 100) + tick * 1.5) % (cam.w + 100)) - 50;
      const y = (rand(i + 500) * cam.h + tick * (9 + rand(i + 900) * 4)) % cam.h;
      ctx.moveTo(x, y);
      ctx.lineTo(x - len * 0.25, y + len);
    }
    ctx.stroke();
  },
};

/** In gauntlet order: each tier of enemy brings the next arena. */
export const ARENAS: readonly Arena[] = [dojo, rooftop, rain];
export const arenaFor = (tier: number) => ARENAS[tier % ARENAS.length]!;
