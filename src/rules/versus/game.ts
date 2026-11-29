import type { Army, SkGun, SkUnit } from '../skirmish/army';
import { other, type Side } from '../skirmish/data';
import { mix, rng } from '../skirmish/math';
import type { Fight } from './fight';

// What the wave modes share: a match is two players' lists and their orders, round by round. Each round both players
// send their orders (one after the other: the cloud lets only the player whose move it is write); when both are in,
// the round plays out on its own. The player who orders first swaps every round. Like Skirmish, a match is stored as
// its inputs and replayed on each device.

export type VersusMode = 'bastion' | 'muster';

export interface VMatch<O = unknown> {
  v: 1;
  mode: VersusMode;
  seed: number;
  /** Orders first in round 1 (then every other round). */
  first: Side;
  a: Army;
  /** Added when the challenge is accepted. */
  b?: Army;
  /** Orders, in the order sent: round 1's two, then round 2's, and so on. */
  orders: O[];
}

export interface RoundRun {
  /** The fights to draw while it plays (Bastion: one lane each; Muster: the one field). */
  fights: Partial<Record<Side, Fight>> & { both?: Fight };
  /** One tick; false once the round is over. */
  step(): boolean;
  /** Play out the rest of the round at once, and settle it (gold, lives, what's left). */
  finish(): void;
}

/** A mode's rules: how a match starts, what an order may do, how a round plays, how it ends, and the bot. */
export interface ModeRules<O, S> {
  start(m: VMatch<O>): S;
  problem(s: S, m: VMatch<O>, side: Side, o: O): string | undefined;
  apply(s: S, m: VMatch<O>, side: Side, o: O): void;
  run(s: S, m: VMatch<O>): RoundRun;
  outcome(s: S): Side | 'draw' | undefined;
  bot(s: S, m: VMatch<O>, side: Side): O;
  /** Rounds played. */
  rounds(s: S): number;
}

/** Who orders first in round k (from 0). */
export const leadOf = (m: Pick<VMatch, 'first'>, k: number): Side => (k % 2 === 0 ? m.first : other(m.first));

/** Whose orders the match waits on. */
export function toOrder(m: Pick<VMatch, 'first' | 'orders'>): Side {
  const n = m.orders.length;
  const lead = leadOf(m, n >> 1);
  return n % 2 === 0 ? lead : other(lead);
}

/**
 * The match after its finished rounds (orders for a round only one player has sent wait: they're not shown or used
 * until the other's are in). With `live`, the last finished round is left unplayed, ready to watch: the state as it
 * stood with both players' orders in, and the run.
 */
export function replayWith<O, S>(r: ModeRules<O, S>, m: VMatch<O>, live = false): { s: S; run?: RoundRun } {
  const s = r.start(m);
  const full = m.orders.length >> 1;
  for (let k = 0; k < full; k++) {
    if (r.outcome(s)) break;
    const lead = leadOf(m, k);
    r.apply(s, m, lead, m.orders[2 * k]);
    r.apply(s, m, other(lead), m.orders[2 * k + 1]);
    const run = r.run(s, m);
    if (live && k === full - 1) return { s, run };
    run.finish();
  }
  return { s };
}

/** Why a player's orders can't be sent now, if they can't. */
export function orderProblem<O, S>(r: ModeRules<O, S>, m: VMatch<O>, side: Side, o: O): string | undefined {
  if (!m.b) return 'The challenge has not been accepted.';
  if (toOrder(m) !== side) return "It's not your turn to give orders.";
  const { s } = replayWith(r, m);
  if (r.outcome(s)) return 'The game is over.';
  return r.problem(s, m, side, o);
}

export function newVMatch<O>(mode: VersusMode, a: Army, seed = (Math.random() * 2 ** 31) >>> 0): VMatch<O> {
  return { v: 1, mode, seed, first: rng(mix(seed, 1))() < 0.5 ? 'a' : 'b', a, orders: [] };
}

/** A stat line for a unit the mode makes itself (creeps, buildings), with everything a list unit has. */
export function made(name: string, o: Partial<SkUnit> & Pick<SkUnit, 'quality' | 'defense' | 'tough'>): SkUnit {
  return {
    id: name, name, type: 'made', points: 0, size: 1, defMod: 0, fortified: false, ignore: 0, evasive: 0, impact: 0, hitShoot: 0,
    hitMelee: 0, atkBonus: 1, defBonus: 1, move: 6, flying: false, guns: [], face: [], ...o,
  };
}

export function weapon(name: string, range: number, attacks: number, o: Partial<SkGun> = {}): SkGun {
  return { name, melee: range === 0, range, attacks, ap: 0, blast: 0, deadly: 0, rending: false, reliable: false, bane: false, indirect: false, sniper: false, ...o };
}
