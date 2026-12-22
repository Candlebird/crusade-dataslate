import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { DEFAULT_SETTINGS, type AppState, type CatalogBook, type Force, type Unit } from './types';
import { buildSeedState, withBuiltinBooks } from './seed';
import { migrateForce } from '../rules/migrate';
import { migrateBattle } from '../rules/tracker';
import { noteVeterancy } from '../rules/training/veterancy';
import { nowIso, uid } from './factory';
import { localDate } from './date';
import { clawbackDuplicateFeats, clawbackFeats } from '../rules/feats';
import { canWriteForce } from './owner';
import { claimGrants, sweepCap } from '../rules/fieldCap';
import { toast } from '../components/ui';

import { setSyncBase, syncBase, type SyncBase } from './syncBase';

const STORAGE_KEY = 'opr-crusade-tracker:v1';
/** Where a save that failed to load is kept, so starting fresh never destroys it. */
export const UNREADABLE_KEY = 'opr-crusade-tracker:unreadable';

function load(): AppState {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const { campaignBase, ...parsed } = JSON.parse(raw) as AppState & { campaignBase?: SyncBase };
      setSyncBase(campaignBase);
      return {
        ...parsed,
        books: withBuiltinBooks(parsed.books ?? []),
        forces: parsed.forces.map(migrateForce),
        battle: migrateBattle(parsed.battle),
        settings: { ...DEFAULT_SETTINGS, ...parsed.settings, bp: { ...DEFAULT_SETTINGS.bp, ...parsed.settings?.bp } },
      };
    }
  } catch (e) {
    // The starter data replaces it on the next save, so keep the unreadable save under its own key first.
    console.error('Could not read saved data; starting fresh', e);
    if (raw) {
      try {
        localStorage.setItem(UNREADABLE_KEY, raw);
      } catch {
        // Nowhere to keep it.
      }
    }
  }
  return buildSeedState();
}

interface Store {
  state: AppState;
  /** The state as of the last change, even if the page hasn't been drawn with it yet. */
  current: () => AppState;
  /** Save to browser storage now, rather than with the next change. */
  save: () => void;
  /** Mutate a deep copy of the state; the copy becomes the new state. */
  update: (fn: (draft: AppState) => void) => void;
  updateForce: (forceId: string, fn: (f: Force) => void) => void;
  updateUnit: (forceId: string, unitId: string, fn: (u: Unit) => void) => void;
  addBook: (book: CatalogBook) => void;
  replaceState: (s: AppState) => void;
  /** The signed-in account (null: none). Tidy steps touch only the forces it may change (canWriteForce). */
  setSignedIn: (email: string | null) => void;
}

const Ctx = createContext<Store | null>(null);
/** True inside a SandboxStoreProvider: the GM's throwaway copy, which nothing saves or syncs. */
const SandboxCtx = createContext(false);

/** A store over `initial`: saved to browser storage when `persist`, else kept in memory only (the sandbox). */
function useStoreApi(initial: () => AppState, persist: boolean, signedIn?: string | null): Store {
  const [state, setState] = useState<AppState>(initial);
  // The latest state, so update() can apply a change right away: a handler can read what it just wrote, and two
  // changes in the same tick both land.
  const latest = useRef(state);
  // Who is signed in: another player's force is read-only here, and the sync undoes any change made to it.
  const me = useRef<string | null>(signedIn ?? null);

  const save = useCallback(() => {
    if (!persist) return;
    try {
      // The sync's base is saved with the state it belongs to: one without the other would count changes twice.
      const base = syncBase();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(base ? { ...latest.current, campaignBase: base } : latest.current));
    } catch (e) {
      console.error('Could not save to browser storage', e);
      toast('Browser storage is full — this change was not saved. Remove some pictures or export a backup.', 'error');
    }
  }, [persist]);
  useEffect(save, [state, save]);
  const current = useCallback(() => latest.current, []);

  const update = useCallback((fn: (d: AppState) => void) => {
    const draft = structuredClone(latest.current);
    // Veterancy never drops: noted before a change (a unit removed keeps its XP in it) and after (XP just earned).
    // Only on forces this device may change: noting it on another player's force would be undone by the sync, again
    // and again. Feats paid at older, higher rewards give the difference back here too, once (clawbackFeats), as do
    // unique feats a second force of the faction earned again (clawbackDuplicateFeats).
    const tidy = () => draft.forces.forEach((f) => {
      if (!canWriteForce(f, me.current)) return;
      noteVeterancy(f);
      clawbackFeats(f, localDate(), uid);
      if (draft.campaign) clawbackDuplicateFeats(f, draft.forces, localDate(), uid);
      // The field cap: take in bank Supply handed to this detachment, then send anything past its cap to the bank.
      // Both change the force and the campaign; stamp them so the sync uploads the change.
      const moved = claimGrants(draft.campaign, f, localDate()) + sweepCap(draft.campaign, f, localDate(), uid);
      if (moved && draft.campaign) {
        f.updatedAt = draft.campaign.updatedAt = nowIso();
      }
    });
    tidy();
    fn(draft);
    tidy();
    latest.current = draft;
    setState(draft);
  }, []);

  const updateForce = useCallback(
    (forceId: string, fn: (f: Force) => void) =>
      update((d) => {
        const f = d.forces.find((x) => x.id === forceId);
        if (!f) return;
        fn(f);
        f.updatedAt = nowIso();
      }),
    [update],
  );

  const updateUnit = useCallback(
    (forceId: string, unitId: string, fn: (u: Unit) => void) =>
      updateForce(forceId, (f) => {
        const u = f.units.find((x) => x.id === unitId);
        if (u) fn(u);
      }),
    [updateForce],
  );

  const addBook = useCallback(
    (book: CatalogBook) =>
      update((d) => {
        const old = d.books.find((b) => b.uid === book.uid);
        // A fresh copy from Army Forge has no tags: keep the ones already given.
        const keep = !book.unitTags && old?.unitTags ? { unitTags: old.unitTags } : {};
        d.books = [...d.books.filter((b) => b.uid !== book.uid), { ...book, ...keep, updatedAt: new Date().toISOString() }];
      }),
    [update],
  );

  const replaceState = useCallback((next: AppState) => {
    const s = { ...next, books: withBuiltinBooks(next.books ?? []) };
    latest.current = s;
    setState(s);
  }, []);

  const setSignedIn = useCallback((email: string | null) => void (me.current = email), []);

  return { state, current, save, update, updateForce, updateUnit, addBook, replaceState, setSignedIn };
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const store = useStoreApi(load, true);
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

/**
 * The GM's sandbox: everything inside sees `initial` (a copy of the app state) as the store. Changes land in that copy
 * only: never in browser storage, never in the cloud (the sync reads the real store, outside this one). Remounting it
 * (a new key) starts from a fresh copy.
 */
export function SandboxStoreProvider({ initial, children }: { initial: AppState; children: ReactNode }) {
  const store = useStoreApi(() => initial, false, null);
  return (
    <SandboxCtx.Provider value={true}>
      <Ctx.Provider value={store}>{children}</Ctx.Provider>
    </SandboxCtx.Provider>
  );
}

/** Is this inside the GM's sandbox (nothing saves, no run logs)? */
export const useSandbox = () => useContext(SandboxCtx);

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore outside StoreProvider');
  return s;
}
