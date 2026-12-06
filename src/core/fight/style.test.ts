import { describe, expect, it } from 'vitest';
import type { MoveId } from './moves';
import type { FightEvent } from './sim';
import { createStyle, RANK_POINTS, styleRank, updateStyle, type Style } from './style';

const hit = (move: MoveId, over: Partial<Extract<FightEvent, { kind: 'hit' }>> = {}): FightEvent => ({
  kind: 'hit',
  attacker: 0,
  move,
  zone: 'head',
  at: { x: 0, y: 1 },
  damage: 8,
  heavy: false,
  dir: 1,
  combo: 1,
  counter: false,
  light: false,
  launch: false,
  air: 0,
  ...over,
});

const feed = (moves: MoveId[]) =>
  moves.reduce((st: Style, m) => updateStyle(st, [hit(m)], false), createStyle()).points;

describe('style meter', () => {
  it('pays more for varied finishers than for repeating one', () => {
    expect(feed(['jab', 'hook', 'uppercut', 'roundhouse'])).toBeGreaterThan(
      feed(['jab', 'jab', 'jab', 'jab']),
    );
  });

  it('drops a whole rank when the player is hit', () => {
    const st = { points: RANK_POINTS * 3 + 50, recent: [] };
    expect(styleRank(st.points)).toBe('A');
    expect(styleRank(updateStyle(st, [hit('jab', { attacker: 1 })], false).points)).toBe('B');
  });

  it('decays and costs points on a typo, never below empty', () => {
    const st = { points: 50, recent: [] };
    expect(updateStyle(st, [], true).points).toBeLessThan(updateStyle(st, [], false).points);
    expect(updateStyle(createStyle(), [], true).points).toBe(0);
    expect(styleRank(0)).toBeNull();
  });

  it('caps at S', () => {
    expect(styleRank(updateStyle({ points: 9999, recent: [] }, [], false).points)).toBe('S');
  });
});
