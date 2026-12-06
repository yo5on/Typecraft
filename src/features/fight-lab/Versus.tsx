import type { DataConnection, Peer } from 'peerjs';
import { useEffect, useRef, useState } from 'preact/hooks';
import { navigate } from '../../app/router';
import { settings } from '../../app/state';
import { roomCode, VersusGuest, VersusHost, type NetMsg } from '../../core/fight/netplay';
import { MAX_HP, TICK_HZ, type FighterId, type FightInput, type FightState } from '../../core/fight/sim';
import { DEFENSE_CHARS, TypingFighter } from '../../core/fight/typingAttack';
import { seededRng } from '../../core/textgen/generate';
import { Button } from '../../ui/components/controls';
import { Screen } from '../../ui/components/Screen';
import { arenaFor } from '../../ui/fight/arenas';
import { cameraScale, FightRenderer, GROUND, SKINS } from '../../ui/fight/renderer';
import { FightSfx } from '../../ui/fight/sfx';
import { useTypingKeys } from '../../ui/typing/useTypingKeys';
import { FightPrompt, HpBar, sentencePickers, upcoming } from './FightLab';
import s from './FightLab.module.css';

/**
 * Fight a friend online: one player opens a room and reads out its code, the other joins with it. Peers connect
 * directly over WebRTC; the public PeerJS server only introduces them.
 */
const TICK = 1 / TICK_HZ;
const HEADROOM_M = 2.4;
/** Peer IDs on the shared PeerJS server are this prefix plus the room code. */
const PREFIX = 'fx-duel-';
/** Host ticks the guest may fall behind before it fast-forwards. */
const MAX_LAG = 4;

type Phase =
  | { kind: 'lobby'; error?: string }
  | { kind: 'waiting'; code: string }
  | { kind: 'connecting' }
  | { kind: 'fight' }
  | { kind: 'left' };

interface Hud {
  hp: [number, number];
  combo: [number, number];
  winner: FightState['winner'];
  paused: boolean;
}

function newTyping(me: FighterId) {
  const words = sentencePickers(seededRng(Date.now() >>> 0));
  return { player: new TypingFighter(me, words), line: words.line };
}

