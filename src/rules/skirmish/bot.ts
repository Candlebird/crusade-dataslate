import { SKIRMISH, type Side } from './data';
import { restProblem } from './game';
import { cosDeg, mix, rng, sinDeg } from './math';
import {
  applySetup, blastRadius, bodyOf, cloneWorld, contactFoe, leapSpeed, modelsLeft, moveBudget, muzzle, roundsToFlood, spreadOf, stepUnits, trace, TurnRunner,
  unitOf, volley, woundsOf, type Body, type Placement, type SetupStep, type TurnInput, type World,
} from './sim';
import { solidAt } from './terrain';

// A plain opponent for practice (and the tests' long games). For each unit that may act it works out the walks, flights
// and leaps worth trying (the leaps that land on an enemy among them) and the aims that would hit something from where
// each ends, and weighs them in points of army: what the melee and the shots should take off the enemy, less what
// they'd take off its own side, plus how well placed the unit is left. The best few are then played out on a copy of the
// field, with other dice than the real ones, so it sees who would be knocked into the water. It reads the field as a
// player can, and its hand is not quite steady (BOT.err).

export const BOT = {
  /** How far its aims are off, at most: tenths of a degree, and points of power. */
  err: { ang: 25, pow: 3 },
  /** Plans played out in full before it picks one, and how many of a unit's moves it aims the guns from. */
  finals: 5,
  spots: 5,
  /** What a unit gone is worth beyond its last wounds, as a share of its points; and what hurting its own side weighs. */
  kill: 0.3,
  own: 1.3,
  /** How much of what a unit could do next turn, from where this turn leaves it, counts now. */
  ahead: 0.5,
  /** How much of what the enemy could do to it there counts against a spot. */
  fear: 0.06,
};

/** Flight times to try for a shot or a leap, in ticks: flat and quick to high and slow. */
const TIMES = [10, 15, 21, 28, 36, 46, 58, 72, 90, 112, 140];
const FEW_TIMES = [15, 28, 46, 72, 112];

/** The launches [angle, power] that carry something `dx`, `dy` (down is more) at a top speed of `top`, one for each flight time that can. */
function arcs(dx: number, dy: number, top: number, wind: number, off: number, times: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const t of times) {
    const fall = (t * (t + 1)) / 2;
    let ax = dx;
    let ay = dy;
    let vx = 0;
    let vy = 0;
    // A shot starts at the muzzle, not the middle of the body: work out the angle, then again from there.
    for (let k = 0; k < 3; k++) {
      vx = (ax - wind * fall) / t;
      vy = (ay - SKIRMISH.gravity * fall) / t;
      const v = Math.hypot(vx, vy) || 1;
      ax = dx - (vx / v) * off;
      ay = dy - (vy / v) * off;
    }
    const pow = Math.round((Math.hypot(vx, vy) / top) * 100);
    if (pow > 100 || pow < 5) continue;
    out.push([Math.round((Math.atan2(-vy, vx) * 1800) / Math.PI), pow]);
  }
  return out;
}

/** The same direction, from straight down round by the right: -90° to 270°, as the screen's own aims run. */
const turnedTo = (a: number) => (a < -900 ? a + 3600 : a >= 2700 ? a - 3600 : a);

/** What taking `d` wounds off a body is worth, in points of army. */
function worth(w: World, b: Body, d: number): number {
  if (d <= 0) return 0;
  const pts = Math.max(20, unitOf(w, b).points);
  return (pts * Math.min(d, b.hp)) / b.max + (d >= b.hp ? pts * BOT.kill : 0);
}

/** The worth of a plan's wounds: the enemy's less its own side's. */
const tally = (w: World, side: Side, loss: number[]) => loss.reduce((n, d, i) => (d ? n + (w.bodies[i].side === side ? -BOT.own : 1) * worth(w, w.bodies[i], d) : n), 0);

