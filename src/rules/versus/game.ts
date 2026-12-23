import type { Army, SkGun, SkUnit } from '../skirmish/army';
import { other, type Side } from '../skirmish/data';
import { mix, rng } from '../skirmish/math';
import type { Fight } from './fight';

// What the wave modes share: a match is two players' lists and their orders, round by round. Each round both players
// send their orders (one after the other: the cloud lets only the player whose move it is write); when both are in,
// the round plays out on its own. The player who orders first swaps every round. Like Skirmish, a match is stored as
// its inputs and replayed on each device.

export type VersusMode = 'bastion' | 'muster';

/**
 * The rules version each mode's new matches are made under. A match is only its orders, replayed by today's rules, so a
 * change to how a round plays (or what an order may do) changes every match in progress: raise the mode's number with
 * any such change (both, for one to what they share), and a match made under another version shows as made under older
 * rules, ended, rather than quietly playing out otherwise.
 */
export const VERSUS_V: Record<VersusMode, number> = { bastion: 5, muster: 5 };

export interface VMatch<O = unknown> {
  v: number;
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
  /** One small piece of what the bot has to work out before it can give these orders; false once there is none left. For
   *  a mode whose bot thinks long enough to be felt: done a piece at a time, the screen never stands still. */
  warm?(s: S, m: VMatch<O>, side: Side): boolean;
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
export interface Replay<S> {
  s: S;
  run?: RoundRun;
  /** Why the match can't go on under these rules: made under another version, a list that can't be read, or an order that doesn't fit (the
   *  replay stops before it). */
  broken?: string;
}

export const OLDER_RULES = 'This game was made under older rules and can\'t go on. Resign it or hide it, and start a new one.';

export const UNREADABLE = 'A list in this game can\'t be read, so it can\'t go on. Resign it or hide it, and start a new one.';

const text = (x: unknown) => typeof x === 'string';
const nums = (o: object, keys: string[]) => keys.every((k) => Number.isFinite((o as Record<string, unknown>)[k]));

/** Whether a unit has everything the rules and the screen read from it. (Skirmish checks its own lists the same way:
 *  skirmish/cloud.ts.) A list comes from the other player's device, and one odd number in it makes a price that isn't
 *  one, which nothing is too poor to pay. */
const readableUnit = (u: SkUnit | null) => !!u && typeof u === 'object' && text(u.name) && Array.isArray(u.face)
  && nums(u, ['points', 'size', 'tough', 'quality', 'defense', 'defMod', 'ignore', 'evasive', 'impact', 'hitShoot', 'hitMelee', 'atkBonus', 'defBonus', 'move'])
  && u.size >= 1 && u.tough >= 1 && u.move >= 0 && u.defBonus > 0
  && (u.cast === undefined || Number.isFinite(u.cast)) && (u.extras?.impact === undefined || Number.isFinite(u.extras.impact))
  && Array.isArray(u.guns) && u.guns.every((g) => !!g && typeof g === 'object' && text(g.name) && nums(g, ['range', 'attacks', 'ap', 'blast', 'deadly']));

export const readableArmy = (a: Army | null | undefined) => !!a && Array.isArray(a.units) && a.units.length > 0 && a.units.every(readableUnit)
  && [a.owner, a.player, a.force, a.color].every(text);

/** Why a match can't be played at all, before anything is worked out from it. */
export function refusal(m: Pick<VMatch, 'v' | 'mode' | 'a' | 'b'>): string | undefined {
  if (m.v !== VERSUS_V[m.mode]) return OLDER_RULES;
  return readableArmy(m.a) && (m.b === undefined || readableArmy(m.b)) ? undefined : UNREADABLE;
}

export const ODD_ORDER = "Those orders can't be read.";
/** The fields an order may have that are lists of whole numbers, and how many each entry holds (0: a plain number). */
const LISTS: Record<string, number> = { b: 3, p: 3, up: 2, sell: 2, send: 0 };
const whole = (v: unknown) => Number.isSafeInteger(v);

/** Orders come from the other player's device: anything but lists of whole numbers would confuse the rules, or stop them. */
export function wellFormed(o: unknown): boolean {
  if (typeof o !== 'object' || o === null || Array.isArray(o)) return false;
  return Object.entries(o).every(([k, v]) => {
    if (v === undefined) return true;
    if (k === 'card') return whole(v);
    if (k === 'fix') return typeof v === 'boolean';
    const n = Object.prototype.hasOwnProperty.call(LISTS, k) ? LISTS[k] : undefined;
    if (n === undefined || !Array.isArray(v)) return false;
    return v.every((x: unknown) => (n ? Array.isArray(x) && x.length === n && x.every(whole) : whole(x)));
  });
}
const problemWith = <O, S>(r: ModeRules<O, S>, s: S, m: VMatch<O>, side: Side, o: O) => (wellFormed(o) ? r.problem(s, m, side, o) : ODD_ORDER);

export function replayWith<O, S>(r: ModeRules<O, S>, m: VMatch<O>, live = false): Replay<S> {
  const s = r.start(m);
  const refused = refusal(m);
  if (refused) return { s, broken: refused };
  const full = m.orders.length >> 1;
  for (let k = 0; k < full; k++) {
    if (r.outcome(s)) break;
    const lead = leadOf(m, k);
    const o1 = m.orders[2 * k];
    const o2 = m.orders[2 * k + 1];
    // Both checked against the round as it stood (as each player's device checked them before sending).
    if (problemWith(r, s, m, lead, o1) || problemWith(r, s, m, other(lead), o2)) return { s, broken: OLDER_RULES };
    r.apply(s, m, lead, o1);
    r.apply(s, m, other(lead), o2);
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
  const { s, broken } = replayWith(r, m);
  if (broken) return broken;
  if (r.outcome(s)) return 'The game is over.';
  return problemWith(r, s, m, side, o);
}

export function newVMatch<O>(mode: VersusMode, a: Army, seed = (Math.random() * 2 ** 31) >>> 0): VMatch<O> {
  return { v: VERSUS_V[mode], mode, seed, first: rng(mix(seed, 1))() < 0.5 ? 'a' : 'b', a, orders: [] };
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
