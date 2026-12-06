import type { FighterId } from '../../core/fight/sim';
import type { Camera } from './skin';

/**
 * Arenas: the scenery behind the fight, separate from skins so any painted skin can stand in any arena.
 * All arenas are hand-drawn paper; each sets `ink` so the
 * fighters and effects are drawn dark on them.
 * Layers scroll with the camera at their own depth (1 = moves with the fighters, 0 = fixed to the screen).
 */
export interface Arena {
  id: string;
  name: string;
  draw(ctx: CanvasRenderingContext2D, cam: Camera, tick: number): void;
  /** Light paper arenas: the fighters' ink colours, which also turns the white hit effects dark. */
  ink?: Record<FighterId, string>;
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

/** A radial glow at a screen point. */
function glow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, 'rgb(0 0 0 / 0)');
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
}

/**
 * A hand-drawn line: the path drawn three times with a loose jitter, the way a pencil goes over a stroke. The wobble
 * redraws every 8 ticks (`boil`), like the doodle skin, so the page feels alive without flickering.
 */
function sketch(
  ctx: CanvasRenderingContext2D,
  pts: [number, number][],
  color: string,
  width: number,
  boil: number,
  closed = false,
) {
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Messy on purpose: three passes with uneven pressure, a loose wobble, and open lines that overshoot their ends.
  const over = (i: number, k: number) => {
    const [x, y] = pts[i]!;
    const [px, py] = pts[i + k] ?? pts[i]!;
    const d = Math.hypot(x - px, y - py) || 1;
    return [x + ((x - px) / d) * 7, y + ((y - py) / d) * 7] as [number, number];
  };
  const path = closed || pts.length < 2 ? pts : [over(0, 1), ...pts, over(pts.length - 1, -1)];
  for (let pass = 0; pass < 3; pass++) {
    ctx.lineWidth = width * (0.6 + rand(pass + boil * 3 + pts.length) * 0.6);
    ctx.globalAlpha = pass === 2 ? 0.5 : 1;
    ctx.beginPath();
    path.forEach(([x, y], i) => {
      const j = (n: number) => (rand(i * 7 + n + pass * 31 + boil * 13) - 0.5) * 5;
      if (i === 0) ctx.moveTo(x + j(1), y + j(2));
      else ctx.lineTo(x + j(1), y + j(2));
    });
    if (closed) ctx.closePath();
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/** Page mess: grey pencil smudges, a couple of rubbed-out eraser marks, and small stray scribbles in the sky. */
function mess(ctx: CanvasRenderingContext2D, cam: Camera, ink: string, smudge: string, boil: number) {
  for (let i = 0; i < 5; i++) {
    const x = rand(i + 200) * cam.w;
    const y = rand(i + 210) * cam.h;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, 0.45);
    glow(ctx, 0, 0, (0.4 + rand(i + 220) * 0.6) * cam.scale, smudge);
    ctx.restore();
  }
  // Eraser marks: faint pale streaks over the paper.
  ctx.strokeStyle = 'rgb(255 255 255 / 0.35)';
  ctx.lineWidth = 0.18 * cam.scale;
  ctx.lineCap = 'round';
  for (let i = 0; i < 2; i++) {
    const x = (i ? 0.7 : 0.05) * cam.w + rand(i + 300) * 0.2 * cam.w;
    const y = rand(i + 310) * cam.groundY * 0.8;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 0.6 * cam.scale, y + 0.1 * cam.scale);
    ctx.stroke();
  }
  // Scribbles: a little spiral, a zigzag and a star, dotted about the sky.
  for (let i = 0; i < 4; i++) {
    // Kept to the sides, clear of the fighters in the middle.
    const x = (i % 2 ? 0.66 + rand(i + 400) * 0.3 : 0.04 + rand(i + 400) * 0.3) * cam.w;
    const y = (0.1 + rand(i + 410) * 0.45) * cam.groundY;
    const s = 6 + rand(i + 420) * 6;
    const kind = i % 3;
    const pts: [number, number][] =
      kind === 0
        ? Array.from({ length: 18 }, (_, k) => [
            x + Math.cos(k * 0.7) * k * s * 0.08,
            y + Math.sin(k * 0.7) * k * s * 0.08,
          ])
        : kind === 1
          ? Array.from({ length: 6 }, (_, k) => [x + k * s * 0.4, y + (k % 2 ? s * 0.5 : 0)])
          : Array.from({ length: 6 }, (_, k) => [
              x + Math.cos((k * 4 * Math.PI) / 5 - Math.PI / 2) * s,
              y + Math.sin((k * 4 * Math.PI) / 5 - Math.PI / 2) * s,
            ]);
    sketch(ctx, pts, ink, 1.1, boil + i);
  }
}