/** Wounds one volley should deal to each body, if its shots come down where a true one would. */
function volleyLoss(w: World, b: Body, g: number, x: number, y: number, hit: Body | undefined, into: number[], share: number) {
  const u = unitOf(w, b);
  const gun = u.guns[g];
  const { n, per } = volley(w, b, gun);
  if (gun.blast <= 1) {
    if (hit) into[w.bodies.indexOf(hit)] += share * woundsOf(u, unitOf(w, hit), gun, n * per);
    return;
  }
  const R = blastRadius(gun);
  w.bodies.forEach((o, i) => {
    if (o.out) return;
    const edge = Math.hypot(o.x - x, o.y - y) - o.r;
    if (edge >= R && o !== hit) return;
    const near = o === hit ? 1 : Math.max(0, Math.min(1, 1 - Math.max(0, edge) / R));
    into[i] += share * woundsOf(u, unitOf(w, o), gun, n * per * Math.min(gun.blast, modelsLeft(w, o)) * near);
  });
}

/** The best aim for one ranged weapon from where `b` stands, on top of what the plan already deals (`loss`, added to). */
function bestAim(w: World, side: Side, b: Body, g: number, loss: number[], times: number[]): [number, number, number] | undefined {
  const u = unitOf(w, b);
  const gun = u.guns[g];
  const was = tally(w, side, loss);
  const top = muzzle(gun);
  const wob = Math.max(2, spreadOf(u, gun) * 6);
  let best: { score: number; aim: [number, number, number]; loss: number[] } | undefined;
  const tries: { score: number; a: number; p: number }[] = [];
  const tried = new Set<number>();
  for (const f of w.bodies) {
    if (f.out || f.side === side) continue;
    // At its middle, or (a blast) the ground at its feet.
    for (const [a, p] of arcs(f.x - b.x, f.y - b.y, top, gun.indirect ? 0 : w.wind, b.r + 3, times)) {
      if (tried.has(a * 101 + p)) continue;
      tried.add(a * 101 + p);
      const at = trace(w, b, gun, a, p);
      const l = loss.slice();
      volleyLoss(w, b, g, at.x, at.y, at.hit, l, 1);
      const score = tally(w, side, l) - was;
      if (score > 0) tries.push({ score, a, p });
    }
  }
  tries.sort((p, q) => q.score - p.score);
  // The likeliest few again, with the hand's wobble either side.
  for (const t of tries.slice(0, 4)) {
    const l = loss.slice();
    for (const [d, share] of [[-wob, 0.25], [0, 0.5], [wob, 0.25]]) {
      const at = trace(w, b, gun, Math.round(t.a + d), t.p);
      volleyLoss(w, b, g, at.x, at.y, at.hit, l, share);
    }
    const score = tally(w, side, l) - was;
    if (score > 0 && (!best || score > best.score)) best = { score, aim: [g, t.a, t.p], loss: l };
  }
  if (!best) return undefined;
  best.loss.forEach((d, i) => { loss[i] = d; });
  return best.aim;
}

/** What `b`'s blows would deal `foe` if it struck now, in wounds. */
function blows(w: World, b: Body, foe: Body, charged: boolean): number {
  const u = unitOf(w, b);
  const share = modelsLeft(w, b) / u.size;
  return u.guns.filter((x) => x.melee).reduce((n, gun, k) => n + woundsOf(u, unitOf(w, foe), gun, gun.attacks * share + (charged && k === 0 ? u.impact * share : 0)), 0);
}

/** Pixels to a cell of the bot's map of ways round. */
const CELL = 20;
/** How much further a way straight through rock counts than open air. */
const ROCK = 6;

/** How far each cell of the field is from `f` by a way a unit could take: round the rock, or (slowly) through it. */
function wayTo(w: World, f: Body): Float64Array {
  const cols = Math.ceil(w.ground.w / CELL);
  const rows = Math.ceil(w.ground.h / CELL);
  const far = new Float64Array(cols * rows).fill(Infinity);
  const start = clampCell(cols, rows, f.x, f.y);
  far[start] = 0;
  // Spread out from the enemy, nearest first, in steps of one cell: buckets by distance keep it quick.
  const buckets: number[][] = [[start]];
  for (let d = 0; d < buckets.length; d++) for (const c of buckets[d] ?? []) {
    if (far[c] < d) continue;
    const cx = c % cols;
    const cy = (c - cx) / cols;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = cx + dx;
      const y = cy + dy;
      if (x < 0 || x >= cols || y < 0 || y >= rows) continue;
      const n = y * cols + x;
      const next = d + (solidAt(w.ground, (x + 0.5) * CELL, (y + 0.5) * CELL) ? ROCK : 1);
      if (next >= far[n]) continue;
      far[n] = next;
      (buckets[next] ??= []).push(n);
    }
  }
  return far;
}
const clampCell = (cols: number, rows: number, x: number, y: number) =>
  Math.max(0, Math.min(rows - 1, Math.floor(y / CELL))) * cols + Math.max(0, Math.min(cols - 1, Math.floor(x / CELL)));

