import { useEffect, useRef, useState } from 'preact/hooks';
import { navigate } from '../../app/router';
import { settings } from '../../app/state';
import { fightSentences } from '../../content/sentences/en-fight';
import { FightAi, type Difficulty } from '../../core/fight/ai';
import {
  enemyHp,
  HEAL,
  NEXT_ENEMY_TICKS,
  pointsFor,
  tierFor,
  WEAPON_NAMES,
  weaponFor,
} from '../../core/fight/gauntlet';
import { MOVE_IDS, MOVES, type MoveId } from '../../core/fight/moves';
import {
  createFight,
  MAX_HP,
  step,
  TICK_HZ,
  type FighterId,
  type FightInput,
  type FightState,
} from '../../core/fight/sim';
import { createStyle, rankProgress, styleRank, updateStyle, type Style } from '../../core/fight/style';
import { DEFENSE_CHARS, SPECIAL_MOVES, TypingFighter } from '../../core/fight/typingAttack';
import { seededRng } from '../../core/textgen/generate';
import { Button, Segmented, Toggle } from '../../ui/components/controls';
import { Screen } from '../../ui/components/Screen';
import { arenaFor } from '../../ui/fight/arenas';
import { cameraScale, FightRenderer, GROUND, SKINS } from '../../ui/fight/renderer';
import { FightSfx } from '../../ui/fight/sfx';
import { useTypingKeys } from '../../ui/typing/useTypingKeys';
import s from './FightLab.module.css';

/**
 * The Fight screen: a typing fight against the AI. With `dev`, it is the Fight Lab test bench, adding playback,
 * manual controls and debug views. Typing here never writes progress or stats.
 */
const SPEEDS = [0.1, 0.25, 0.5, 1, 2] as const;
const TICK = 1 / TICK_HZ;

/** Fighters start in striking range, like the reference game: the first letter already lands. */
const START_GAP = 1.0;
/** Ticks of slow motion after a knockout, and how slow. */
const KO_SLOWMO_TICKS = 45;
const KO_SLOWMO = 0.3;
/** A K.O. replay: ticks kept before the knockout, and after it (the fall). Under NEXT_ENEMY_TICKS. */
const REPLAY_BEFORE = 240;
const REPLAY_AFTER = 90;
/** Ticks a callout ("Counter!", "3 hit combo") stays up. */
const CALLOUT_TICKS = 50;
/** Metres above the floor kept clear under the text: a fighter plus a launch.  */
const HEADROOM_M = 2.4;

type Pace = 'realtime' | 'relaxed';
/** 'practice' is a sparring dummy that never attacks, so the fight cannot be lost. */
type Opponent = Difficulty | 'practice';

interface Hud {
  hp: [number, number];
  enemyMax: number;
  combo: [number, number];
  /** The run is over only when the player goes down; a beaten enemy is replaced. */
  over: boolean;
  winner: FightState['winner'];
  tick: number;
  counterReady: boolean;
  callout: string | null;
  score: number;
  kos: number;
  tier: number;
  /** Style points, rounded so the HUD doesn't re-render every tick. */
  style: number;
}

interface Match {
  sim: FightState;
  renderer: FightRenderer;
  player: TypingFighter;
  /** The running text being typed; each word is one attack or defence. */
  line: ReturnType<typeof sentencePickers>['line'];
  ai: FightAi | null;
  opts: { aiOn: boolean; level: Opponent; pace: Pace };
  maxCombo: number;
  style: Style;
  bestStyle: number;
  callout: { text: string; until: number } | null;
  score: number;
  kos: number;
  tier: number;
  /** Ticks across every enemy in this run, and when the next enemy walks in (null while one is fighting). */
  elapsed: number;
  nextAt: number | null;
  /** The last REPLAY_BEFORE states, and the clip being cut after a K.O. (frames so far, ticks still to add). */
  history: FightState[];
  cutting: { clip: Clip; left: number } | null;
  /** The player's latest knockout of an enemy, for watching again after the run. */
  lastKo: Clip | null;
  /** The fight holds still until the player's first key. */
  started: boolean;
}

