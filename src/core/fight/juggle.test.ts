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

describe('jumping over', () => {
  it('lands on the far side of the foe, then both turn to face each other', () => {
    let s: FightState = createFight();
    s = step(s, [{ fighter: 0, kind: 'jump' }]);
    let peak = 0;
    for (let i = 0; i < 120; i++) {
      s = step(s);
      peak = Math.max(peak, s.fighters[0].y);
    }
    const [p, o] = s.fighters;
    expect(peak).toBeGreaterThan(1);
    expect(p.y).toBe(0);
    expect(p.action.kind).toBe('idle');
    expect(p.x).toBeGreaterThan(o.x);
    expect(p.facing).toBe(-1);
    expect(o.facing).toBe(1);
  });

  it('can be knocked out of the air', () => {
    let s: FightState = createFight();
    s.fighters[1].hp = 10_000;
    s = step(s, [{ fighter: 1, kind: 'attack', move: 'uppercut' }]);
    for (let i = 0; i < 8; i++) s = step(s);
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
