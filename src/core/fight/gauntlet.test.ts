import { describe, expect, it } from 'vitest';
import { AI_LEVELS, scaleLevel } from './ai';
import { enemyHp, KO_BONUS, pointsFor, tierFor, weaponFor, weaponPower } from './gauntlet';
import { MAX_HP } from './sim';

describe('gauntlet', () => {
  it('scores player damage and knockouts, never the enemy’s', () => {
    const at = { x: 0, y: 1 };
    expect(
      pointsFor([
        {
          kind: 'hit',
          attacker: 0,
          move: 'jab',
          zone: 'head',
          at,
          damage: 8,
          heavy: false,
          dir: 1,
          combo: 1,
          counter: false,
          light: false,
          launch: false,
          air: 0,
        },
        {
          kind: 'hit',
          attacker: 1,
          move: 'jab',
          zone: 'head',
          at,
          damage: 9,
          heavy: false,
          dir: -1,
          combo: 1,
          counter: false,
          light: false,
          launch: false,
          air: 0,
        },
        { kind: 'block', fighter: 1, at, damage: 2, dir: 1 },
        { kind: 'ko', fighter: 1 },
        { kind: 'ko', fighter: 0 },
      ]),
    ).toBe(8 + 2 + KO_BONUS);
  });

  it('gets stronger every 100 points, and arms enemies at higher tiers', () => {
    expect([0, 99, 100, 250].map(tierFor)).toEqual([0, 0, 1, 2]);
    expect(enemyHp(0)).toBe(MAX_HP);
    expect(enemyHp(3)).toBeGreaterThan(enemyHp(1));
    expect([0, 1, 2, 3, 4, 5, 9].map(weaponFor)).toEqual([
      null,
      null,
      'stick',
      'axe',
      'sword',
      'spear',
      'spear',
    ]);
    for (let t = 2; t < 5; t++) expect(weaponPower(t + 1)).toBeGreaterThan(weaponPower(t));
    const base = AI_LEVELS.normal;
    const t5 = scaleLevel(base, 5);
    expect(t5.power).toBeGreaterThan(base.power);
    expect(t5.charge).toBeLessThan(base.charge);
    expect(scaleLevel(base, 0)).toEqual({ ...base, power: base.power });
    expect(scaleLevel(base, 99).power).toBeLessThanOrEqual(1.8);
  });
});

describe('armed enemy', () => {
  it('only strikes with its weapon hand or feet', async () => {
    const { FightAi } = await import('./ai');
    const { createFight, step } = await import('./sim');
    const { MOVES } = await import('./moves');
    const ai = new FightAi(1, 'hard', 3, false, 3);
    let s = createFight();
    const used = new Set<string>();
    for (let i = 0; i < 3000 && s.winner === null; i++) {
      const inputs = ai.think(s);
      for (const x of inputs) if (x.kind === 'release') used.add(MOVES[x.move].limb);
      s = step(s, inputs);
    }
    expect(used.size).toBeGreaterThan(0);
    expect(used.has('handB')).toBe(false);
  });
});
