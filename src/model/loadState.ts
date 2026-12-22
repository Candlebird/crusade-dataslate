/** Reading the save on this device, as plain logic: a damaged part is left out, and everything else still loads. */
import { DEFAULT_SETTINGS, type AppState, type CatalogBook, type Force } from './types';
import { migrateForce } from '../rules/migrate';
import { migrateBattle } from '../rules/tracker';
import type { SyncBase } from './syncBase';

export interface ReadSave {
  /** Null: nothing of it could be read. */
  state: AppState | null;
  base: SyncBase | undefined;
  /** What was left out, in the player's words. Empty: all of it was read. */
  lost: string[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const lists = (o: Obj, ...keys: string[]) => keys.every((k) => Array.isArray(o[k]));
const str = (v: unknown) => typeof v === 'string';

/** The lists in a save: what a sound item has, and what they are called when some are lost. */
const LISTS: Record<string, { ok: (v: Obj) => boolean; name: string }> = {
  customMissions: { ok: (v) => str(v.id), name: 'some of your own missions' },
  battleHistory: { ok: (v) => str(v.id) && str(v.finishedAt) && lists(v, 'sides', 'recorded'), name: 'some finished battles' },
  zoneSaves: { ok: (v) => str(v.id), name: 'a saved zone battle' },
  blueprints: { ok: (v) => str(v.id), name: 'a maze blueprint' },
  trainingRuns: { ok: (v) => str(v.forceId), name: 'a Training run in progress' },
  warpathRuns: { ok: (v) => str(v.forceId), name: 'a Warpath run in progress' },
};

/** A force that can be used, brought up to date. Null: it is damaged. */
export function soundForce(f: unknown): Force | null {
  try {
    if (!isObj(f) || !str(f.id) || !Array.isArray(f.units) || !f.units.every((u) => isObj(u) && str(u.id))) return null;
    return migrateForce(f as unknown as Force);
  } catch {
    return null;
  }
}

export function readSaved(raw: string): ReadSave {
  let all: unknown;
  try {
    all = JSON.parse(raw);
  } catch {
    // Cut short or scrambled: nothing in it can be trusted.
  }
  return readState(all);
}

/** The same for a save (or backup) already parsed. */
export function readState(all: unknown): ReadSave {
  if (!isObj(all)) return { state: null, base: undefined, lost: ['everything saved on this device'] };
  const { campaignBase, ...saved } = all;
  const lost: string[] = [];
  const state = { ...saved } as unknown as AppState;
  const out = state as unknown as Obj;

  const forces: Force[] = [];
  if (!Array.isArray(saved.forces)) lost.push('your forces');
  else {
    for (const f of saved.forces as unknown[]) {
      const sound = soundForce(f);
      if (sound) forces.push(sound);
      else lost.push(isObj(f) && str(f.name) ? `the force ${String(f.name)}` : 'a force');
    }
  }
  state.forces = forces;

  const books = saved.books === undefined ? [] : saved.books;
  const sound = Array.isArray(books) ? books.filter((b) => isObj(b) && str(b.uid) && Array.isArray(b.units)) : [];
  if (!Array.isArray(books) || sound.length < books.length) lost.push('some army books');
  state.books = sound as unknown as CatalogBook[];

  for (const [key, { ok, name }] of Object.entries(LISTS)) {
    const v = saved[key];
    if (v === undefined) continue;
    const good = Array.isArray(v) ? v.filter((x) => isObj(x) && ok(x)) : [];
    if (!Array.isArray(v) || good.length < v.length) lost.push(name);
    out[key] = good;
  }

  if (saved.campaign !== undefined && saved.campaign !== null) {
    const c = saved.campaign;
    if (!isObj(c) || !str(c.id) || ![c.factions, c.sectors].every((l) => l === undefined || Array.isArray(l))) {
      delete state.campaign;
      lost.push('the campaign');
    }
  }
  if (saved.battle !== undefined) {
    try {
      state.battle = migrateBattle(state.battle);
    } catch {
      delete state.battle;
      lost.push('the battle in progress');
    }
  }
  const settings = isObj(saved.settings) ? (saved.settings as unknown as AppState['settings']) : undefined;
  if (saved.settings !== undefined && !settings) lost.push('your settings');
  state.settings = { ...DEFAULT_SETTINGS, ...settings, bp: { ...DEFAULT_SETTINGS.bp, ...(isObj(settings?.bp) ? settings.bp : {}) } };

  const base = isObj(campaignBase) && str(campaignBase.email) && str(campaignBase.json) && state.campaign ? (campaignBase as unknown as SyncBase) : undefined;
  return { state, base, lost };
}
