import { TypingSession } from '../typing/engine';
import { MOVE_IDS, MOVES, moveForWord, type MoveId } from './moves';
import { telegraphing, type FighterId, type FightInput, type FightState } from './sim';

/**
 * Turns typing one word into fight inputs, on top of the shared typing engine.
 * - Each correct key raises the charge (anticipation) to typed/length.
 * - A wrong key never loses charge: the cursor waits ('stop' mode) and the fighter just trembles.
 * - Finishing the word releases the attack. Power depends on accuracy only, never on speed.
 */
export class TypingAttack {
  readonly session: TypingSession;
  readonly move: MoveId;
  mistakes = 0;

  constructor(
    readonly word: string,
    readonly fighter: FighterId,
  ) {
    this.session = new TypingSession(word, 'stop');
    this.move = moveForWord(word);
  }

  get accuracy() {
    return this.word.length / (this.word.length + this.mistakes);
  }

  /** Feeds one key; returns the inputs to queue for the next tick. */
  key(key: string, t: number): FightInput[] {
    const e = this.session.input({ key, t });
    if (!e) return [];
    const { fighter, move } = this;
    if (e.kind === 'wrong') {
      this.mistakes++;
      return [{ fighter, kind: 'typo' }];
    }
    if (this.session.done) {
      // A long word typed clean ends on a launcher, so a juggle can follow.
      const launch = this.mistakes === 0 && this.word.trimEnd().length >= LAUNCH_LETTERS;
      return [
        {
          fighter,
          kind: 'release',
          move,
          power: powerFor(this.accuracy) * FINISHER_SHARE,
          ...(launch ? { launch } : {}),
        },
      ];
    }
    // Every correct letter throws a quick strike from a rotating set; the finished word lands its own move.
    const flurry = LETTER_MOVES[(this.session.pos - 1) % LETTER_MOVES.length]!;
    return [
      { fighter, kind: 'release', move: flurry, power: LETTER_POWER, light: true },
      { fighter, kind: 'charge', move, charge: this.session.pos / this.word.length },
    ];
  }
}

/** Strikes thrown by single letters, in turn, and their share of a jab's (lead hand) or cross's (rear hand) damage.
 * Hands only, alternating: a guard can cut a letter strike short, and a kick cut short snaps the leg down. A light
 * uppercut never launches. */
export const LETTER_MOVES: readonly MoveId[] = ['jab', 'cross', 'hook', 'uppercut'];
export const LETTER_POWER = 0.2;
/** A word this long or longer, typed without a mistake, launches the foe. */
export const LAUNCH_LETTERS = 5;
/** Special moves on the number keys 1–4, uses of each per run, and their power. */
export const SPECIAL_MOVES: readonly MoveId[] = ['uppercut', 'roundhouse', 'flyingKick', 'flyingPunch'];
export const SPECIAL_USES = 3;
export const SPECIAL_POWER = 0.6;
/** The finisher's share of its move's damage: the letters before it already dealt the rest. */
export const FINISHER_SHARE = 0.35;

/**
 * Everything one typing fighter does: an attack word always in progress, and a short defence word that takes
 * over the keyboard while the opponent telegraphs an attack.
 * Finishing the defence word raises the guard and holds it until the threat is over; finishing it without a
 * typo also slips the attack with a dodge at the moment it is thrown, which opens a counter window.
 */
/** Inline defence: how many letters of the text ahead answer a threat. Short, so it can beat the strike. */
export const DEFENSE_CHARS = 3;

export class TypingFighter {
  attack: TypingAttack;
  /** `from`: in inline mode, where in the attack word the defence starts (0 otherwise). */
  defense: { session: TypingSession; mistakes: number; from: number } | null = null;
  /** How this threat is being answered once the defence word is done. */
  private answer: 'block' | 'dodge' | null = null;
  /** A defence word the threat ended before it was finished: it comes back for the next threat. */
  private spare: string | null = null;
  /** For results: every key, wrong keys, and finished attack words. */
  keys = 0;
  mistakes = 0;
  words = 0;
  /** Uses left of each special move (SPECIAL_MOVES). */
  specials = SPECIAL_MOVES.map(() => SPECIAL_USES);

  constructor(
    readonly fighter: FighterId,
    /**
     * Without `defense`, defence is inline: the next DEFENSE_CHARS letters of the word being typed are the
     * defence, and they still count toward that word, so the text reads straight through.
     */
    private readonly nextWord: { attack: () => string; defense?: () => string },
  ) {
    this.attack = new TypingAttack(nextWord.attack(), fighter);
  }