/** A stretch of recorded states; the sim is pure, so drawing them again is the whole replay. */
interface Clip {
  frames: FightState[];
  tier: number;
}

/** A clip being played back: the frame shown, time carried to the next one, and the K.O. slow motion left. */
interface Replay {
  clip: Clip;
  i: number;
  acc: number;
  slowmo: number;
  renderer: FightRenderer;
}

/** Enemy body colour per tier, so a stronger enemy looks different. */
const TIER_COLORS = ['#ff8a3d', '#ff5d5d', '#c86bff', '#4fc3ff', '#ffd23f', '#3ddc84', '#ff3d8a'];
const enemyColor = (tier: number) => TIER_COLORS[tier % TIER_COLORS.length]!;

function makeAi(o: Match['opts'], seed: number, tier: number): FightAi | null {
  return o.aiOn && o.level !== 'practice'
    ? new FightAi(1, o.level, seed ^ 0x5f3759df, o.pace === 'relaxed', tier)
    : null;
}

/** Words of text kept ahead of the attack word. */
const KEEP = 40;

/**
 * An endless paragraph of real sentences, typed like Free Practice. Attack words are taken in order; a defence
 * takes over the rest of the word being typed (TypingFighter's inline mode), so the caret never jumps.
 */
export function sentencePickers(rng: () => number) {
  const line = { words: [] as string[], attackAt: -1 };
  // Shuffle bag: every sentence comes up once before any repeats, so each paragraph reads fresh.
  let bag: string[] = [];
  const next = () => {
    if (!bag.length) {
      bag = [...fightSentences];
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [bag[i], bag[j]] = [bag[j]!, bag[i]!];
      }
    }
    return bag.pop()!;
  };
  // shortcut: the text only grows (a few KB per long run), trim it if runs ever last for hours.
  const attack = () => {
    line.attackAt++;
    while (line.words.length <= line.attackAt + KEEP) line.words.push(...next().split(' '));
    // Space jumps, so a word ends on its last letter.
    return line.words[line.attackAt]!;
  };
  return { line, attack };
}

/** The attack word and the two after it: a defence can run on past the end of the attack word. */
export const upcoming = (l: Match['line']) => l.words.slice(l.attackAt, l.attackAt + 3).join(' ');

function newMatch(aiOn: boolean, level: Opponent, pace: Pace): Match {
  const seed = Date.now() >>> 0;
  const opts = { aiOn, level, pace };
  const words = sentencePickers(seededRng(seed));
  return {
    sim: createFight({ gap: START_GAP }),
    renderer: new FightRenderer(),
    player: new TypingFighter(0, words),
    line: words.line,
    ai: makeAi(opts, seed, 0),
    opts,
    maxCombo: 0,
    style: createStyle(),
    bestStyle: 0,
    callout: { text: 'Fight!', until: 60 },
    score: 0,
    kos: 0,
    tier: 0,
    elapsed: 0,
    nextAt: null,
    history: [],
    cutting: null,
    lastKo: null,
    started: false,
  };
}

/** The next enemy walks in: tier from the score so far, the player keeps their HP plus a small heal. */
function nextEnemy(m: Match) {
  const tier = tierFor(m.score);
  const sim = createFight({ gap: START_GAP });
  sim.fighters[0].hp = Math.min(MAX_HP, m.sim.fighters[0].hp + HEAL);
  sim.fighters[1].hp = enemyHp(tier);
  const armed = weaponFor(tier) !== weaponFor(m.tier) ? weaponFor(tier) : null;
  m.callout = {
    text: armed
      ? `Enemy ${m.kos + 1} has a${armed === 'axe' ? 'n' : ''} ${WEAPON_NAMES[armed]}!`
      : tier > m.tier
        ? `Enemy ${m.kos + 1} · Stronger!`
        : `Enemy ${m.kos + 1}`,
    until: 80,
  };
  m.sim = sim;
  m.tier = tier;
  m.ai = makeAi(m.opts, (Date.now() >>> 0) + m.kos, tier);
  sim.fighters[1].weapon = m.ai ? weaponFor(tier) : null;
  m.nextAt = null;
}