/** Points along a straight segment, so a sketched line wobbles along its length instead of only at the ends. */
function seg(x0: number, y0: number, x1: number, y1: number, n = 8): [number, number][] {
  return Array.from({ length: n + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n]);
}

/** Pencil hatching under the ground line: short slanted strokes. */
function hatch(ctx: CanvasRenderingContext2D, cam: Camera, color: string) {
  const y = sy(cam, 0);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  const [a, b] = span(cam, 1);
  for (let x = Math.floor(a / 0.12) * 0.12; x <= b; x += 0.12) {
    const px = sx(cam, x, 1);
    ctx.moveTo(px, y + 4);
    ctx.lineTo(px - 8, y + 14 + rand(Math.round(x * 50)) * 6);
  }
  ctx.stroke();
}

/** Pencil grey for the player and red pen for the enemy, on light paper. */
const PENCIL: Record<FighterId, string> = { 0: '#2f333b', 1: '#c62828' };

/** Hand-drawn paper: a ruled notebook page with pencil doodles in the margin and sky. */
const notebook: Arena = {
  id: 'notebook',
  name: 'Notebook page',
  ink: PENCIL,
  draw(ctx, cam, tick) {
    const boil = Math.floor(tick / 8);
    ctx.fillStyle = '#fbfaf4';
    ctx.fillRect(0, 0, cam.w, cam.h);
    // Ruled lines and the red margin.
    ctx.strokeStyle = 'rgb(90 140 210 / 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let y = 0.07 * cam.h; y < cam.h; y += 0.075 * cam.h) {
      ctx.moveTo(0, y);
      ctx.lineTo(cam.w, y);
    }
    ctx.stroke();
    ctx.strokeStyle = 'rgb(220 70 70 / 0.5)';
    ctx.beginPath();
    ctx.moveTo(cam.w * 0.08, 0);
    ctx.lineTo(cam.w * 0.08, cam.h);
    ctx.stroke();
    const pen = '#4a4f5c';
    // A sun with rays, and two clouds, in the sky.
    const sunX = cam.w * 0.82;
    const sunY = cam.groundY * 0.22;
    const r = 0.28 * cam.scale;
    sketch(
      ctx,
      Array.from(
        { length: 13 },
        (_, i) => [sunX + Math.cos(i / 2) * r, sunY + Math.sin(i / 2) * r] as [number, number],
      ),
      pen,
      1.6,
      boil,
      true,
    );
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      sketch(
        ctx,
        [
          [sunX + Math.cos(a) * r * 1.35, sunY + Math.sin(a) * r * 1.35],
          [sunX + Math.cos(a) * r * 1.8, sunY + Math.sin(a) * r * 1.8],
        ],
        pen,
        1.4,
        boil + i,
      );
    }
    for (const [cx, cy, k] of [
      [0.25, 0.2, 1],
      [0.55, 0.12, 0.8],
    ] as const) {
      const x = cam.w * cx;
      const y = cam.groundY * cy;
      const s = 0.25 * cam.scale * k;
      const pts: [number, number][] = [];
      for (let i = 0; i <= 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const bump = 1 + 0.25 * Math.abs(Math.sin(a * 3));
        pts.push([x + Math.cos(a) * s * 1.8 * bump, y + Math.sin(a) * s * 0.7 * bump]);
      }
      sketch(ctx, pts, pen, 1.4, boil + cx * 10, true);
    }
    // Zigzag mountains far behind, then the wobbly ground line with hatching under it.
    const md = 0.3;
    const [a, b] = span(cam, md);
    const mts: [number, number][] = [];
    for (let x = Math.floor(a / 1.5) * 1.5; x <= b; x += 0.75) {
      const peak = Math.round(x / 0.75) % 2 === 0;
      mts.push([sx(cam, x, md), sy(cam, peak ? 1.1 + rand(Math.round(x)) * 0.9 : 0.4)]);
    }
    sketch(ctx, mts, 'rgb(74 79 92 / 0.6)', 1.4, boil);
    mess(ctx, cam, 'rgb(74 79 92 / 0.55)', 'rgb(90 95 110 / 0.12)', boil);
    const gy = sy(cam, 0);
    sketch(ctx, seg(0, gy, cam.w, gy, 24), pen, 2.2, boil);
    hatch(ctx, cam, 'rgb(74 79 92 / 0.35)');
  },
};

