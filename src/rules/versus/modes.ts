import type { Side } from '../skirmish/data';
import { BASTION_RULES } from './bastion';
import { MUSTER_RULES } from './muster';
import { replayWith, toOrder, type ModeRules, type RoundRun, type VMatch, type VersusMode } from './game';

// Every wave mode's rules, by name, for what doesn't care which mode it is (the cloud, the lobby).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const RULES: Record<VersusMode, ModeRules<any, any>> = { bastion: BASTION_RULES, muster: MUSTER_RULES };

export const MODE_NAMES: Record<VersusMode, string> = { bastion: 'Bastion', muster: 'Castle War' };

export function vReplay(m: VMatch, live = false): { s: unknown; run?: RoundRun } {
  return replayWith(RULES[m.mode], m, live);
}

/** How the match ended, if it has. */
export const vOutcome = (m: VMatch): Side | 'draw' | undefined => (m.b ? RULES[m.mode].outcome(vReplay(m).s) : undefined);

export { toOrder };
