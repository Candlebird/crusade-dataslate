import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Side } from '../../rules/skirmish/data';
import { replayWith, toOrder, type ModeRules, type RoundRun, type VMatch } from '../../rules/versus/game';
import { Icon } from '../Icon';
import { toast } from '../ui';
import { fitCanvas } from './drawFight';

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
}

/** Field ticks a second at each speed. */
const SPEEDS = { '1×': 10, '2×': 20, '4×': 40 } as const;
type Speed = keyof typeof SPEEDS;

export interface ShellProps<O, S> {
  rules: ModeRules<O, S>;
  match: VMatch<O>;
  /** Sides this device plays (both, passing the phone). */
  mine: Side[];
  bot?: Side;
  names: Record<Side, string>;
  onOrder: (o: O) => Promise<void>;
  onResign?: () => void;
  onClose: () => void;
  /** What the top bar shows for this mode (after the names). */
  top: (s: S) => ReactNode;
  draw: (ctx: CanvasRenderingContext2D, f: Frame<S>) => void;
  /** A tap on the field, in CSS pixels of the canvas (only while planning). */
  onTap?: (x: number, y: number, s: S, box: Pick<Frame<S>, 'w' | 'h' | 'top' | 'bottom'>) => void;
  /** The planning controls, for the side whose orders the match waits on. */
  planner: (s: S, side: Side, send: () => Promise<void>, sending: boolean) => ReactNode;
  /** What to send for the side planning. */
  plan: () => O;
  /** A line on how the last round went. */
  summary?: (s: S) => string | undefined;
}

export function VersusShell<O, S>(p: ShellProps<O, S>) {
  const { rules, match, mine, bot, names } = p;
  const full = match.orders.length >> 1;
  const replay = useMemo(() => replayWith(rules, match), [rules, match]);
  const settled = replay.s;
  const broken = replay.broken;
  const [live, setLive] = useState<{ s: S; run: RoundRun } | null>(null);
  const seen = useRef(full);
  const [speed, setSpeed] = useState<Speed>('2×');
  const [sending, setSending] = useState(false);
  const [confirmResign, setConfirmResign] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const topBar = useRef<HTMLDivElement>(null);
  const bottomBar = useRef<HTMLDivElement>(null);

  // A round that finished since this screen last looked: play it out.
  useEffect(() => {
    if (full > seen.current && !broken) setLive(replayWith(rules, match, true) as { s: S; run: RoundRun });
    seen.current = full;
  }, [full, rules, match, broken]);

  const over = live || broken ? undefined : rules.outcome(settled);
  const side = toOrder(match);
  const myOrders = !over && !broken && !live && !!match.b && mine.includes(side) && bot !== side;

  // The bot's orders, a moment after the field settles.
  useEffect(() => {
    if (!bot || over || broken || live || side !== bot || !match.b) return;
    const t = setTimeout(() => { void p.onOrder(rules.bot(settled, match, bot)); }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bot, over, live, side, settled]);

  // Body scrolling off while the match is up.
  useEffect(() => {
    const was = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = was; };
  }, []);

  // The loop: step the round playing (if one is), and draw.
  const latest = useRef({ settled, live, speed, draw: p.draw });
  latest.current = { settled, live, speed, draw: p.draw };
  useEffect(() => {
    let raf = 0;
    let frame = 0;
    let carry = 0;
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
      }
      fit.ctx.clearRect(0, 0, fit.w, fit.h);
      L.draw(fit.ctx, { s: L.live ? L.live.s : L.settled, run: L.live?.run ?? null, w: fit.w, h: fit.h, top: topBar.current?.offsetHeight ?? 0, bottom: bottomBar.current?.offsetHeight ?? 0, frame });
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const send = async () => {
    if (sending) return;
    setSending(true);
    try {
      await p.onOrder(p.plan());
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSending(false);
    }
  };

  const tap = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!myOrders || !p.onTap) return;
    const r = e.currentTarget.getBoundingClientRect();
    p.onTap(e.clientX - r.left, e.clientY - r.top, settled, { w: r.width, h: r.height, top: topBar.current?.offsetHeight ?? 0, bottom: bottomBar.current?.offsetHeight ?? 0 });
  };

  const result = over ? (over === 'draw' ? 'A draw.' : `${names[over]}${mine.length === 1 && mine[0] === over ? ' (you)' : ''} won.`) : null;
  const shown = live ? live.s : settled;
  const summary = !live && p.summary?.(settled);

  return (
    <div className="warpath-screen sk-screen vs-screen">
      <canvas ref={canvas} className="warpath-canvas" onPointerUp={tap} />
      <div className="sk-top" ref={topBar}>
        <button className="ghost sk-icon" onClick={p.onClose} aria-label="Back"><Icon name="l:arrow-left" /></button>
        {(['a', 'b'] as Side[]).map((s) => (
          <span key={s} className={`sk-name${!live && !over && side === s ? ' vs-up' : ''}`} style={{ color: (s === 'a' ? match.a : match.b ?? match.a).color }}>{names[s]}</span>
        ))}
        {p.top(shown)}
      </div>
      <div className="sk-bottom" ref={bottomBar}>
        {live && (
          <div className="sk-row">
            <span className="grow">Round {rules.rounds(live.s) + 1} playing out…</span>
            <span className="sk-seg">
              {(Object.keys(SPEEDS) as Speed[]).map((k) => <button key={k} className={speed === k ? 'on' : ''} onClick={() => setSpeed(k)}>{k}</button>)}
            </span>
            <button onClick={() => { live.run.finish(); setLive(null); }}>Skip</button>
          </div>
        )}
        {broken && (
          <div className="sk-row small">
            <span className="grow">{broken}</span>
            {p.onResign && !confirmResign && <button className="ghost" onClick={() => setConfirmResign(true)}>Resign</button>}
            {p.onResign && confirmResign && <button className="danger" onClick={p.onResign}>Resign: they win</button>}
          </div>
        )}
        {!live && !broken && summary && <div className="sk-row small muted">{summary}</div>}
        {!live && result && (
          <div className="sk-row"><b className="grow">{result}</b><button className="primary" onClick={p.onClose}>Done</button></div>
        )}
        {!live && !broken && full > 0 && !myOrders && (
          <div className="sk-row small"><span className="grow" /><button className="ghost" onClick={() => setLive(replayWith(rules, match, true) as { s: S; run: RoundRun })}>Watch the last round</button></div>
        )}
        {!live && !broken && !over && !myOrders && match.b && (
          <div className="sk-row">
            <span className="grow">{bot === side ? `${names[side]} is planning…` : `Waiting for ${names[side]}'s orders.`}</span>
            {p.onResign && !confirmResign && <button className="ghost" onClick={() => setConfirmResign(true)}>Resign</button>}
            {p.onResign && confirmResign && <button className="danger" onClick={p.onResign}>Resign: they win</button>}
          </div>
        )}
        {myOrders && (
          <>
            {mine.length > 1 && <div className="sk-row small"><b>{names[side]}</b>&nbsp;to give orders. Pass the phone.</div>}
            {p.planner(settled, side, send, sending)}
            {full > 0 && <div className="sk-row small"><span className="grow" /><button className="ghost" onClick={() => setLive(replayWith(rules, match, true) as { s: S; run: RoundRun })}>Watch the last round</button></div>}
          </>
        )}
      </div>
    </div>
  );
}