/** Blur radio inputs after a click so typing keys reach the fight again. */
const release = () => (document.activeElement as HTMLElement | null)?.blur();

export function FightLab({ dev = false }: { dev?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const promptRef = useRef<HTMLDivElement>(null);
  /** The last key typed, shown under the fight; `n` restarts its pop animation on every key. */
  const lastKey = useRef({ key: '', n: 0 });
  const rematchRef = useRef<HTMLButtonElement>(null);
  const queue = useRef<FightInput[]>([]);
  const sfx = useRef(new FightSfx());

  const [aiOn, setAiOn] = useState(true);
  const [level, setLevel] = useState<Opponent>('normal');
  const [pace, setPace] = useState<Pace>('realtime');
  const match = useRef<Match>(newMatch(aiOn, level, pace));

  const [speed, setSpeed] = useState<number>(1);
  const [paused, setPaused] = useState(false);
  const [skinId, setSkinId] = useState(SKINS[0]!.id);
  const [skeleton, setSkeleton] = useState(false);
  const [hitboxes, setHitboxes] = useState(false);
  const [typing, setTyping] = useState(true);
  const [attacker, setAttacker] = useState<FighterId>(1);
  const [fps, setFps] = useState(0);
  const [replaying, setReplaying] = useState(false);
  const [frameMs, setFrameMs] = useState(0);
  const [hud, setHud] = useState<Hud>(() => readHud(match.current));
  const [, rerender] = useState(0);

  // Everything the frame loop reads lives in one ref so the loop never restarts.
  const live = useRef({
    speed,
    paused,
    skinId,
    skeleton,
    hitboxes,
    typing,
    steps: 0,
    slowmo: 0,
    top: 0,
    replay: null as Replay | null,
  });
  live.current = { ...live.current, speed, paused, skinId, skeleton, hitboxes, typing };

  // The lab swaps the opponent mid-fight. The real Fight restarts, so an attack already under way can't land in Practice.
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    if (dev) {
      const m = match.current;
      m.opts = { aiOn, level, pace };
      m.ai = makeAi(m.opts, Date.now() >>> 0, m.tier);
      m.sim.fighters[1].weapon = m.ai ? weaponFor(m.tier) : null;
    } else rematch();
  }, [aiOn, level, pace]);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;
    const prompt = promptRef.current!;
    const fit = () => {
      const dpr = Math.min(2, devicePixelRatio || 1);
      canvas.width = Math.round(canvas.clientWidth * dpr);
      canvas.height = Math.round(canvas.clientHeight * dpr);
      // The camera frames the fighters below the text, and the text sits just above their heads (with room for
      // a launch), so the eye never travels far from the fight. Callouts and the style rank go under the text.
      const { clientWidth: w, clientHeight: h } = canvas;
      const ph = prompt.offsetHeight;
      const top = Math.min(0.6, ph / Math.max(1, h));
      live.current.top = top;
      const headroom = h * GROUND - HEADROOM_M * cameraScale(w, h, top);
      const y = Math.max(0, Math.round(headroom - ph));
      canvas.parentElement!.style.setProperty('--prompt-top', `${y}px`);
      canvas.parentElement!.style.setProperty('--prompt-h', `${y + ph}px`);
    };
    const ro = new ResizeObserver(fit);
    ro.observe(canvas);
    ro.observe(prompt);
    fit();

    let acc = 0;
    let last = performance.now();
    let frames = 0;
    let work = 0;
    let fpsAt = last;
    let raf = 0;
    const tick = () => {
      const m = match.current;
      const inputs = queue.current.splice(0);
      if (live.current.typing) inputs.push(...m.player.update(m.sim));
      if (m.ai) inputs.push(...m.ai.think(m.sim));
      m.sim = step(m.sim, inputs);
      if (!playerDown(m.sim)) {
        const typo = inputs.some((i) => i.fighter === 0 && i.kind === 'typo');
        m.style = updateStyle(m.style, m.sim.events, typo);
        m.bestStyle = Math.max(m.bestStyle, m.style.points);
      }
      m.renderer.tick(m.sim);
      sfx.current.play(m.sim, settings.value.sfx, { 1: m.ai ? weaponFor(m.tier) : null });
      // `step` returns a fresh state each tick, so keeping references is enough to record.
      m.history.push(m.sim);
      if (m.history.length > REPLAY_BEFORE) m.history.shift();
      if (m.cutting) {
        m.cutting.clip.frames.push(m.sim);
        if (--m.cutting.left <= 0 || playerDown(m.sim)) {
          m.lastKo = m.cutting.clip;
          m.cutting = null;
        }
      } else if (m.sim.events.some((e) => e.kind === 'ko' && e.fighter === 1) && !playerDown(m.sim))
        m.cutting = { clip: { frames: [...m.history], tier: m.tier }, left: REPLAY_AFTER };
      if (live.current.slowmo > 0) live.current.slowmo--;
      if (m.sim.events.some((e) => e.kind === 'ko')) live.current.slowmo = KO_SLOWMO_TICKS;
      // The clock stops at the player's K.O.; the sim only keeps running for the fall.
      if (!playerDown(m.sim)) m.elapsed++;
      if (!playerDown(m.sim)) m.score += pointsFor(m.sim.events);
      if (m.sim.winner === 0 && m.nextAt === null) {
        m.kos++;
        m.nextAt = m.elapsed + NEXT_ENEMY_TICKS;
      } else if (m.nextAt !== null && m.elapsed >= m.nextAt) nextEnemy(m);
      for (const e of m.sim.events) {
        if (e.kind === 'hit' && e.attacker === 0) m.maxCombo = Math.max(m.maxCombo, e.combo);
        const text =
          e.kind === 'hit' && e.counter
            ? 'Counter!'
            : e.kind === 'hit' && e.launch
              ? 'Launched!'
              : e.kind === 'hit' && e.combo >= 2
                ? `${e.combo} hit combo`
                : e.kind === 'block'
                  ? 'Blocked'
                  : e.kind === 'evade'
                    ? 'Dodged'
                    : e.kind === 'ko'
                      ? 'K.O.'
                      : null;
        if (text) m.callout = { text, until: m.sim.tick + CALLOUT_TICKS };
      }
    };
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const l = live.current;
      // Clamp, so returning to a hidden tab doesn't replay seconds of fight at once.
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const motion = document.documentElement.dataset.motion === 'reduce' ? 0 : 1;
      const r = l.replay;
      if (r) {
        // Replay: step through the recorded states with their own renderer (fresh trails and particles), slowing
        // down at the knockout like the live fight did.
        r.acc += dt * (r.slowmo > 0 ? KO_SLOWMO : 1);
        while (r.acc >= TICK && r.i < r.clip.frames.length - 1) {
          r.acc -= TICK;
          const f = r.clip.frames[++r.i]!;
          r.renderer.tick(f);
          sfx.current.play(f, settings.value.sfx, { 1: weaponFor(r.clip.tier) });
          if (r.slowmo > 0) r.slowmo--;
          if (f.events.some((e) => e.kind === 'ko')) r.slowmo = KO_SLOWMO_TICKS;
        }
        r.renderer.draw(ctx, r.clip.frames[r.i]!, Math.min(1, r.acc / TICK), {
          skin: SKINS.find((k) => k.id === l.skinId)!,
          skeleton: false,
          hitboxes: false,
          top: l.top,
          shake: settings.value.shake * motion,
          flash: settings.value.flash,
          colors: { 1: enemyColor(r.clip.tier) },
          arena: arenaFor(r.clip.tier),
          weapons: { 1: weaponFor(r.clip.tier) },
        });
        if (r.i >= r.clip.frames.length - 1) stopReplay();
        return;
      }
      if (!l.paused && match.current.started) acc += dt * l.speed * (l.slowmo > 0 ? KO_SLOWMO : 1);
      for (; l.steps > 0; l.steps--) tick();
      while (acc >= TICK) {
        tick();
        acc -= TICK;
      }
      const m = match.current;
      m.renderer.draw(ctx, m.sim, l.paused ? 1 : acc / TICK, {
        skin: SKINS.find((k) => k.id === l.skinId)!,
        skeleton: l.skeleton,
        hitboxes: l.hitboxes,
        top: l.top,
        shake: settings.value.shake * motion,
        flash: settings.value.flash,
        colors: { 1: enemyColor(m.tier) },
        arena: arenaFor(m.tier),
        weapons: { 1: m.ai ? weaponFor(m.tier) : null },
      });
      const next = readHud(m);
      setHud((h) => (sameHud(h, next) && (!l.paused || h.tick === next.tick) ? h : next));
      frames++;
      work += performance.now() - now;
      if (now - fpsAt >= 500) {
        setFps(Math.round((frames * 1000) / (now - fpsAt)));
        setFrameMs(Math.round((work / frames) * 100) / 100);
        frames = 0;
        work = 0;
        fpsAt = now;
      }
    };
    raf = requestAnimationFrame(frame);
    // Audio may only start after a user gesture.
    const unlock = () => sfx.current.unlock();
    addEventListener('keydown', unlock, true);
    addEventListener('pointerdown', unlock, true);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      removeEventListener('keydown', unlock, true);
      removeEventListener('pointerdown', unlock, true);
    };
  }, []);

  const over = hud.over;
  const player = match.current.player;
  const tapToType = useTypingKeys(typing && !over && !paused, {
    onKey: (key, t) => {
      match.current.started = true;
      lastKey.current = { key, n: lastKey.current.n + 1 };
      // Space jumps; up close it sometimes vaults over the enemy to its other side.
      if (key === ' ') queue.current.push({ fighter: 0, kind: 'jump' });
      else queue.current.push(...player.key(key, t));
      rerender((n) => n + 1);
    },
    onTab: () => {
      match.current.started = true;
      queue.current.push({ fighter: 0, kind: 'jump' });
    },
  });

  useEffect(() => {
    if (over && !replaying) rematchRef.current?.focus();
  }, [over, replaying]);

  function stopReplay() {
    live.current.replay = null;
    setReplaying(false);
  }

  function watchLastKo() {
    const clip = match.current.lastKo;
    if (!clip) return;
    live.current.replay = { clip, i: 0, acc: 0, slowmo: 0, renderer: new FightRenderer() };
    setReplaying(true);
  }

  function rematch() {
    match.current = newMatch(aiOn, level, pace);
    stopReplay();
    queue.current = [];
    setHud(readHud(match.current));
    release();
  }

  const manual = (input: FightInput) => {
    match.current.started = true;
    queue.current.push(input);
  };
  const defense = player.defense;
  const a = player.attack;

  return (
    <Screen
      fill
      title={dev ? 'Fight Lab' : 'Fight'}
      onBack={() => navigate('menu')}
      aside={dev ? <span class={s.dev}>DEV ONLY</span> : undefined}
    >
      <div class={s.layout}>
        <div class={s.stage}>
          <div class={s.hud}>
            <HpBar label="You" hp={hud.hp[0]} max={MAX_HP} combo={hud.combo[0]} />
            <span class={`${s.fps} num`}>
              Score {hud.score} · KOs {hud.kos}
              {dev && ` · ${fps} fps · ${frameMs} ms`}
            </span>
            <HpBar
              label={
                !aiOn
                  ? 'P2'
                  : level === 'practice'
                    ? `Dummy ${hud.kos + 1}`
                    : `Enemy ${hud.kos + 1} · Lv ${hud.tier + 1}`
              }
              hp={hud.hp[1]}
              max={hud.enemyMax}
              combo={hud.combo[1]}
              right
            />
          </div>
          <div class={s.canvasWrap}>
            <canvas ref={canvasRef} class={s.canvas} />
            {/* Over the top of the arena, so the text and the fight are in view together. */}
            <div ref={promptRef} class={`${s.prompt} ${defense ? s.defending : ''}`} aria-live="polite">
              {!typing ? (
                <span class={s.meta}>Typing is off</span>
              ) : over ? (
                <span class={s.meta}>Fight over</span>
              ) : (
                <>
                  <span class={s.tag}>
                    {tapToType
                      ? 'Tap here to type'
                      : defense
                        ? `Defend · next ${DEFENSE_CHARS} letters · clean = dodge`
                        : `${hud.counterReady ? 'Counter ready' : 'Attack'} · ${MOVES[a.move].name}`}
                  </span>
                  <FightPrompt
                    text={upcoming(match.current.line)}
                    pos={a.session.pos + (defense?.session.pos ?? 0)}
                  />
                </>
              )}
            </div>
            {!over && <StyleMeter points={hud.style} />}
            {typing && !over && (
              <ul class={s.specials} aria-label="Special moves">
                {SPECIAL_MOVES.map((m, i) => (
                  <li
                    key={m}
                    class={s.special}
                    data-empty={!player.specials[i] || undefined}
                    title={MOVES[m].name}
                    aria-label={`${i + 1}: ${MOVES[m].name}, ${player.specials[i]} left`}
                  >
                    <kbd>{i + 1}</kbd>
                    <span class={s.specialName}>{MOVES[m].name}</span>
                    <span class="num">×{player.specials[i]}</span>
                  </li>
                ))}
              </ul>
            )}
            {typing && !over && lastKey.current.key && lastKey.current.key !== 'Backspace' && (
              <div key={lastKey.current.n} class={s.lastKey} aria-hidden="true">
                {lastKey.current.key === ' ' ? 'Space' : lastKey.current.key}
              </div>
            )}
            {hud.callout && !over && (
              <div class={s.callout} key={hud.callout} aria-hidden="true">
                {hud.callout}
              </div>
            )}
            {over && replaying && (
              <>
                <div class={s.callout} aria-live="polite">
                  Replay
                </div>
                <Button variant="ghost" class={s.skip} onClick={stopReplay}>
                  Skip replay
                </Button>
              </>
            )}
            {over && !replaying && (
              <div class={s.result} role="dialog" aria-label="Fight over">
                <strong class={s.resultTitle}>Game over</strong>
                <dl class={`${s.stats} num`}>
                  <div>
                    <dt>Score</dt>
                    <dd>{hud.score}</dd>
                  </div>
                  <div>
                    <dt>Enemies defeated</dt>
                    <dd>{hud.kos}</dd>
                  </div>
                  <div>
                    <dt>Best combo</dt>
                    <dd>{match.current.maxCombo}</dd>
                  </div>
                  <div>
                    <dt>Best style</dt>
                    <dd>{styleRank(match.current.bestStyle) ?? '–'}</dd>
                  </div>
                  <div>
                    <dt>Accuracy</dt>
                    <dd>{Math.round(player.accuracy * 100)}%</dd>
                  </div>
                  <div>
                    <dt>Attacks typed</dt>
                    <dd>{player.words}</dd>
                  </div>
                  <div>
                    <dt>Time</dt>
                    <dd>{Math.round(match.current.elapsed / TICK_HZ)}s</dd>
                  </div>
                </dl>
                <Button variant="primary" ref={rematchRef} onClick={rematch}>
                  Play again
                </Button>
                {match.current.lastKo && (
                  <Button variant="ghost" onClick={watchLastKo}>
                    Watch your last K.O.
                  </Button>
                )}
                <span class={s.meta}>Enter to play again · Esc for the menu</span>
              </div>
            )}
          </div>
        </div>

        <aside class={s.panel} aria-label={dev ? 'Developer controls' : 'Match settings'}>
          <section>
            <h2>Match</h2>
            {dev && <Switch id="lab-ai" label="AI opponent (P2)" checked={aiOn} onChange={setAiOn} />}
            <span class={s.label} id="lab-level-label">
              Difficulty
            </span>
            <Segmented
              id="lab-level"
              value={level}
              options={[
                { value: 'practice', label: 'Practice' },
                { value: 'easy', label: 'Easy' },
                { value: 'normal', label: 'Normal' },
                { value: 'hard', label: 'Hard' },
              ]}
              onChange={(v) => {
                setLevel(v);
                release();
              }}
            />
            <span class={s.label} id="lab-pace-label">
              Pace
            </span>
            <Segmented
              id="lab-pace"
              value={pace}
              options={[
                { value: 'realtime', label: 'Real-time' },
                { value: 'relaxed', label: 'Relaxed' },
              ]}
              onChange={(v) => {
                setPace(v);
                release();
              }}
            />
            <p class={s.hint}>
              Practice: a sparring dummy that never hits back. Relaxed: the AI charges more slowly and rests
              longer between attacks. Press Space to somersault.
            </p>
            <Button variant="ghost" onClick={rematch}>
              Restart fight
            </Button>
          </section>

          <section>
            <h2>Friend</h2>
            <Button variant="primary" onClick={() => navigate('versus')}>
              Fight a friend online
            </Button>
          </section>

          {dev && (
            <>
              <section>
                <h2>Playback</h2>
                <div class={s.row}>
                  <Button
                    onClick={() => {
                      setPaused(!paused);
                      release();
                    }}
                  >
                    {paused ? 'Play' : 'Pause'}
                  </Button>
                  <Button disabled={!paused} onClick={() => live.current.steps++}>
                    Step frame
                  </Button>
                </div>
                <span class={s.label} id="lab-speed-label">
                  Animation speed
                </span>
                <Segmented
                  id="lab-speed"
                  value={speed}
                  options={SPEEDS.map((v) => ({ value: v, label: `${v}×` }))}
                  onChange={(v) => {
                    setSpeed(v);
                    release();
                  }}
                />
                <p class={`${s.hint} num`}>Tick {hud.tick}</p>
              </section>

              <section>
                <h2>Manual controls</h2>
                <span class={s.label} id="lab-attacker-label">
                  Fighter
                </span>
                <Segmented
                  id="lab-attacker"
                  value={attacker}
                  options={[
                    { value: 0, label: 'P1' },
                    { value: 1, label: 'P2' },
                  ]}
                  onChange={(v) => {
                    setAttacker(v as FighterId);
                    release();
                  }}
                />
                <div class={s.moves}>
                  {MOVE_IDS.map((id: MoveId) => (
                    <Button key={id} onClick={() => manual({ fighter: attacker, kind: 'attack', move: id })}>
                      {MOVES[id].name}
                    </Button>
                  ))}
                  <Button onClick={() => manual({ fighter: attacker, kind: 'block' })}>Block</Button>
                  <Button onClick={() => manual({ fighter: attacker, kind: 'dodge' })}>Dodge</Button>
                  <Button onClick={() => manual({ fighter: attacker, kind: 'jump' })}>Jump over</Button>
                </div>
              </section>

              <section>
                <h2>View</h2>
                <span class={s.label} id="lab-skin-label">
                  Skin
                </span>
                <Segmented
                  id="lab-skin"
                  value={skinId}
                  options={SKINS.map((k) => ({ value: k.id, label: k.name }))}
                  onChange={(v) => {
                    setSkinId(v);
                    release();
                  }}
                />
                <Switch id="lab-typing" label="Typing combat (P1)" checked={typing} onChange={setTyping} />
                <Switch
                  id="lab-skeleton"
                  label="Skeleton and joints"
                  checked={skeleton}
                  onChange={setSkeleton}
                />
                <Switch id="lab-hitboxes" label="Hitboxes" checked={hitboxes} onChange={setHitboxes} />
              </section>
            </>
          )}
        </aside>
      </div>
    </Screen>
  );
}

