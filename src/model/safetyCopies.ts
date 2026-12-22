/**
 * Copies of everything on this device, taken just before a round ends, so a wrong round end can be undone. The last few
 * are kept in the browser's own database (IndexedDB): they are too big for the space the save itself uses.
 */
import { downloadText, exportBackupText } from './io';
import { readSaved } from './loadState';
import { restoreCampaign } from './restore';
import type { AppState, Campaign } from './types';

export const SAFETY_COPIES = 5;

export interface SafetyCopy {
  id: string;
  at: string;
  /** The round that was being played. */
  round: number;
  campaign: string;
}
interface Stored extends SafetyCopy {
  json: string;
}

/** Where they are kept; tests use a Map. */
export interface CopyShelf {
  all(): Promise<Stored[]>;
  put(c: Stored): Promise<void>;
  drop(id: string): Promise<void>;
}

const DB = 'crusade-dataslate';
const STORE = 'copies';

const done = <T,>(r: IDBRequest<T>): Promise<T> =>
  new Promise((ok, no) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error ?? new Error('The copy could not be saved.'));
  });

async function shelf<T>(mode: IDBTransactionMode, use: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const open = indexedDB.open(DB, 1);
  open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: 'id' });
  const db = await done(open);
  try {
    return await done(use(db.transaction(STORE, mode).objectStore(STORE)));
  } finally {
    db.close();
  }
}

const browserShelf: CopyShelf = {
  all: () => shelf('readonly', (s) => s.getAll() as IDBRequest<Stored[]>),
  put: async (c) => void (await shelf('readwrite', (s) => s.put(c))),
  drop: async (id) => void (await shelf('readwrite', (s) => s.delete(id))),
};

const newest = (a: SafetyCopy, b: SafetyCopy) => b.at.localeCompare(a.at);

/**
 * Keep a copy of the state as it is before the round ends. Safe to call twice: the same round of the same campaign,
 * unchanged since, is kept once. False: there is no campaign, or this browser can't keep it.
 */
export async function keepSafetyCopy(s: AppState, at: string = new Date().toISOString(), on: CopyShelf = browserShelf): Promise<boolean> {
  if (!s.campaign) return false;
  try {
    const json = exportBackupText(s);
    const had = (await on.all()).sort(newest);
    if (had[0]?.json === json) return true;
    await on.put({ id: `${at}-${s.campaign.id}`, at, round: s.campaign.round ?? 1, campaign: s.campaign.name, json });
    for (const old of had.slice(SAFETY_COPIES - 1)) await on.drop(old.id);
    return true;
  } catch (err) {
    console.error('Could not keep a copy before the round ended', err);
    return false;
  }
}

/** Newest first. */
export async function listSafetyCopies(on: CopyShelf = browserShelf): Promise<SafetyCopy[]> {
  try {
    return (await on.all()).sort(newest).map(({ id, at, round, campaign }) => ({ id, at, round, campaign }));
  } catch {
    return [];
  }
}

/** The copy as a backup file's text, for a download (the import page reads it back). */
export async function safetyCopyText(id: string, on: CopyShelf = browserShelf): Promise<string> {
  const c = (await on.all()).find((x) => x.id === id);
  if (!c) throw new Error('That copy is no longer on this device.');
  return c.json;
}

/** The campaign as it was in the copy. */
export async function safetyCopyCampaign(id: string, on: CopyShelf = browserShelf): Promise<Campaign> {
  const { state } = readSaved(await safetyCopyText(id, on));
  if (!state?.campaign) throw new Error('That copy could not be read.');
  return state.campaign;
}

/** Save the copy as a backup file. */
export async function downloadSafetyCopy(c: SafetyCopy, on: CopyShelf = browserShelf): Promise<void> {
  downloadText(`crusade-before-round-${c.round + 1}-${c.at.slice(0, 10)}.json`, await safetyCopyText(c.id, on));
}

/**
 * GM only: put the shared campaign back as it was in the copy, for everyone. Forces are not touched, so what a player
 * has earned since stays; ask first, and keep a copy of how it is now (keepSafetyCopy) so this can be undone too.
 */
export async function restoreSafetyCopy(update: (fn: (d: AppState) => void) => void, id: string, on: CopyShelf = browserShelf): Promise<void> {
  const c = await safetyCopyCampaign(id, on);
  update((d) => restoreCampaign(d, c, new Date().toISOString()));
}
