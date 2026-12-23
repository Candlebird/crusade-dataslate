import type { Army } from './army';
import { SKIRMISH, other, type Side } from './data';
import { rng } from './math';
import { applySetup, bodyOf, closeTurn, firstMover, newWorld, sitsOut, TurnRunner, type Placement, type SetupStep, type TurnInput, type World } from './sim';

// A match: two lists, a seed and the turns played. That is all that is stored or sent; the field is rebuilt by
// replaying the turns, so both devices see the same thing and neither can send a field the turns don't give.

/**
 * The rules version new matches are made under. A match is only its inputs, replayed by today's rules, so any change to
 * how a turn plays (or to a number in SKIRMISH or DEPLOY) changes every match in progress: raise this with it, and a
 * match made under another version is refused (see cloud.ts) rather than quietly playing out otherwise.
 */
export const SKIRMISH_V = 3;

export interface Match {
  /** The rules it was made under (SKIRMISH_V). */
  v: number;
  seed: number;
  /** Who takes the first turn. */
  first: Side;
  a: Army;
  /** The challenged side, once they've picked their list. */
  b?: Army;
  turns: TurnInput[];
  /** The ground generator: 2 for the varied fields every new match gets; left out, the plain first one. */
  ground?: 2;
  /** Deployment, a step at a time (see setupSteps); left out, units start where they spawn. */
  deploy?: Placement[][];
}

/** Whose turn it is on this field. */
export const moverIn = (w: World): Side => w.rounds.mover;

/**
 * The steps of deployment, in order: the side that goes second deploys first, then the other; then each, in the same
 * order, places its Ambushers and moves its Scouts. A side with nothing for a step skips it.
 */
export function setupSteps(m: Pick<Match, 'first' | 'a' | 'b' | 'deploy'>): SetupStep[] {
  if (!m.deploy || !m.b) return [];
  const order: Side[] = [other(m.first), m.first];
  const steps: SetupStep[] = [];
  for (const side of order) if (m[side]!.units.some((u) => !u.ambush)) steps.push({ side, kind: 'deploy' });
  for (const side of order) if (m[side]!.units.some((u) => u.ambush || u.scout)) steps.push({ side, kind: 'late' });
  return steps;
}

/** The deployment step waiting to be made, if the match is still being set up. */
export const pendingSetup = (m: Match): SetupStep | undefined => setupSteps(m)[m.deploy?.length ?? 0];

/** Why this list of placements can't be sent for the step waiting, if it can't. */
export function setupProblem(m: Match, list: Placement[]): string | undefined {
  const step = pendingSetup(m);
  if (!step) return 'Deployment is over.';
  return wellPlaced(list, m[step.side]!.units.length) ? undefined : 'Bad deployment.';
}

export function newMatch(a: Army, seed = Math.floor(Math.random() * 2 ** 31)): Match {
  return { v: SKIRMISH_V, seed, first: rng(seed ^ 0x5bd1e995)() < 0.5 ? 'a' : 'b', a, turns: [], ground: 2, deploy: [] };
}

/** Whose move it is now: a deployment step, or a turn. */
export const toMove = (m: Match): Side => pendingSetup(m)?.side ?? (m.b ? moverIn(replay(m)) : m.first);

/** Why this unit can't act this turn, if it can't. */
export function restProblem(w: World, side: Side, i: number): string | undefined {
  const b = bodyOf(w, side, i);
  if (!b || b.out) return 'That unit is gone.';
  if (w.rounds.done[side].includes(i)) return 'It has acted this round.';
  return sitsOut(w, b) ? "It can't move, and no enemy is in its reach: it sits the round out." : undefined;
}

/** Whether a list of placements has the right shape: unit, x and y, whole numbers, no more than could be meant. */
const wellPlaced = (list: unknown, n: number): list is Placement[] => Array.isArray(list) && list.length <= n * 2
  && list.every((p: unknown) => Array.isArray(p) && p.length === 3 && whole(p[0], 0, n - 1) && whole(p[1], 0, SKIRMISH.w) && whole(p[2], -400, SKIRMISH.h));

const whole = (n: unknown, lo: number, hi: number) => typeof n === 'number' && Number.isInteger(n) && n >= lo && n <= hi;