/** The player lost: knocked out, or a double knockout. */
const playerDown = (s: FightState) => s.winner === 1 || s.winner === 'draw';

function readHud(m: Match): Hud {
  const [p, o] = m.sim.fighters;
  return {
    hp: [p.hp, o.hp],
    enemyMax: enemyHp(m.tier),
    combo: [p.combo, o.combo],
    over: playerDown(m.sim),
    winner: m.sim.winner,
    score: m.score,
    kos: m.kos,
    tier: m.tier,
    style: Math.ceil(m.style.points / 5) * 5,
    tick: m.sim.tick,
    counterReady: p.counter > 0,
    callout: m.callout && m.sim.tick < m.callout.until ? m.callout.text : null,
  };
}

function sameHud(a: Hud, b: Hud) {
  return (
    a.hp[0] === b.hp[0] &&
    a.hp[1] === b.hp[1] &&
    a.combo[0] === b.combo[0] &&
    a.combo[1] === b.combo[1] &&
    a.winner === b.winner &&
    a.score === b.score &&
    a.kos === b.kos &&
    a.tier === b.tier &&
    a.style === b.style &&
    a.counterReady === b.counterReady &&
    a.callout === b.callout
  );
}

function Switch({
  id,
  label,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div class={s.switch}>
      <label id={`${id}-label`} for={id}>
        {label}
      </label>
      <Toggle
        id={id}
        checked={checked}
        onChange={(v) => {
          onChange(v);
          release();
        }}
      />
    </div>
  );
}

