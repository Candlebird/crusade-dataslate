import type { Army } from '../skirmish/army';
import type { SkirmishDoc } from '../skirmish/cloud';
import type { Side } from '../skirmish/data';
import { orderProblem, readableArmy, refusal, toOrder, VERSUS_V, type VMatch, type VersusMode } from './game';
import { RULES, vOutcome } from './modes';

// A wave-mode match in Firestore: the same skirmishes/<id> document as a Skirmish duel (firestore.rules checks only who
// is in it, whose move it is and that the count goes up one a write), with `mode` saying which game it is. Each
// player's orders for a round are one write.

export const vMatchOf = (d: Pick<SkirmishDoc, 'data' | 'mode'>): VMatch | null => {
  try {
    const m = JSON.parse(d.data) as VMatch;
    // Any version: one made under older rules still lists, so it can be resigned or hidden (replayWith says it's ended).
    if (!m || typeof m.v !== 'number' || m.mode !== d.mode || !RULES[m.mode] || !Array.isArray(m.orders)) return null;
    return readableArmy(m.a) && (m.b === undefined || readableArmy(m.b)) ? m : null;
  } catch {
    return null;
  }
};

/** A wave-mode game made under older rules, or one that can't be read: listed, but it can't go on, so it waits on no one. */
export const vStale = (d: Pick<SkirmishDoc, 'data' | 'mode'>): boolean => {
  if (!d.mode) return false;
  const m = vMatchOf(d);
  return !m || m.v !== VERSUS_V[m.mode];
};

const emailOf = (d: Pick<SkirmishDoc, 'a' | 'b'>, s: Side) => (s === 'a' ? d.a : d.b);

export function vChallengeDoc(id: string, m: VMatch, b: string, bName: string, at = new Date().toISOString()): SkirmishDoc {
  return {
    id, mode: m.mode, a: m.a.owner, b, players: [m.a.owner, b], names: { a: m.a.player, b: bName }, status: 'invited', next: b, winner: '',
    turns: 0, updatedAt: at, data: JSON.stringify(m),
  };
}

export function vAcceptDoc(d: SkirmishDoc, army: Army, at = new Date().toISOString()): SkirmishDoc {
  const m = vMatchOf(d);
  if (!m) throw new Error("That challenge can't be read.");
  const why = refusal(m);
  if (why) throw new Error(why);
  // A fair one is only a list and a field: orders already in it would have been given for both sides by the challenger.
  if (m.b || m.orders.length) throw new Error("That challenge has moves in it already, so it can't be accepted. Decline it and ask for a new one.");
  const withB: VMatch = { ...m, b: army };
  return { ...d, status: 'active', next: emailOf(d, toOrder(withB)), names: { ...d.names, b: army.player || d.names.b }, updatedAt: at, data: JSON.stringify(withB) };
}

/** The match with one more player's orders: whose they wait on next, or how it ended. */
export function vOrderDoc(d: SkirmishDoc, o: unknown, at = new Date().toISOString()): SkirmishDoc {
  const m = vMatchOf(d);
  if (!m?.b) throw new Error("That game can't be read.");
  const why = orderProblem(RULES[m.mode], m, toOrder(m), o);
  if (why) throw new Error(why);
  const after: VMatch = { ...m, orders: [...m.orders, o] };
  const end = vOutcome(after);
  const base = { ...d, turns: d.turns + 1, updatedAt: at, data: JSON.stringify(after) };
  if (end) return { ...base, status: 'done', next: '', winner: end === 'draw' ? 'draw' : emailOf(d, end) };
  return { ...base, next: emailOf(d, toOrder(after)) };
}

export type { VersusMode };
