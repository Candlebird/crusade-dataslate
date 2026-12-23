import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DuelResult } from './DuelResult';
import { GAME_NAMES } from '../gameNames';
import { DEPLOY, SKIRMISH, other, type Side } from '../../rules/skirmish/data';
import { moverIn, nextTurn, outcome, pendingSetup, playTurn, replay, restProblem, strength, type Match } from '../../rules/skirmish/game';
import { botSetup, botTurn } from '../../rules/skirmish/bot';
import { fieldKind } from '../../rules/skirmish/terrain';
import { applySetup, canAct, roundsToFlood, stepUnits, woundsOf, zoneOf, type Placement } from '../../rules/skirmish/sim';
import { bodyOf, cloneWorld, contactFoe, isCharge, placeAt, modelsLeft, outOfReach, moveBudget, trace, TurnRunner, unitOf, type Body, type TurnInput, type World } from '../../rules/skirmish/sim';
import { Icon } from '../Icon';
import { SoundButton } from '../SoundButton';
import { toast } from '../ui';
import { RulesButton } from '../GameRules';
import { BarrageIntro } from './BarrageIntro';
import { drawField, GroundPainter, type Cam } from './draw';
import { angleText, GunTiles, HoldButton, UnitTiles, wrapAngle, type GunAim } from './BarrageDock';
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

/**
 * What the player has planned for the unit chosen: how it moves, and what they chose for each ranged weapon. Its aim and
 * whether it holds are chosen apart: what's left out keeps its default (see aimOf).
 */
interface Plan { to?: number; fly?: [number, number]; leap?: [number, number]; aims: Record<number, Partial<GunAim>> }
const NO_PLAN: Plan = { aims: {} };
/** One press of an aim button: tenths of a degree, and percent of power. Shift with the arrow keys takes the fine step. */
const STEP = { ang: 5, fine: 1, pow: 1 };
/** Frames the field is held at the end of a turn, so what it did can be read. */
const LINGER = 45;
/** Ticks played a frame (60 ticks are a second of the field): slow enough to follow a shot, and fast forward. */
const SPEED = { normal: 0.7, walk: 2, fast: 6 };
/** How far from the aim handle (or the body) a press grabs it, in screen pixels. */
const GRAB = 36;
const NOTES_KEY = 'skirmish.notesHidden';
/** Zoom: each button press, the most in (times filling the screen), and the margin round the whole field at the most out. */
const ZOOM = { step: 1.25, max: 3, margin: 0.96 };
/** Full power on the aim handle, as a share of the shorter side of the field in view. */
const DRAW = 0.42;
const still = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The turns this device has seen: everything up to its own last one, so what the other side did since plays out on opening. */
function seenTurns(match: Match, mine: Side[]): number {
  const n = match.turns.length;
  if (!match.b || pendingSetup(match) || mine.length > 1) return n;
  const w = replay(match, 0);
  let seen = 0;
  for (let k = 0; k < n; k++) {
    if (mine.includes(moverIn(w))) seen = k + 1;
    playTurn(w, match.turns[k]);
  }
  return seen;
}

/** A player's name with its 's; a player with no name goes by You. */
const whose = (name: string) => (name === 'You' ? 'Your' : `${name}'s`);

/** What each unit lost over a turn, in words. */
function losses(w: World, before: { hp: number; models: number }[]): string[] {
  return w.bodies.flatMap((b, k) => {
    const lost = before[k].hp - b.hp;
    if (lost < 0.05 || b.out) return [];
    const m = before[k].models - modelsLeft(w, b);
    return [`${unitOf(w, b).name} loses ${lost.toFixed(1)} wounds${m && unitOf(w, b).size > 1 ? ` (${m} model${m > 1 ? 's' : ''})` : ''}.`];
  });
}

