import { BASTION_RULES } from '../rules/versus/bastion';
import { replayWith, VERSUS_V, type ModeRules, type VMatch, type VersusMode } from '../rules/versus/game';
import { MUSTER_RULES } from '../rules/versus/muster';
import { outcome, replay, SKIRMISH_V, type Match } from '../rules/skirmish/game';

// A duel's practice game, kept on this device: where it is saved, reading it back, and whether it has finished.

export interface Practice<M> { match: M; bot: boolean }

export const practiceKey = (mode: VersusMode | undefined, forceId: string) => (mode ? `versus-practice:${mode}:${forceId}` : `skirmish-practice:${forceId}`);

/** The practice game saved for this force and game (no mode: Skirmish), if it can still be read. */
export function readPractice(mode: undefined, forceId: string): Practice<Match> | null;
export function readPractice(mode: VersusMode, forceId: string): Practice<VMatch> | null;
export function readPractice(mode: VersusMode | undefined, forceId: string): Practice<Match | VMatch> | null;
export function readPractice(mode: VersusMode | undefined, forceId: string): Practice<Match | VMatch> | null {
  try {
    const p = JSON.parse(localStorage.getItem(practiceKey(mode, forceId)) ?? 'null') as Practice<Match | VMatch> | null;
    if (!p?.match?.b) return null;
    // A game made under older rules can't go on: it's dropped (there's no one to tell).
    const m = p.match;
    return ('mode' in m ? m.mode === mode && m.v === VERSUS_V[m.mode] : !mode && m.v === SKIRMISH_V) ? p : null;
  } catch {
    return null;
  }
}

const ended = <O, S>(rules: ModeRules<O, S>, match: VMatch) => !!rules.outcome(replayWith(rules, match as VMatch<O>).s);

/** True once the game has a winner (or can't be replayed): there is nothing left to resume. */
export function practiceOver(match: Match | VMatch): boolean {
  try {
    if (!('mode' in match)) return !!outcome(replay(match));
    return match.mode === 'bastion' ? ended(BASTION_RULES, match) : ended(MUSTER_RULES, match);
  } catch {
    return true;
  }
}

/** Whether this force has a practice game of this kind to go on with. */
export function practiceWaiting(mode: VersusMode | undefined, forceId: string): boolean {
  const p = readPractice(mode, forceId);
  return !!p && !practiceOver(p.match);
}
