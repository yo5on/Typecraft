import { MOVE_IDS, type MoveId } from './moves';
import { createFight, step, type FighterId, type FightInput, type FightState } from './sim';
import { SPECIAL_POWER } from './typingAttack';

/**
 * Online versus, host-authoritative. The host (fighter 0) runs the sim and sends each tick's inputs; the sim is
 * pure, so the guest (fighter 1) replays them to the same state. Every SYNC_TICKS the host sends the whole state
 * instead, which wipes out float drift between browsers. A tick message carries inputs or a state, never both, so
 * the guest sees every event exactly once.
 */
export type NetMsg =
  | { t: 'start' }
  | { t: 'tick'; inputs: FightInput[] }
  | { t: 'sync'; sim: FightState }
  /** Guest → host: inputs typed since the last message. */
  | { t: 'in'; inputs: FightInput[] }
  /** Guest → host: the guest's tab is hidden (or back). */
  | { t: 'away'; on: boolean }
  /** Host → guest: the fight is on hold because someone's tab is hidden. */
  | { t: 'paused'; on: boolean };

export const SYNC_TICKS = 30;
/** Fighters start in striking range, like the solo fight. */
export const VERSUS_GAP = 1.0;
/** Guest inputs kept per message and waiting per tick; a typist never comes close. */
const MAX_IN = 12;

const GUEST_KINDS = new Set(['charge', 'typo', 'release', 'cancel', 'block', 'dodge', 'jump']);
const isMove = (m: unknown): m is MoveId => (MOVE_IDS as readonly unknown[]).includes(m);
const clamp = (n: unknown, max: number) => (typeof n === 'number' && n >= 0 ? Math.min(n, max) : 0);

/**
 * The trust boundary: inputs from the guest only ever move fighter 1, never use the manual `attack` (its power is
 * unbounded), and carry bounded numbers. Anything malformed is dropped.
 */
export function sanitizeGuest(raw: unknown): FightInput[] {
  if (!Array.isArray(raw)) return [];
  const out: FightInput[] = [];
  for (const i of raw.slice(0, MAX_IN) as Record<string, unknown>[]) {
    if (!i || typeof i !== 'object' || !GUEST_KINDS.has(i.kind as string)) continue;
    const fighter = 1 as const;
    switch (i.kind) {
      case 'charge':
        if (isMove(i.move)) out.push({ fighter, kind: 'charge', move: i.move, charge: clamp(i.charge, 1) });
        break;
      case 'release':
        if (isMove(i.move))
          out.push({
            fighter,
            kind: 'release',
            move: i.move,
            power: clamp(i.power, SPECIAL_POWER),
            ...(i.light === true ? { light: true } : {}),
            ...(i.launch === true ? { launch: true } : {}),
          });
        break;
      case 'dodge':
      case 'jump':
        out.push({ fighter, kind: i.kind, ...(i.over === true ? { over: true } : {}) });
        break;
      default:
        out.push({ fighter, kind: i.kind as 'typo' | 'cancel' | 'block' });
    }
  }
  return out;
}

export class VersusHost {
  sim = createFight({ gap: VERSUS_GAP });
  private pending: FightInput[] = [];
  /** Whose tab is hidden; the fight holds while either is. */
  private away: [boolean, boolean] = [false, false];

  constructor(private readonly send: (m: NetMsg) => void) {}

  get paused() {
    return this.away[0] || this.away[1];
  }

  setAway(fighter: FighterId, on: boolean) {
    this.away[fighter] = on;
    this.send({ t: 'paused', on: this.paused });
  }

  receive(m: NetMsg) {
    if (m?.t === 'in') this.pending = [...this.pending, ...sanitizeGuest(m.inputs)].slice(-MAX_IN);
    else if (m?.t === 'away') this.setAway(1, m.on === true);
  }

  restart() {
    this.sim = createFight({ gap: VERSUS_GAP });
    this.pending = [];
    this.send({ t: 'start' });
  }

  /** One tick with the host's own inputs; returns every input applied. */
  tick(local: FightInput[]): FightInput[] {
    const inputs = [...local.filter((i) => i.fighter === 0), ...this.pending.splice(0)];
    this.sim = step(this.sim, inputs);
    this.send(this.sim.tick % SYNC_TICKS === 0 ? { t: 'sync', sim: this.sim } : { t: 'tick', inputs });
    return inputs;
  }
}

export class VersusGuest {
  sim = createFight({ gap: VERSUS_GAP });
  private buffer: NetMsg[] = [];
  paused = false;

  receive(m: NetMsg) {
    if (m?.t === 'paused') this.paused = m.on === true;
    else if (m?.t === 'start') {
      this.sim = createFight({ gap: VERSUS_GAP });
      this.buffer = [];
    } else if (m?.t === 'tick' || m?.t === 'sync') this.buffer.push(m);
  }

  get buffered() {
    return this.buffer.length;
  }

  /** Applies the next host tick; false when none has arrived yet. */
  advance(): boolean {
    const m = this.buffer.shift();
    if (!m) return false;
    this.sim = m.t === 'sync' ? m.sim : step(this.sim, (m as { inputs: FightInput[] }).inputs);
    return true;
  }
}

/** A short room code that is easy to read out: no 0/O or 1/I/L. */
export function roomCode(): string {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return [...crypto.getRandomValues(new Uint8Array(6))].map((b) => abc[b % abc.length]).join('');
}
