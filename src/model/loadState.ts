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
  /** The forces that are here without some of what they had, by id. */
  mended: string[];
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

/** The lists every force has. */
const FORCE_LISTS = ['units', 'ledger'];
/** What only some forces have, by what it must be. */
const FORCE_EXTRAS: Record<string, 'list' | 'object'> = {
  emblem: 'list', siegePaid: 'list', battleLog: 'list', lists: 'list', tales: 'list', relicVault: 'list', trainingRelics: 'list',
  nexus: 'object', patrolSighting: 'object', trainingBests: 'object', drill: 'object', finale: 'object', feats: 'object',
  featRepeats: 'object', warpath: 'object', sortie: 'object',
};
const FORCE_NUMBERS: Record<string, number> = { startingSupply: 0, battles: 0, wins: 0, umbraShards: 0 };
const TEXTS = ['name', 'faction', 'player', 'description', 'createdAt', 'updatedAt', 'notes', 'unitType'];

const UNIT_LISTS = ['weapons', 'upgrades', 'scars', 'relics'];
const UNIT_EXTRAS: Record<string, 'list' | 'object'> = {
  portrait: 'list', quirks: 'list', titles: 'list', sortieRecord: 'object', trainingRecord: 'object', offTableXp: 'object',
};
const UNIT_NUMBERS: Record<string, number> = { points: 0, size: 1, quality: 4, defense: 4, tough: 1, xp: 0, bpAdjust: 0, battles: 0, kills: 0 };

/** Puts right the numbers and texts that hold something else, and takes out the extras that do. True: something was. */
function mendFields(o: Obj, numbers: Record<string, number>, extras: Record<string, 'list' | 'object'>): boolean {
  let bad = false;
  for (const [k, usual] of Object.entries(numbers)) {
    if (o[k] === undefined || typeof o[k] === 'number') continue;
    o[k] = usual;
    bad = true;
  }
  for (const k of TEXTS) {
    if (o[k] === undefined || str(o[k])) continue;
    o[k] = '';
    bad = true;
  }
  for (const [k, kind] of Object.entries(extras)) {
    if (o[k] === undefined || (kind === 'list' ? Array.isArray(o[k]) : isObj(o[k]))) continue;
    delete o[k];
    bad = true;
  }
  return bad;
}

/** Keeps the sound items of a list. True: some weren't, or there was no list. */
function mendList(o: Obj, k: string, ok: (v: unknown) => boolean): boolean {
  const was = o[k];
  const good = Array.isArray(was) ? was.filter(ok) : [];
  if (Array.isArray(was) && good.length === was.length) return false;
  o[k] = good;
  return true;
}

const named = (v: unknown) => isObj(v) && str(v.name);

function mendUnit(was: Obj): { unit: Obj; bad: boolean } {
  const u = { ...was };
  let bad = mendFields(u, UNIT_NUMBERS, UNIT_EXTRAS);
  for (const k of UNIT_LISTS) bad = mendList(u, k, named) || bad;
  bad = mendList(u, 'rules', str) || bad;
  u.weapons = (u.weapons as Obj[]).map((x) => {
    const w = { ...x };
    const lost = [mendList(w, 'rules', str), mendList(w, 'traits', named)].some(Boolean);
    bad ||= lost;
    return lost ? w : x;
  });
  if (u.status !== undefined && !str(u.status)) {
    u.status = 'active';
    bad = true;
  }
  return { unit: u, bad };
}

/** A force brought up to date, with only its damaged units and fields left out or put back to the usual.
 *  Null: nothing of it can be used. `lost`: what was left out, in the player's words. */
export function mendForce(f: unknown): { force: Force; lost: string[] } | null {
  if (!isObj(f) || !str(f.id)) return null;
  const o = { ...f };
  const name = str(f.name) && f.name ? String(f.name) : 'a force';
  // A force is its units: without even a place for them there is nothing to keep.
  if (f.units === undefined || f.units === null) return null;
  const lost: string[] = [];
  // Older saves may not have had a log.
  o.ledger ??= [];
  for (const k of FORCE_LISTS) {
    const all = Array.isArray(o[k]) ? (o[k] as unknown[]).length : -1;
    if (!mendList(o, k, (v) => isObj(v) && (k !== 'units' || str(v.id)))) continue;
    const n = all - (o[k] as unknown[]).length;
    lost.push(k !== 'units' ? `part of the log of ${name}` : all < 0 ? `the units of ${name}` : n === 1 ? `a unit of ${name}` : `${n} units of ${name}`);
  }
  if (mendFields(o, FORCE_NUMBERS, FORCE_EXTRAS)) lost.push(`some details of ${name}`);
  if (!str(o.name) || !o.name) o.name = str(f.name) ? f.name : 'Unnamed force';
  o.units = (o.units as Obj[]).map((x) => {
    const { unit, bad } = mendUnit(x);
    if (bad) lost.push(`some details of ${str(x.name) && x.name ? String(x.name) : 'a unit'} in ${name}`);
    return bad ? unit : x;
  });
  try {
    return { force: migrateForce(o as unknown as Force), lost };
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
  if (!isObj(all)) return { state: null, base: undefined, lost: ['everything saved on this device'], mended: [] };
  const { campaignBase, ...saved } = all;
  const lost: string[] = [];
  const state = { ...saved } as unknown as AppState;
  const out = state as unknown as Obj;

  const forces: Force[] = [];
  const mended: string[] = [];
  if (!Array.isArray(saved.forces)) lost.push('your forces');
  else {
    for (const f of saved.forces as unknown[]) {
      const got = mendForce(f);
      if (got) {
        forces.push(got.force);
        lost.push(...got.lost);
        if (got.lost.length) mended.push(got.force.id);
      } else lost.push(isObj(f) && str(f.name) ? `the force ${String(f.name)}` : 'a force');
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
  return { state, base, lost, mended };
}
