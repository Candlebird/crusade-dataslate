import { useEffect, useMemo, useRef, useState } from 'react';
import { SKIRMISH, type Side } from '../../rules/skirmish/data';
import { moverOf, outcome, replay, restProblem, strength, type Match } from '../../rules/skirmish/game';
import { botTurn } from '../../rules/skirmish/bot';
import { bodyOf, cloneWorld, modelsLeft, moveBudget, trace, TurnRunner, unitOf, volley, type Body, type TurnInput, type World } from '../../rules/skirmish/sim';
import { Icon } from '../Icon';
import { toast } from '../ui';
import { drawField, GroundPainter, type Cam } from './draw';

// A Skirmish match on screen. Every turn, the player's own and the other side's, arrives as a new turn on `match` and is
// played out tick by tick on this device's copy of the field. On this device's turn: pick a unit, tap where it moves,
// drag to aim (the direction of the drag is the angle, its length the power), pick a weapon and fire.

export interface PlayProps {
  match: Match;
  /** The sides this device plays: one in a duel, both when passing the phone. */
  mine: Side[];
  /** The side the practice bot plays, if any. */
  bot?: Side;
  names: Record<Side, string>;
  /** Send a turn: the parent stores it and hands back the match with it added. */
  onTurn: (t: TurnInput) => Promise<void>;
  onResign?: () => void;
  onClose: () => void;
}

type Mode = 'move' | 'aim';

/** An angle facing the nearest enemy, for a melee strike. */
const faceFoe = (w: World, b: Body) => {
  const foes = w.bodies.filter((o) => !o.out && o.side !== b.side).sort((p, q) => Math.abs(p.x - b.x) - Math.abs(q.x - b.x));
  return foes[0] && foes[0].x < b.x ? 1800 : 0;
};
const SPEED = { normal: 2, fast: 8 };

