import type { MoveId } from './moves';
import type { FightEvent } from './sim';

/**
 * The player's style meter: rewards varied, clean, risky play and drains when idle, repetitive or hit.
 * Pure: fed the events of one tick and whether the player typoed in it. All numbers are starting values to tune.
 */
export const STYLE_RANKS = ['D', 'C', 'B', 'A', 'S'] as const;
export type StyleRank = (typeof STYLE_RANKS)[number];
export const RANK_POINTS = 100;
const MAX = RANK_POINTS * STYLE_RANKS.length;

const DECAY = 0.25; // per tick: an idle S drops a rank in ~7 s
const HIT = 20;
const LIGHT_HIT = 4; // per-letter flurry hits
const FRESH = 1.5; // a finisher not among the last few
const REPEAT = 0.5; // the same finisher twice in a row
const MEMORY = 3;
const COUNTER = 25;
const EVADE = 15;
const BLOCK = 5;
const KO = 30;
const LAUNCH = 10;
const AIR = 4; // per hit already taken in the current juggle
const TYPO = 8;
const GOT_HIT = RANK_POINTS; // getting hit costs a whole rank

export interface Style {
  points: number;
  /** Latest finishers, newest last. */
  recent: MoveId[];
}

export const createStyle = (): Style => ({ points: 0, recent: [] });

export function updateStyle(st: Style, events: readonly FightEvent[], typo: boolean): Style {
  let points = st.points - DECAY - (typo ? TYPO : 0);
  let recent = st.recent;
  for (const e of events) {
    if (e.kind === 'hit' && e.attacker === 0) {
      let gain = e.light ? LIGHT_HIT : HIT;
      if (!e.light) {
        gain *= recent.at(-1) === e.move ? REPEAT : recent.includes(e.move) ? 1 : FRESH;
        recent = [...recent, e.move].slice(-MEMORY);
      }
      points +=
        gain + Math.min(e.combo, 5) * 2 + (e.counter ? COUNTER : 0) + (e.launch ? LAUNCH : 0) + e.air * AIR;
    } else if (e.kind === 'hit') points -= GOT_HIT;
    else if (e.kind === 'evade' && e.fighter === 0) points += EVADE;
    else if (e.kind === 'block' && e.fighter === 0) points += BLOCK;
    else if (e.kind === 'ko' && e.fighter === 1) points += KO;
  }
  return { points: Math.max(0, Math.min(MAX, points)), recent };
}

/** The rank shown, or null while the meter is empty. */
export const styleRank = (points: number): StyleRank | null =>
  points <= 0 ? null : STYLE_RANKS[Math.min(STYLE_RANKS.length - 1, Math.floor(points / RANK_POINTS))]!;

/** Progress through the current rank, 0–1 (full at S). */
export const rankProgress = (points: number) =>
  points >= MAX - RANK_POINTS ? 1 : (points % RANK_POINTS) / RANK_POINTS;
