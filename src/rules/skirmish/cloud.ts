import type { Army } from './army';
import { DUEL_CLAIM_DAYS, other, type Side } from './data';
import { outcome, pendingSetup, replay, setupProblem, SKIRMISH_V, toMove, turnProblem, type Match } from './game';
import type { Placement, TurnInput } from './sim';

// A duel as it sits in Firestore (skirmishes/<id>): who's in it and whose move it is as plain fields (the security
// rules check them), the match itself as JSON. firestore.rules lets only the player to move add a turn, one at a time.

export type SkirmishStatus = 'invited' | 'active' | 'done' | 'declined';

export interface SkirmishDoc {
  id: string;
  /** A wave mode's match (rules/versus); left out, a Skirmish duel. */
  mode?: 'bastion' | 'muster';
  /** Challenger and challenged, by email. */
  a: string;
  b: string;
  players: [string, string];
  names: { a: string; b: string };
  status: SkirmishStatus;
  /** Email of the player to move ('' once it's over). */
  next: string;
  /** Email of the winner, 'draw', or ''. */
  winner: string;
  /** Turns played. */
  turns: number;
  updatedAt: string;
  /** The Match, as JSON. */
  data: string;
}

/** The Barrage match in a duel, or null if it can't be read or was made under other rules (it can't go on: see SKIRMISH_V). */
export const matchOf = (d: Pick<SkirmishDoc, 'data' | 'mode'>): Match | null => {
  try {
    const m = JSON.parse(d.data) as Match;
    if (!m || d.mode || m.v !== SKIRMISH_V || !Array.isArray(m.a?.units)) return null;
    return Array.isArray(m.turns) && (!m.b || Array.isArray(m.b.units)) && (!m.deploy || Array.isArray(m.deploy)) ? m : null;
  } catch {
    return null;
  }
};

/** A Barrage game that can't go on: it still lists, to be resigned or hidden, but waits on no one. */
export const staleDuel = (d: Pick<SkirmishDoc, 'data' | 'mode'>): boolean => !d.mode && !matchOf(d);

export const sideOf = (d: Pick<SkirmishDoc, 'a' | 'b'>, email: string): Side | null => (d.a === email ? 'a' : d.b === email ? 'b' : null);
const emailOf = (d: Pick<SkirmishDoc, 'a' | 'b'>, s: Side) => (s === 'a' ? d.a : d.b);

export function challengeDoc(id: string, m: Match, b: string, bName: string, at = new Date().toISOString()): SkirmishDoc {
  return {
    id, a: m.a.owner, b, players: [m.a.owner, b], names: { a: m.a.player, b: bName }, status: 'invited', next: b, winner: '', turns: 0,
    updatedAt: at, data: JSON.stringify(m),
  };
}

export function acceptDoc(d: SkirmishDoc, army: Army, at = new Date().toISOString()): SkirmishDoc {
  const m = matchOf(d);
  if (!m) throw new Error("That challenge can't be read.");
  const withB: Match = { ...m, b: army };
  return { ...d, status: 'active', next: emailOf(d, toMove(withB)), names: { ...d.names, b: army.player || d.names.b }, updatedAt: at, data: JSON.stringify(withB) };
}

export const declineDoc = (d: SkirmishDoc, at = new Date().toISOString()): SkirmishDoc => ({ ...d, status: 'declined', next: '', updatedAt: at });

/** The duel with one more turn: whose move it is next, or how it ended. */
export function turnDoc(d: SkirmishDoc, t: TurnInput, at = new Date().toISOString()): SkirmishDoc {
  const m = matchOf(d);
  if (!m?.b) throw new Error("That game can't be read.");
  if (pendingSetup(m)) throw new Error('Deployment is not over yet.');
  const w = replay(m);
  const why = turnProblem(w, toMove(m), t);
  if (why) throw new Error(why);
  const after: Match = { ...m, turns: [...m.turns, t] };
  const end = outcome(replay(after));
  // The count goes up one a move (deployment steps and turns alike), as the rules want.
  const base = { ...d, turns: d.turns + 1, updatedAt: at, data: JSON.stringify(after) };
  if (end) return { ...base, status: 'done', next: '', winner: end === 'draw' ? 'draw' : emailOf(d, end) };
  return { ...base, next: emailOf(d, toMove(after)) };
}

/** The duel with one more deployment step. */
export function setupDoc(d: SkirmishDoc, list: Placement[], at = new Date().toISOString()): SkirmishDoc {
  const m = matchOf(d);
  if (!m?.b) throw new Error("That game can't be read.");
  const why = setupProblem(m, list);
  if (why) throw new Error(why);
  const after: Match = { ...m, deploy: [...(m.deploy ?? []), list] };
  return { ...d, turns: d.turns + 1, updatedAt: at, data: JSON.stringify(after), next: emailOf(d, toMove(after)) };
}

export function resignDoc(d: SkirmishDoc, email: string, at = new Date().toISOString()): SkirmishDoc {
  const s = sideOf(d, email);
  if (!s) throw new Error("You're not in that game.");
  return { ...d, status: 'done', next: '', winner: emailOf(d, other(s)), updatedAt: at };
}

/** May this player end the game because the other hasn't moved for DUEL_CLAIM_DAYS? Only the one waiting. */
export function canClaim(d: SkirmishDoc, email: string, now = Date.now()): boolean {
  return d.status === 'active' && !!sideOf(d, email) && !!d.next && d.next !== email
    && now - Date.parse(d.updatedAt) >= DUEL_CLAIM_DAYS * 86_400_000;
}

/** The waiting player closes a game left hanging, as their win or as a draw. The match itself is left as it was. */
export function claimDoc(d: SkirmishDoc, email: string, as: 'win' | 'draw', at = new Date().toISOString()): SkirmishDoc {
  if (!canClaim(d, email, Date.parse(at))) throw new Error(`You can claim this game after ${DUEL_CLAIM_DAYS} days without a move from them.`);
  return { ...d, status: 'done', next: '', winner: as === 'win' ? email : 'draw', updatedAt: at };
}
