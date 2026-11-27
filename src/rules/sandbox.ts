import type { AppState } from '../model/types';
import { SORTIE } from './downtimeData';
import { localDate } from '../model/date';

// The sandbox (the GM's, and the players' Playtest): a throwaway copy of the app state in which one force (anyone's) is
// this device's to play, in every game mode, without anything reaching the real force, the campaign or the cloud
// (model/store SandboxStoreProvider). Its finished games are logged for the GM as playtests (review/useRunLog).

/** The id the sandbox copy of a force goes by: its saves on this device never meet the real force's. */
export const sandboxId = (forceId: string) => `sandbox-${forceId}`;

export interface SandboxOpts {
  /** Open what the force hasn't earned yet: Warpath Hard, the top Sortie tier and Ascension, and Umbra Shards for
   *  Shard Sorties. Off, the copy plays exactly as the force stands. */
  unlock?: boolean;
  /** The GM's copy keeps every run in progress (to look at a player's maze as it stands). A player's doesn't: their
   *  copy starts every mode fresh, so nobody sees another player's run under way. */
  gm?: boolean;
}

/** The real force id of a sandbox copy's (or the id as it is). */
export const realForceId = (id: string) => id.replace(/^sandbox-/, '');
/** The name a sandbox copy goes by, without its " (sandbox)". */
export const realForceName = (name: string) => name.replace(/ \(sandbox\)$/, '');

/** A copy of `state` with force `forceId` renamed (everywhere: the campaign's references and its runs in progress
 *  too), unowned so this device may change it, and marked as the sandbox's. Null when the force isn't there. */
export function sandboxState(state: AppState, forceId: string, opts: SandboxOpts = {}): AppState | null {
  if (!state.forces.some((f) => f.id === forceId)) return null;
  const id = sandboxId(forceId);
  const copy = JSON.parse(JSON.stringify(state).split(JSON.stringify(forceId).slice(1, -1)).join(id)) as AppState;
  const f = copy.forces.find((x) => x.id === id)!;
  delete f.owner;
  f.name = `${f.name} (sandbox)`;
  if (!opts.gm) {
    delete copy.trainingRuns;
    delete copy.warpathRuns;
    delete copy.zoneSaves;
  }
  if (opts.unlock) {
    f.umbraShards = Math.max(f.umbraShards ?? 0, 99);
    f.sortie = { ...f.sortie, tier: SORTIE.tiers.length - 1, ascension: SORTIE.ascension.curses.length };
    f.sortie.stats = { runs: 0, wins: 0, flawless: 0, deepest: 0, ...f.sortie.stats };
    f.sortie.stats.wins = Math.max(1, f.sortie.stats.wins);
    f.warpath = { ...f.warpath, hard: f.warpath?.hard ?? localDate() };
  }
  return copy;
}
