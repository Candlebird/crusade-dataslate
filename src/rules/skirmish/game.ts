import type { Army } from './army';
import { SKIRMISH, other, type Side } from './data';
import { rng } from './math';
import { bodyOf, newWorld, TurnRunner, windOf, type TurnInput, type World } from './sim';

// A match: two lists, a seed and the turns played. That is all that is stored or sent; the field is rebuilt by
// replaying the turns, so both devices see the same thing and neither can send a field the turns don't give.

export interface Match {
  /** 2: a turn aims every ranged weapon, and melee is a leap (v1 matches can't be replayed). */
  v: 2;
  seed: number;
  /** Who takes the first turn. */
  first: Side;
  a: Army;
  /** The challenged side, once they've picked their list. */
  b?: Army;
  turns: TurnInput[];
  /** The ground generator it was made with: 2 for the newer, varied fields; left out, the first one. */
  ground?: 2;
}

export function newMatch(a: Army, seed = Math.floor(Math.random() * 2 ** 31)): Match {
  return { v: 2, seed, first: rng(seed ^ 0x5bd1e995)() < 0.5 ? 'a' : 'b', a, turns: [], ground: 2 };
}

export const moverOf = (m: Pick<Match, 'first'>, n: number): Side => (n % 2 === 0 ? m.first : other(m.first));

/** Whose turn it is now. */
export const toMove = (m: Match): Side => moverOf(m, m.turns.length);

/** Why this unit can't act this turn, if it can't. */
export function restProblem(w: World, side: Side, i: number): string | undefined {
  const b = bodyOf(w, side, i);
  if (!b || b.out) return 'That unit is gone.';
  const others = w.bodies.filter((x) => x.side === side && !x.out && x.i !== i).length;
  if (SKIRMISH.rest && w.last[side] === i && others > 0) return 'It acted last turn: give another unit a go.';
  return undefined;
}

const whole = (n: unknown, lo: number, hi: number) => typeof n === 'number' && Number.isInteger(n) && n >= lo && n <= hi;

/** Why a turn can't be played, if it can't. */
export function turnProblem(w: World, side: Side, t: TurnInput): string | undefined {
  const army = w.armies[side];
  if (!whole(t.u, 0, army.units.length - 1)) return 'No such unit.';
  const rest = restProblem(w, side, t.u);
  if (rest) return rest;
  const guns = army.units[t.u].guns;
  if (!Array.isArray(t.aims) || t.aims.length > guns.length) return 'Bad aim.';
  const seen = new Set<number>();
  for (const a of t.aims) {
    if (!Array.isArray(a) || a.length !== 3 || !whole(a[0], 0, guns.length - 1) || guns[a[0]].melee || seen.has(a[0])) return 'No such weapon.';
    if (!whole(a[1], -1800, 3600) || !whole(a[2], 0, 100)) return 'Bad aim.';
    seen.add(a[0]);
  }
  if (t.leap !== undefined && !(Array.isArray(t.leap) && whole(t.leap[0], -1800, 3600) && whole(t.leap[1], 0, 100))) return 'Bad move.';
  if (t.to !== undefined && !whole(t.to, -100, SKIRMISH.w + 100)) return 'Bad move.';
  if (t.fly !== undefined && !(Array.isArray(t.fly) && whole(t.fly[0], -100, SKIRMISH.w + 100) && whole(t.fly[1], -400, SKIRMISH.h))) return 'Bad move.';
  return undefined;
}

/** A turn that can't be played (a list changed under it, a bad save) passes instead, so the replay still agrees. */
function pass(w: World) {
  w.turn++;
  w.wind = windOf(w.seed, w.turn);
  w.notes = ['Turn passed.'];
}

/** The runner for the next turn, or null if this input can't be played (it then passes). */
export function nextTurn(w: World, m: Match, t: TurnInput): TurnRunner | null {
  const side = moverOf(m, w.turn);
  if (turnProblem(w, side, t)) return null;
  return new TurnRunner(w, side, t);
}

/** Play one turn to its end. */
export function playTurn(w: World, m: Match, t: TurnInput): void {
  const r = nextTurn(w, m, t);
  if (r) r.finish();
  else pass(w);
}

/** The field after the first `n` turns (all of them by default). */
export function replay(m: Match, n = m.turns.length): World {
  if (!m.b) throw new Error('The other side has not picked a list yet.');
  const w = newWorld(m.seed, m.a, m.b, m.ground === 2 ? 2 : 1);
  for (let k = 0; k < n && k < m.turns.length && !outcome(w); k++) playTurn(w, m, m.turns[k]);
  return w;
}

/** The winner, 'draw', or undefined while both sides stand. */
export function outcome(w: World): Side | 'draw' | undefined {
  const a = w.bodies.some((b) => b.side === 'a' && !b.out);
  const b = w.bodies.some((x) => x.side === 'b' && !x.out);
  if (a && b) return undefined;
  return a ? 'a' : b ? 'b' : 'draw';
}

/** Each side's standing strength, as a share of its starting wounds. */
export function strength(w: World, side: Side): number {
  const mine = w.bodies.filter((b) => b.side === side);
  const max = mine.reduce((n, b) => n + b.max, 0);
  return max ? mine.reduce((n, b) => n + b.hp, 0) / max : 0;
}
