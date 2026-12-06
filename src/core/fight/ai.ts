import { seededRng } from '../textgen/generate';
import { weaponFor, weaponPower } from './gauntlet';
import { MOVES, type MoveId } from './moves';
import { telegraphing, type FighterId, type FightInput, type FightState } from './sim';
import { LETTER_MOVES, LETTER_POWER } from './typingAttack';

export type Difficulty = 'easy' | 'normal' | 'hard';

export interface Level {
  /** Ticks between seeing an attack coming and reacting to it. */
  reaction: number;
  /** Chance to defend a telegraphed attack, and the share of those defences upgraded to a dodge. */
  defend: number;
  dodge: number;
  /** Ticks the AI spends charging an attack. It charges like a typist, so the player always sees it coming. */
  charge: number;
  /** Rest between attacks, in ticks. */
  rest: [number, number];
  /** Chance to punish right after its own block or dodge. */
  counter: number;
  /** Attack power: below 1 like a messy typist; above 1 makes up for the player's launches and full knockback. */
  power: number;
  /** Share of heavy moves. */
  heavy: number;
}

export const AI_LEVELS: Record<Difficulty, Level> = {
  easy: {
    reaction: 24,
    defend: 0.2,
    dodge: 0.2,
    charge: 100,
    rest: [80, 150],
    counter: 0.2,
    power: 0.8,
    heavy: 0.25,
  },
  normal: {
    reaction: 12,
    defend: 0.55,
    dodge: 0.4,
    charge: 65,
    rest: [35, 75],
    counter: 0.6,
    power: 1.1,
    heavy: 0.5,
  },
  hard: {
    reaction: 6,
    defend: 0.7,
    dodge: 0.5,
    charge: 55,
    rest: [25, 55],
    counter: 0.85,
    power: 1.3,
    heavy: 0.65,
  },
};

/** Gauntlet scaling: each tier hits harder, attacks sooner and defends more. Capped so late enemies stay beatable. */
export function scaleLevel(L: Level, tier: number): Level {
  const k = Math.max(0, Math.min(tier, 12));
  const f = 0.93 ** k;
  return {
    reaction: Math.max(4, Math.round(L.reaction * f)),
    defend: Math.min(0.85, L.defend + 0.03 * k),
    dodge: L.dodge,
    charge: Math.max(30, Math.round(L.charge * f)),
    rest: [Math.round(L.rest[0] * f), Math.round(L.rest[1] * f)],
    counter: Math.min(0.95, L.counter + 0.03 * k),
    power: Math.min(1.8, L.power * (1 + 0.06 * k) * weaponPower(tier)),
    heavy: Math.min(0.85, L.heavy + 0.03 * k),
  };
}

const LIGHT: MoveId[] = ['jab', 'cross'];
// Flying attacks are listed twice, so about half of the heavy attacks take off.
const HEAVY: MoveId[] = [
  'hook',
  'frontKick',
  'uppercut',
  'roundhouse',
  'flyingPunch',
  'flyingKick',
  'flyingPunch',
  'flyingKick',
];
/** While charging, the AI throws a letter strike this often (ticks), like a typist hitting keys (~5 a second). */
const LETTER_TICKS = 12;
/** Gives up holding a guard against a charge that never comes after this long. */
const PATIENCE = 150;
/** Ticks before the first attack, so the player can read the prompt and start typing. */
const OPENING_REST = 180;
/** Share of attack openings the AI spends jumping over the player instead, and the pause after landing. */
const JUMP_CHANCE = 0.12;
const JUMP_REST = 70;

/**
 * A simple opponent. It only sends the same inputs a player can, and it is deterministic for a given seed and
 * fight, so AI fights replay exactly.
 *
 * - Attacks by charging then releasing, exactly like typing a word, so every attack is telegraphed.
 * - Reads the opponent's charge: after its reaction time it may raise its guard and hold it, and at the moment
 *   of release it may upgrade the guard to a dodge.
 * - After a successful block or dodge it may counterattack with a quick move.
 * - Distance is kept by the sim's footwork: the AI walks in after knockback or a dodge.
 *
 * Relaxed pacing: it charges 1.8× more slowly and rests 1.6× longer between attacks, so there is time to read
 * every attack and answer it.
 */
export class FightAi {
  private rng: () => number;
  /** Separate from `rng`, so adding jumps left every other decision as it was. */
  private jumpRng: () => number;
  private plan: { move: MoveId; t: number; dur: number } | null = null;
  private rest: number;
  private seen = 0;
  private defend: 'block' | 'dodge' | null = null;
  private guarded = 0;
  private counterRolled = false;
  private readonly L: Level;
  private readonly light: readonly MoveId[];
  private readonly heavy: readonly MoveId[];
  private readonly letters: readonly MoveId[];