export function Versus() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const promptRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'lobby' });
  const [code, setCode] = useState('');
  const [hud, setHud] = useState<Hud>({ hp: [MAX_HP, MAX_HP], combo: [0, 0], winner: null, paused: false });
  const [, rerender] = useState(0);

  const net = useRef({
    peer: null as Peer | null,
    conn: null as DataConnection | null,
    host: null as VersusHost | null,
    guest: null as VersusGuest | null,
    me: 0 as FighterId,
    typing: newTyping(0),
    renderer: new FightRenderer(),
    queue: [] as FightInput[],
    outbox: [] as FightInput[],
    sfx: new FightSfx(),
  });

  const sim = () => (net.current.host ?? net.current.guest)?.sim;

  // Leave the room when the screen closes.
  useEffect(() => () => net.current.peer?.destroy(), []);

  function reset(me: FighterId) {
    const n = net.current;
    n.me = me;
    n.typing = newTyping(me);
    n.renderer = new FightRenderer();
    n.queue = [];
    n.outbox = [];
    setHud((h) => ({ hp: [MAX_HP, MAX_HP], combo: [0, 0], winner: null, paused: h.paused }));
  }

  function bind(conn: DataConnection) {
    const n = net.current;
    n.conn = conn;
    conn.on('data', (d) => {
      const m = d as NetMsg;
      if (n.host) n.host.receive(m);
      else if (n.guest) {
        if (m?.t === 'start') reset(1);
        n.guest.receive(m);
      }
    });
    conn.on('close', () => setPhase({ kind: 'left' }));
  }

  async function host() {
    setPhase({ kind: 'connecting' });
    const { Peer } = await import('peerjs');
    const room = roomCode();
    const peer = new Peer(PREFIX + room);
    net.current.peer = peer;
    peer.on('open', () => setPhase({ kind: 'waiting', code: room }));
    peer.on('connection', (conn) => {
      if (net.current.conn) return void conn.close(); // the room holds two
      bind(conn);
      conn.on('open', () => {
        reset(0);
        net.current.host = new VersusHost((m) => conn.open && conn.send(m));
        net.current.host.restart();
        setPhase({ kind: 'fight' });
      });
    });
    peer.on('error', (e) =>
      fail(e.type === 'unavailable-id' ? 'That room code is taken, try again.' : e.message),
    );
  }

  async function join() {
    const room = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(room))
      return setPhase({ kind: 'lobby', error: 'A room code is 6 letters and numbers.' });
    setPhase({ kind: 'connecting' });
    const { Peer } = await import('peerjs');
    const peer = new Peer();
    net.current.peer = peer;
    peer.on('open', () => {
      const conn = peer.connect(PREFIX + room, { serialization: 'json', reliable: true });
      bind(conn);
      conn.on('open', () => {
        reset(1);
        net.current.guest = new VersusGuest();
        setPhase({ kind: 'fight' });
      });
    });
    peer.on('error', (e) => fail(e.type === 'peer-unavailable' ? 'No room with that code.' : e.message));
  }

  function fail(error: string) {
    leave();
    setPhase({ kind: 'lobby', error });
  }

  function leave() {
    const n = net.current;
    n.peer?.destroy();
    n.peer = n.conn = n.host = n.guest = null;
  }

  const fighting = phase.kind === 'fight';

  useEffect(() => {
    if (!fighting) return;
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;
    const prompt = promptRef.current!;
    let top = 0;
    // Same framing as the solo fight: the text sits just above the fighters' heads.
    const fit = () => {
      const dpr = Math.min(2, devicePixelRatio || 1);
      canvas.width = Math.round(canvas.clientWidth * dpr);
      canvas.height = Math.round(canvas.clientHeight * dpr);
      const { clientWidth: w, clientHeight: h } = canvas;
      const ph = prompt.offsetHeight;
      top = Math.min(0.6, ph / Math.max(1, h));
      const y = Math.max(0, Math.round(h * GROUND - HEADROOM_M * cameraScale(w, h, top) - ph));
      canvas.parentElement!.style.setProperty('--prompt-top', `${y}px`);
      canvas.parentElement!.style.setProperty('--prompt-h', `${y + ph}px`);
    };
    const ro = new ResizeObserver(fit);
    ro.observe(canvas);
    ro.observe(prompt);
    fit();

    const n = net.current;
    const after = (st: FightState) => {
      n.renderer.tick(st);
      n.sfx.play(st, settings.value.sfx, {});
    };
    const tick = () => {
      if (n.host) {
        n.host.tick([...n.queue.splice(0), ...n.typing.player.update(n.host.sim)]);
        after(n.host.sim);
        return;
      }
      const g = n.guest!;
      // Follow the host one tick per frame tick, skipping ahead if packets bunched up.
      do {
        if (!g.advance()) return;
        after(g.sim);
        n.outbox.push(...n.typing.player.update(g.sim));
      } while (g.buffered > MAX_LAG);
    };
    let acc = 0;
    let last = performance.now();
    let raf = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      acc = n.host?.paused ? 0 : acc + Math.min(0.1, (now - last) / 1000);
      last = now;
      while (acc >= TICK) {
        tick();
        acc -= TICK;
      }
      if (n.guest && n.outbox.length && n.conn?.open) n.conn.send({ t: 'in', inputs: n.outbox.splice(0) });
      const st = sim();
      if (!st) return;
      const motion = document.documentElement.dataset.motion === 'reduce' ? 0 : 1;
      n.renderer.draw(ctx, st, n.host ? acc / TICK : 1, {
        skin: SKINS[0]!,
        skeleton: false,
        hitboxes: false,
        top,
        shake: settings.value.shake * motion,
        flash: settings.value.flash,
        colors: { 1: '#4fc3ff' },
        arena: arenaFor(0),
        weapons: {},
      });
      const [a, b] = st.fighters;
      const paused = (n.host ?? n.guest)?.paused ?? false;
      setHud((h) =>
        h.hp[0] === a.hp &&
        h.hp[1] === b.hp &&
        h.combo[0] === a.combo &&
        h.combo[1] === b.combo &&
        h.winner === st.winner &&
        h.paused === paused
          ? h
          : { hp: [a.hp, b.hp], combo: [a.combo, b.combo], winner: st.winner, paused },
      );
    };
    raf = requestAnimationFrame(frame);
    const unlock = () => n.sfx.unlock();
    addEventListener('keydown', unlock, true);
    addEventListener('pointerdown', unlock, true);
    // Hold the fight for both players while either has the tab hidden.
    const onVisibility = () => {
      if (n.host) n.host.setAway(0, document.hidden);
      else if (n.conn?.open) n.conn.send({ t: 'away', on: document.hidden } satisfies NetMsg);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      removeEventListener('keydown', unlock, true);
      removeEventListener('pointerdown', unlock, true);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [fighting]);

  const n = net.current;
  const over = hud.winner !== null;
  const player = n.typing.player;
  const tapToType = useTypingKeys(fighting && !over && !hud.paused, {
    onKey: (key, t) => {
      const out = key === ' ' ? [{ fighter: n.me, kind: 'jump' as const }] : player.key(key, t);
      (n.host ? n.queue : n.outbox).push(...out);
      rerender((x) => x + 1);
    },
    onTab: () => (n.host ? n.queue : n.outbox).push({ fighter: n.me, kind: 'jump' }),
  });

  const defense = player.defense;
  const me = n.me;
  const result = hud.winner === 'draw' ? 'Double K.O.' : hud.winner === me ? 'You win!' : 'Your friend wins';

  return (
    <Screen
      fill
      title="Fight a friend"
      onBack={() => {
        leave();
        navigate('fight');
      }}
    >
      {fighting || phase.kind === 'left' ? (
        <div class={s.layout}>
          <div class={s.stage}>
            <div class={s.hud}>
              <HpBar label={me === 0 ? 'You' : 'Friend'} hp={hud.hp[0]} max={MAX_HP} combo={hud.combo[0]} />
              <span class={`${s.fps} num`}>Online</span>
              <HpBar
                label={me === 1 ? 'You' : 'Friend'}
                hp={hud.hp[1]}
                max={MAX_HP}
                combo={hud.combo[1]}
                right
              />
            </div>
            <div class={s.canvasWrap}>
              <canvas ref={canvasRef} class={s.canvas} />
              <div ref={promptRef} class={`${s.prompt} ${defense ? s.defending : ''}`} aria-live="polite">
                {over || phase.kind === 'left' ? (
                  <span class={s.meta}>Fight over</span>
                ) : hud.paused ? (
                  <span class={s.meta}>Paused · waiting for both players to come back to the tab</span>
                ) : (
                  <>
                    <span class={s.tag}>
                      {tapToType
                        ? 'Tap here to type'
                        : defense
                          ? `Defend · next ${DEFENSE_CHARS} letters`
                          : 'Attack'}
                    </span>
                    <FightPrompt
                      text={upcoming(n.typing.line)}
                      pos={player.attack.session.pos + (defense?.session.pos ?? 0)}
                    />
                  </>
                )}
              </div>
              {(over || phase.kind === 'left') && (
                <div class={s.result} role="dialog" aria-label="Fight over">
                  <strong class={s.resultTitle}>{phase.kind === 'left' ? 'Your friend left' : result}</strong>
                  {phase.kind === 'left' ? (
                    <Button variant="primary" onClick={() => (leave(), setPhase({ kind: 'lobby' }))}>
                      Back to rooms
                    </Button>
                  ) : n.host ? (
                    <Button variant="primary" onClick={() => (reset(0), n.host!.restart())}>
                      Rematch
                    </Button>
                  ) : (
                    <span class={s.meta}>Waiting for the host to start a rematch…</span>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div class={s.lobby}>
          {phase.kind === 'waiting' ? (
            <>
              <p>Tell your friend this room code:</p>
              <strong class={`${s.code} num`} aria-label={`Room code ${[...phase.code].join(' ')}`}>
                {phase.code}
              </strong>
              <p class={s.meta}>Waiting for them to join…</p>
              <Button variant="ghost" onClick={() => (leave(), setPhase({ kind: 'lobby' }))}>
                Cancel
              </Button>
            </>
          ) : phase.kind === 'connecting' ? (
            <p class={s.meta}>Connecting…</p>
          ) : (
            <>
              <Button variant="primary" onClick={host}>
                Create a room
              </Button>
              <form
                class={s.join}
                onSubmit={(e) => {
                  e.preventDefault();
                  void join();
                }}
              >
                <label for="versus-code">Or join with a code</label>
                <input
                  id="versus-code"
                  class={s.codeInput}
                  value={code}
                  maxLength={6}
                  autoComplete="off"
                  spellcheck={false}
                  onInput={(e) => setCode(e.currentTarget.value.toUpperCase())}
                />
                <Button type="submit">Join</Button>
              </form>
              {phase.error && (
                <p class={s.hint} role="alert">
                  {phase.error}
                </p>
              )}
              <p class={s.hint}>
                You connect straight to your friend's browser; a public PeerJS server only introduces you.
                Some strict networks block this.
              </p>
            </>
          )}
        </div>
      )}
    </Screen>
  );
}
