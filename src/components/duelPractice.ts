import { refusal, VERSUS_V, type VMatch, type VersusMode } from '../rules/versus/game';
import { outcome, replay, SKIRMISH_V, type Match } from '../rules/skirmish/game';

// A duel's practice game, kept on this device: where it is saved, reading it back, and whether it has finished.

export interface Practice<M> {
  match: M;
  bot: boolean;
  /** A wave mode's game that has ended: noted by the screen that saw it end, as finding out again means playing it all
   *  through (and Bastion's prices on top), far too much for a page that only says whether a game is waiting. */
  over?: boolean;
}

export const practiceKey = (mode: VersusMode | undefined, forceId: string) => (mode ? `versus-practice:${mode}:${forceId}` : `skirmish-practice:${forceId}`);

/** The practice game saved for this force and game (no mode: Skirmish), if it can still be read. */
export function readPractice(mode: undefined, forceId: string): Practice<Match> | null;
export function readPractice(mode: VersusMode, forceId: string): Practice<VMatch> | null;
export function readPractice(mode: VersusMode | undefined, forceId: string): Practice<Match | VMatch> | null;
export function readPractice(mode: VersusMode | undefined, forceId: string): Practice<Match | VMatch> | null {
  try {
    const p = JSON.parse(localStorage.getItem(practiceKey(mode, forceId)) ?? 'null') as Practice<Match | VMatch> | null;
    if (!p?.match?.b || ('mode' in p.match && refusal(p.match))) return null;
    // A game made under older rules can't go on: it's dropped (there's no one to tell).
    const m = p.match;
    return ('mode' in m ? m.mode === mode && m.v === VERSUS_V[m.mode] : !mode && m.v === SKIRMISH_V) ? p : null;
  } catch {
    return null;
  }
}

/** True once a Skirmish has a winner (or can't be replayed): there is nothing left to resume. */
export function practiceOver(match: Match): boolean {
  try {
    return !!outcome(replay(match));
  } catch {
    return true;
  }
}

/** Whether this force has a practice game of this kind to go on with. */
export function practiceWaiting(mode: VersusMode | undefined, forceId: string): boolean {
  const p = readPractice(mode, forceId);
  return !!p && !('mode' in p.match ? p.over : practiceOver(p.match));
}