export function SkirmishPlay({ match, mine, bot, names, onTurn, onSetup, onResign, claim, ended, endedAs, onClose }: PlayProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  // Only on opening.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const startAt = useMemo(() => seenTurns(match, mine), []);
  // Built once: a fresh replay on every render would be a lot of work thrown away.
  const [opening] = useState(() => replay(match, startAt));
  const world = useRef<World>(opening);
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
  /** The tallest the dock has been at this screen size: the field keeps clear of it, and doesn't jump as it changes. */
  const dock = useRef({ key: '', h: 0 });
  /** The height of field in view just now, easing towards what the dock leaves. */
  const room = useRef(0);
  const speed = useRef(SPEED.normal);
  const ticks = useRef(0);
  /** Frames left of the pause after the turn being played. */
  const linger = useRef(0);
  const before = useRef<{ hp: number; models: number }[]>([]);
  const [, bump] = useState(0);
  const redraw = () => bump((n) => n + 1);
  const [notes, setNotes] = useState<string[]>([]);
  /** The last turn's notes folded to a pill; remembered on this device. */
  const [notesHidden, setNotesHidden] = useState(() => localStorage.getItem(NOTES_KEY) === '1');
  const hideNotes = (h: boolean) => {
    setNotesHidden(h);
    try { localStorage.setItem(NOTES_KEY, h ? '1' : '0'); } catch { /* private mode */ }
  };
  /** Opened again after a plan had folded them away. */
  const [peek, setPeek] = useState(false);
  const [sending, setSending] = useState(false);
  const [rawMode, setMode] = useState<Mode>('move');
  const [sel, setSel] = useState<number | null>(null);
  /** The ranged weapon being aimed; -1 = the unit's first. */
  const [gun, setGun] = useState(-1);
  const [plan, setPlan] = useState<Plan>(NO_PLAN);
  const planNow = useRef(plan);
  /** Earlier plans this turn, for Undo. A run of changes with the same tag (a drag, a held button) is one step back. */
  const past = useRef<{ plan: Plan; tag?: string }[]>([]);
  const edit = (o: Partial<Plan>, tag?: string) => {
    if (!tag || past.current[past.current.length - 1]?.tag !== tag) past.current.push({ plan: planNow.current, tag });
    planNow.current = { ...planNow.current, ...o };
    setPlan(planNow.current);
  };
  const clearPlan = () => {
    looked.current.clear();
    past.current = [];
    planNow.current = NO_PLAN;
    setPlan(NO_PLAN);
  };
  const undo = () => {
    const was = past.current.pop();
    if (!was) return;
    planNow.current = was.plan;
    setPlan(was.plan);
  };
  const { to, fly, leap } = plan;
  /** Weapons the player has had up for aiming this turn. */
  const looked = useRef(new Set<number>());
  /** How each weapon was last aimed, so the next round starts from there. */
  const lastAim = useRef(new Map<string, { ang: number; pow: number }>());
  const [confirmResign, setConfirmResign] = useState(false);
  const resign = !ended && onResign && (confirmResign
    ? <button className="danger bg-small tap" onClick={onResign} onBlur={() => setConfirmResign(false)}>Resign: they win</button>
    : <button className="ghost bg-small tap" onClick={() => setConfirmResign(true)}>Resign</button>);

  const w = world.current;
  const over = outcome(w);
  const moving = runner.current !== null || applied.current < match.turns.length;
  useEnding(moving ? 'playing' : endingFor(over ?? endedAs, mine));
  // Deployment first (newer matches), then turns.
  const step = pendingSetup(match);
  const side = step ? step.side : moverIn(w);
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
  const aimKey = (i: number) => `${side}:${selBody?.i}:${i}`;
  const aimOf = (i: number, p = plan): GunAim => ({ ...(lastAim.current.get(aimKey(i)) ?? { ang: side === 'a' ? 450 : 1350, pow: 60 }), hold: far.has(i), ...p.aims[i] });
  /** Whether the player has aimed it this turn (turning it on or off is no aim). */
  const aimed = (i: number, p = plan) => p.aims[i]?.ang !== undefined;
  const cur = aimOf(g);
  const setCur = (o: Partial<GunAim>, tag?: string) => edit({ aims: { ...planNow.current.aims, [g]: { ...planNow.current.aims[g], ...o } } }, tag && `${tag}:${g}`);
  /** Hold every ranged weapon, or (all held already) fire them all: those in reach, and any the player has aimed anyway. */
  const holdAll = (hold: boolean) => edit({
    aims: Object.fromEntries(ranged.map((i) => {
      const { hold: _was, ...kept } = planNow.current.aims[i] ?? {};
      return [i, hold ? { ...kept, hold } : aimed(i, planNow.current) ? { ...kept, hold } : kept];
    })),
  });
  /** Weapons that Fire all would turn on. */
  const ready = ranged.filter((i) => !far.has(i) || aimed(i));
  /** Turn the weapon or the leap by tenths of a degree, or change its power. */
  const turnBy = (ang: number, pow: number) => {
    const tag = ang ? 'turn' : 'power';
    if (mode === 'jump' && selUnit && !selUnit.flying) {
      const l = planNow.current.leap ?? leapStart;
      edit({ leap: [wrapAngle(l[0] + ang), Math.max(5, Math.min(100, l[1] + pow))], to: undefined }, `leap${tag}`);
    } else if (mode === 'aim' && g >= 0) {
      const c = aimOf(g, planNow.current);
      setCur({ ang: wrapAngle(c.ang + ang), pow: Math.max(0, Math.min(100, c.pow + pow)), hold: false }, tag);
    }
  };
  const leapStart: [number, number] = [side === 'a' ? 450 : 1350, 50];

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
    clearPlan();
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
      ? { ox: selBody.x, oy: selBody.y, ang: (leap ?? leapStart)[0], pow: (leap ?? leapStart)[1], set: !!leap }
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
  const foe = selUnit?.guns.some((x) => x.melee) ? preview?.foe : undefined;
  const view = useRef({ sel: selBody, foe, ghost: preview?.b, aim, reach, handle, setupW, zones, rings, placeBody });
  view.current = { sel: selBody, foe, ghost: preview?.b, aim, reach, handle, setupW, zones, rings, placeBody };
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
        before.current = ww.bodies.map((b) => ({ hp: b.hp, models: modelsLeft(ww, b) }));
        runner.current = nextTurn(ww, m.turns[applied.current]);
        if (!runner.current) {
          // One that can't be played passes, just as it does in a replay.
          const who = whose(namesRef.current[moverIn(ww)]);
          playTurn(ww, m.turns[applied.current++]);
          setNotes([`${who} turn can't be read, so it passed.`, ...ww.notes.slice(1)]);
          redraw();
        }
      }
      const r = runner.current;
      if (r) {
        // Whole ticks, carrying the fraction over to the next frame.
        // A long walk is the dull part: it goes by quicker.
        ticks.current += r.phase === 'move' && r.input.to !== undefined ? Math.max(speed.current, SPEED.walk) : speed.current;
        for (; ticks.current >= 1 && !r.done; ticks.current--) r.step();
        listen(ww.fx, r.shots);
        // The shot in the air; between and after them, where the last one came down; before them, whoever is acting.
        const live = r.shots.find((s) => !s.done && s.wait <= 0);
        const down = [...r.shots].reverse().find((s) => s.done && s.age > 0);
        const actor = bodyOf(ww, r.side, r.input.u);
        const at = live ?? down ?? (actor && !actor.out ? actor : undefined);
        follow.current = at ? { x: at.x, y: at.y } : null;
        if (r.done && !linger.current) linger.current = speed.current === SPEED.normal ? LINGER : LINGER / 3;
        else if (r.done && --linger.current <= 0) {
          linger.current = 0;
          runner.current = null;
          applied.current++;
          speed.current = SPEED.normal;
          ticks.current = 0;
          setPeek(false);
          setNotes([`${whose(namesRef.current[r.side])} turn`, ...ww.notes, ...losses(ww, before.current)].slice(0, 10));
          redraw();
        }
      }
      // Size and camera.
      const { vw, vh, top, clear: kept, fill, whole } = frameOf(c);
      // While a turn plays the dock is low: the field slides to the middle of the room there is, at the same size.
      const bar = bottomBar.current;
      const open = Math.max(kept, vh - top - (bar && bar.offsetLeft < vw - 2 ? bar.offsetHeight : 0));
      room.current = !room.current || still() || Math.abs(open - room.current) < 1 ? open : room.current + (open - room.current) * 0.15;
      const clear = room.current;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (c.width !== Math.round(vw * dpr) || c.height !== Math.round(vh * dpr)) {
        c.width = Math.round(vw * dpr);
        c.height = Math.round(vh * dpr);
      }
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const cm = cam.current;
      // Zoom 1 fills the space between the bars; zooming out goes as far as the whole field with a margin round it.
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
        const ty = f.y - (top + clear / 2) / cm.s;
        if (!still()) {
          cm.x += (tx - cm.x) * 0.12;
          cm.y += (ty - cm.y) * 0.12;
        } else if (Math.abs(tx - cm.x) * cm.s > vw * 0.35 || Math.abs(ty - cm.y) * cm.s > clear * 0.35) {
          // Asked for less motion: no gliding, only a jump when the action would leave the screen.
          cm.x = tx;
          cm.y = ty;
        }
      }
      // A field narrower than the screen sits in the middle of it, and one shorter between the bars.
      if (SKIRMISH.w * cm.s <= vw) cm.x = (SKIRMISH.w - vw / cm.s) / 2;
      else cm.x = Math.max(-40, Math.min(SKIRMISH.w + 40 - vw / cm.s, cm.x));
      if (SKIRMISH.h * cm.s <= clear) cm.y = SKIRMISH.h / 2 - (top + clear / 2) / cm.s;
      else cm.y = Math.max(-60 - top / cm.s, Math.min(SKIRMISH.h - (top + clear) / cm.s, cm.y));
      const v = view.current;
      // During deployment the field shown is the step as planned.
      const shown = !r && v.setupW ? v.setupW : ww;
      const dim = new Set<Body>(shown.bodies.filter((b) => !b.out && !v.setupW && restProblem(shown, b.side, b.i) !== undefined && b.side === moverIn(shown)));
      drawField(ctx, shown, cm, vw, vh, painter.current, {
        zones: r ? undefined : v.zones, rings: r ? undefined : v.rings,
        still: still(), foe: r ? undefined : v.foe, sel: r ? undefined : v.setupW ? v.placeBody : v.sel, ghost: r ? undefined : v.ghost, aim: r ? undefined : v.aim, reach: r ? undefined : v.reach,
        handle: r || !v.handle ? undefined : handleAt(v.handle, vw, kept),
        shots: r?.shots ?? [], colors: { a: ww.armies.a.color, b: ww.armies.b.color }, dim, frame,
      });
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Look at the unit that's up when a turn comes round.
  useEffect(() => {
    const at = mode === 'aim' ? preview?.b : selBody;
    if (at) follow.current = { x: at.x, y: at.y };
    const t = setTimeout(() => { follow.current = null; }, 900);
    return () => clearTimeout(t);
    // Only when the unit or what's being planned changes, not at each touch of the plan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selBody?.i, w.turn, myTurn, mode]);

  /** The part of the canvas between the bars, and the scales that fill it and that show the whole field in it. */
  function frameOf(c: HTMLCanvasElement) {
    const vw = c.clientWidth;
    const vh = c.clientHeight;
    const top = topBar.current?.offsetHeight ?? 0;
    const bar = bottomBar.current;
    // Beside the field (a phone held sideways) the dock covers none of it.
    const beside = !!bar && bar.offsetLeft >= vw - 2;
    const key = `${vw}x${vh}`;
    if (dock.current.key !== key) dock.current = { key, h: 0 };
    dock.current.h = Math.max(dock.current.h, beside ? 0 : bar?.offsetHeight ?? 0);
    const clear = Math.max(120, vh - top - dock.current.h);
    const wide = vw / SKIRMISH.w;
    const tall = clear / SKIRMISH.h;
    // Nearly the field's own shape: show all of its width rather than a strip less.
    return { vw, vh, top, clear, fill: tall > wide * 1.12 ? tall : wide, whole: Math.min(wide, tall) * ZOOM.margin };
  }

  // Pointer: a press on the aim handle (or the unit) aims; anywhere else a drag pans and a tap moves the unit (or picks another of yours).
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean; aiming: boolean; ox: number; oy: number } | null>(null);
  const toWorld = (px: number, py: number) => ({ x: px / cam.current.s + cam.current.x, y: py / cam.current.s + cam.current.y });
  const local = (e: { clientX: number; clientY: number }) => {
    const rect = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  /** The handle on the screen: the body, and the knob out along the angle as far as the power. */
  function handleAt(h: { ox: number; oy: number; ang: number; pow: number; set: boolean }, vw: number, clear: number) {
    const x0 = (h.ox - cam.current.x) * cam.current.s;
    const y0 = (h.oy - cam.current.y) * cam.current.s;
    const len = (Math.min(vw, clear) * DRAW * h.pow) / 100;
    const r = (h.ang * Math.PI) / 1800;
    return { x0, y0, x: x0 + Math.cos(r) * len, y: y0 - Math.sin(r) * len, set: h.set };
  }
  /** Presses so far: each drag of the handle is one step to undo. */
  const drags = useRef(0);
  /** Drag the handle: from the body, the direction is the angle and the length the power. */
  const aimAt = (px: number, py: number) => {
    if (!handle) return;
    const { vw, clear } = frameOf(canvas.current!);
    const { x0: sx, y0: sy } = handleAt(handle, vw, clear);
    const dx = px - sx;
    const dy = sy - py;
    const d = Math.hypot(dx, dy);
    if (d < 6) return;
    const a = wrapAngle((Math.atan2(dy, dx) * 1800) / Math.PI);
    const full = Math.min(vw, clear) * DRAW;
    const pw = Math.max(5, Math.min(100, Math.round((d / full) * 100)));
    const tag = `drag${drags.current}`;
    if (mode === 'jump') edit({ leap: [a, pw], to: undefined }, tag);
    else if (g >= 0) setCur({ ang: a, pow: pw, hold: false }, tag);
  };
  /** Zoom about a point on the screen (its centre by default), keeping what's under it in place. */
  const zoomBy = (k: number, px?: number, py?: number) => {
    const c = canvas.current;
    if (!c) return;
    const { vw, top, clear, fill, whole } = frameOf(c);
    const cx = px ?? vw / 2;
    const cy = py ?? top + clear / 2;
    const cm = cam.current;
    const wx = cm.x + cx / cm.s;
    const wy = cm.y + cy / cm.s;
    const was = cm.s;
    zoom.current *= k;
    // The draw loop clamps the zoom; take the scale it will use.
    zoom.current = Math.max(whole / fill, Math.min(ZOOM.max, zoom.current));
    const s = fill * zoom.current;
    if (s === was) return;
    cm.s = s;
    cm.x = wx - cx / s;
    cm.y = wy - cy / s;
    follow.current = null;
  };
  /** The whole field, or back to filling the screen round the unit that's up. */
  const wholeField = () => {
    const f = canvas.current && frameOf(canvas.current);
    if (!f) return;
    const out = zoom.current > (f.whole / f.fill) * 1.02;
    zoomBy(out ? 0.01 : 1 / zoom.current);
    if (!out && selBody) follow.current = { x: selBody.x, y: selBody.y };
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
      const { vw, clear } = frameOf(canvas.current!);
      const h = handleAt(handle, vw, clear);
      if (Math.hypot(p.x - h.x, p.y - h.y) <= GRAB) {
        aiming = true;
        ox = h.x - p.x;
        oy = h.y - p.y;
      } else if (Math.hypot(p.x - h.x0, p.y - h.y0) <= GRAB * 0.75) aiming = true;
    }
    drags.current++;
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
      putAt(p.x, p.y);
      return;
    }
    if (!d || d.moved || d.aiming || !myTurn || !selBody || !selUnit) return;
    const p = toWorld(local(e).x, local(e).y);
    // A finger needs a bigger mark than the body itself when the field is drawn small.
    const near = (b: Body) => Math.hypot(b.x - p.x, b.y - p.y) <= Math.max(b.r + 6, 20 / cam.current.s);
    const other = pickable.filter((b) => b !== selBody && near(b)).sort((x, y) => Math.hypot(x.x - p.x, x.y - p.y) - Math.hypot(y.x - p.x, y.y - p.y))[0];
    if (other) return pickUnit(other.i);
    if (mode === 'jump' && selUnit.flying) {
      flyTo(p.x, p.y);
    } else if (mode === 'move') walkTo(p.x);
    // Aiming (a weapon or a leap): the handle goes where it's tapped.
    else aimAt(local(e).x, local(e).y);
  };

  /** Put the unit being deployed here, or say why it can't go. */
  const putAt = (x: number, y: number, quiet = false) => {
    if (!step || placingNow === null) return;
    const list: Placement[] = [...placed.filter((q) => q[0] !== placingNow), [placingNow, Math.round(x), Math.round(y)]];
    const res = applySetup(cloneWorld(w), step, list);
    const last = res[res.length - 1];
    if (typeof last === 'string') { setPlaceWhy(last); return; }
    setPlaceWhy('');
    // Keep only what still goes (moving one unit can block another's spot).
    setPlaced(list.filter((_, k) => typeof res[k] !== 'string'));
    if (!quiet) play('build');
  };
  /**
   * Deploying by the arrow keys: along the ground to the next spot it may stand on, past whatever is in the way, or up
   * or down to the next ledge.
   */
  const nudge = (dx: number, dy: number, by: number) => {
    if (!step || placingNow === null || !placeBody) return;
    // The field with everyone else placed: a Scout's reach is measured from where it stood, not from where it is now.
    const others = cloneWorld(w);
    applySetup(others, step, placed.filter((q) => q[0] !== placingNow));
    const why: string[] = [];
    for (let d = by; d <= SKIRMISH.w; d += by) {
      const x = Math.round(placeBody.x + dx * d);
      const y = Math.round(placeBody.y + dy * d);
      if (x < 0 || x > SKIRMISH.w || y < -placeBody.r || y > SKIRMISH.h) break;
      const at = placeAt(others, step, placingNow, x, y);
      if (typeof at === 'string') why.push(at);
      // Up or down, only another ledge counts: the ground it's on is where it is already.
      else if (dx || (at.y - placeBody.y) * dy > 4) {
        follow.current = at;
        return putAt(x, y, true);
      }
    }
    // A rule (its zone, the enemy's rings) says more than a drop or a unit it would have gone past.
    setPlaceWhy(why.find((x) => !/already|stand there/.test(x)) ?? why[0] ?? "It can't go further that way.");
  };

  /** Walk towards this x, as far as its move goes; a leap planned before is off. */
  const walkTo = (x: number, tag?: string) => {
    if (!selBody || !selUnit) return;
    const r = moveBudget(selUnit);
    const lo = Math.max(0, selBody.x - r);
    edit({ to: Math.round(Math.max(lo, Math.min(SKIRMISH.w, selBody.x + r, x))), leap: undefined }, tag);
  };

  /** Fly towards this point, as far as its move goes. */
  const flyTo = (x: number, y: number, tag?: string) => {
    if (!selBody || !selUnit) return;
    const dx = x - selBody.x;
    const dy = y - selBody.y;
    const k = Math.min(1, moveBudget(selUnit) / Math.max(1, Math.hypot(dx, dy)));
    const at = (v: number, lo: number, hi: number) => Math.round(Math.max(lo, Math.min(hi, v)));
    edit({ fly: [at(selBody.x + dx * k, 0, SKIRMISH.w), at(selBody.y + dy * k, -300, SKIRMISH.h)] }, tag);
  };

  const pickUnit = (i: number) => {
    // The one already up keeps its plan.
    if (i === selBody?.i) return;
    setSel(i);
    setGun(-1);
    clearPlan();
  };

  const firing = ranged.filter((i) => !aimOf(i).hold);
  // Weapons shown to the player for aiming this turn. One that would fire on an aim nobody chose comes first: the main
  // button leads to it, and only then fires.
  if (mode === 'aim' && g >= 0) looked.current.add(g);
  const unaimed = firing.find((i) => !aimed(i) && !lastAim.current.has(aimKey(i)) && !looked.current.has(i));
  const fire = async () => {
    if (!selBody || !selUnit || sending) return;
    if (unaimed !== undefined) {
      setGun(unaimed);
      setMode('aim');
      return;
    }
    const t: TurnInput = {
      u: selBody.i,
      aims: firing.map((i) => [i, aimOf(i).ang, aimOf(i).pow] as [number, number, number]),
      ...(to !== undefined ? { to } : {}), ...(fly ? { fly } : {}), ...(leap ? { leap } : {}),
    };
    for (const i of firing) lastAim.current.set(aimKey(i), { ang: aimOf(i).ang, pow: aimOf(i).pow });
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
  // The side waiting while the other finishes its units.
  const outNow = !step && !over ? (['a', 'b'] as Side[]).find((s) => !canAct(w, s) && canAct(w, other(s))) : undefined;
  /** A side's units still to act this round. */
  const fresh = (s: Side) => w.bodies.filter((b) => b.side === s && !b.out && !restProblem(w, s, b.i)).length;

  const windPct = Math.round((Math.abs(w.wind) / SKIRMISH.wind) * 100);
  const windArrows = w.wind === 0 ? '·' : (w.wind > 0 ? '▶' : '◀').repeat(1 + Math.min(2, Math.floor(windPct / 34)));
  const dry = roundsToFlood(w);
  const moved = to !== undefined || !!fly || !!leap;
  const strikes = !!foe && blades.length > 0;
  // What the melee weapons would do to the enemy it ends its move touching.
  const strikeText = strikes && preview && selBody && selUnit ? (() => {
    const share = modelsLeft(w, selBody) / selUnit.size;
    const charge = isCharge(selBody.x, selBody.y, preview.b);
    const n = blades.reduce((sum, x, k) => sum + woundsOf(selUnit, unitOf(preview.w, foe), x, x.attacks * share + (charge && k === 0 ? selUnit.impact * share : 0)), 0);
    return `Strikes ${unitOf(preview.w, foe).name}: about ${Math.min(n, foe.hp).toFixed(1)} of its ${foe.hp.toFixed(foe.hp % 1 ? 1 : 0)} wounds`;
  })() : undefined;
  const lostMove = moved && preview?.b.out ? 'That move ends in the water or off the field: the unit would be lost.' : undefined;
  const goLabel = unaimed !== undefined && selUnit ? `Next: aim ${selUnit.guns[unaimed].name}` : `${firing.length ? `Fire${firing.length > 1 ? ` all ${firing.length}` : ''}${strikes ? ' and strike' : ''}` : strikes ? 'Strike' : moved ? 'Move, and end its turn' : 'End its turn'}`;
  const result = over && !moving ? (over === 'draw' ? 'A draw: both sides are gone.' : `${names[over]} ${mine.length === 1 && mine[0] === over ? '(you) ' : ''}won.`) : null;
  // A game ended on the field or off it gets the same result card.
  const end = over ?? endedAs;

  /** Play the last turn again, from the field as it was before it. */
  const again = !moving && !step && match.turns.length > 0 ? () => {
    applied.current = match.turns.length - 1;
    world.current = replay(match, applied.current);
    painter.current = null;
    setNotes([]);
    setSeeField(false);
    redraw();
  } : undefined;

  const mySide = myTurn ? w.bodies.filter((b) => b.side === side && !b.out).map((b) => b.i) : [];
  const nextGun = (d: number) => {
    if (!ranged.length) return;
    // The first press only turns to the guns; the next ones go through them.
    if (mode === 'aim') setGun(ranged[(ranged.indexOf(g) + d + ranged.length) % ranged.length]);
    setMode('aim');
  };
  const unplace = () => { setPlaced((p) => p.slice(0, -1)); setPlaceWhy(''); };
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const t = e.target as HTMLElement | null;
    if (e.ctrlKey || e.metaKey || e.altKey || t?.closest('input, textarea, select, [role=dialog]')) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    // Held down, these would run on through what comes next: a turn played or a weapon switched by accident.
    if (e.repeat && ['Enter', 'm', 'h', 'a'].includes(k)) return e.preventDefault();
    const units = mySetup ? toPlace : mySide;
    const n = Number(k) - 1;
    if (k === 'f') wholeField();
    else if (k === '+' || k === '=') zoomBy(ZOOM.step);
    else if (k === '-') zoomBy(1 / ZOOM.step);
    else if (n >= 0 && n < units.length) {
      if (mySetup) { setPlacing(units[n]); setPlaceWhy(''); } else if (!restProblem(w, side, units[n])) pickUnit(units[n]);
    } else if (mySetup) {
      const by = e.shiftKey ? 2 : 12;
      if (k === 'u') unplace();
      else if (k === 'Enter' && !t?.closest('button, a, summary')) void sendSetup();
      else if (k === 'ArrowLeft' || k === 'ArrowRight') nudge(k === 'ArrowLeft' ? -1 : 1, 0, by);
      else if (k === 'ArrowUp' || k === 'ArrowDown') nudge(0, k === 'ArrowUp' ? -1 : 1, 8);
      else return;
    }
    else if (myTurn && selBody && selUnit) {
      const fine = e.shiftKey;
      if (k === 'u') undo();
      else if (k === 'm' && !selUnit.immobile) setMode(!selUnit.flying && mode === 'move' ? 'jump' : 'move');
      else if (k === 'a') nextGun(1);
      else if (k === 'h' && mode === 'aim' && g >= 0) setCur({ hold: !cur.hold });
      else if (k === 'Enter' && !t?.closest('button, a, summary')) void fire();
      else if (k.startsWith('Arrow') && mode === 'jump' && selUnit.flying) {
        const [x, y] = planNow.current.fly ?? [selBody.x, selBody.y];
        const by = fine ? 2 : 12;
        flyTo(x + (k === 'ArrowLeft' ? -by : k === 'ArrowRight' ? by : 0), y + (k === 'ArrowUp' ? -by : k === 'ArrowDown' ? by : 0), 'fly');
      } else if (k === 'ArrowLeft' || k === 'ArrowRight') {
        const d = k === 'ArrowLeft' ? 1 : -1;
        if (mode === 'move') walkTo((planNow.current.to ?? selBody.x) - d * (fine ? 2 : 12), 'walk');
        else turnBy(d * (fine ? STEP.fine : STEP.ang), 0);
      } else if ((k === 'ArrowUp' || k === 'ArrowDown') && mode !== 'move') turnBy(0, k === 'ArrowUp' ? STEP.pow : -STEP.pow);
      else return;
    } else return;
    e.preventDefault();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  /**
   * A button clicked with the mouse lets go of the keys, so Enter plays the turn instead of pressing it again. One
   * reached with Tab keeps them (its clicks come from the keyboard, and count no presses).
   */
  const letGo = (e: React.MouseEvent) => {
    const at = document.activeElement;
    if (e.detail > 0 && at instanceof HTMLElement && e.currentTarget.contains(at)) at.blur();
  };
  // What a screen reader is told as it changes: whose turn it is, and what can't be done. The notes are read out as they come.
  const turnText = moving ? `${whose(names[side])} turn.` : result ?? ended
    ?? (mySetup && step ? `${mine.length > 1 ? `${names[step.side]}: ` : ''}${step.kind === 'deploy' ? 'Deploy your units.' : 'Place Ambushers and move Scouts.'}`
      : myTurn ? (mine.length > 1 ? `${names[side]} to play.` : 'Your turn.')
      : step ? `Waiting for ${names[side]} to deploy.` : `Waiting for ${names[side]}.`);
  const fieldText = `The field${match.ground === 2 ? `: ${fieldKind(match.seed)}` : ''}. ${(['a', 'b'] as Side[]).map((s) => `${names[s]} has ${w.bodies.filter((b) => b.side === s && b.out !== 'slain' && b.out !== 'drowned' && b.out !== 'lost').length} units left, ${Math.round(strength(w, s) * 100)}% strength`).join('; ')}.`;

  const dial = mode === 'aim' && g >= 0 ? cur : mode === 'jump' && selUnit && !selUnit.flying ? { ang: (leap ?? leapStart)[0], pow: (leap ?? leapStart)[1], hold: !leap } : undefined;
  const hint = !selUnit ? '' : lostMove ? <b className="sk-strike">{lostMove}</b>
    : strikeText && mode !== 'aim' ? <b className="sk-strike">{strikeText}.</b>
    : mode === 'move' ? <>Tap where <b>{selUnit.name}</b> should walk, up to {selUnit.move * SKIRMISH.moveMul}". It digs through rock, slowly.</>
    : mode === 'jump' && selUnit.flying ? <>Tap where <b>{selUnit.name}</b> should fly, up to {selUnit.move * SKIRMISH.moveMul}".</>
    : mode === 'jump' ? <>Aim <b>{selUnit.name}</b>'s leap like a shot, up to {selUnit.move * SKIRMISH.leap.mul}". Landing on an enemy strikes it.</>
    : g >= 0 && far.has(g) && cur.hold ? <><b>{selUnit.guns[g].name}</b> can't reach any enemy from there. Move closer, or aim it anyway.</>
    : g >= 0 ? <>Drag the round handle, or tap the field, to aim <b>{selUnit.guns[g].name}</b>. Further out is more power.</>
    : 'It has no weapon to aim.';

  return (
    <div className="warpath-screen sk-screen bg-screen"
      // A press anywhere else takes back the first tap on Resign (with the mouse it has no focus to lose).
      onPointerDownCapture={(e) => { if (confirmResign && !(e.target as Element).closest('.danger')) setConfirmResign(false); }}>
      <div className="bg-said" aria-live="polite">
        <p>{turnText}</p>
        <p>{moving ? '' : notes.map((n) => (n.endsWith('.') ? n : `${n}:`)).join(' ')}</p>
        <p>{placeWhy || lostMove}</p>
      </div>
      <canvas ref={canvas} className="warpath-canvas" role="img" aria-label={fieldText} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onWheel={onWheel}
        onPointerCancel={(e) => { drag.current = null; touches.current.delete(e.pointerId); if (!touches.current.size) pinch.current = null; }} />
      <div className="sk-top bg-top" ref={topBar} onClick={letGo}>
        <button className="ghost sk-icon tap" onClick={onClose} aria-label="Back"><Icon name="l:arrow-left" /></button>
        <div className="bg-sides">
          {(['a', 'b'] as Side[]).map((s) => (
            <div key={s} className={`sk-side${side === s && !over ? ' up' : ''}`}>
              <span className="sk-name" style={{ color: w.armies[s].color }}>{names[s]}</span>
              <span className="sk-bar"><span style={{ width: `${Math.round(strength(w, s) * 100)}%`, background: w.armies[s].color }} /></span>
              {!step && !over && <span className="bg-left">{fresh(s)} still to act</span>}
            </div>
          ))}
        </div>
        <span className="bg-facts">
          <span className="sk-turn">{step ? 'Deployment' : `Round ${w.rounds.n + 1}`}{match.ground === 2 && <span className="bg-kind"> · {fieldKind(match.seed)}</span>}</span>
          <span className="sk-wind" data-tip="Wind pushes every shot except Indirect ones">Wind {windArrows} {windPct}%</span>
          <span className={`sk-turn${dry ? '' : ' sk-strike'}`}>{dry ? `Water rises in ${dry} round${dry > 1 ? 's' : ''}` : 'Water rising'}</span>
        </span>
        <span className="bg-tools">
          <SoundButton className="ghost sk-icon tap" />
          <RulesButton name={GAME_NAMES.skirmish} className="ghost sk-icon tap"><BarrageIntro open /></RulesButton>
          <button className="ghost sk-icon tap bg-zoom" onClick={() => zoomBy(1 / ZOOM.step)} aria-label="Zoom out">−</button>
          <button className="ghost sk-icon tap bg-zoom" onClick={() => zoomBy(ZOOM.step)} aria-label="Zoom in">+</button>
          <button className="ghost sk-icon tap" onClick={wholeField} aria-label="Whole field or close up" data-tip="Whole field or close up (F)"><Icon name="l:eye" /></button>
        </span>
        {notes.length > 0 && !moving && (
          // Out of the way once there's a plan under way.
          notesHidden || (past.current.length > 0 && !peek) ? (
            <button className="sk-notes sk-notes-pill bg-notes tap" onClick={() => { hideNotes(false); setPeek(true); }}>Last turn ▾</button>
          ) : (
            <div className="sk-notes bg-notes">
              <span className="bg-notes-acts">
                {again && <button className="ghost tap" onClick={again}><Icon name="l:play" /> Again</button>}
                <button className="ghost tap" onClick={() => { hideNotes(true); setPeek(false); }}>Hide</button>
              </span>
              {notes.map((n, i) => (i ? <div key={i}>{n}</div> : <b key={i}>{n}</b>))}
            </div>
          )
        )}
      </div>

      <div className="sk-bottom bg-dock" ref={bottomBar} onClick={letGo}>
        {moving && (
          <div className="bg-go">
            <span className="grow">{whose(names[side])} turn…</span>
            <button onClick={() => { speed.current = SPEED.fast; }}>Faster</button>
            <button onClick={() => { runner.current?.finish(); linger.current = 1; }}>Skip</button>
          </div>
        )}
        {!moving && result && (
          <div className="bg-go"><b className="grow">{result}</b><button className="primary" onClick={onClose}>Done</button></div>
        )}
        {mySetup && step && (
          <>
            <div className="bg-main">
              <div className="bg-status">
                <b className="grow">{mine.length > 1 ? `${names[step.side]}: ` : ''}{step.kind === 'deploy' ? 'Deploy your units' : 'Place Ambushers, move Scouts'}{mine.length > 1 ? '. Pass the phone.' : ''}</b>
                {resign}
              </div>
              <UnitTiles w={setupW ?? w} side={step.side} units={toPlace} chosen={placingNow} onPick={(i) => { setPlacing(i); setPlaceWhy(''); }}
                mark={(i, u) => <>{placed.some((q) => q[0] === i) ? '✓ Placed' : step.kind === 'late' && u.ambush ? 'Not placed' : 'Where it stands'}{tagsOf(u) && ` · ${tagsOf(u)}`}</>} />
            </div>
            <div className="bg-orders">
              <div className="bg-info">{placeWhy ? <b className="sk-strike">{placeWhy}</b> : setupHint}</div>
              <div className="bg-go">
                <button className="ghost" disabled={!placed.length} onClick={unplace}><Icon name="l:rotate-ccw" /> Undo</button>
                <button className="primary grow" disabled={sending} onClick={sendSetup}>{step.kind === 'deploy' ? 'Deployed' : 'Ready'}</button>
              </div>
            </div>
          </>
        )}
        {!moving && !over && !myTurn && !mySetup && (
          <div className="bg-go">
            <span className="grow">{ended ?? (bot === side ? `${names[side]} is thinking…` : step ? `Waiting for ${names[side]} to deploy.` : `Waiting for ${names[side]} to take their turn.`)}</span>
            {claim}
            {resign}
            {ended && <button className="primary" onClick={onClose}>Done</button>}
          </div>
        )}
        {myTurn && !selBody && (
          // Shouldn't happen (a side with nothing to play is passed over), but no one may be left without a way out.
          <div className="bg-go">
            <span className="grow">None of your units can act.</span>
            {resign}
          </div>
        )}
        {myTurn && selBody && selUnit && (
          <>
            <div className="bg-main">
              <div className="bg-status">
                <span className="grow"><b>{mine.length > 1 ? `${names[side]} to play. Pass the phone.` : 'Your turn: one unit acts.'}</b>
                  {outNow && <span className="muted"> {names[outNow]} is done for this round, so {names[other(outNow)]} goes on.</span>}</span>
                {resign}
              </div>
              <UnitTiles w={w} side={side} units={mySide} chosen={selBody.i} why={(i) => restProblem(w, side, i)} onPick={pickUnit}
                mark={(i) => (w.rounds.done[side].includes(i) ? 'Has acted' : restProblem(w, side, i) ? 'No enemy in reach' : undefined)} />
              <GunTiles w={w} body={selBody} ranged={ranged} chosen={mode === 'aim' ? g : -1} aimOf={aimOf} far={far} strikes={strikeText}
                onPick={(i) => { setGun(i); setMode('aim'); }} />
            </div>
            <div className="bg-orders">
              <div className="bg-modes">
                {!selUnit.flying && !selUnit.immobile && <button className={mode === 'move' ? 'on' : ''} aria-pressed={mode === 'move'} onClick={() => setMode('move')}>Walk</button>}
                {!selUnit.immobile && <button className={mode === 'jump' ? 'on' : ''} aria-pressed={mode === 'jump'} onClick={() => setMode('jump')}>{selUnit.flying ? 'Fly' : 'Leap'}</button>}
                {ranged.length > 0 && <button className={mode === 'aim' ? 'on' : ''} aria-pressed={mode === 'aim'} onClick={() => setMode('aim')}>Aim</button>}
                {mode !== 'aim' && moved && <button className="ghost" onClick={() => edit({ to: undefined, fly: undefined, leap: undefined })}>Stay put</button>}
                {mode === 'aim' && g >= 0 && <button className="ghost" onClick={() => setCur({ hold: !cur.hold })}>{cur.hold ? 'Fire it' : 'Hold fire'}</button>}
              </div>
              {dial && (
                <div className={`bg-dials${dial.hold ? ' held' : ''}`}>
                  <span className="bg-dial">
                    <HoldButton label="Turn left" onStep={() => turnBy(STEP.ang, 0)}>↺</HoldButton>
                    <output>{angleText(dial.ang)}</output>
                    <HoldButton label="Turn right" onStep={() => turnBy(-STEP.ang, 0)}>↻</HoldButton>
                  </span>
                  <span className="bg-dial">
                    <HoldButton label="Less power" onStep={() => turnBy(0, -STEP.pow)}>−</HoldButton>
                    <output>{dial.pow}%</output>
                    <HoldButton label="More power" onStep={() => turnBy(0, STEP.pow)}>+</HoldButton>
                  </span>
                </div>
              )}
              <div className="bg-info">{hint}</div>
              <div className="bg-go">
                <button className="ghost" disabled={!past.current.length} onClick={undo} aria-label="Undo"><Icon name="l:rotate-ccw" /> Undo</button>
                {ranged.length > 1 && <button className="ghost" disabled={!firing.length && !ready.length} onClick={() => holdAll(firing.length > 0)}>{firing.length > 0 ? 'Hold all' : 'Fire all'}</button>}
                <button className="primary grow" disabled={sending} onClick={fire}>{goLabel}</button>
              </div>
            </div>
          </>
        )}
      </div>
      {end && !moving && !seeField && (
        <DuelResult game={GAME_NAMES.skirmish} over={end} mine={mine} names={names} how={result ?? ended ?? ''} onClose={onClose} onSeeField={() => setSeeField(true)}
          onWatch={over ? again : undefined} watch="Watch the last turn" />
      )}
    </div>
  );
}