/** Each enemy's map of ways to it, by its place in `bodies`. */
type Ways = Map<number, Float64Array>;

/** What the enemies near enough could take off `b` in their next turns, in points. */
function threat(w: World, b: Body): number {
  const u = unitOf(w, b);
  let d = 0;
  for (const f of w.bodies) {
    if (f.out || f.side === b.side) continue;
    const e = unitOf(w, f);
    const flat = Math.hypot(f.x - b.x, f.y - b.y) - f.r - b.r;
    let hits = 0;
    if (!e.immobile && flat < Math.max(moveBudget(e), e.move * SKIRMISH.leap.mul * SKIRMISH.inch) * 0.8) hits += blows(w, f, b, true);
    for (const gun of e.guns) {
      if (gun.melee || flat > gun.range * SKIRMISH.inch * SKIRMISH.reach * 0.9) continue;
      const { n, per } = volley(w, f, gun);
      hits += woundsOf(e, u, gun, n * per * 0.5);
    }
    d += hits;
  }
  return worth(w, b, d);
}

/** How well placed `b` is for its next turns, in points: near enough to do its best work, and out of the water's reach. */
function standing(w: World, b: Body, ways: Ways, sees: boolean): number {
  const u = unitOf(w, b);
  const leap = u.immobile ? 1 : u.flying ? moveBudget(u) : Math.max(moveBudget(u), u.move * SKIRMISH.leap.mul * SKIRMISH.inch);
  // Each turn spent getting there counts for less.
  const later = (far: number) => (far <= 0 ? 1 : u.immobile ? 0 : 1 / (1 + far / leap));
  const cell = clampCell(Math.ceil(w.ground.w / CELL), Math.ceil(w.ground.h / CELL), b.x, b.y);
  let best = 0;
  w.bodies.forEach((f, i) => {
    if (f.out || f.side === b.side) return;
    const flat = Math.hypot(f.x - b.x, f.y - b.y);
    const way = Math.max(flat, (ways.get(i)?.[cell] ?? 0) * CELL * 0.8);
    best = Math.max(best, worth(w, f, blows(w, b, f, true)) * later(way - f.r - b.r - leap * 0.7));
    let shots = 0;
    for (const gun of u.guns) {
      if (gun.melee) continue;
      const { n, per } = volley(w, b, gun);
      const v = woundsOf(u, unitOf(w, f), gun, n * per * (gun.blast > 1 ? Math.min(gun.blast, modelsLeft(w, f)) * 0.7 : 0.7));
      // With nothing to hit from here, it's nearer by the way round that helps.
      shots += v * (sees ? later(flat - gun.range * SKIRMISH.inch * SKIRMISH.reach * 0.9) : 0.6 * later(way));
    }
    best = Math.max(best, worth(w, f, shots));
  });
  let score = best * BOT.ahead - threat(w, b) * BOT.fear;
  // Low ground by the water: a knock from drowning, and the first to go under once it rises.
  const room = w.water - b.y - b.r;
  const soon = roundsToFlood(w) > 1 ? 0 : SKIRMISH.sudden.rise * 4;
  if (room < 20 + soon) score -= (u.points * 0.4 * (20 + soon - room)) / (20 + soon);
  return score;
}

const inField = (x: number, y: number): [number, number] => [Math.round(Math.max(0, Math.min(SKIRMISH.w, x))), Math.round(Math.max(-300, Math.min(SKIRMISH.h, y)))];

type Move = Pick<TurnInput, 'to' | 'fly' | 'leap'>;