/** Hand-drawn paper: graph paper with a pencil-sketched city skyline. */
const graphCity: Arena = {
  id: 'graph',
  name: 'Graph-paper city',
  ink: PENCIL,
  draw(ctx, cam, tick) {
    const boil = Math.floor(tick / 8);
    ctx.fillStyle = '#f6f8f3';
    ctx.fillRect(0, 0, cam.w, cam.h);
    const cell = 0.2 * cam.scale;
    ctx.lineWidth = 1;
    for (const [step, alpha] of [
      [cell, 0.18],
      [cell * 5, 0.35],
    ] as const) {
      ctx.strokeStyle = `rgb(80 170 150 / ${alpha})`;
      ctx.beginPath();
      for (let x = ((sx(cam, 0, 0.6) % step) + step) % step; x < cam.w; x += step) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, cam.h);
      }
      for (let y = cam.groundY % step; y < cam.h; y += step) {
        ctx.moveTo(0, y);
        ctx.lineTo(cam.w, y);
      }
      ctx.stroke();
    }
    const pen = '#3e4450';
    const depth = 0.5;
    const [a, b] = span(cam, depth);
    for (let n = Math.floor(a / 1.1); n * 1.1 <= b; n++) {
      const l = sx(cam, n * 1.1 + 0.08, depth);
      const w = (0.7 + rand(n) * 0.25) * cam.scale;
      const t = sy(cam, 1 + rand(n + 9) * 2);
      const gy = sy(cam, 0);
      sketch(
        ctx,
        [...seg(l, gy, l, t, 5), ...seg(l, t, l + w, t, 3), ...seg(l + w, t, l + w, gy, 5)],
        pen,
        1.5,
        boil + n,
      );
      // Scribbled windows.
      ctx.strokeStyle = 'rgb(62 68 80 / 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let y = t + 0.15 * cam.scale; y < gy - 0.2 * cam.scale; y += 0.3 * cam.scale)
        for (let x = l + 0.12 * cam.scale; x < l + w - 0.2 * cam.scale; x += 0.22 * cam.scale)
          if (rand(n * 51 + Math.round(y) + Math.round(x)) > 0.45) {
            ctx.moveTo(x, y);
            ctx.lineTo(x + 0.1 * cam.scale, y + 0.04 * cam.scale);
            ctx.moveTo(x, y + 0.08 * cam.scale);
            ctx.lineTo(x + 0.1 * cam.scale, y + 0.12 * cam.scale);
          }
      ctx.stroke();
    }
    mess(ctx, cam, 'rgb(62 68 80 / 0.5)', 'rgb(70 80 90 / 0.12)', boil);
    const gy = sy(cam, 0);
    ctx.fillStyle = '#f6f8f3';
    ctx.fillRect(0, gy, cam.w, cam.h - gy);
    sketch(ctx, seg(0, gy, cam.w, gy, 24), pen, 2.2, boil);
    hatch(ctx, cam, 'rgb(62 68 80 / 0.3)');
  },
};

