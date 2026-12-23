import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Side } from '../../rules/skirmish/data';
import { replayWith, toOrder, type ModeRules, type RoundRun, type VMatch } from '../../rules/versus/game';
import { Icon } from '../Icon';
import { SoundButton } from '../SoundButton';
import { toast } from '../ui';
import { DuelResult } from '../skirmish/DuelResult';
import { MODE_NAMES } from '../../rules/versus/modes';
import { fitCanvas } from './drawFight';
import { endingFor, fightEar, useEnding } from '../../sound/games';
import { play } from '../../sound/sound';

// The screen both wave modes play on: the field fills it, a bar along the top, the controls along the bottom. Between
// rounds the player whose orders the match waits on plans (the mode's own controls); once both players' orders are in,
// the round plays out here, at the speed picked, and can be skipped or watched again.

export interface Frame<S> {
  /** The match after its finished rounds, or (while one plays) as that round began. */
  s: S;
  /** The round playing, if one is. */
  run: RoundRun | null;
  w: number;
  h: number;
  /** Pixels the top bar and the bottom controls cover. */
  top: number;
  bottom: number;
  frame: number;
  /** The camera, for a mode that draws through it itself (`camera`): text and outlines then keep their size zoomed in. */
  cam: Cam;
}

/** The field as the mode lays it out, zoomed `k` times about the canvas's corner and moved by (x, y) CSS pixels. */
export interface Cam { k: number; x: number; y: number }

/** Field ticks a second at each speed. */
const SPEEDS = { '1×': 10, '2×': 20, '4×': 40 } as const;
type Speed = keyof typeof SPEEDS;

/** Told once the orders in have decided the game, for whoever keeps it (a saved practice game). A context, as the modes'
 *  own screens in between have no use for it. */
export const WhenOver = createContext<(() => void) | undefined>(undefined);

/** Passing one phone, a press this soon (ms) after its button appeared was meant for whatever stood there before. */
const TOO_SOON = 500;
/** Whether the device has to change hands before `side` can plan: two players on it, and the other one has it. */
export const mustPass = (mine: Side[], holder: Side, side: Side) => mine.length > 1 && holder !== side;

export interface ShellProps<O, S> {
  rules: ModeRules<O, S>;
  match: VMatch<O>;
  /** Sides this device plays (both, passing the phone). */
  mine: Side[];
  bot?: Side;
  names: Record<Side, string>;
  onOrder: (o: O) => Promise<void>;
  onResign?: () => void;
  /** Buttons to claim a game the other player has left hanging. */
  claim?: ReactNode;
  /** Said when the game ended off the field (a resignation or a claim). */
  ended?: string;
  /** Who that left as the winner. */
  endedAs?: Side | 'draw';
  onClose: () => void;
  /** What the top bar shows for this mode (after the names). */
  top: (s: S) => ReactNode;
  /** A line of its own under the top bar; the top bar then leaves the names to it. */
  hud?: (s: S, up: Side | undefined) => ReactNode;
  /** Where the camera looks on its own, until the player moves it. A mode that gives this draws through `Frame.cam`. */
  camera?: (f: Omit<Frame<S>, 'cam' | 'frame'>) => Cam;
  /** The pointer over the field while planning, in CSS pixels as for `onTap` (null: gone). */
  onHover?: (at: [number, number] | null, s: S, box: Pick<Frame<S>, 'w' | 'h' | 'top' | 'bottom'>) => void;
  draw: (ctx: CanvasRenderingContext2D, f: Frame<S>) => void;
  /** A tap on the field, in CSS pixels of the canvas (only while planning). */
  onTap?: (x: number, y: number, s: S, box: Pick<Frame<S>, 'w' | 'h' | 'top' | 'bottom'>) => void;
  /** The planning controls, for the side whose orders the match waits on. */
  planner: (s: S, side: Side, send: () => Promise<void>, sending: boolean) => ReactNode;
  /** What to send for the side planning. */
  plan: () => O;
  /** A line on how the last round went. */
  summary?: (s: S) => string | undefined;
  /** Creeps get through by leaving the field alive (Bastion): whether any did last round. */
  leaked?: (s: S) => boolean;
  /** What this mode calls a round, and the button back to the player's own end of the field. */
  words?: { round: string; home: string };
}

