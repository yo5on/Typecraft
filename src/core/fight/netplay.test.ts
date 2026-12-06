import { describe, expect, it } from 'vitest';
import { seededRng } from '../textgen/generate';
import { sanitizeGuest, SYNC_TICKS, VersusGuest, VersusHost, type NetMsg } from './netplay';
import { TypingFighter } from './typingAttack';

const words = () => {
  const list = ['strike', 'jab', 'roundhouse', 'kick', 'fast', 'thunder'];
  let i = 0;
  return { attack: () => list[i++ % list.length]! };
};

describe('online versus', () => {
  it('keeps host and guest in the same state through JSON, across resyncs', () => {
    const wire = (m: NetMsg) => JSON.parse(JSON.stringify(m)) as NetMsg;
    const guest = new VersusGuest();
    const host = new VersusHost((m) => guest.receive(wire(m)));
    const p1 = new TypingFighter(0, words());
    const p2 = new TypingFighter(1, words());
    const rng = seededRng(7);
    const typed = (f: TypingFighter) => {
      const s = (f.defense ?? f.attack).session;
      // Mostly correct keys, some typos.
      return rng() < 0.3 ? (rng() < 0.85 ? s.target[s.pos]! : 'z') : null;
    };
    for (let t = 0; t < SYNC_TICKS * 10 + 7; t++) {
      const k1 = typed(p1);
      const local = [...p1.update(host.sim), ...(k1 ? p1.key(k1, t) : [])];
      const k2 = typed(p2);
      host.receive(wire({ t: 'in', inputs: [...p2.update(guest.sim), ...(k2 ? p2.key(k2, t) : [])] }));
      host.tick(local);
      while (guest.advance());
      expect(guest.sim.tick).toBe(host.sim.tick);
    }
    expect(host.sim.fighters[0].hp + host.sim.fighters[1].hp).toBeLessThan(200);
    expect(JSON.parse(JSON.stringify(guest.sim))).toEqual(JSON.parse(JSON.stringify(host.sim)));
  });

  it('holds the fight for both while either tab is hidden', () => {
    const guest = new VersusGuest();
    const host = new VersusHost((m) => guest.receive(m));
    host.receive({ t: 'away', on: true });
    expect([host.paused, guest.paused]).toEqual([true, true]);
    host.setAway(0, true);
    host.receive({ t: 'away', on: false });
    expect([host.paused, guest.paused]).toEqual([true, true]);
    host.setAway(0, false);
    expect([host.paused, guest.paused]).toEqual([false, false]);
  });

  it('drops guest inputs that could cheat or break the sim', () => {
    expect(
      sanitizeGuest([
        { fighter: 0, kind: 'block' },
        { fighter: 1, kind: 'attack', move: 'jab', power: 999 },
        { kind: 'release', move: 'nope', power: 1 },
        { kind: 'release', move: 'jab', power: 999, light: 'yes' },
        { kind: 'charge', move: 'jab', charge: -5 },
        null,
        'x',
      ]),
    ).toEqual([
      { fighter: 1, kind: 'block' },
      { fighter: 1, kind: 'release', move: 'jab', power: 0.6 },
      { fighter: 1, kind: 'charge', move: 'jab', charge: 0 },
    ]);
    expect(sanitizeGuest({ length: 5 })).toEqual([]);
    expect(sanitizeGuest(Array(100).fill({ kind: 'typo' }))).toHaveLength(12);
  });
});
