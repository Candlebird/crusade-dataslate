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

export function clearSortie(forceId: string): void {
  try {
    store()?.removeItem(sortieKey(forceId));
  } catch {
    // Nothing to clear.
  }
}