/** Hand-drawn paper: layered torn-paper hills cut from coloured card, on sketchbook cream. */
const tornPaper: Arena = {
  id: 'torn',
  name: 'Torn-paper hills',
  ink: PENCIL,
  draw(ctx, cam, tick) {
    const boil = Math.floor(tick / 8);
    const outlines: [number, number][][] = [];
    ctx.fillStyle = '#efe6d2';
    ctx.fillRect(0, 0, cam.w, cam.h);
    // Paper grain: faint speckles.
    ctx.fillStyle = 'rgb(120 100 70 / 0.08)';
    for (let i = 0; i < 160; i++) ctx.fillRect(rand(i) * cam.w, rand(i + 400) * cam.h, 1.5, 1.5);
    // A cut-paper sun with a soft shadow.
    ctx.save();
    ctx.shadowColor = 'rgb(60 40 20 / 0.25)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = '#e9a23b';
    ctx.beginPath();
    ctx.arc(cam.w * 0.75, cam.groundY * 0.3, 0.45 * cam.scale, 0, Math.PI * 2);
    ctx.fill();
    // Hills: ragged torn top edges, each layer casting a shadow on the one behind.
    for (const [depth, base, amp, seed, color] of [
      [0.15, 1.5, 0.6, 1, '#9db58a'],
      [0.35, 0.9, 0.45, 2, '#6f9467'],
      [0.6, 0.45, 0.3, 3, '#4f7552'],
    ] as const) {
      const [a, b] = span(cam, depth);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(sx(cam, a, depth), sy(cam, 0) + 2);
      const edge: [number, number][] = [];
      for (let x = a; x <= b + 0.1; x += 0.1) {
        const smooth = base + amp * Math.sin(x * 0.5 + seed * 2);
        const torn = (rand(Math.round(x * 10) + seed * 1000) - 0.5) * 0.06;
        ctx.lineTo(sx(cam, x, depth), sy(cam, smooth + torn));
        if (Math.round(x * 10) % 4 === 0) edge.push([sx(cam, x, depth) - 3, sy(cam, smooth) - 4]);
      }
      ctx.lineTo(sx(cam, b + 0.1, depth), sy(cam, 0) + 2);
      ctx.fill();
      outlines.push(edge);
    }
    ctx.restore();
    // Pencil guide lines drawn before cutting, left a little off the torn edges.
    for (const edge of outlines) sketch(ctx, edge, 'rgb(70 60 45 / 0.45)', 1.1, boil);
    const sunR = 0.45 * cam.scale;
    sketch(
      ctx,
      Array.from(
        { length: 14 },
        (_, i) =>
          [
            cam.w * 0.75 - 4 + Math.cos(i / 2) * sunR * 1.06,
            cam.groundY * 0.3 - 3 + Math.sin(i / 2) * sunR * 1.06,
          ] as [number, number],
      ),
      'rgb(70 60 45 / 0.45)',
      1.1,
      boil,
      true,
    );
    mess(ctx, cam, 'rgb(70 60 45 / 0.45)', 'rgb(90 70 40 / 0.1)', boil);
    // Ground: a strip of brown card with a torn top edge.
    const gy = sy(cam, 0);
    ctx.fillStyle = '#a77d55';
    ctx.beginPath();
    ctx.moveTo(0, cam.h);
    for (let px = 0; px <= cam.w + 4; px += 4) ctx.lineTo(px, gy + (rand(px + 7) - 0.5) * 3);
    ctx.lineTo(cam.w, cam.h);
    ctx.fill();
  },
};

