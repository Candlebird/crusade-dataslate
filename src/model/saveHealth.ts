/**
 * Is what the player does being saved on this device? Kept apart from the store, so the banner (components/SaveBanner.tsx)
 * and the crash screen can read it whatever state the app is in.
 */
import { useSyncExternalStore } from 'react';

/** Where a save that failed to load is kept, so starting fresh never destroys it. */
export const UNREADABLE_KEY = 'opr-crusade-tracker:unreadable';

export interface SaveHealth {
  /** full: no room left; blocked: the browser doesn't let the site store anything. */
  saving: 'ok' | 'full' | 'blocked';
  /** What the last visit's save lost, in the player's words. Null: it was read in full. */
  damaged: { lost: string[]; raw: string; /** The unread save has a copy of its own on this device. */ kept: boolean } | null;
}

let health: SaveHealth = { saving: 'ok', damaged: null };
const listeners = new Set<() => void>();

export const saveHealth = (): SaveHealth => health;
export function setSaveHealth(next: Partial<SaveHealth>): void {
  if (Object.entries(next).every(([k, v]) => health[k as keyof SaveHealth] === v)) return;
  health = { ...health, ...next };
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const useSaveHealth = (): SaveHealth => useSyncExternalStore(subscribe, saveHealth);

/** Do this once a save works: for tidying up something that must stay until what it earned is safe. */
export function onceSaved(fn: () => void): void {
  const l = () => {
    if (health.saving !== 'ok' || savingHeld()) return;
    listeners.delete(l);
    fn();
  };
  listeners.add(l);
}

/** Saving waits while the only copy of an unread save is the one it would overwrite. */
export const savingHeld = (): boolean => !!health.damaged && !health.damaged.kept;

/** The unread save is safe elsewhere (downloaded), or the player has seen the message. */
export function damagedDone(): void {
  setSaveHealth({ damaged: null });
}

/** Full, or not allowed to store anything at all? */
export function whyNotSaved(err: unknown): 'full' | 'blocked' {
  const e = err as { name?: string; code?: number } | null;
  if (e?.name === 'SecurityError') return 'blocked';
  if (e?.name === 'QuotaExceededError' || e?.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e?.code === 22) {
    // A browser that allows nothing at all also says "quota".
    try {
      return localStorage.length === 0 ? 'blocked' : 'full';
    } catch {
      return 'blocked';
    }
  }
  return e?.name === 'TypeError' || e?.name === 'ReferenceError' ? 'blocked' : 'full';
}

/** Keep an unread save under a key of its own: earlier ones are never replaced, and the same one isn't kept twice. */
export function keepUnread(raw: string, at: string): boolean {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((k): k is string => !!k?.startsWith(UNREADABLE_KEY));
    if (keys.some((k) => localStorage.getItem(k) === raw)) return true;
    localStorage.setItem(localStorage.getItem(UNREADABLE_KEY) === null ? UNREADABLE_KEY : `${UNREADABLE_KEY}:${at}`, raw);
    return true;
  } catch {
    return false;
  }
}
