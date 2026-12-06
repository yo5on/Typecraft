import { describe, expect, it } from 'vitest';
import { createFight, step, WEAPON_REACH, type FightInput, type FightState } from './sim';

/** Lets idle fighters walk to their preferred distance. */
function settle(s: FightState) {
  for (let i = 0; i < 240; i++) s = step(s);
  return s;
}

/** Starts one attack (optionally changing the state once it's under way) and reports whether it landed. */
function lands(s: FightState, input: FightInput, tweak?: (s: FightState) => void) {
  s = step(s, [input]);
  tweak?.(s);
  for (let i = 0; i < 90; i++) {
    s = step(s);
    if (s.events.some((e) => e.kind === 'hit')) return true;
  }
  return false;
}

describe('weapons', () => {
  it('armed fighters stand back at their weapon range', () => {
    const plain = settle(createFight({ gap: 2 }));
    const armed = createFight({ gap: 2 });
    armed.fighters[1].weapon = 'spear';
    const s = settle(armed);
    const gap = (x: FightState) => Math.abs(x.fighters[1].x - x.fighters[0].x);
    expect(gap(plain)).toBeCloseTo(1, 1);
    expect(gap(s)).toBeCloseTo(1 + 0.6 * WEAPON_REACH.spear, 1);
  });

  it('a spear jab lands from range, and the unarmed player still reaches back', () => {
    const s = createFight({ gap: 2 });
    s.fighters[1].weapon = 'spear';
    const ready = settle(s);
    expect(lands(ready, { fighter: 1, kind: 'attack', move: 'jab' })).toBe(true);
    expect(lands(ready, { fighter: 0, kind: 'attack', move: 'jab' })).toBe(true);
    // Same spacing and no step-in, but the weapon gone once the swing started: the bare fist falls short.
    expect(
      lands(ready, { fighter: 1, kind: 'attack', move: 'jab' }, (x) => (x.fighters[1].weapon = null)),
    ).toBe(false);
  });
});