export function HpBar({
  label,
  hp,
  max,
  combo,
  right,
}: {
  label: string;
  hp: number;
  max: number;
  combo: number;
  right?: boolean;
}) {
  return (
    <div class={`${s.hp} ${right ? s.hpRight : ''}`}>
      <span>{label}</span>
      <div
        class={s.hpTrack}
        role="meter"
        aria-label={`${label} health`}
        aria-valuenow={hp}
        aria-valuemin={0}
        aria-valuemax={max}
      >
        <div class={s.hpFill} style={{ width: `${(hp / max) * 100}%` }} />
      </div>
      <span class="num">{hp}</span>
      <span class={`${s.combo} num`} aria-label={`${label} combo`}>
        {combo >= 2 ? `×${combo}` : ''}
      </span>
    </div>
  );
}

/** The style rank in the arena corner: the letter pops when it changes, the bar fills toward the next rank. */
function StyleMeter({ points }: { points: number }) {
  const rank = styleRank(points);
  if (!rank) return null;
  return (
    <div class={s.style} data-rank={rank} aria-hidden="true">
      <span class={s.styleRank} key={rank}>
        {rank}
      </span>
      <div class={s.styleTrack}>
        <div class={s.styleFill} style={{ width: `${rankProgress(points) * 100}%` }} />
      </div>
    </div>
  );
}

/**
 * The word to type, big and bold over the fight, with the next letter in a filled box and the following word small,
 * so a glance between strikes is enough. `pos` counts from the start of `text`; typed letters stay, dimmed.
 */
export function FightPrompt({ text, pos }: { text: string; pos: number }) {
  let at = 0;
  const words = text.split(' ').map((w) => {
    const start = at;
    at += w.length + 1;
    return { w, start };
  });
  let cur = 0;
  while (cur + 1 < words.length && words[cur + 1]!.start <= pos) cur++;
  const { w, start } = words[cur]!;
  const next = words[cur + 1]?.w;
  return (
    <div class={s.chip} aria-hidden="true">
      <span class={s.word}>
        {[...w].map((ch, j) => {
          const i = start + j;
          const cls = i < pos ? s.typed : i === pos ? s.caret : undefined;
          return (
            <span key={j} class={cls}>
              {ch}
            </span>
          );
        })}
      </span>
      {next && <span class={s.nextWord}>{next}</span>}
    </div>
  );
}
