import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DuelResult } from './DuelResult';
import { GAME_NAMES } from '../gameNames';
import { DEPLOY, SKIRMISH, other, type Side } from '../../rules/skirmish/data';
import { moverIn, outcome, pendingSetup, replay, restProblem, strength, type Match } from '../../rules/skirmish/game';
import { botSetup, botTurn } from '../../rules/skirmish/bot';
import { fieldKind } from '../../rules/skirmish/terrain';
import { applySetup, canAct, stepUnits, zoneOf, type Placement } from '../../rules/skirmish/sim';
import { bodyOf, cloneWorld, contactFoe, gunNames, modelsLeft, outOfReach, moveBudget, trace, TurnRunner, unitOf, volley, type Body, type TurnInput, type World } from '../../rules/skirmish/sim';
import { Icon } from '../Icon';
import { SoundButton } from '../SoundButton';
import { toast } from '../ui';
import { RulesButton } from '../GameRules';
import { BarrageIntro } from './BarrageIntro';
import { drawField, GroundPainter, type Cam } from './draw';
import { endingFor, fieldEar, useEnding } from '../../sound/games';
import { play } from '../../sound/sound';

// A Skirmish match on screen. Every turn, the player's own and the other side's, arrives as a new turn on `match` and is
// played out tick by tick on this device's copy of the field. On this device's turn: pick a unit; walk (tap), leap
// (drag, like aiming a shot) or fly (tap); then aim each ranged weapon on its own (drag: the direction is the angle,
// the length the power) and fire them all. Melee weapons strike whatever enemy the unit ends its move touching.

export interface PlayProps {
  match: Match;
  /** The sides this device plays: one in a duel, both when passing the phone. */
  mine: Side[];
  /** The side the practice bot plays, if any. */
  bot?: Side;
  names: Record<Side, string>;
  /** Send a turn: the parent stores it and hands back the match with it added. */
  onTurn: (t: TurnInput) => Promise<void>;
  /** Send a deployment step. */
  onSetup: (list: Placement[]) => Promise<void>;
  onResign?: () => void;
  /** Buttons to claim a game the other player has left hanging. */
  claim?: ReactNode;
  /** Said when the game ended off the field (a resignation or a claim). */
  ended?: string;
  /** Who that left as the winner. */
  endedAs?: Side | 'draw';
  onClose: () => void;
}

/** Walk along the ground, leap (a drag) or fly (a tap, for a flier), or aim the guns. */
type Mode = 'move' | 'jump' | 'aim';

/** One ranged weapon's aim this turn; a held weapon doesn't fire. */
interface GunAim { ang: number; pow: number; hold: boolean }
/** Ticks played a frame (60 ticks are a second of the field): slow enough to follow a shot, and fast forward. */
const SPEED = { normal: 0.7, fast: 6 };
/** How far from the aim handle (or the body) a press grabs it, in screen pixels. */
const GRAB = 32;
const NOTES_KEY = 'skirmish.notesHidden';
/** Zoom: each button press, the most in (times filling the screen), and the margin round the whole field at the most out. */
const ZOOM = { step: 1.25, max: 3, margin: 0.92 };