  /** Call once per tick, before `step`: opens and closes the defence prompt and holds the chosen defence. */
  update(s: Readonly<FightState>): FightInput[] {
    const me = s.fighters[this.fighter];
    const foe = s.fighters[this.fighter === 0 ? 1 : 0];
    const fighter = this.fighter;
    if (s.winner !== null || !telegraphing(foe)) {
      const d = this.defense;
      const out: FightInput[] = [];
      if (d && this.nextWord.defense) this.spare = d.session.target;
      else if (d) out.push(...this.absorb(d.session.target.slice(0, d.session.pos)));
      this.defense = null;
      this.answer = null;
      return out;
    }
    const out: FightInput[] = [];
    if (!this.defense && !this.answer && me.action.kind !== 'ko') {
      const a = this.attack;
      const inline = !this.nextWord.defense;
      this.defense = {
        session: new TypingSession(
          inline
            ? a.word.slice(a.session.pos, a.session.pos + DEFENSE_CHARS)
            : (this.spare ?? this.nextWord.defense!()),
          'stop',
        ),
        mistakes: 0,
        from: inline ? a.session.pos : 0,
      };
      this.spare = null;
      // Drop the half-typed coil: the body turns to face the threat instead of holding a stale windup.
      if (inline) out.push({ fighter, kind: 'cancel' });
    }
    if (!this.answer) return out;
    out.push({ fighter, kind: this.answer === 'dodge' && foe.action.kind === 'attack' ? 'dodge' : 'block' });
    return out;
  }

  key(key: string, t: number): FightInput[] {
    const d = this.defense;
    const s = (d ?? this.attack).session;
    const want = s.target[s.pos];
    // Number keys throw a special move, unless the text itself asks for that digit.
    const slot = '1234'.indexOf(key);
    if (key.length === 1 && slot >= 0 && want !== key) {
      if (!this.specials[slot]) return [];
      this.specials[slot]--;
      return [{ fighter: this.fighter, kind: 'release', move: SPECIAL_MOVES[slot]!, power: SPECIAL_POWER }];
    }
    // Case doesn't matter in a fight: Shift is a slow reach mid-combo.
    if (want && key !== want && key.toLowerCase() === want.toLowerCase()) key = want;
    if (d) {
      const e = d.session.input({ key, t });
      if (!e) return [];
      this.keys++;
      if (e.kind === 'wrong') {
        this.mistakes++;
        d.mistakes++;
        return [{ fighter: this.fighter, kind: 'typo' }];
      }
      if (!d.session.done) return [];
      this.answer = d.mistakes === 0 ? 'dodge' : 'block';
      this.defense = null;
      const out: FightInput[] = [{ fighter: this.fighter, kind: 'block' }];
      // Inline: the defence letters are part of the word, so they carry on into the attack (maybe a counter).
      if (!this.nextWord.defense) out.push(...this.absorb(d.session.target));
      return out;
    }
    const a = this.attack;
    const before = a.mistakes;
    const out = a.key(key, t);
    if (out.length) this.keys++;
    this.mistakes += a.mistakes - before;
    if (a.session.done) {
      this.words++;
      this.attack = new TypingAttack(this.nextWord.attack(), this.fighter);
    }
    return out;
  }

  /** Inline: replays letters typed as defence onto the attack word; only the latest charge or release matters. */
  private absorb(letters: string): FightInput[] {
    let last: FightInput[] = [];
    for (const ch of letters) {
      last = this.attack.key(ch, 0);
      if (this.attack.session.done) {
        this.words++;
        const released = last;
        this.attack = new TypingAttack(this.nextWord.attack(), this.fighter);
        return released;
      }
    }
    return last;
  }

  get accuracy() {
    return this.keys ? (this.keys - this.mistakes) / this.keys : 1;
  }
}

/**
 * Word sources for typing combat. Attack words are spread evenly over every move's length band, so all six moves
 * come up (common words alone are mostly short jabs). Defence words are short: 3–4 letters.
 */
export function wordPickers(words: readonly string[], rng: () => number) {
  const letters = words.filter((w) => /^[a-z]+$/.test(w));
  const ids = MOVE_IDS.filter((id) => Number.isFinite(MOVES[id].minLetters)).sort(
    (a, b) => MOVES[a].minLetters - MOVES[b].minLetters,
  );
  const bands = ids.map((id, i) => {
    const max = i + 1 < ids.length ? MOVES[ids[i + 1]!].minLetters : Infinity;
    return letters.filter((w) => w.length >= MOVES[id].minLetters && w.length < max);
  });
  const short = letters.filter((w) => w.length >= 3 && w.length <= 4);
  const pick = (pool: readonly string[], fallback: string) =>
    pool[Math.floor(rng() * pool.length)] ?? fallback;
  return {
    attack: () => pick(bands[Math.floor(rng() * bands.length)]!, 'jab'),
    defense: () => pick(short, 'duck'),
  };
}

/** Gentle accuracy scaling: a perfect word hits at 100 %, and even a very messy one keeps 70 %. */
export const powerFor = (accuracy: number) => 0.7 + 0.3 * Math.max(0, Math.min(1, accuracy));
