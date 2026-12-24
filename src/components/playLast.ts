import type { Campaign, Force } from '../model/types';
import { downtimeBlocks, type DowntimeMode } from '../model/downtime';
import { expeditionSite } from '../rules/downtime';
import { loadRun } from '../rules/training/save';
import { loadSortie } from '../rules/sortieSave';
import { loadWarpath } from '../rules/warpath/save';
import { PLAY_MODES, type PlayMode } from '../route';

/**
 * "Jump back in": the game this player is most likely after, one tap from Home and Play. The last game opened on this
 * device, or a run left half way. Kept on the device only, so saves don't change.
 */

const KEY = 'opr-play-last';

export interface Played { forceId: string; mode: PlayMode }

export function rememberPlayed(forceId: string, mode: PlayMode) {
  try { localStorage.setItem(KEY, JSON.stringify({ forceId, mode })); } catch { /* just not remembered */ }
}

export function lastPlayed(): Played | undefined {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Played | null;
    return p && typeof p.forceId === 'string' && PLAY_MODES.includes(p.mode) ? p : undefined;
  } catch {
    return undefined;
  }
}

/** What is left half way in this mode, in a few words; undefined when nothing is. */
export function savedRun(f: Force, mode: PlayMode): string | undefined {
  if (mode === 'training') {
    const run = loadRun(f.id);
    return run ? `Saved at wave ${run.run.wave}` : undefined;
  }
  if (mode === 'sortie') return loadSortie(f.id) ? 'Saved run' : undefined;
  if (mode === 'warpath') return loadWarpath(f.id) ? 'Saved run' : undefined;
  if (mode === 'expedition') return f.nexus?.run && expeditionSite(f.nexus.run.site) ? 'Saved run' : undefined;
  if (mode === 'patrol') return f.patrolSighting ? 'Enemy sighted: fight or turn back' : undefined;
  return undefined;
}

/** Whether this force can open this game right now. */
function canOpen(f: Force, mode: PlayMode, c: Campaign | undefined, forces: Force[]): boolean {
  if (!f.units.length) return false;
  if (mode === 'expedition' && !(c && f.nexus && c.factions.some((x) => x.id === f.nexus!.factionId))) return false;
  return !downtimeBlocks(f, c, forces)[mode as DowntimeMode];
}

export interface JumpBack extends Played { force: Force; saved?: string }

/**
 * The last game played, if it can still be opened; else the first run left half way among this player's forces.
 * Signed out, `mine` can hold other players' forces: a patrol or Expedition saved on one of those is theirs to finish.
 * `saved` is passed in by tests.
 */
export function jumpBack(mine: Force[], c: Campaign | undefined, forces: Force[], last: Played | undefined, signedIn: boolean, saved = savedRun): JumpBack | undefined {
  const inWar = (f: Force) => (f.nexus && c?.factions.some((x) => x.id === f.nexus!.factionId) ? c : undefined);
  const f = last && mine.find((x) => x.id === last.forceId);
  if (last && f && canOpen(f, last.mode, inWar(f), forces)) return { ...last, force: f, saved: saved(f, last.mode) };
  for (const x of mine) {
    for (const mode of ['patrol', 'expedition', 'training', 'sortie', 'warpath'] as const) {
      if (x.owner && !signedIn && (mode === 'patrol' || mode === 'expedition')) continue;
      const note = saved(x, mode);
      if (note && canOpen(x, mode, inWar(x), forces)) return { forceId: x.id, mode, force: x, saved: note };
    }
  }
  return undefined;
}