/** Why a turn can't be played, if it can't. It comes from the other player's device, so nothing about its shape is taken on trust. */
export function turnProblem(w: World, side: Side, t: TurnInput): string | undefined {
  const army = w.armies[side];
  if (typeof t !== 'object' || t === null || Array.isArray(t)) return "That turn can't be read.";
  if (Object.keys(t).some((k) => !['u', 'to', 'fly', 'leap', 'aims'].includes(k))) return "That turn can't be read.";
  if (!whole(t.u, 0, army.units.length - 1)) return 'No such unit.';
  const rest = restProblem(w, side, t.u);
  if (rest) return rest;
  if (army.units[t.u].immobile && (t.to !== undefined || t.fly !== undefined || t.leap !== undefined)) return "That unit can't move.";
  const guns = army.units[t.u].guns;
  if (!Array.isArray(t.aims) || t.aims.length > guns.length) return 'Bad aim.';
  const seen = new Set<number>();
  for (const a of t.aims) {
    if (!Array.isArray(a) || a.length !== 3 || !whole(a[0], 0, guns.length - 1) || guns[a[0]].melee || seen.has(a[0])) return 'No such weapon.';
    if (!whole(a[1], -1800, 3600) || !whole(a[2], 0, 100)) return 'Bad aim.';
    seen.add(a[0]);
  }
  // A unit walks, flies or leaps: more than one would move it twice.
  if ([t.to, t.fly, t.leap].filter((x) => x !== undefined).length > 1) return 'Bad move.';
  if (t.leap !== undefined && !(Array.isArray(t.leap) && t.leap.length === 2 && whole(t.leap[0], -1800, 3600) && whole(t.leap[1], 0, 100))) return 'Bad move.';
  if (t.to !== undefined && !whole(t.to, -100, SKIRMISH.w + 100)) return 'Bad move.';
  if (t.fly !== undefined && !(Array.isArray(t.fly) && t.fly.length === 2 && whole(t.fly[0], -100, SKIRMISH.w + 100) && whole(t.fly[1], -400, SKIRMISH.h))) return 'Bad move.';
  return undefined;
}

/** A turn that can't be played (a list changed under it, a bad save) passes instead, so the replay still agrees. */
function pass(w: World, side: Side) {
  // It uses up a unit that may act, so the round still moves on.
  const b = w.bodies.find((x) => x.side === side && !restProblem(w, side, x.i));
  w.tick = 0;
  w.fx = [];
  w.notes = ['Turn passed.'];
  // The water rises on it like any other, so passing never puts off the end.
  closeTurn(w, side, b?.i);
}

/** The runner for the next turn, or null if this input can't be played (it then passes). */
export function nextTurn(w: World, t: TurnInput): TurnRunner | null {
  const side = moverIn(w);
  if (turnProblem(w, side, t)) return null;
  return new TurnRunner(w, side, t);
}

/** Play one turn to its end. */
export function playTurn(w: World, t: TurnInput): void {
  const r = nextTurn(w, t);
  if (r) r.finish();
  else pass(w, moverIn(w));
}

/** The field after the first `n` turns (all of them by default). */
export function replay(m: Match, n = m.turns.length): World {
  if (!m.b) throw new Error('The other side has not picked a list yet.');
  const w = newWorld(m.seed, m.a, m.b, m.ground === 2 ? 2 : 1, !!m.deploy, m.first);
  const steps = setupSteps(m);
  // Whatever the other device sent, a deployment that can't be read places no one (they stay where they stood).
  (m.deploy ?? []).forEach((list, k) => { if (steps[k]) applySetup(w, steps[k], wellPlaced(list, m[steps[k].side]!.units.length) ? list : []); });
  if (!pendingSetup(m)) firstMover(w);
  for (let k = 0; k < n && k < m.turns.length && !outcome(w); k++) playTurn(w, m.turns[k]);
  return w;
}

/** The winner, 'draw', or undefined while both sides stand. */
export function outcome(w: World): Side | 'draw' | undefined {
  // A unit waiting to be deployed still counts.
  const a = w.bodies.some((b) => b.side === 'a' && (!b.out || b.out === 'reserve'));
  const b = w.bodies.some((x) => x.side === 'b' && (!x.out || x.out === 'reserve'));
  if (a && b) return undefined;
  return a ? 'a' : b ? 'b' : 'draw';
}

/** Each side's standing strength, as a share of its starting wounds. */
export function strength(w: World, side: Side): number {
  const mine = w.bodies.filter((b) => b.side === side);
  const max = mine.reduce((n, b) => n + b.max, 0);
  return max ? mine.reduce((n, b) => n + b.hp, 0) / max : 0;
}