  constructor(
    readonly fighter: FighterId,
    readonly level: Difficulty,
    seed: number,
    readonly relaxed = false,
    /** Gauntlet tier: 0 is the plain difficulty, each tier above is stronger. */
    tier = 0,
  ) {
    this.L = scaleLevel(AI_LEVELS[level], tier);
    // An armed enemy swings its weapon (lead hand) instead of punching with the empty rear hand.
    const usable = (ms: readonly MoveId[]) =>
      weaponFor(tier) ? ms.filter((m) => MOVES[m].limb !== 'handB') : ms;
    this.light = usable(LIGHT);
    this.heavy = usable(HEAVY);
    this.letters = usable(LETTER_MOVES);
    this.rng = seededRng(seed);
    this.jumpRng = seededRng(seed ^ 0x2545f491);
    this.rest = OPENING_REST;
  }

  /** Call once per tick, before `step`; returns this tick's inputs. */
  think(s: Readonly<FightState>): FightInput[] {
    const me = s.fighters[this.fighter];
    const foe = s.fighters[this.fighter === 0 ? 1 : 0];
    if (s.winner !== null || s.hitstop > 0 || me.action.kind === 'ko') return [];
    const L = this.L;
    const fighter = this.fighter;
    const out: FightInput[] = [];

    // Defence: notice the threat, react after a delay, hold the guard while it lasts.
    const threat =
      telegraphing(foe) &&
      ((foe.action.kind === 'attack' && !foe.action.light) || (foe.prep?.charge ?? 0) >= 0.4);
    if (!threat) {
      this.seen = 0;
      this.defend = null;
      this.guarded = 0;
    } else if (++this.seen === L.reaction) {
      this.defend = this.rng() < L.defend ? (this.rng() < L.dodge ? 'dodge' : 'block') : null;
      if (this.defend && this.plan) {
        this.plan = null;
        out.push({ fighter, kind: 'cancel' });
      }
    }
    if (this.defend && ++this.guarded > PATIENCE) this.defend = null;
    if (this.defend) {
      // Dodge the word's finisher, not the letter jabs before it.
      const released = foe.action.kind === 'attack' && !foe.action.light;
      out.push({ fighter, kind: released && this.defend === 'dodge' ? 'dodge' : 'block' });
      return out;
    }

    // Counter: a quick light move right after its own block or dodge.
    if (me.counter > 0 && !this.counterRolled && me.action.kind === 'idle') {
      this.counterRolled = true;
      if (this.rng() < L.counter) this.plan = { move: this.pick(this.light), t: 0, dur: 6 };
    }
    if (me.counter === 0) this.counterRolled = false;

    const idle = me.action.kind === 'idle';
    if (idle && this.rest > 0) this.rest--;
    // Now and then it hops over the player instead of attacking, so the fight changes sides.
    if (!this.plan && idle && this.rest <= 0 && foe.action.kind !== 'ko' && this.jumpRng() < JUMP_CHANCE) {
      this.rest = JUMP_REST;
      out.push({ fighter, kind: 'jump' });
      return out;
    }
    if (!this.plan && idle && this.rest <= 0 && foe.action.kind !== 'ko') {
      const heavy = this.rng() < L.heavy;
      this.plan = {
        move: this.pick(heavy ? this.heavy : this.light),
        t: 0,
        dur: Math.round(
          L.charge * (this.relaxed ? 1.8 : 1) * (heavy ? 1.2 : 0.8) * (0.85 + this.rng() * 0.3),
        ),
      };
    }

    if (this.plan) {
      const p = this.plan;
      // Charging pauses while stunned, like a typist who keeps the word but can't throw it yet. Its own letter
      // strikes don't pause it: they are the word being typed.
      if (idle || (me.action.kind === 'attack' && me.action.light)) p.t++;
      const every = Math.round(LETTER_TICKS * (this.relaxed ? 1.8 : 1));
      if (p.t >= p.dur) {
        // A heavy attack launches like a player's clean word, so both sides can juggle.
        out.push({
          fighter,
          kind: 'release',
          move: p.move,
          power: L.power,
          ...(this.heavy.includes(p.move) ? { launch: true } : {}),
        });
        this.plan = null;
        const [lo, hi] = L.rest;
        this.rest = Math.round(lo + this.rng() * (hi - lo)) * (this.relaxed ? 1.6 : 1);
      } else {
        if (idle && p.dur > every && p.t > 0 && p.t % every === 0) {
          const move = this.letters[(p.t / every) % this.letters.length]!;
          out.push({ fighter, kind: 'release', move, power: LETTER_POWER * L.power, light: true });
        }
        out.push({ fighter, kind: 'charge', move: p.move, charge: p.t / p.dur });
      }
    }
    return out;
  }

  private pick(from: readonly MoveId[]): MoveId {
    return from[Math.floor(this.rng() * from.length)] ?? from[0]!;
  }
}
