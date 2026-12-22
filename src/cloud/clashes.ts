/**
 * Changes that lost to someone else's (or to another of your own devices), kept on this device until their owner
 * chooses. Read from storage before each write, so two tabs don't drop each other's.
 */
import { useSyncExternalStore } from 'react';
import type { AppState, Campaign, Force } from '../model/types';
import { migrateForce } from '../rules/migrate';
import { applyDoc, CAMPAIGN_PATH, CORE_RULES_PATH, fromCloudJson, MISSIONS_PATH, SETTINGS_PATH, sharedSettings, toCloudJson } from './docs';
import { partAt, putBack } from './mergeForce';
import { mergeCampaignJson, same } from './mergeCampaign';
import { BLUEPRINT_PREFIX } from '../rules/training/blueprint';

export interface Clash {
  id: string;
  /** The cloud document: forces/<id>, battles/<id>, shared/missions; a refused change: keptWhenRefused too. */
  path: string;
  at: string;
  /** The way to the part both sides changed (cloud/mergeForce.ts); empty: the whole thing. */
  where: string[];
  kept: unknown;
  /** What it belongs to, in case that is gone by the time it is chosen. */
  name: string;
  /** The cloud refused it, and a newer copy took its place here (cloud/sync.ts overwrote). */
  refused?: true;
  /** A refused campaign change: the cloud copy it was made from, to tell what was changed. */
  base?: string;
}

const key = (email: string) => `crusade-dataslate:clashes:${email}`;
/** Used while storage is full: they still count until the page is closed. */
const memory = new Map<string, Clash[]>();
const cache = new Map<string, { raw: string; list: Clash[] }>();
const NONE: Clash[] = [];
const listeners = new Set<() => void>();

export function clashesOf(email: string | null): Clash[] {
  if (!email) return NONE;
  const inMemory = memory.get(email);
  if (inMemory) return inMemory;
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key(email));
  } catch {
    // none kept
  }
  if (!raw) return NONE;
  const had = cache.get(email);
  if (had?.raw === raw) return had.list;
  let list = NONE;
  try {
    const v: unknown = JSON.parse(raw);
    if (Array.isArray(v)) list = v.filter((c: Partial<Clash> | null) => typeof c?.path === 'string' && Array.isArray(c.where)) as Clash[];
  } catch {
    // unreadable
  }
  cache.set(email, { raw, list });
  return list;
}

function keep(email: string, list: Clash[]): boolean {
  try {
    if (list.length) localStorage.setItem(key(email), JSON.stringify(list));
    else localStorage.removeItem(key(email));
    memory.delete(email);
    return true;
  } catch {
    memory.set(email, list);
    return false;
  } finally {
    listeners.forEach((l) => l());
  }
}

/** `light`: the same with its pictures left out, for when the full one doesn't fit. */
export function addClash(email: string, c: Omit<Clash, 'id'>, light?: unknown, id: () => string = () => crypto.randomUUID()): void {
  const list = clashesOf(email);
  if (list.some((x) => x.path === c.path && same(x.where, c.where) && same(x.kept, c.kept))) return;
  const next = { ...c, id: id() };
  if (!keep(email, [...list, next]) && light !== undefined) keep(email, [...list, { ...next, kept: light }]);
}

export const settleClash = (email: string, id: string): void => void keep(email, clashesOf(email).filter((c) => c.id !== id));

function subscribe(l: () => void) {
  listeners.add(l);
  if (typeof window !== 'undefined') window.addEventListener('storage', l);
  return () => {
    listeners.delete(l);
    if (typeof window !== 'undefined') window.removeEventListener('storage', l);
  };
}
export const useClashes = (email: string | null): Clash[] => useSyncExternalStore(subscribe, () => clashesOf(email));

/** The thing a clash is about, as it is now. */
export function docOf(s: AppState, path: string): unknown {
  const [col, id] = path.split('/');
  if (col === 'forces') return s.forces.find((f) => f.id === id);
  if (col === 'battles') return s.battleHistory?.find((b) => b.id === id);
  if (col === 'books') return s.books.find((b) => b.uid === id);
  if (path.startsWith(BLUEPRINT_PREFIX)) return s.blueprints?.find((b) => `${BLUEPRINT_PREFIX}${b.id}` === path);
  if (path === CAMPAIGN_PATH) return s.campaign;
  if (path === SETTINGS_PATH) return sharedSettings(s.settings);
  if (path === CORE_RULES_PATH) return s.coreRules;
  return path === MISSIONS_PATH ? s.customMissions : undefined;
}

/** What a refused change is kept for: everything people make by hand. */
export const keptWhenRefused = (path: string): boolean =>
  path.startsWith('books/') || path.startsWith(BLUEPRINT_PREFIX) || [CAMPAIGN_PATH, SETTINGS_PATH, CORE_RULES_PATH].includes(path);