/** The moves worth trying for a unit: staying, a few ways off along the ground, and those that could end on an enemy. */
function movesFor(w: World, side: Side, b: Body): Move[] {
  const u = unitOf(w, b);
  if (u.immobile) return [{}];
  const foes = w.bodies.filter((o) => !o.out && o.side !== side).sort((p, q) => Math.hypot(p.x - b.x, p.y - b.y) - Math.hypot(q.x - b.x, q.y - b.y));
  if (!foes.length) return [{}];
  const reach = moveBudget(u);
  const dir = foes[0].x > b.x ? 1 : -1;
  const out: Move[] = [{}];
  if (u.flying) {
    for (const f of foes.slice(0, 5)) {
      const d = Math.hypot(f.x - b.x, f.y - b.y);
      const k = Math.min(1, reach / Math.max(1, d));
      out.push({ fly: inField(b.x + (f.x - b.x) * k, b.y + (f.y - b.y) * k) });
    }
    // And all round, near and far, over or out from under whatever is in the way.
    for (let a = 0; a < 360; a += 30) for (const k of [0.5, 1]) out.push({ fly: inField(b.x + cosDeg(a) * reach * k, b.y - sinDeg(a) * reach * k) });
    return out;
  }
  for (const k of [1, 0.5, -0.4, -1]) out.push({ to: Math.round(Math.max(0, Math.min(SKIRMISH.w, b.x + dir * reach * k))) });
  const v = leapSpeed(u);
  for (const f of foes.slice(0, 5)) for (const [a, p] of arcs(f.x - b.x, f.y - b.y, v, 0, 0, TIMES)) out.push({ leap: [a, p] });
  for (const [a, p] of [[300, 100], [450, 100], [600, 100], [700, 100], [800, 100], [550, 70], [700, 70]]) out.push({ leap: [dir > 0 ? a : 1800 - a, p] });
  for (const a of [450, 650]) out.push({ leap: [dir > 0 ? 1800 - a : a, 100] });
  return out;
}

interface Plan { score: number; t: TurnInput }

/** A copy to move about on: the bodies are its own, the ground is shared (no move digs). */
const lightCopy = (w: World): World => ({ ...w, bodies: w.bodies.map((b) => ({ ...b })), fx: [], dirty: [], notes: [] });