export function SkirmishPlay({ match, mine, bot, names, onTurn, onSetup, onResign, claim, ended, endedAs, onClose }: PlayProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  // The field shows the turns before the newest one, so that one plays out on opening (unless it was this device's).
  const startAt = useMemo(() => {
    const n = match.turns.length;
    return n > 0 && !mine.includes(moverIn(replay(match, n - 1), match)) ? n - 1 : n;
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
  const topBar = useRef<HTMLDivElement>(null);
  const bottomBar = useRef<HTMLDivElement>(null);
  const speed = useRef(SPEED.normal);
  const ticks = useRef(0);
  const [, bump] = useState(0);
  const redraw = () => bump((n) => n + 1);
  const [notes, setNotes] = useState<string[]>([]);
  /** The last turn's notes folded to a pill; remembered on this device. */
  const [notesHidden, setNotesHidden] = useState(() => localStorage.getItem(NOTES_KEY) === '1');
  const hideNotes = (h: boolean) => {
    setNotesHidden(h);
    try { localStorage.setItem(NOTES_KEY, h ? '1' : '0'); } catch { /* private mode */ }
  };
  const [sending, setSending] = useState(false);
  const [rawMode, setMode] = useState<Mode>('move');
  const [sel, setSel] = useState<number | null>(null);
  /** The ranged weapon being aimed; -1 = the unit's first. */
  const [gun, setGun] = useState(-1);
  const [to, setTo] = useState<number | undefined>();
  const [fly, setFly] = useState<[number, number] | undefined>();
  const [leap, setLeap] = useState<[number, number] | undefined>();
  /** Each ranged weapon's aim, by weapon index (unset: the side's default). */
  const [aims, setAims] = useState<Record<number, GunAim>>({});
  const [confirmResign, setConfirmResign] = useState(false);
  const resign = !ended && onResign && (confirmResign
    ? <button className="danger" onClick={onResign}>Resign: they win</button>
    : <button className="ghost" onClick={() => setConfirmResign(true)}>Resign</button>);

  const w = world.current;
  const over = outcome(w);
  const moving = runner.current !== null || applied.current < match.turns.length;
  useEnding(moving ? 'playing' : endingFor(over ?? endedAs, mine));
  // Deployment first (newer matches), then turns.
  const step = pendingSetup(match);
  const side = step ? step.side : moverIn(w, match);
  const [seeField, setSeeField] = useState(false);
  const myTurn = !ended && !step && !over && !moving && mine.includes(side) && bot !== side;
  const mySetup = !ended && !!step && !over && mine.includes(step.side) && bot !== step.side;
  // This deployment step as planned so far: [unit, x, y], applied in order to a copy of the field.
  const [placed, setPlaced] = useState<Placement[]>([]);
  const [placing, setPlacing] = useState<number | null>(null);
  const [placeWhy, setPlaceWhy] = useState('');
  const stepKey = match.deploy?.length ?? 0;
  const setupW = useMemo(() => {
    if (!step) return null;
    const copy = cloneWorld(w);
    applySetup(copy, step, mySetup ? placed : []);
    return copy;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step?.side, step?.kind, stepKey, placed, mySetup, w]);
  const toPlace = step && mySetup ? stepUnits(w, step) : [];
  const placingNow = placing !== null && toPlace.includes(placing) ? placing : (toPlace[0] ?? null);

  // The unit to act: the first that may, until the player picks another.
  const pickable = myTurn ? w.bodies.filter((b) => b.side === side && !b.out && !restProblem(w, side, b.i)) : [];
  const selBody = myTurn ? (sel !== null && pickable.some((b) => b.i === sel) ? bodyOf(w, side, sel) : pickable[0]) : undefined;
  const selUnit = selBody ? unitOf(w, selBody) : undefined;
  // A flier has no walk: it flies. An Immobile unit only aims.
  const mode: Mode = selUnit?.immobile ? 'aim' : selUnit?.flying && rawMode === 'move' ? 'jump' : rawMode;
  const ranged = selUnit ? selUnit.guns.map((x, i) => (x.melee ? -1 : i)).filter((i) => i >= 0) : [];
  const blades = selUnit ? selUnit.guns.filter((x) => x.melee) : [];
  const g = ranged.includes(gun) ? gun : (ranged[0] ?? -1);

  // Where it ends its move, played out on a copy of the field (and a leap's path, for its line).
  const preview = useMemo(() => {
    if (!selBody) return null;
    const copy = cloneWorld(w);
    const r = new TurnRunner(copy, side, { u: selBody.i, to, fly, leap, aims: [] });
    r.moveOnly();
    const b = bodyOf(copy, side, selBody.i)!;
    return { w: copy, b, path: r.path, foe: b.out ? undefined : contactFoe(copy, b) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selBody?.i, side, to, fly?.[0], fly?.[1], leap?.[0], leap?.[1], w.turn, applied.current]);

  // Weapons that can't reach any enemy from where the unit ends up start held; the player can still fire them.
  const far = new Set(preview && selUnit ? ranged.filter((i) => outOfReach(preview.w, preview.b, selUnit.guns[i])) : []);
  const aimOf = (i: number): GunAim => aims[i] ?? { ang: side === 'a' ? 450 : 1350, pow: 60, hold: far.has(i) };
  const cur = aimOf(g);
  const setCur = (o: Partial<GunAim>) => setAims((x) => ({ ...x, [g]: { ...aimOf(g), ...o } }));
  /** Hold every ranged weapon, or (all held already) fire them all. */
  const holdAll = (hold: boolean) => setAims(Object.fromEntries(ranged.map((i) => [i, { ...aimOf(i), hold }])));

  const aim = useMemo(() => {
    if (!preview || !selUnit) return undefined;
    if (mode === 'jump' && leap) return preview.path;
    if (mode !== 'aim' || g < 0 || cur.hold) return undefined;
    // The first stretch of a true shot's flight: enough to aim by, not where it lands.
    return trace(preview.w, preview.b, selUnit.guns[g], cur.ang, cur.pow, 3).path.slice(0, 16);
  }, [preview, selUnit, g, cur.ang, cur.pow, cur.hold, mode, leap]);

  // A new deployment step: build the field again with it (nothing has been blown away yet).
  const setupSeen = useRef(stepKey);
  useEffect(() => {
    if (setupSeen.current === stepKey) return;
    setupSeen.current = stepKey;
    world.current = replay(match, applied.current);
    painter.current = null;
    setPlaced([]);
    setPlacing(null);
    setPlaceWhy('');
    redraw();
  }, [stepKey, match]);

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

  // The bot's move (or deployment), a moment after the field settles.
  useEffect(() => {
    if (!bot || over || moving || side !== bot) return;
    const st = pendingSetup(matchRef.current);
    const t = setTimeout(() => {
      if (st) void onSetup(botSetup(world.current, st));
      else void onTurn(botTurn(world.current, bot));
    }, 500);
    return () => clearTimeout(t);
  }, [bot, over, moving, side, onTurn, onSetup, match.turns.length, stepKey]);

  // Reset the plan when the turn changes hands.
  useEffect(() => {
    setTo(undefined);
    setFly(undefined);
    setLeap(undefined);
    setAims({});
    setSel(null);
    setGun(-1);
    setMode('move');
  }, [w.turn]);

  // The loop: advance any turn being played, follow the action, draw.
  const reach = selUnit && selBody && (mode === 'move' || (mode === 'jump' && selUnit.flying)) ? { x: selBody.x, y: selBody.y, r: moveBudget(selUnit), flying: mode === 'jump' } : undefined;
  // The aim handle: from where the leap starts (the unit now) or the gun fires (where it ends its move).
  const handle = !myTurn || !selUnit ? undefined
    : mode === 'aim' && g >= 0 && preview ? { ox: preview.b.x, oy: preview.b.y, ang: cur.ang, pow: cur.pow, set: !cur.hold }
    : mode === 'jump' && !selUnit.flying && selBody
      ? { ox: selBody.x, oy: selBody.y, ang: leap?.[0] ?? (side === 'a' ? 450 : 1350), pow: leap?.[1] ?? 50, set: !!leap }
      : undefined;
  // Deployment: the zones, and rings for how near the enemy the unit being placed may go (or how far a Scout may move).
  const placeBody = setupW && placingNow !== null ? bodyOf(setupW, step!.side, placingNow) : undefined;
  const placeUnit = placingNow !== null && step ? w.armies[step.side].units[placingNow] : undefined;
  const zones = step && mySetup ? (['a', 'b'] as Side[]).map((s) => {
    const [x0, x1] = zoneOf(s);
    return { x0, x1, color: s === step.side ? 'rgba(120, 220, 140, 0.10)' : 'rgba(255, 110, 90, 0.10)' };
  }) : undefined;
  const free = !!placeUnit && (step?.kind === 'late' ? placeUnit.ambush : placeUnit.immobile);
  const rings = !step || !mySetup || !setupW || !placeUnit ? undefined
    : free ? setupW.bodies.filter((o) => !o.out && o.side !== step.side).map((o) => ({ x: o.x, y: o.y, r: o.r + DEPLOY.gap * SKIRMISH.inch, color: 'rgba(255, 140, 110, 0.6)' }))
    : step.kind === 'late' && placeUnit.scout ? (() => { const b0 = bodyOf(w, step.side, placingNow!); return b0 ? [{ x: b0.x, y: b0.y, r: DEPLOY.scout * SKIRMISH.inch, color: 'rgba(140, 230, 160, 0.7)' }] : undefined; })()
    : undefined;
  const view = useRef({ sel: selBody, ghost: preview?.b, aim, reach, handle, setupW, zones, rings, placeBody });
  view.current = { sel: selBody, ghost: preview?.b, aim, reach, handle, setupW, zones, rings, placeBody };
  const follow = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    let raf = 0;
    let frame = 0;
    const listen = fieldEar(world.current.fx);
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
        const s = moverIn(ww, m);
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
        // Whole ticks, carrying the fraction over to the next frame.
        ticks.current += speed.current;
        for (; ticks.current >= 1 && !r.done; ticks.current--) r.step();
        listen(ww.fx, r.shots);
        const live = r.shots.find((s) => !s.done && s.wait <= 0);
        const actor = bodyOf(ww, r.side, r.input.u);
        follow.current = live ? { x: live.x, y: live.y } : actor && !actor.out ? { x: actor.x, y: actor.y } : null;
        if (r.done) {
          runner.current = null;
          applied.current++;
          speed.current = SPEED.normal;
          ticks.current = 0;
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
      // Zoom 1 fills the screen with field; zooming out goes as far as the whole field with a margin round it.
      const fill = Math.max(vh / SKIRMISH.h, vw / SKIRMISH.w);
      const whole = Math.min(vh / SKIRMISH.h, vw / SKIRMISH.w) * ZOOM.margin;
      zoom.current = Math.max(whole / fill, Math.min(ZOOM.max, zoom.current));
      cm.s = fill * zoom.current;
      // A camera knocked to nothing (a bad point to follow) would lose the whole field: put it back.
      if (!Number.isFinite(cm.x) || !Number.isFinite(cm.y)) {
        cm.x = 0;
        cm.y = 0;
      }
      const f = follow.current && Number.isFinite(follow.current.x) && Number.isFinite(follow.current.y) ? follow.current : null;
      if (f) {
        const tx = f.x - vw / 2 / cm.s;
        const ty = f.y - vh / 2 / cm.s;
        cm.x += (tx - cm.x) * 0.12;
        cm.y += (ty - cm.y) * 0.12;
      }
      // A field narrower than the screen sits in the middle of it, and one shorter between the bars.
      if (SKIRMISH.w * cm.s <= vw) cm.x = (SKIRMISH.w - vw / cm.s) / 2;
      else cm.x = Math.max(-40, Math.min(SKIRMISH.w + 40 - vw / cm.s, cm.x));
      if (SKIRMISH.h * cm.s <= vh) {
        // Centred in what the bars leave clear (or in the whole screen, if that's too small for it).
        const top = topBar.current?.offsetHeight ?? 0;
        const clear = vh - top - (bottomBar.current?.offsetHeight ?? 0);
        const mid = SKIRMISH.h * cm.s <= clear ? top + clear / 2 : vh / 2;
        cm.y = SKIRMISH.h / 2 - mid / cm.s;
      }
      else cm.y = Math.max(-200, Math.min(SKIRMISH.h - vh / cm.s, cm.y));
      const v = view.current;
      // During deployment the field shown is the step as planned.
      const shown = !r && v.setupW ? v.setupW : ww;
      const dim = new Set<Body>(shown.bodies.filter((b) => !b.out && !v.setupW && restProblem(shown, b.side, b.i) !== undefined && b.side === moverIn(shown, m)));
      drawField(ctx, shown, cm, vw, vh, painter.current, {
        zones: r ? undefined : v.zones, rings: r ? undefined : v.rings,
        sel: r ? undefined : v.setupW ? v.placeBody : v.sel, ghost: r ? undefined : v.ghost, aim: r ? undefined : v.aim, reach: r ? undefined : v.reach,
        handle: r || !v.handle ? undefined : handleAt(v.handle, vw, vh),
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

  // Pointer: a press on the aim handle (or the unit) aims; anywhere else a drag pans and a tap moves the unit (or picks another of yours).
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean; aiming: boolean; ox: number; oy: number } | null>(null);
  const toWorld = (px: number, py: number) => ({ x: px / cam.current.s + cam.current.x, y: py / cam.current.s + cam.current.y });
  const local = (e: { clientX: number; clientY: number }) => {
    const rect = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  /** The handle on the screen: the body, and the knob out along the angle as far as the power. */
  function handleAt(h: { ox: number; oy: number; ang: number; pow: number; set: boolean }, vw: number, vh: number) {
    const x0 = (h.ox - cam.current.x) * cam.current.s;
    const y0 = (h.oy - cam.current.y) * cam.current.s;
    const len = (Math.min(vw, vh) * 0.42 * h.pow) / 100;
    const r = (h.ang * Math.PI) / 1800;
    return { x0, y0, x: x0 + Math.cos(r) * len, y: y0 - Math.sin(r) * len, set: h.set };
  }
  /** Drag the handle: from the body, the direction is the angle and the length the power. */
  const aimAt = (px: number, py: number) => {
    const leaping = mode === 'jump';
    if (!handle) return;
    const c = canvas.current!;
    const { x0: sx, y0: sy } = handleAt(handle, c.clientWidth, c.clientHeight);
    const dx = px - sx;
    const dy = sy - py;
    const d = Math.hypot(dx, dy);
    if (d < 6) return;
    const a = Math.round((Math.atan2(dy, dx) * 1800) / Math.PI);
    const full = Math.min(c.clientWidth, c.clientHeight) * 0.42;
    const pw = Math.max(5, Math.min(100, Math.round((d / full) * 100)));
    if (leaping) {
      setLeap([a, pw]);
      setTo(undefined);
    } else if (g >= 0) setCur({ ang: a, pow: pw, hold: false });
  };
  /** Zoom about a point on the screen (its centre by default), keeping what's under it in place. */
  const zoomBy = (k: number, px?: number, py?: number) => {
    const c = canvas.current;
    if (!c) return;
    const cx = px ?? c.clientWidth / 2;
    const cy = py ?? c.clientHeight / 2;
    const cm = cam.current;
    const wx = cm.x + cx / cm.s;
    const wy = cm.y + cy / cm.s;
    const was = cm.s;
    zoom.current *= k;
    // The draw loop clamps the zoom; take the scale it will use.
    const fill = Math.max(c.clientHeight / SKIRMISH.h, c.clientWidth / SKIRMISH.w);
    const whole = Math.min(c.clientHeight / SKIRMISH.h, c.clientWidth / SKIRMISH.w) * ZOOM.margin;
    zoom.current = Math.max(whole / fill, Math.min(ZOOM.max, zoom.current));
    const s = fill * zoom.current;
    if (s === was) return;
    cm.s = s;
    cm.x = wx - cx / s;
    cm.y = wy - cy / s;
    follow.current = null;
  };
  const onWheel = (e: React.WheelEvent) => {
    const p = local(e);
    zoomBy(e.deltaY < 0 ? ZOOM.step : 1 / ZOOM.step, p.x, p.y);
  };
  /** Fingers on the field, for a pinch. */
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<number | null>(null);
  const onDown = (e: React.PointerEvent) => {
    touches.current.set(e.pointerId, local(e));
    if (touches.current.size === 2) {
      const [a, b] = [...touches.current.values()];
      pinch.current = Math.hypot(a.x - b.x, a.y - b.y);
      drag.current = null;
      return;
    }
    const p = local(e);
    (e.target as Element).setPointerCapture?.(e.pointerId);
    // A press on the handle's knob (or on the body) aims; anywhere else it pans the field, or taps.
    let aiming = false;
    let ox = 0;
    let oy = 0;
    if (handle) {
      const h = handleAt(handle, canvas.current!.clientWidth, canvas.current!.clientHeight);
      if (Math.hypot(p.x - h.x, p.y - h.y) <= GRAB) {
        aiming = true;
        ox = h.x - p.x;
        oy = h.y - p.y;
      } else if (Math.hypot(p.x - h.x0, p.y - h.y0) <= GRAB * 0.75) aiming = true;
    }
    if (aiming) play('click');
    drag.current = { x: p.x, y: p.y, cx: cam.current.x, cy: cam.current.y, moved: false, aiming, ox, oy };
    follow.current = null;
  };
  const onMove = (e: React.PointerEvent) => {
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, local(e));
    if (pinch.current !== null && touches.current.size === 2) {
      const [a, b] = [...touches.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch.current > 0 && d > 0) zoomBy(d / pinch.current, (a.x + b.x) / 2, (a.y + b.y) / 2);
      pinch.current = d;
      return;
    }
    const d = drag.current;
    if (!d) return;
    const p = local(e);
    if (Math.hypot(p.x - d.x, p.y - d.y) > 8) d.moved = true;
    if (d.aiming) return aimAt(p.x + d.ox, p.y + d.oy);
    if (d.moved) {
      cam.current.x = d.cx - (p.x - d.x) / cam.current.s;
      cam.current.y = d.cy - (p.y - d.y) / cam.current.s;
    }
  };
  const onUp = (e: React.PointerEvent) => {
    touches.current.delete(e.pointerId);
    if (pinch.current !== null) {
      // The pinch ends with both fingers off; the one left doesn't tap or drag.
      if (touches.current.size === 0) pinch.current = null;
      drag.current = null;
      return;
    }
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved && mySetup && step && setupW) {
      const p = toWorld(local(e).x, local(e).y);
      // A tap on one of the units being placed picks it; anywhere else puts the picked one there.
      const hit = setupW.bodies.find((b) => b.side === step.side && !b.out && toPlace.includes(b.i) && (b.x - p.x) ** 2 + (b.y - p.y) ** 2 <= (b.r + 6) ** 2);
      if (hit && hit.i !== placingNow) { setPlacing(hit.i); setPlaceWhy(''); return; }
      if (placingNow === null) return;
      const list: Placement[] = [...placed.filter((q) => q[0] !== placingNow), [placingNow, Math.round(p.x), Math.round(p.y)]];
      const res = applySetup(cloneWorld(w), step, list);
      const last = res[res.length - 1];
      if (typeof last === 'string') { setPlaceWhy(last); return; }
      setPlaceWhy('');
      // Keep only what still goes (moving one unit can block another's spot).
      setPlaced(list.filter((_, k) => typeof res[k] !== 'string'));
      play('build');
      return;
    }
    if (!d || d.moved || d.aiming || !myTurn || !selBody || !selUnit) return;
    const p = toWorld(local(e).x, local(e).y);
    const other = pickable.find((b) => (b.x - p.x) ** 2 + (b.y - p.y) ** 2 <= (b.r + 6) ** 2);
    if (other && other !== selBody) return pickUnit(other.i);
    if (mode === 'jump' && selUnit.flying) {
      // Fly there; no further than its move.
      const r = moveBudget(selUnit);
      const dx = p.x - selBody.x;
      const dy = p.y - selBody.y;
      const k = Math.min(1, r / Math.max(1, Math.hypot(dx, dy)));
      setFly([Math.round(selBody.x + dx * k), Math.round(selBody.y + dy * k)]);
    } else if (mode === 'move' && !selUnit.flying) {
      const r = moveBudget(selUnit);
      setTo(Math.round(Math.max(selBody.x - r, Math.min(selBody.x + r, p.x))));
      setLeap(undefined);
    }
  };

  const pickUnit = (i: number) => {
    setSel(i);
    setGun(-1);
    setTo(undefined);
    setFly(undefined);
    setLeap(undefined);
    setAims({});
  };

  const firing = ranged.filter((i) => !aimOf(i).hold);
  const fire = async () => {
    if (!selBody || !selUnit || sending) return;
    const t: TurnInput = {
      u: selBody.i,
      aims: firing.map((i) => [i, aimOf(i).ang, aimOf(i).pow] as [number, number, number]),
      ...(to !== undefined ? { to } : {}), ...(fly ? { fly } : {}), ...(leap ? { leap } : {}),
    };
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

  const sendSetup = async () => {
    if (!step || sending) return;
    setSending(true);
    try {
      await onSetup(placed);
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSending(false);
    }
  };
  const tagsOf = (u: { ambush?: boolean; scout?: boolean; immobile?: boolean }) => [u.ambush && 'Ambush', u.scout && 'Scout', u.immobile && 'Immobile'].filter(Boolean).join(', ');
  const setupHint = !step || !placeUnit ? ''
    : step.kind === 'deploy'
      ? placeUnit.immobile
        ? `${placeUnit.name} is Immobile: put it anywhere outside the enemy's zone (red), at least ${DEPLOY.gap}" from every enemy. It never moves in play.`
        : `Tap where ${placeUnit.name} goes, inside your zone (green). Units you don't place stay where they are.`
      : placeUnit.ambush
        ? `${placeUnit.name} is an Ambusher: put it anywhere outside the enemy's zone, outside the rings (${DEPLOY.gap}" from every enemy).`
        : `${placeUnit.name} is a Scout: move it up to ${DEPLOY.scout}" (inside its ring), at least ${DEPLOY.near}" from every enemy.`;
  // In rounds, the side waiting while the other finishes its units.
  const outNow = w.rounds && !step && !over ? (['a', 'b'] as Side[]).find((s) => !canAct(w, s) && canAct(w, other(s))) : undefined;

  const windPct = Math.round((Math.abs(w.wind) / SKIRMISH.wind) * 100);
  const windArrows = w.wind === 0 ? '·' : (w.wind > 0 ? '▶' : '◀').repeat(1 + Math.min(2, Math.floor(windPct / 34)));
  const sudden = SKIRMISH.sudden.turn - w.turn;
  const strikes = !!preview?.foe && blades.length > 0;
  const goLabel = firing.length ? `Fire ${firing.length > 1 ? `all ${firing.length}` : ''}${strikes ? ' + strike' : ''}` : strikes ? 'Strike' : 'End turn';
  const moveText = to !== undefined || fly || leap ? 'moving' : 'staying put';
  const result = over && !moving ? (over === 'draw' ? 'A draw: both sides are gone.' : `${names[over]} ${mine.length === 1 && mine[0] === over ? '(you) ' : ''}won.`) : null;
  // A game ended on the field or off it gets the same result card.
  const end = over ?? endedAs;

  return (
    <div className="warpath-screen sk-screen">
      <canvas ref={canvas} className="warpath-canvas" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onWheel={onWheel}
        onPointerCancel={(e) => { drag.current = null; touches.current.delete(e.pointerId); if (!touches.current.size) pinch.current = null; }} />
      <div className="sk-top" ref={topBar}>
        <button className="ghost sk-icon tap" onClick={onClose} aria-label="Back"><Icon name="l:arrow-left" /></button>
        {(['a', 'b'] as Side[]).map((s) => (
          <div key={s} className={`sk-side${side === s && !over ? ' up' : ''}`}>
            <span className="sk-name" style={{ color: w.armies[s].color }}>{names[s]}</span>
            <span className="sk-bar"><span style={{ width: `${Math.round(strength(w, s) * 100)}%`, background: w.armies[s].color }} /></span>
          </div>
        ))}
        <span className="sk-wind" title="Wind: it pushes every shot but Indirect ones">Wind {windArrows} {windPct}%</span>
        <span className="sk-turn">{step ? 'Deployment' : w.rounds ? `Round ${w.rounds.n + 1}` : `Turn ${w.turn + 1}`}{match.ground === 2 ? ` · ${fieldKind(match.seed)}` : ''}{sudden > 0 ? ` · water rises in ${sudden}` : ' · water rising'}</span>
        <SoundButton className="ghost sk-icon tap" />
        <RulesButton name={GAME_NAMES.skirmish} className="ghost sk-icon tap"><BarrageIntro open /></RulesButton>
        <button className="ghost sk-icon tap" onClick={() => zoomBy(1 / ZOOM.step)} aria-label="Zoom out">−</button>
        <button className="ghost sk-icon tap" onClick={() => zoomBy(ZOOM.step)} aria-label="Zoom in">+</button>
      </div>

      {notes.length > 0 && !moving && (
        notesHidden ? (
          <button className="sk-notes sk-notes-pill" onClick={() => hideNotes(false)}>Last turn ▾</button>
        ) : (
          <div className="sk-notes">
            <button className="ghost sk-notes-hide" onClick={() => hideNotes(true)} aria-label="Hide the last turn">Hide ▴</button>
            {notes.map((n, i) => (i ? <div key={i}>{n}</div> : <b key={i}>{n}</b>))}
          </div>
        )
      )}

      <div className="sk-bottom" ref={bottomBar}>
        {moving && (
          <div className="sk-row">
            <span className="grow">{names[moverIn(w, match)]}'s turn…</span>
            <button onClick={() => { speed.current = SPEED.fast; }}>Faster</button>
            <button onClick={() => { runner.current?.finish(); }}>Skip</button>
          </div>
        )}
        {!moving && result && (
          <div className="sk-row"><b className="grow">{result}</b><button className="primary" onClick={onClose}>Done</button></div>
        )}
        {mySetup && step && (
          <>
            {mine.length > 1 && <div className="sk-row small"><b>{names[step.side]}</b>&nbsp;to deploy. Pass the phone.</div>}
            <div className="sk-row small"><b>{step.kind === 'deploy' ? 'Deploy your units' : 'Ambushers and Scouts'}</b></div>
            <div className="sk-chips">
              {toPlace.map((i) => {
                const u = w.armies[step.side].units[i];
                const tags = tagsOf(u);
                return (
                  <button key={i} className={`sk-chip${i === placingNow ? ' on' : ''}`} onClick={() => { setPlacing(i); setPlaceWhy(''); }}>
                    {placed.some((q) => q[0] === i) ? '✓ ' : ''}{u.name}{tags && <span className="muted"> {tags}</span>}
                  </button>
                );
              })}
            </div>
            <div className="sk-row">
              <span className="grow small">{placeWhy ? <b className="sk-strike">{placeWhy}</b> : setupHint}</span>
              {placed.length > 0 && <button className="ghost" onClick={() => { setPlaced([]); setPlaceWhy(''); }}>Reset</button>}
              {resign}
              <button className="primary" disabled={sending} onClick={sendSetup}>Done</button>
            </div>
          </>
        )}
        {!moving && !over && !myTurn && !mySetup && (
          <div className="sk-row">
            <span className="grow">{ended ?? (bot === side ? `${names[side]} is thinking…` : step ? `Waiting for ${names[side]} to deploy.` : `Waiting for ${names[side]} to take their turn.`)}</span>
            {claim}
            {resign}
            {ended && <button className="primary" onClick={onClose}>Done</button>}
          </div>
        )}
        {myTurn && selBody && selUnit && (
          <>
            {mine.length > 1 && <div className="sk-row small"><b>{names[side]}</b>&nbsp;to play. Pass the phone.</div>}
            {outNow && <div className="sk-row small muted">{names[outNow]} has no unit left to act this round: {names[other(outNow)]} goes on until the round ends.</div>}
            <div className="sk-chips">
              {w.bodies.filter((b) => b.side === side && !b.out).map((b) => {
                const why = restProblem(w, side, b.i);
                const u = unitOf(w, b);
                return (
                  <button key={b.i} className={`sk-chip${b === selBody ? ' on' : ''}`} disabled={!!why} data-tip={why}
                    onClick={() => pickUnit(b.i)}>
                    {u.name} <span className="muted">{u.size > 1 ? `×${modelsLeft(w, b)}` : `${Math.ceil(b.hp)}w`}</span>
                  </button>
                );
              })}
            </div>
            {ranged.length > 0 && (
              <div className="sk-chips">
                {ranged.map((i) => {
                  const gn = selUnit.guns[i];
                  const at = aimOf(i);
                  return (
                    <button key={i} className={`sk-chip${i === g && mode === 'aim' ? ' on' : ''}${at.hold ? ' held' : ''}`} onClick={() => { setGun(i); setMode('aim'); }}>
                      {gn.name} <span className="muted">{gn.range}"{gn.ap ? ` AP${gn.ap}` : ''}{gn.blast > 1 ? ` B${gn.blast}` : ''}{gn.indirect ? ' ind.' : ''}
                        {' · '}{at.hold ? (far.has(i) ? 'out of reach' : 'held') : `${volley(w, selBody, gn).n}× ${Math.round(at.ang / 10)}° ${at.pow}%`}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {blades.length > 0 && (
              <div className="sk-row small">
                <span className="grow muted">Melee: {gunNames(blades)}.{' '}
                  {strikes ? <b className="sk-strike">Ends touching {unitOf(preview!.w, preview!.foe!).name}: strikes it.</b> : 'Strikes an enemy it ends its move touching.'}</span>
              </div>
            )}
            <div className="sk-row">
              <span className="sk-seg">
                {!selUnit.flying && !selUnit.immobile && <button className={mode === 'move' ? 'on' : ''} onClick={() => setMode('move')}>Walk</button>}
                {!selUnit.immobile && <button className={mode === 'jump' ? 'on' : ''} onClick={() => setMode('jump')}>{selUnit.flying ? 'Fly' : 'Leap'}</button>}
                {ranged.length > 0 && <button className={mode === 'aim' ? 'on' : ''} onClick={() => setMode('aim')}>Aim</button>}
              </span>
              {mode === 'aim' && g >= 0 ? (
                <span className="grow small sk-aim">
                  <button className="ghost" onClick={() => setCur({ ang: cur.ang + 10, hold: false })}>↺</button>{(cur.ang / 10).toFixed(0)}°<button className="ghost" onClick={() => setCur({ ang: cur.ang - 10, hold: false })}>↻</button>
                  <button className="ghost" onClick={() => setCur({ pow: Math.max(0, cur.pow - 1), hold: false })}>−</button>{cur.pow}%<button className="ghost" onClick={() => setCur({ pow: Math.min(100, cur.pow + 1), hold: false })}>+</button>
                  <button className={`ghost${cur.hold ? ' on' : ''}`} onClick={() => setCur({ hold: !cur.hold })}>{cur.hold ? 'Held' : 'Hold'}</button>
                </span>
              ) : mode === 'jump' && !selUnit.flying && leap ? (
                <span className="grow small sk-aim">
                  <button className="ghost" onClick={() => setLeap([leap[0] + 10, leap[1]])}>↺</button>{(leap[0] / 10).toFixed(0)}°<button className="ghost" onClick={() => setLeap([leap[0] - 10, leap[1]])}>↻</button>
                  <button className="ghost" onClick={() => setLeap([leap[0], Math.max(5, leap[1] - 1)])}>−</button>{leap[1]}%<button className="ghost" onClick={() => setLeap([leap[0], Math.min(100, leap[1] + 1)])}>+</button>
                  <button className="ghost" onClick={() => setLeap(undefined)}>Stay</button>
                </span>
              ) : <span className="grow" />}
              {ranged.length > 0 && (
                <button className="ghost" onClick={() => holdAll(firing.length > 0)}>{firing.length > 0 ? 'Skip shooting' : 'Shoot'}</button>
              )}
              <button className="primary" disabled={sending} onClick={fire}>{goLabel}</button>
            </div>
            <div className="sk-row muted small sk-help">
              <span className="grow">{mode === 'move'
                ? `Tap where ${selUnit.name} should walk (up to ${selUnit.move * SKIRMISH.moveMul}"). Now ${moveText}. Drag to look around.`
                : mode === 'jump' && selUnit.flying
                  ? `Tap where ${selUnit.name} should fly (up to ${selUnit.move * SKIRMISH.moveMul}"). Now ${moveText}. Drag to look around.`
                  : mode === 'jump'
                    ? `Drag the handle to aim ${selUnit.name}'s leap, like a shot (no wind; up to ${selUnit.move * SKIRMISH.leap.mul}" on the flat). Land on an enemy to strike it. Drag elsewhere to look around.`
                    : 'Drag the handle to aim this weapon: its direction is the angle, its length the power. Drag elsewhere to look around. Pick each weapon above to aim it; all fire together.'}</span>
              {resign}
            </div>
          </>
        )}
      </div>
      {end && !moving && !seeField && (
        <DuelResult game={GAME_NAMES.skirmish} over={end} mine={mine} names={names} how={result ?? ended ?? ''} onClose={onClose} onSeeField={() => setSeeField(true)} />
      )}
    </div>
  );
}