/** Hand-drawn paper: brown kraft paper drawn on with black marker and white gel pen. */
const kraft: Arena = {
  id: 'kraft',
  name: 'Kraft paper',
  ink: { 0: '#1d140c', 1: '#b3261e' },
  draw(ctx, cam, tick) {
    const boil = Math.floor(tick / 8);
    ctx.fillStyle = '#c49a6c';
    ctx.fillRect(0, 0, cam.w, cam.h);
    ctx.fillStyle = 'rgb(90 60 30 / 0.1)';
    for (let i = 0; i < 200; i++) ctx.fillRect(rand(i) * cam.w, rand(i + 300) * cam.h, 2, 1);
    // Creases from the paper being folded.
    ctx.strokeStyle = 'rgb(255 240 220 / 0.18)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cam.w * 0.33, 0);
    ctx.lineTo(cam.w * 0.4, cam.h);
    ctx.moveTo(0, cam.h * 0.4);
    ctx.lineTo(cam.w, cam.h * 0.33);
    ctx.stroke();
    const marker = '#2a1d12';
    const white = 'rgb(255 250 240 / 0.85)';
    // A marker-drawn castle on a hill, with white-pen stars.
    const depth = 0.35;
    const cx = sx(cam, 2.4, depth);
    const gy = sy(cam, 0);
    const u = cam.scale;
    sketch(
      ctx,
      [
        [cx - 1.2 * u, gy],
        [cx - 0.6 * u, sy(cam, 0.5)],
        [cx + 0.6 * u, sy(cam, 0.5)],
        [cx + 1.3 * u, gy],
      ],
      marker,
      2.4,
      boil,
    );
    const top = sy(cam, 1.8);
    sketch(
      ctx,
      [
        [cx - 0.4 * u, sy(cam, 0.5)],
        [cx - 0.4 * u, top],
        [cx - 0.25 * u, top],
        [cx - 0.25 * u, top + 0.12 * u],
        [cx - 0.1 * u, top + 0.12 * u],
        [cx - 0.1 * u, top],
        [cx + 0.1 * u, top],
        [cx + 0.1 * u, top + 0.12 * u],
        [cx + 0.25 * u, top + 0.12 * u],
        [cx + 0.25 * u, top],
        [cx + 0.4 * u, top],
        [cx + 0.4 * u, sy(cam, 0.5)],
      ],
      marker,
      2.4,
      boil,
    );
    sketch(
      ctx,
      [
        [cx - 0.08 * u, sy(cam, 0.5)],
        [cx - 0.08 * u, sy(cam, 0.8)],
        [cx + 0.08 * u, sy(cam, 0.8)],
        [cx + 0.08 * u, sy(cam, 0.5)],
      ],
      marker,
      2,
      boil,
    );
    for (let i = 0; i < 9; i++) {
      const x = rand(i + 70) * cam.w;
      const y = rand(i + 90) * cam.groundY * 0.5;
      const s = 4 + rand(i) * 4;
      sketch(
        ctx,
        [
          [x - s, y],
          [x + s, y],
        ],
        white,
        1.5,
        boil + i,
      );
      sketch(
        ctx,
        [
          [x, y - s],
          [x, y + s],
        ],
        white,
        1.5,
        boil + i + 5,
      );
    }
    mess(ctx, cam, 'rgb(255 250 240 / 0.6)', 'rgb(60 35 15 / 0.15)', boil);
    // A marker tree on the left, then the ground line.
    const tx = sx(cam, -3, 0.6);
    sketch(ctx, seg(tx, gy, tx, sy(cam, 1.1), 4), marker, 2.6, boil);
    const crown: [number, number][] = [];
    for (let i = 0; i <= 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      crown.push([
        tx + Math.cos(a) * 0.45 * u * (1 + 0.15 * Math.sin(a * 5)),
        sy(cam, 1.45) + Math.sin(a) * 0.4 * u,
      ]);
    }
    sketch(ctx, crown, marker, 2.4, boil, true);
    sketch(ctx, seg(0, gy, cam.w, gy, 24), marker, 3, boil);
    hatch(ctx, cam, 'rgb(42 29 18 / 0.35)');
  },
};

/** In gauntlet order: each tier of enemy brings the next arena. */
export const ARENAS: readonly Arena[] = [notebook, graphCity, tornPaper, kraft];
export const arenaFor = (tier: number) => ARENAS[tier % ARENAS.length]!;