const NAMES: Record<string, string> = { [MISSIONS_PATH]: 'Your own missions', [SETTINGS_PATH]: 'The house rules', [CORE_RULES_PATH]: 'The core rules' };
export const docTitle = (path: string, doc: unknown): string => NAMES[path] ?? title(doc) ?? (path === CAMPAIGN_PATH ? 'The campaign' : 'A shared item');

/** The version in use now. */
export const inUse = (s: AppState, c: Clash): unknown => (c.where.length ? partAt(docOf(s, c.path), c.where) : docOf(s, c.path));

/** Use the kept version instead. 'gone': its place is gone; 'theirs': the force is another player's now. */
export function applyKept(d: AppState, c: Clash, me: string, at: string, isGm = false): 'done' | 'gone' | 'theirs' {
  const [col, id] = c.path.split('/');
  if (c.refused) return tryAgain(d, c, at, isGm);
  const kept = structuredClone(c.kept);
  const now = docOf(d, c.path);
  if (col === 'forces') {
    const i = d.forces.findIndex((f) => f.id === id);
    if (i >= 0 && d.forces[i].owner !== me) return 'theirs';
    if (!c.where.length) {
      const f = migrateForce(kept as Force);
      f.owner = me;
      f.updatedAt = at;
      if (i >= 0) d.forces[i] = f;
      else d.forces.push(f);
      return 'done';
    }
    if (i < 0 || !putBack(d.forces[i], c.where, kept)) return 'gone';
    d.forces[i].updatedAt = at;
    return 'done';
  }
  if (c.where.length) return now !== undefined && putBack(now, c.where, kept) ? 'done' : 'gone';
  if (col === 'battles') {
    d.battleHistory = [...(d.battleHistory ?? []).filter((b) => b.id !== id), kept as NonNullable<AppState['battleHistory']>[number]]
      .sort((a, b) => b.finishedAt.localeCompare(a.finishedAt));
    return 'done';
  }
  if (c.path !== MISSIONS_PATH) return 'gone';
  d.customMissions = kept as AppState['customMissions'];
  return 'done';
}

/** Makes a refused change again, so it is sent again. */
function tryAgain(d: AppState, c: Clash, at: string, isGm: boolean): 'done' | 'gone' {
  if (c.path !== CAMPAIGN_PATH) {
    const kept = structuredClone(c.kept);
    if (kept && typeof kept === 'object' && 'updatedAt' in kept) kept.updatedAt = at;
    applyDoc(d, c.path, kept);
    return 'done';
  }
  // Only what was changed goes back in: the campaign has moved on since.
  if (!d.campaign || c.base === undefined || d.campaign.id !== (c.kept as Campaign | null)?.id) return 'gone';
  const images = new Map<string, string>();
  const { json } = mergeCampaignJson(c.base, toCloudJson(c.kept, images), toCloudJson(d.campaign, images), isGm);
  d.campaign = { ...fromCloudJson<Campaign>(json, images), updatedAt: at };
  return 'done';
}

/** Names for the parts players know; anything else is named from its key. */
const PARTS: Record<string, string> = {
  xp: 'XP', bp: 'Battle Points', player: 'player name', image: 'picture', ledger: 'log', battleLog: 'battle log', umbraShards: 'Umbra Shards', status: 'state', upgrades: 'upgrades',
};
const words = (k: string) => PARTS[k] ?? k.replace(/([A-Z])/g, ' $1').toLowerCase();
const title = (v: unknown): string | undefined => {
  const o = v as { name?: unknown; title?: unknown; label?: unknown } | null | undefined;
  return [o?.name, o?.title, o?.label].find((x): x is string => typeof x === 'string' && !!x);
};

/** "Iron Guard: Sergeant Vey, notes". */
export function clashTitle(s: AppState, c: Clash): string {
  const doc = docOf(s, c.path);
  const name = NAMES[c.path] ?? title(doc) ?? c.name;
  const parts: string[] = [];
  c.where.forEach((k, i) => {
    if (!k.startsWith('#')) return void parts.push(words(k));
    // "units, Sergeant Vey" says no more than "Sergeant Vey".
    const item = title(partAt(doc, c.where.slice(0, i + 1)));
    if (item) parts.splice(-1, 1, item);
  });
  return parts.length ? `${name}: ${parts.join(', ')}` : name;
}

/** A version in a few words. */
export function shown(v: unknown): string {
  if (v === undefined || v === null || v === '') return 'Nothing';
  if (typeof v === 'string') return v.startsWith('data:') || v.startsWith('img:') ? 'A picture' : v.length > 160 ? `${v.slice(0, 160)}…` : v;
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return String(v);
  if (Array.isArray(v)) {
    const names = v.map((x) => title(x) ?? (typeof x === 'string' ? x : '')).filter(Boolean);
    return names.length ? names.slice(0, 6).join(', ') + (names.length > 6 ? ` and ${names.length - 6} more` : '') : `${v.length} ${v.length === 1 ? 'entry' : 'entries'}`;
  }
  return title(v) ?? 'A different version';
}
