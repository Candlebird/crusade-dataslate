import type { AppState } from '../model/types';
import { SORTIE } from './downtimeData';
import { localDate } from '../model/date';

// The GM's sandbox: a throwaway copy of the app state in which one force (anyone's) is the GM's own to play, in every
// game mode, without anything reaching the real force, the campaign or the cloud (model/store SandboxStoreProvider).

/** The id the sandbox copy of a force goes by: its saves on this device never meet the real force's. */
export const sandboxId = (forceId: string) => `sandbox-${forceId}`;

export interface SandboxOpts {
  /** Open what the force hasn't earned yet: Warpath Hard, the top Sortie tier and Ascension, and Umbra Shards for
   *  Shard Sorties. Off, the copy plays exactly as the force stands. */
  unlock?: boolean;
}

/** A copy of `state` with force `forceId` renamed (everywhere: the campaign's references and its runs in progress
 *  too), unowned so this device may change it, and marked as the sandbox's. Null when the force isn't there. */
export function sandboxState(state: AppState, forceId: string, opts: SandboxOpts = {}): AppState | null {
  if (!state.forces.some((f) => f.id === forceId)) return null;
  const id = sandboxId(forceId);
  const copy = JSON.parse(JSON.stringify(state).split(JSON.stringify(forceId).slice(1, -1)).join(id)) as AppState;
  const f = copy.forces.find((x) => x.id === id)!;
  delete f.owner;
  f.name = `${f.name} (sandbox)`;
  if (opts.unlock) {
    f.umbraShards = Math.max(f.umbraShards ?? 0, 99);
    f.sortie = { ...f.sortie, tier: SORTIE.tiers.length - 1, ascension: SORTIE.ascension.curses.length };
    f.sortie.stats = { runs: 0, wins: 0, flawless: 0, deepest: 0, ...f.sortie.stats };
    f.sortie.stats.wins = Math.max(1, f.sortie.stats.wins);
    f.warpath = { ...f.warpath, hard: f.warpath?.hard ?? localDate() };
  }
  return copy;
}
