/**
 * What each combining document was last agreed on (cloud/sync.ts), kept between visits. Each tab writes only the notes
 * it changed itself, so two tabs don't undo each other's.
 */
import type { SavedBase } from './sync';

const key = (email: string) => `crusade-dataslate:bases:${email}`;

export function readBases(email: string): Record<string, SavedBase> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key(email)) ?? '{}');
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v as Record<string, SavedBase>).filter(([, b]) => typeof b?.h === 'string'));
  } catch {
    return {};
  }
}

const text = (b: SavedBase | undefined) => JSON.stringify(b);

/** A writer for one tab. `had`: what it started from. `first` runs before a write and can hold it back. */
export function basesWriter(email: string, had: Record<string, SavedBase>, first: () => boolean): (now: Record<string, SavedBase>) => void {
  let last = had;
  return (now) => {
    const paths = [...new Set([...Object.keys(last), ...Object.keys(now)])].filter((p) => text(last[p]) !== text(now[p]));
    if (!paths.length || !first()) return;
    const all = readBases(email);
    for (const p of paths) {
      if (now[p]) all[p] = now[p];
      else delete all[p];
    }
    try {
      localStorage.setItem(key(email), JSON.stringify(all));
      last = now;
    } catch {
      // Tried again with the next change.
    }
  };
}

const refusedKey = (email: string) => `crusade-dataslate:refused:${email}`;

/** Fingerprints of the changes the cloud refused (cloud/sync.ts saveRefused). */
export function readRefused(email: string): Record<string, string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(refusedKey(email)) ?? '{}');
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v as Record<string, string>).filter(([, h]) => typeof h === 'string'));
  } catch {
    return {};
  }
}

export function writeRefused(email: string, refused: Record<string, string>): void {
  try {
    if (Object.keys(refused).length) localStorage.setItem(refusedKey(email), JSON.stringify(refused));
    else localStorage.removeItem(refusedKey(email));
  } catch {
    // Only used to know a refused change again on the next visit.
  }
}

/**
 * These forces lost something when the save was read (model/loadState.ts), so what is missing from them was not removed
 * by the player and must not be removed for everyone. Without an agreed copy to measure from, the sync uses the
 * cloud's copy and keeps this one as a choice.
 */
export function distrustForces(forces: { id: string; owner?: string }[]): void {
  for (const { id, owner } of forces) {
    if (!owner) continue;
    try {
      localStorage.setItem(key(owner), JSON.stringify({ ...readBases(owner), [`forces/${id}`]: { h: 'damaged' } }));
    } catch {
      // Storage is full or blocked: the cloud's copy is still the one used (it counts as the later one).
    }
  }
}
