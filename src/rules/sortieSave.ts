import type { SortieRun } from './sortie';

// The one Sortie in progress per force, kept on this device as plain JSON with its dice state, so it plays on as it
// would have. It is written after every step and cleared once what the run earned is safely saved.

export const SORTIE_SAVE_VERSION = 1;

export const sortieKey = (forceId: string) => `sortieRun:${forceId}`;

function store(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** The run ready to save. The hits still on screen are left behind. */
export const packSortie = (run: SortieRun) =>
  JSON.stringify({ v: SORTIE_SAVE_VERSION, savedAt: new Date().toISOString(), run: run.combat ? { ...run, combat: { ...run.combat, fx: [] } } : run });

/** A saved run back, or null (unreadable, another version, or over). */
export function readSortie(raw: string | null | undefined): SortieRun | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as { v?: number; run?: Partial<SortieRun> } | null;
    const r = s?.run;
    if (s?.v !== SORTIE_SAVE_VERSION || !r || r.over || typeof r.rng !== 'number' || typeof r.screen !== 'string' || !Array.isArray(r.party) || !Array.isArray(r.map)) return null;
    return r as SortieRun;
  } catch {
    return null;
  }
}

export function saveSortie(forceId: string, run: SortieRun): boolean {
  try {
    const s = store();
    s?.setItem(sortieKey(forceId), packSortie(run));
    return !!s;
  } catch {
    return false;
  }
}

export function loadSortie(forceId: string): SortieRun | null {
  try {
    return readSortie(store()?.getItem(sortieKey(forceId)));
  } catch {
    return null;
  }
}

/** A run with the name it keeps from start to end: the seed won't do, as every weekly run of a week shares it. */
export type SavedRun = SortieRun & { saveId?: string };

/** Runs saved before they had a name are told apart by what never changes in them. */
export const sortieId = (run: SavedRun) =>
  run.saveId ?? `old:${run.seed}:${run.mode}:${run.weekly ?? ''}:${run.party.map((m) => m.unit.id).sort().join(',')}`;

/** Which run is saved now: its id, null for none, undefined when the browser won't say. */
export function storedSortieId(forceId: string): string | null | undefined {
  try {
    const s = store();
    if (!s) return undefined;
    const run = readSortie(s.getItem(sortieKey(forceId)));
    return run ? sortieId(run) : null;
  } catch {
    return undefined;
  }
}

/**
 * Whether a tab must let go of its run, because another tab ended or replaced it: then nothing is paid or saved.
 * `inStore` says this tab has read or written the run in storage; a run that never got there (none saved yet,
 * storage full or blocked) can't have been taken anywhere else, so it is never refused.
 */
export function sortieTaken(id: string, stored: string | null | undefined, inStore: boolean): 'ended' | 'replaced' | null {
  if (!inStore || stored === undefined || stored === id) return null;
  return stored === null ? 'ended' : 'replaced';
}

export function clearSortie(forceId: string): void {
  try {
    store()?.removeItem(sortieKey(forceId));
  } catch {
    // Nothing to clear.
  }
}
