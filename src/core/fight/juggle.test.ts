import { describe, expect, it } from 'vitest';
import { createFight, step, type FightEvent, type FightInput, type FightState } from './sim';

type Hit = Extract<FightEvent, { kind: 'hit' }>;

/** Fighter 0 throws `first`, then `follow` whenever free; the foe has plenty of HP and never acts. */
function run(first: 'uppercut' | 'cross', follow: 'jab' | 'cross' | null, ticks = 240) {
  let s: FightState = createFight();
  s.fighters[1].hp = 10_000;
  const hits: Hit[] = [];
  const heights: number[] = [];
  for (let i = 0; i < ticks; i++) {
    const inputs: FightInput[] = [];
    if (i === 0) inputs.push({ fighter: 0, kind: 'attack', move: first });
    else if (follow && hits.length && s.fighters[0].action.kind === 'idle' && s.fighters[1].y > 0)
      inputs.push({ fighter: 0, kind: 'attack', move: follow });
    s = step(s, inputs);
    for (const e of s.events) if (e.kind === 'hit') hits.push(e);
    heights.push(s.fighters[1].y);
  }
  return { s, hits, heights };
}

describe('launchers and juggles', () => {
  it('an uppercut launches the foe, who falls back and recovers', () => {
    const { s, hits, heights } = run('uppercut', null);
    expect(hits[0]).toMatchObject({ move: 'uppercut', launch: true, air: 1 });
    expect(Math.max(...heights)).toBeGreaterThan(0.3);
    expect(s.fighters[1].y).toBe(0);
    expect(s.fighters[1].action.kind).toBe('idle');
  });

  it('the attacker chases a launched foe into the air, and both land', () => {
    let s: FightState = createFight();
    s.fighters[1].hp = 10_000;
    s = step(s, [{ fighter: 0, kind: 'attack', move: 'uppercut' }]);
    let peak = 0;
    for (let i = 0; i < 240; i++) {
      s = step(s);
      peak = Math.max(peak, s.fighters[0].y);
    }
    expect(peak).toBeGreaterThan(0.3);
    expect(s.fighters[0].y).toBe(0);
    expect(s.fighters[1].y).toBe(0);
  });

  it('a non-launcher leaves the foe on the ground', () => {
    const { hits, heights } = run('cross', null);
    expect(hits[0]).toMatchObject({ launch: false, air: 0 });
    expect(Math.max(...heights)).toBe(0);
  });

  it('hits in the air keep the foe up, but every juggle comes down', () => {
    const { s, hits } = run('uppercut', 'cross', 600);
    expect(Math.max(...hits.map((h) => h.air))).toBeGreaterThanOrEqual(2);
    expect(s.fighters[1].y).toBe(0);
  });
});

describe('forward pressure', () => {
  it('a string of letter hits drives the foe back, and the attacker steps in with it', () => {
    let s: FightState = createFight();
    s.fighters[1].hp = 10_000;
    const [x0, o0] = [s.fighters[0].x, s.fighters[1].x];
    let hits = 0;
    for (let i = 0; i < 240; i++) {
      const go = s.fighters[0].action.kind === 'idle' && hits < 10;
      s = step(s, go ? [{ fighter: 0, kind: 'release', move: 'jab', power: 0.2, light: true }] : []);
      hits += s.events.filter((e) => e.kind === 'hit' && e.attacker === 0).length;
    }
    const [p, o] = s.fighters;
    expect(hits).toBeGreaterThanOrEqual(5);
    expect(o.x - o0).toBeGreaterThan(0.4);
    expect(p.x - x0).toBeGreaterThan(0.4);
    expect(o.x - p.x).toBeLessThan(1.3);
  });
});

describe('jumping', () => {
  it('somersaults on the spot and lands where it took off, still facing the foe', () => {
    let s: FightState = createFight();
    const x0 = s.fighters[0].x;
    s = step(s, [{ fighter: 0, kind: 'jump', over: false }]);
    let peak = 0;
    for (let i = 0; i < 120; i++) {
      s = step(s);
      peak = Math.max(peak, s.fighters[0].y);
    }
    const [p, o] = s.fighters;
    expect(peak).toBeGreaterThan(1);
    expect(p.y).toBe(0);
    expect(p.action.kind).toBe('idle');
    expect(p.x).toBeCloseTo(x0, 1);
    expect(p.x).toBeLessThan(o.x);
    expect(p.facing).toBe(1);
    expect(o.facing).toBe(-1);
  });

  it('a vault or a roll through a close foe swaps sides, and both turn to face each other', () => {
    for (const kind of ['jump', 'dodge'] as const) {
      let s: FightState = createFight();
      s = step(s, [{ fighter: 0, kind, over: true }]);
      for (let i = 0; i < 120; i++) s = step(s);
      const [p, o] = s.fighters;
      expect(p.x, kind).toBeGreaterThan(o.x);
      expect(p.facing, kind).toBe(-1);
      expect(o.facing, kind).toBe(1);
    }
  });

  it('can be knocked out of the air', () => {
    let s: FightState = createFight();
    s.fighters[1].hp = 10_000;
    s = step(s, [{ fighter: 1, kind: 'attack', move: 'uppercut' }]);
    for (let i = 0; i < 10; i++) s = step(s);
    s = step(s, [{ fighter: 0, kind: 'jump' }]);
    let hit = false;
    for (let i = 0; i < 120; i++) {
      s = step(s);
      hit ||= s.events.some((e) => e.kind === 'hit' && e.attacker === 1);
    }
    expect(hit).toBe(true);
    expect(s.fighters[0].y).toBe(0);
  });
});