export function SkirmishPlay({ match, mine, bot, names, onTurn, onResign, onClose }: PlayProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  // The field shows the turns before the newest one, so that one plays out on opening (unless it was this device's).
  const startAt = useMemo(() => {
    const n = match.turns.length;
    return n > 0 && !mine.includes(moverOf(match, n - 1)) ? n - 1 : n;
    // Only on opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const world = useRef<World>(replay(match, startAt));
  const painter = useRef<GroundPainter | null>(null);
  const applied = useRef(startAt);
  const runner = useRef<TurnRunner | null>(null);
  const matchRef = useRef(match);
  const namesRef = useRef(names);
  namesRef.current = names;
  matchRef.current = match;
  const cam = useRef<Cam>({ x: 0, y: 0, s: 1 });
  const zoom = useRef(1);
  const speed = useRef(SPEED.normal);
  const [, bump] = useState(0);
  const redraw = () => bump((n) => n + 1);
  const [notes, setNotes] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [mode, setMode] = useState<Mode>('move');
  const [sel, setSel] = useState<number | null>(null);
  /** The weapon picked; -1 = the unit's first ranged one. */
  const [gun, setGun] = useState(-1);
  const [to, setTo] = useState<number | undefined>();
  const [fly, setFly] = useState<[number, number] | undefined>();
  const [ang, setAng] = useState(450);
  const [pow, setPow] = useState(60);
  const [confirmResign, setConfirmResign] = useState(false);

  const w = world.current;
  const over = outcome(w);
  const moving = runner.current !== null || applied.current < match.turns.length;
  const side = moverOf(match, w.turn);
  const myTurn = !over && !moving && mine.includes(side) && bot !== side;

  // The unit to act: the first that may, until the player picks another.
  const pickable = myTurn ? w.bodies.filter((b) => b.side === side && !b.out && !restProblem(w, side, b.i)) : [];
  const selBody = myTurn ? (sel !== null && pickable.some((b) => b.i === sel) ? bodyOf(w, side, sel) : pickable[0]) : undefined;
  const selUnit = selBody ? unitOf(w, selBody) : undefined;
  const g = selUnit ? (gun < 0 ? Math.max(0, selUnit.guns.findIndex((x) => !x.melee)) : Math.min(gun, selUnit.guns.length - 1)) : 0;

  // Where it ends its move, played out on a copy of the field.
  const preview = useMemo(() => {
    if (!selBody) return null;
    const copy = cloneWorld(w);
    const r = new TurnRunner(copy, side, { u: selBody.i, to, fly, g, ang, pow });
    r.moveOnly();
    return { w: copy, b: bodyOf(copy, side, selBody.i)! };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selBody?.i, side, to, fly?.[0], fly?.[1], w.turn, applied.current]);

  const aim = useMemo(() => {
    if (!preview || !selUnit || mode !== 'aim') return undefined;
    const gn = selUnit.guns[g];
    if (!gn || gn.melee) return undefined;
    // The first stretch of a true shot's flight: enough to aim by, not where it lands.
    return trace(preview.w, preview.b, gn, ang, pow, 3).path.slice(0, 16);
  }, [preview, selUnit, g, ang, pow, mode]);

  // New turns: play each out in order.
  useEffect(() => {
    if (match.turns.length < applied.current) {
      // The match went back (shouldn't happen): start the field over.
      world.current = replay(match);
      applied.current = match.turns.length;
      painter.current = null;
      redraw();
    }
  }, [match]);

  // Body scrolling off while the match is up.
  useEffect(() => {
    const was = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = was; };
  }, []);

  // The bot's move, a moment after the field settles.
  useEffect(() => {
    if (!bot || over || moving || side !== bot) return;
    const t = setTimeout(() => {
      void onTurn(botTurn(world.current, bot));
    }, 500);
    return () => clearTimeout(t);
  }, [bot, over, moving, side, onTurn, match.turns.length]);

  // Reset the plan when the turn changes hands.
  useEffect(() => {
    setTo(undefined);
    setFly(undefined);
    setSel(null);
    setGun(-1);
    setMode('move');
    setAng(moverOf(matchRef.current, world.current.turn) === 'a' ? 450 : 1350);
  }, [w.turn]);

  // The loop: advance any turn being played, follow the action, draw.
  const view = useRef({ sel: selBody, ghost: preview?.b, aim, reach: selUnit && selBody ? { x: selBody.x, y: selBody.y, r: moveBudget(selUnit), flying: selUnit.flying } : undefined });
  view.current = { sel: selBody, ghost: preview?.b, aim, reach: selUnit && selBody && mode === 'move' ? { x: selBody.x, y: selBody.y, r: moveBudget(selUnit), flying: selUnit.flying } : undefined };
  const follow = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    let raf = 0;
    let frame = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      frame++;
      const c = canvas.current;
      if (!c) return;
      let ww = world.current;
      if (!painter.current) painter.current = new GroundPainter(ww.ground);
      // Start the next turn waiting to be played.
      const m = matchRef.current;
      if (!runner.current && applied.current < m.turns.length && !outcome(ww)) {
        const t = m.turns[applied.current];
        const s = moverOf(m, ww.turn);
        try {
          runner.current = new TurnRunner(ww, s, t);
        } catch {
          // A turn this field can't play: rebuild from the stored turns (they pass it the same way).
          world.current = ww = replay(m, applied.current + 1);
          painter.current = new GroundPainter(ww.ground);
          applied.current++;
          redraw();
        }
      }
      const r = runner.current;
      if (r) {
        for (let k = 0; k < speed.current && !r.done; k++) r.step();
        const live = r.shots.find((s) => !s.done && s.wait <= 0);
        const actor = bodyOf(ww, r.side, r.input.u);
        follow.current = live ? { x: live.x, y: live.y } : actor && !actor.out ? { x: actor.x, y: actor.y } : null;
        if (r.done) {
          runner.current = null;
          applied.current++;
          speed.current = SPEED.normal;
          setNotes([`${namesRef.current[r.side]}'s turn:`, ...ww.notes.slice(0, 6)]);
          redraw();
        }
      }
      // Size and camera.
      const vw = c.clientWidth;
      const vh = c.clientHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (c.width !== Math.round(vw * dpr) || c.height !== Math.round(vh * dpr)) {
        c.width = Math.round(vw * dpr);
        c.height = Math.round(vh * dpr);
      }
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const cm = cam.current;
      cm.s = Math.max(vh / SKIRMISH.h, vw / SKIRMISH.w) * zoom.current;
      const f = follow.current;
      if (f) {
        const tx = f.x - vw / 2 / cm.s;
        const ty = f.y - vh / 2 / cm.s;
        cm.x += (tx - cm.x) * 0.12;
        cm.y += (ty - cm.y) * 0.12;
      }
      cm.x = Math.max(-40, Math.min(SKIRMISH.w + 40 - vw / cm.s, cm.x));
      cm.y = Math.max(-200, Math.min(SKIRMISH.h - vh / cm.s, cm.y));
      const v = view.current;
      const dim = new Set<Body>(ww.bodies.filter((b) => !b.out && restProblem(ww, b.side, b.i) !== undefined && b.side === moverOf(m, ww.turn)));
      drawField(ctx, ww, cm, vw, vh, painter.current, {
        sel: r ? undefined : v.sel, ghost: r ? undefined : v.ghost, aim: r ? undefined : v.aim, reach: r ? undefined : v.reach,
        shots: r?.shots ?? [], colors: { a: ww.armies.a.color, b: ww.armies.b.color }, dim, frame,
      });
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Look at the unit that's up when a turn comes round.
  useEffect(() => {
    if (selBody) follow.current = { x: selBody.x, y: selBody.y };
    const t = setTimeout(() => { follow.current = null; }, 900);
    return () => clearTimeout(t);
  }, [selBody?.i, w.turn, myTurn]);

  // Pointer: in Move, a tap sends the unit there (or picks another of yours) and a drag pans; in Aim, a drag aims.
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean; aiming: boolean } | null>(null);
  const toWorld = (px: number, py: number) => ({ x: px / cam.current.s + cam.current.x, y: py / cam.current.s + cam.current.y });
  const local = (e: React.PointerEvent) => {
    const rect = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const aimAt = (px: number, py: number) => {
    if (!preview) return;
    const sx = (preview.b.x - cam.current.x) * cam.current.s;
    const sy = (preview.b.y - cam.current.y) * cam.current.s;
    const dx = px - sx;
    const dy = sy - py;
    const d = Math.hypot(dx, dy);
    if (d < 6) return;
    setAng(Math.round((Math.atan2(dy, dx) * 1800) / Math.PI));
    const full = Math.min(canvas.current!.clientWidth, canvas.current!.clientHeight) * 0.42;
    setPow(Math.max(5, Math.min(100, Math.round((d / full) * 100))));
  };
  const onDown = (e: React.PointerEvent) => {
    const p = local(e);
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const aiming = myTurn && mode === 'aim';
    drag.current = { x: p.x, y: p.y, cx: cam.current.x, cy: cam.current.y, moved: false, aiming };
    follow.current = null;
    if (aiming) aimAt(p.x, p.y);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = local(e);
    if (Math.hypot(p.x - d.x, p.y - d.y) > 8) d.moved = true;
    if (d.aiming) return aimAt(p.x, p.y);
    if (d.moved) {
      cam.current.x = d.cx - (p.x - d.x) / cam.current.s;
      cam.current.y = d.cy - (p.y - d.y) / cam.current.s;
    }
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved || d.aiming || !myTurn || !selBody || !selUnit) return;
    const p = toWorld(local(e).x, local(e).y);
    const other = pickable.find((b) => (b.x - p.x) ** 2 + (b.y - p.y) ** 2 <= (b.r + 6) ** 2);
    if (other && other !== selBody) {
      setSel(other.i);
      setGun(-1);
      setTo(undefined);
      setFly(undefined);
      return;
    }
    if (selUnit.flying) {
      setFly([Math.round(p.x), Math.round(p.y)]);
      setTo(undefined);
    } else {
      const r = moveBudget(selUnit);
      setTo(Math.round(Math.max(selBody.x - r, Math.min(selBody.x + r, p.x))));
      setFly(undefined);
    }
  };

  const fire = async () => {
    if (!selBody || !selUnit || sending) return;
    const t: TurnInput = { u: selBody.i, g, ang, pow, ...(to !== undefined ? { to } : {}), ...(fly ? { fly } : {}) };
    setSending(true);
    setNotes([]);
    try {
      await onTurn(t);
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSending(false);
    }
  };

  const windPct = Math.round((Math.abs(w.wind) / SKIRMISH.wind) * 100);
  const windArrows = w.wind === 0 ? '·' : (w.wind > 0 ? '▶' : '◀').repeat(1 + Math.min(2, Math.floor(windPct / 34)));
  const sudden = SKIRMISH.sudden.turn - w.turn;
  const gunNow = selUnit?.guns[g];
  const shotsNow = selBody && gunNow ? volley(w, selBody, gunNow).n : 0;
  const result = over && !moving ? (over === 'draw' ? 'A draw: both sides are gone.' : `${names[over]} ${mine.length === 1 && mine[0] === over ? '(you) ' : ''}won.`) : null;

  return (
    <div className="warpath-screen sk-screen">
      <canvas ref={canvas} className="warpath-canvas" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => (drag.current = null)} />
      <div className="sk-top">
        <button className="ghost sk-icon" onClick={onClose} aria-label="Back"><Icon name="l:arrow-left" /></button>
        {(['a', 'b'] as Side[]).map((s) => (
          <div key={s} className={`sk-side${side === s && !over ? ' up' : ''}`}>
            <span className="sk-name" style={{ color: w.armies[s].color }}>{names[s]}</span>
            <span className="sk-bar"><span style={{ width: `${Math.round(strength(w, s) * 100)}%`, background: w.armies[s].color }} /></span>
          </div>
        ))}
        <span className="sk-wind" title="Wind: it pushes every shot but Indirect ones">Wind {windArrows} {windPct}%</span>
        <span className="sk-turn">Turn {w.turn + 1}{sudden > 0 ? ` · water rises in ${sudden}` : ' · water rising'}</span>
        <button className="ghost sk-icon" onClick={() => (zoom.current = Math.max(1, zoom.current / 1.25))} aria-label="Zoom out">−</button>
        <button className="ghost sk-icon" onClick={() => (zoom.current = Math.min(3, zoom.current * 1.25))} aria-label="Zoom in">+</button>
      </div>

      {notes.length > 0 && !moving && (
        <div className="sk-notes" onClick={() => setNotes([])}>{notes.map((n, i) => (i ? <div key={i}>{n}</div> : <b key={i}>{n}</b>))}</div>
      )}

      <div className="sk-bottom">
        {moving && (
          <div className="sk-row">
            <span className="grow">{names[moverOf(match, w.turn)]}'s turn…</span>
            <button onClick={() => { speed.current = SPEED.fast; }}>Faster</button>
            <button onClick={() => { runner.current?.finish(); }}>Skip</button>
          </div>
        )}
        {!moving && result && (
          <div className="sk-row"><b className="grow">{result}</b><button className="primary" onClick={onClose}>Done</button></div>
        )}
        {!moving && !over && !myTurn && (
          <div className="sk-row">
            <span className="grow">{bot === side ? `${names[side]} is thinking…` : `Waiting for ${names[side]} to take their turn.`}</span>
            {onResign && !confirmResign && <button className="ghost" onClick={() => setConfirmResign(true)}>Resign</button>}
            {onResign && confirmResign && <button className="danger" onClick={onResign}>Resign: they win</button>}
          </div>
        )}
        {myTurn && selBody && selUnit && (
          <>
            {mine.length > 1 && <div className="sk-row small"><b>{names[side]}</b>&nbsp;to play. Pass the phone.</div>}
            <div className="sk-chips">
              {w.bodies.filter((b) => b.side === side && !b.out).map((b) => {
                const why = restProblem(w, side, b.i);
                const u = unitOf(w, b);
                return (
                  <button key={b.i} className={`sk-chip${b === selBody ? ' on' : ''}`} disabled={!!why} data-tip={why}
                    onClick={() => { setSel(b.i); setTo(undefined); setFly(undefined); setGun(-1); }}>
                    {u.name} <span className="muted">{u.size > 1 ? `×${modelsLeft(w, b)}` : `${Math.ceil(b.hp)}w`}</span>
                  </button>
                );
              })}
            </div>
            <div className="sk-chips">
              {selUnit.guns.map((gn, i) => (
                <button key={i} className={`sk-chip${i === g ? ' on' : ''}`} onClick={() => { setGun(i); if (!gn.melee) setMode('aim'); else setAng(faceFoe(w, selBody)); }}>
                  {gn.name} <span className="muted">{gn.melee ? 'melee' : `${gn.range}"`}{gn.ap ? ` AP${gn.ap}` : ''}{gn.blast > 1 ? ` B${gn.blast}` : ''}{gn.indirect ? ' ind.' : ''}</span>
                </button>
              ))}
            </div>
            <div className="sk-row">
              <span className="sk-seg">
                <button className={mode === 'move' ? 'on' : ''} onClick={() => setMode('move')}>Move</button>
                <button className={mode === 'aim' ? 'on' : ''} disabled={!!gunNow?.melee} onClick={() => setMode('aim')}>Aim</button>
              </span>
              {gunNow?.melee ? (
                <span className="grow small">Strike {ang > 900 && ang < 2700 ? '◀ left' : 'right ▶'}
                  <button className="ghost" onClick={() => setAng(ang > 900 && ang < 2700 ? 0 : 1800)}>Turn</button></span>
              ) : (
                <span className="grow small sk-aim">
                  <button className="ghost" onClick={() => setAng(ang + 10)}>↺</button>{(ang / 10).toFixed(0)}°<button className="ghost" onClick={() => setAng(ang - 10)}>↻</button>
                  <button className="ghost" onClick={() => setPow(Math.max(0, pow - 1))}>−</button>{pow}%<button className="ghost" onClick={() => setPow(Math.min(100, pow + 1))}>+</button>
                </span>
              )}
              <button className="primary" disabled={sending} onClick={fire}>{gunNow?.melee ? 'Strike' : `Fire ${shotsNow > 1 ? `×${shotsNow}` : ''}`}</button>
            </div>
            <div className="sk-row muted small">
              {mode === 'move'
                ? (to !== undefined || fly ? 'Tap elsewhere to change the move. ' : `Tap where ${selUnit.name} should go (up to ${selUnit.move}"), or fire from here. `) + 'Drag to look around.'
                : 'Drag from the unit: the direction is the angle, the length the power.'}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