export function VersusShell<O, S>(p: ShellProps<O, S>) {
  const { rules, match, mine, bot, names, words = { round: 'round', home: 'My yard' } } = p;
  const full = match.orders.length >> 1;
  const replay = useMemo(() => replayWith(rules, match), [rules, match]);
  const settled = replay.s;
  const broken = replay.broken;
  const [live, setLive] = useState<{ s: S; run: RoundRun } | null>(null);
  const seen = useRef(full);
  const [speed, setSpeed] = useState<Speed>('2×');
  const [sending, setSending] = useState(false);
  const [confirmResign, setConfirmResign] = useState(false);
  const resign = p.onResign && (confirmResign
    ? <button className="danger" onClick={p.onResign}>Resign: they win</button>
    : <button className="ghost" onClick={() => setConfirmResign(true)}>Resign</button>);
  const canvas = useRef<HTMLCanvasElement>(null);
  const topBar = useRef<HTMLDivElement>(null);
  const bottomBar = useRef<HTMLDivElement>(null);
  // The camera: the field as the mode draws it, zoomed `k` times and moved by (x, y) CSS pixels. Pinch or wheel zooms
  // about the fingers or the cursor; a drag moves it; a tap is still a tap.
  const cam = useRef<Cam>({ k: 1, x: 0, y: 0 });
  // Who holds the camera: the mode (`auto`), the player (`free`, until the round starts or ends), or nobody (`fit`).
  const [hold, setHold] = useState<'auto' | 'free' | 'fit'>('auto');
  const auto = !!p.camera;
  const touch = useRef<{ at: Map<number, { x: number; y: number }>; moved: boolean; span: number }>({ at: new Map(), moved: false, span: 0 });
  const [zoomed, setZoomed] = useState(false);
  const clampCam = (w: number, h: number) => {
    const c = cam.current;
    c.k = Math.min(5, Math.max(1, c.k));
    c.x = Math.min(0, Math.max(w * (1 - c.k), c.x));
    c.y = Math.min(0, Math.max(h * (1 - c.k), c.y));
    setZoomed(c.k > 1.01);
    if (auto) setHold('free');
  };
  const zoomAt = (px: number, py: number, by: number, w: number, h: number) => {
    const c = cam.current;
    const k = Math.min(5, Math.max(1, c.k * by));
    c.x = px - ((px - c.x) / c.k) * k;
    c.y = py - ((py - c.y) / c.k) * k;
    c.k = k;
    clampCam(w, h);
  };

  // A round that finished since this screen last looked: play it out.
  useEffect(() => {
    if (full > seen.current && !broken) setLive(replayWith(rules, match, true) as { s: S; run: RoundRun });
    seen.current = full;
  }, [full, rules, match, broken]);

  const over = live || broken ? undefined : rules.outcome(settled);
  const side = toOrder(match);
  const [seeField, setSeeField] = useState(false);
  const myOrders = !p.ended && !over && !broken && !live && !!match.b && mine.includes(side) && bot !== side;
  // Two players on one device: whoever gave the last orders still holds it, until the other says they have it.
  const shared = mine.length > 1;
  const [holder, setHolder] = useState(side);
  const passing = myOrders && mustPass(mine, holder, side);
  const planning = myOrders && !passing;
  // When the buttons now showing appeared, so that the second click of a double one doesn't press what took its place.
  const stage = `${live ? 'live' : passing ? 'pass' : planning ? 'plan' : 'wait'} ${match.orders.length}`;
  const since = useRef(0);
  useLayoutEffect(() => { since.current = performance.now(); }, [stage]);
  const tooSoon = () => shared && performance.now() - since.current < TOO_SOON;

  const decided = !broken && !!rules.outcome(settled);
  const whenOver = useContext(WhenOver);
  useEffect(() => {
    if (decided) whenOver?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decided]);

  // The bot's orders, a moment after the field settles, thought over a piece at a time where that takes long (`warm`).
  useEffect(() => {
    if (!bot || over || broken || live || side !== bot || !match.b) return;
    let t = 0;
    const think = () => {
      if (rules.warm?.(settled, match, bot)) t = window.setTimeout(think, 0);
      else void p.onOrder(rules.bot(settled, match, bot));
    };
    t = window.setTimeout(think, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bot, over, live, side, settled]);

  // Body scrolling off while the match is up.
  useEffect(() => {
    const was = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = was; };
  }, []);

  /** The part of the canvas the bars leave clear. A dock down the right side (a phone held sideways) narrows it instead. */
  const clear = (w: number, h: number) => {
    const dock = bottomBar.current;
    const beside = !!dock && dock.offsetWidth < w * 0.7;
    return { w: beside ? w - dock.offsetWidth : w, h, top: topBar.current?.offsetHeight ?? 0, bottom: beside ? 0 : dock?.offsetHeight ?? 0 };
  };

  // The loop: step the round playing (if one is), and draw.
  const creeps = !!p.leaked;
  const latest = useRef({ settled, live, speed, draw: p.draw, camera: p.camera, hold });
  latest.current = { settled, live, speed, draw: p.draw, camera: p.camera, hold };
  const playing = !!live;
  useEffect(() => setHold((h) => (h === 'free' ? 'auto' : h)), [playing]);
  useEffect(() => {
    let raf = 0;
    let frame = 0;
    let carry = 0;
    const listen = fightEar(creeps);
    let last = performance.now();
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      frame++;
      const c = canvas.current;
      if (!c) return;
      const fit = fitCanvas(c);
      if (!fit) return;
      const L = latest.current;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (L.live) {
        carry += dt * SPEEDS[L.speed];
        let n = Math.floor(carry);
        carry -= n;
        while (n-- > 0) {
          if (!L.live.run.step()) {
            setLive(null);
            break;
          }
        }
        listen(Object.values(L.live.run.fights));
      }
      fit.ctx.clearRect(0, 0, fit.w, fit.h);
      fit.ctx.save();
      const view = { s: L.live ? L.live.s : L.settled, run: L.live?.run ?? null, ...clear(fit.w, fit.h) };
      if (L.camera && L.hold !== 'free') {
        // Glide to where it should look.
        const to = L.hold === 'fit' ? { k: 1, x: 0, y: 0 } : L.camera(view);
        const by = frame < 3 ? 1 : 1 - 0.002 ** dt;
        const c0 = cam.current;
        cam.current = { k: c0.k + (to.k - c0.k) * by, x: c0.x + (to.x - c0.x) * by, y: c0.y + (to.y - c0.y) * by };
      }
      if (!L.camera) {
        fit.ctx.translate(cam.current.x, cam.current.y);
        fit.ctx.scale(cam.current.k, cam.current.k);
      }
      L.draw(fit.ctx, { ...view, frame, cam: cam.current });
      fit.ctx.restore();
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [creeps]);

  const send = async () => {
    if (sending || tooSoon()) return;
    setSending(true);
    try {
      await p.onOrder(p.plan());
      play('march');
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSending(false);
    }
  };

  const spanOf = (at: Map<number, { x: number; y: number }>) => {
    const [a, b] = [...at.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const t = touch.current;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (!t.at.size) t.moved = false;
    t.at.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (t.at.size === 2) { t.span = spanOf(t.at).d; t.moved = true; }
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const t = touch.current;
    const was = t.at.get(e.pointerId);
    const r = e.currentTarget.getBoundingClientRect();
    if (!was) {
      if (p.onHover && planning && e.pointerType === 'mouse') p.onHover(...point(e, r));
      return;
    }
    if (t.at.size === 1) {
      const dx = e.clientX - was.x;
      const dy = e.clientY - was.y;
      if (!t.moved && Math.hypot(dx, dy) < 8) return;
      t.moved = true;
      t.at.set(e.pointerId, { x: e.clientX, y: e.clientY });
      cam.current.x += dx;
      cam.current.y += dy;
      clampCam(r.width, r.height);
    } else if (t.at.size === 2) {
      t.at.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const now = spanOf(t.at);
      if (t.span > 0) zoomAt(now.x - r.left, now.y - r.top, now.d / t.span, r.width, r.height);
      t.span = now.d;
    }
  };
  /** Where on the field (as the mode lays it out) a pointer is, the match, and the box. */
  const point = (e: { clientX: number; clientY: number }, r: DOMRect): [[number, number], S, Pick<Frame<S>, 'w' | 'h' | 'top' | 'bottom'>] => {
    const c = cam.current;
    return [[(e.clientX - r.left - c.x) / c.k, (e.clientY - r.top - c.y) / c.k], settled, clear(r.width, r.height)];
  };
  const up = (e: React.PointerEvent<HTMLCanvasElement>, tapped: boolean) => {
    const t = touch.current;
    if (!t.at.delete(e.pointerId)) return;
    if (!tapped || t.moved || t.at.size || !planning || !p.onTap) return;
    const [[x, y], s, box] = point(e, e.currentTarget.getBoundingClientRect());
    p.onTap(x, y, s, box);
  };
  const wheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.2 : 1 / 1.2, r.width, r.height);
  };

  const result = over ? (over === 'draw' ? 'A draw.' : `${names[over]}${mine.length === 1 && mine[0] === over ? ' (you)' : ''} won.`) : null;
  // A game ended on the field or off it gets the same result card.
  const end = over ?? p.endedAs;
  // The last round's orders are in before it has played out: still playing, or the ending sounds early and again after.
  useEnding(live || (full > seen.current && !broken) ? 'playing' : endingFor(end, mine));
  const shown = live ? live.s : settled;
  const summary = !live && p.summary?.(settled);

  return (
    <div className={`warpath-screen sk-screen vs-screen${p.hud ? ` cw-screen${planning ? ' cw-planning' : ''}` : ''}`}>
      <canvas ref={canvas} className="warpath-canvas" style={{ touchAction: 'none' }} onPointerDown={down} onPointerMove={move} onPointerUp={(e) => up(e, true)} onPointerCancel={(e) => up(e, false)} onPointerLeave={() => p.onHover?.(null, settled, { w: 0, h: 0, top: 0, bottom: 0 })} onWheel={wheel} />
      <div className="sk-top" ref={topBar}>
        <button className="ghost sk-icon tap" onClick={p.onClose} aria-label="Back"><Icon name="l:arrow-left" /></button>
        {!p.hud && (['a', 'b'] as Side[]).map((s) => (
          <span key={s} className={`sk-name${!live && !over && side === s ? ' vs-up' : ''}`} style={{ color: (s === 'a' ? match.a : match.b ?? match.a).color }}>{names[s]}</span>
        ))}
        {p.top(shown)}
        {p.hud?.(shown, !live && !over && !broken ? side : undefined)}
        <SoundButton className="ghost sk-icon tap" />
        {auto
          ? <button className="ghost sk-icon tap" onClick={() => setHold(hold === 'auto' ? 'fit' : 'auto')}>{hold === 'auto' ? 'Whole map' : live ? 'Follow' : words.home}</button>
          : zoomed && <button className="ghost sk-icon tap" onClick={() => { cam.current = { k: 1, x: 0, y: 0 }; setZoomed(false); }} aria-label="Fit the field">Fit</button>}
      </div>
      {/* (A key held down counts once: its repeats would press whatever comes next.) */}
      <div className="sk-bottom" ref={bottomBar} onKeyDown={(e) => { if (e.repeat && e.key === 'Enter') e.preventDefault(); }}>
        {live && (
          <div className="sk-row">
            <span className="grow">{words.round[0].toUpperCase() + words.round.slice(1)} {rules.rounds(live.s) + 1} playing out…</span>
            <span className="sk-seg">
              {(Object.keys(SPEEDS) as Speed[]).map((k) => <button key={k} className={speed === k ? 'on' : ''} onClick={() => setSpeed(k)}>{k}</button>)}
            </span>
            <button onClick={() => { if (tooSoon()) return; live.run.finish(); setLive(null); if (p.leaked?.(settled)) play('leak'); }}>Skip</button>
          </div>
        )}
        {broken && (
          <div className="sk-row small">
            <span className="grow">{broken}</span>
            {resign}
          </div>
        )}
        {!live && !broken && summary && <div className="sk-row small muted">{summary}</div>}
        {!live && result && (
          <div className="sk-row"><b className="grow">{result}</b><button className="primary" onClick={p.onClose}>Done</button></div>
        )}
        {!live && !broken && full > 0 && !myOrders && (
          <div className="sk-row small"><span className="grow" /><button className="ghost" onClick={() => setLive(replayWith(rules, match, true) as { s: S; run: RoundRun })}>Watch the last {words.round}</button></div>
        )}
        {!live && !broken && !over && !myOrders && match.b && (
          <div className="sk-row">
            <span className="grow">{p.ended ?? (bot === side ? `${names[side]} is planning…` : `Waiting for ${names[side]}'s orders.`)}</span>
            {p.claim}
            {!p.ended && resign}
            {p.ended && <button className="primary" onClick={p.onClose}>Done</button>}
          </div>
        )}
        {passing && (
          <div className="sk-row vs-pass">
            <span className="grow" role="status">Pass the phone to <b>{names[side]}</b>.</span>
            <button className="primary" autoFocus onClick={() => { if (!tooSoon()) setHolder(side); }}>Ready</button>
            {resign}
          </div>
        )}
        {planning && (
          <>
            {shared && <div className="sk-row small"><b>{names[side]}</b>&nbsp;to give orders.</div>}
            {p.planner(settled, side, send, sending)}
            {(full > 0 || resign) && (
              <div className="sk-row small">
                <span className="grow" />
                {full > 0 && <button className="ghost" onClick={() => setLive(replayWith(rules, match, true) as { s: S; run: RoundRun })}>Watch the last {words.round}</button>}
                {resign}
              </div>
            )}
          </>
        )}
      </div>
      {end && !live && full <= seen.current && !seeField && (
        <DuelResult game={MODE_NAMES[match.mode]} over={end} mine={mine} names={names} how={result ?? p.ended ?? ''} last={summary || undefined} onClose={p.onClose}
          onSeeField={() => setSeeField(true)}
          onWatch={full > 0 ? () => setLive(replayWith(rules, match, true) as { s: S; run: RoundRun }) : undefined} />
      )}
    </div>
  );
}
