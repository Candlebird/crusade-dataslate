import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { type AppState, type CatalogBook, type Force, type Unit } from './types';
import { ECHOES_UID, buildSeedState, loadEchoes, withBuiltinBooks } from './seed';
import { STORAGE_KEY } from './storageKey';
import { readSaved } from './loadState';
import { keepUnread, saveHealth, savingHeld, setSaveHealth, whyNotSaved } from './saveHealth';
import { fixGoesOn, gmFixing, noteGmFix } from './gmFix';
import { noteVeterancy } from '../rules/training/veterancy';
import { nowIso, uid } from './factory';
import { localDate } from './date';
import { clawbackDuplicateFeats, clawbackFeats } from '../rules/feats';
import { canWriteForce } from './owner';
import { claimGrants, sweepCap } from '../rules/fieldCap';
import { claimWorkBack, settleWorks } from '../rules/greatWorkDeeds';
import { setSyncBase, syncBase } from './syncBase';
import { distrustForces } from '../cloud/savedBases';

export { STORAGE_KEY } from './storageKey';
export { UNREADABLE_KEY } from './saveHealth';

/** The save as this tab last read or wrote it: anything else there came from another tab. */
let seen: string | null = null;
/** The state that save holds, so it isn't written back unchanged. */
let seenState: AppState | null = null;

const stored = (): string | null => {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
};

function load(): AppState {
  const raw = stored();
  seen = raw;
  seenState = null;
  if (!raw) return buildSeedState();
  const { state, base, lost, mended } = readSaved(raw);
  if (lost.length) {
    // The next save replaces it, so the unread one gets a copy of its own first.
    console.error('Could not read all of the saved data', lost);
    setSaveHealth({ damaged: { lost, raw, kept: keepUnread(raw, nowIso()) } });
  }
  if (!state) return buildSeedState();
  const partly = state.forces.filter((f) => mended.includes(f.id) && f.owner);
  distrustForces(partly);
  for (const f of partly) f.updatedAt = new Date(0).toISOString(); // the cloud's whole copy goes first
  setSyncBase(base);
  const read = { ...state, books: withBuiltinBooks(state.books) };
  if (!lost.length) seenState = read;
  return read;
}

interface Store {
  state: AppState;
  /** The state as of the last change, even if the page hasn't been drawn with it yet. */
  current: () => AppState;
  /** Save to browser storage now, rather than with the next change. False: it couldn't be saved. */
  save: () => boolean;
  /** Mutate a deep copy of the state; the copy becomes the new state. `synced`: the change came from the cloud. */
  update: (fn: (draft: AppState) => void, synced?: boolean) => void;
  updateForce: (forceId: string, fn: (f: Force) => void) => void;
  updateUnit: (forceId: string, unitId: string, fn: (u: Unit) => void) => void;
  addBook: (book: CatalogBook) => void;
  replaceState: (s: AppState) => void;
  /** The signed-in account (null: none). Tidy steps touch only the forces it may change (canWriteForce). */
  setSignedIn: (email: string | null) => void;
  /** How many times the state was taken over from another tab. */
  adopted: () => number;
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

  const adoptions = useRef(0);

  const save = useCallback((): boolean => {
    if (!persist) return true;
    if (savingHeld()) return false;
    try {
      // The sync's base is saved with the state it belongs to: one without the other would count changes twice.
      const base = syncBase();
      const raw = JSON.stringify(base ? { ...latest.current, campaignBase: base } : latest.current);
      if (raw !== seen || stored() !== raw) localStorage.setItem(STORAGE_KEY, raw);
      seen = raw;
      seenState = latest.current;
      setSaveHealth({ saving: 'ok' });
      return true;
    } catch (e) {
      console.error('Could not save to browser storage', e);
      setSaveHealth({ saving: whyNotSaved(e) });
      return false;
    }
  }, [persist]);
  useEffect(() => {
    if (state !== seenState) save();
  }, [state, save]);
  const current = useCallback(() => latest.current, []);

  /** Another tab saved since: go on from what it left, unless this tab holds something it couldn't save. */
  const refresh = useCallback(() => {
    if (!persist || saveHealth().saving !== 'ok' || savingHeld()) return;
    const raw = stored();
    if (!raw || raw === seen) return;
    const { state: next, base, lost } = readSaved(raw);
    if (!next || lost.length) return;
    seen = raw;
    setSyncBase(base);
    seenState = latest.current = { ...next, books: withBuiltinBooks(next.books) };
    adoptions.current++;
    setState(latest.current);
  }, [persist]);
  useEffect(() => {
    if (!persist || typeof window === 'undefined') return;
    const heard = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) refresh();
    };
    window.addEventListener('storage', heard);
    return () => window.removeEventListener('storage', heard);
  }, [persist, refresh]);

  const update = useCallback((fn: (d: AppState) => void, synced = false) => {
    refresh();
    const before = latest.current;
    const draft = structuredClone(before);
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
      // Great Works: a stage or a use two teammates paid at once is put right, and this force takes in the shards it's owed.
      const settled = settleWorks(draft.campaign, f.nexus?.factionId);
      const back = claimWorkBack(draft.campaign, f, localDate(), uid);
      if ((moved || settled || back) && draft.campaign) {
        draft.campaign.updatedAt = nowIso();
        if (moved || back) f.updatedAt = draft.campaign.updatedAt;
      }
    });
    tidy();
    fn(draft);
    tidy();
    // The GM fixing a player's force: written in that force's own log.
    for (const f of draft.forces) {
      if (!gmFixing(f.id)) continue;
      if (JSON.stringify(f) === JSON.stringify(before.forces.find((x) => x.id === f.id))) continue;
      if (synced) fixGoesOn(f);
      else noteGmFix(f, localDate(), nowIso());
    }
    latest.current = draft;
    setState(draft);
  }, [refresh]);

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

  const adopted = useCallback(() => adoptions.current, []);

  return { state, current, save, update, updateForce, updateUnit, addBook, replaceState, setSignedIn, adopted };
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const store = useStoreApi(load, true);
  // Every save has the Void Echoes book; one that lost it gets it back as soon as it is here.
  const { update } = store;
  const lacks = !store.state.books.some((b) => b.uid === ECHOES_UID);
  useEffect(() => {
    if (lacks) loadEchoes().then(() => update((d) => void (d.books = withBuiltinBooks(d.books)), true), console.error);
  }, [lacks, update]);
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