export function botTurn(w: World, side: Side, err = BOT.err): TurnInput {
  const mine = w.bodies.filter((b) => b.side === side && !b.out && !restProblem(w, side, b.i));
  const plans: Plan[] = [];
  const ways: Ways = new Map();
  w.bodies.forEach((f, i) => { if (!f.out && f.side !== side) ways.set(i, wayTo(w, f)); });
  for (const b of mine) {
    const u = unitOf(w, b);
    const ranged = u.guns.map((g, i) => (g.melee ? -1 : i)).filter((i) => i >= 0);
    const now = standing(w, b, ways, false);
    const spots: { mv: Move; at: Body; copy: World; loss: number[]; place: number; score: number }[] = [];
    const seen = new Set<string>();
    for (const mv of movesFor(w, side, b)) {
      // Walking may dig, so it needs ground of its own.
      const copy = mv.to === undefined ? lightCopy(w) : cloneWorld(w);
      if (Object.keys(mv).length) new TurnRunner(copy, side, { u: b.i, aims: [], ...mv }).moveOnly();
      const at = bodyOf(copy, side, b.i)!;
      if (at.out) continue;
      // Moves that end in the same place are one.
      const key = `${Math.round(at.x / 6)},${Math.round(at.y / 6)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const loss = copy.bodies.map(() => 0);
      // A hard landing.
      loss[copy.bodies.indexOf(at)] = b.hp - at.hp;
      const foe = u.guns.some((x) => x.melee) ? contactFoe(copy, at) : undefined;
      if (foe) loss[copy.bodies.indexOf(foe)] += blows(copy, at, foe, Math.hypot(at.x - b.x, at.y - b.y) >= SKIRMISH.inch);
      const place = standing(copy, at, ways, false) - now;
      spots.push({ mv, at, copy, loss, place, score: place + tally(copy, side, loss) });
    }
    // Aim the guns from the likeliest spots, and always from where it stands.
    spots.sort((p, q) => q.score - p.score);
    const stay = spots.findIndex((s) => !Object.keys(s.mv).length);
    const from = spots.filter((_, i) => i < BOT.spots || i === stay);
    for (const s of from) {
      const aims: [number, number, number][] = [];
      for (const g of ranged) {
        const aim = bestAim(s.copy, side, s.at, g, s.loss, s.mv.to === undefined && !s.mv.fly && !s.mv.leap ? TIMES : FEW_TIMES);
        if (aim) aims.push(aim);
      }
      // Somewhere it can hit from is somewhere to be.
      const place = aims.length ? standing(s.copy, s.at, ways, true) - now : s.place;
      plans.push({ score: place + tally(s.copy, side, s.loss), t: { u: b.i, aims, ...s.mv } });
    }
  }
  plans.sort((p, q) => q.score - p.score);
  // Play the best few out, with other dice, and go by what really happens.
  const before = w.bodies.map((b) => b.hp);
  let best: Plan | undefined;
  for (const p of plans.slice(0, BOT.finals)) {
    const copy = cloneWorld(w);
    const b = bodyOf(w, side, p.t.u)!;
    const r = new TurnRunner(copy, side, p.t, mix(w.seed, 65537 + w.turn));
    r.finish();
    const at = bodyOf(copy, side, p.t.u)!;
    const seen = tally(w, side, copy.bodies.map((o, i) => (o.out ? before[i] : before[i] - o.hp)));
    const score = p.score * 0.4 + 0.6 * (seen + (at.out ? 0 : standing(copy, at, ways, p.t.aims.length > 0) - standing(w, b, ways, false)));
    if (!best || score > best.score) best = { score, t: p.t };
  }
  const t = best?.t ?? { u: mine[0]?.i ?? 0, aims: [] };
  // Its hand: near where it meant, not dead on.
  const r = rng(mix(w.seed, 31337 + w.turn));
  return {
    ...t,
    aims: t.aims.map(([g, a, p]) => [g, turnedTo(a + Math.round((r() + r() - 1) * err.ang)), Math.max(5, Math.min(100, p + Math.round((r() + r() - 1) * err.pow)))]),
  };
}

/**
 * The bot's deployment: most units stay where they spawned; an Immobile unit takes the highest ground it may; an
 * Ambusher goes where it can strike without half the enemy shooting it first; a Scout moves as far toward the enemy as it may.
 */
export function botSetup(w: World, step: SetupStep): Placement[] {
  const copy = cloneWorld(w);
  const out: Placement[] = [];
  const toward = step.side === 'a' ? 1 : -1;
  const ways: Ways = new Map();
  // Try the step on a copy so each pick sees the ones before it.
  const tryAt = (i: number, x: number, y: number) => {
    const c = cloneWorld(copy);
    const res = applySetup(c, step, [...out, [i, x, y]]);
    const at = res[res.length - 1];
    return typeof at === 'string' ? undefined : at;
  };
  for (const i of stepUnits(w, step)) {
    const u = w.armies[step.side].units[i];
    const b = bodyOf(w, step.side, i)!;
    const free = step.kind === 'late' ? u.ambush : u.immobile;
    if (!free && !(step.kind === 'late' && u.scout)) continue;
    let best: { score: number; p: Placement } | undefined;
    const xs: number[] = [];
    if (free) for (let x = 30; x <= w.ground.w - 30; x += 16) xs.push(x);
    else for (let d = -240; d <= 240; d += 12) xs.push(Math.round(b.x + d));
    const foes = copy.bodies.filter((o) => !o.out && o.side !== step.side);
    for (const x of xs) {
      const y = free ? 0 : Math.round(b.y - 240);
      const at = tryAt(i, x, y);
      if (!at) continue;
      const near = Math.min(...foes.map((o) => Math.abs(o.x - at.x) + Math.abs(o.y - at.y) * 0.5), 1e9);
      // An Ambusher goes where it can do the most for the least shot at it; an Immobile unit wants height, in reach.
      const score = step.kind === 'late' && u.ambush ? standing(copy, { ...b, out: undefined, x: at.x, y: at.y }, ways, true) - at.y * 0.02
        : u.immobile ? -at.y - near * 0.2 : (at.x - b.x) * toward - at.y * 0.2;
      if (!best || score > best.score) best = { score, p: [i, x, y] };
    }
    if (best) out.push(best.p);
  }
  return out;
}
