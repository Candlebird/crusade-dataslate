/**
 * Combining changes made to one document on two devices (a force played on the phone and the PC), as plain logic.
 *
 * Three copies are compared: `base` (the last one both agreed on), `mine` and `theirs` (the server's now). Changes to
 * different parts are both kept. Where both changed the same part, the server's stays in use and this device's is
 * returned as a clash, for the owner to choose (cloud/clashes.ts). Nothing is dropped without saying so.
 */
import type { Expedition } from '../rules/downtime';
import { runKey, RUNS_KEPT } from '../rules/runKey';
import { same } from './mergeCampaign';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A part both sides changed. `where` is the way to it ('' = the whole document); `kept` is this device's version. */
export interface Clash {
  where: string[];
  kept: unknown;
}

export interface Merge {
  value: unknown;
  clashes: Clash[];
}

/** Running totals: both sides' gains (and costs) count. */
const SUMS = new Set([
  'xp', 'battles', 'wins', 'umbraShards', 'traitTokens', 'kills', 'runs', 'lords', 'mvps', 'met', 'slain', 'shard', 'bosses',
  'sieges', 'renown', 'total', 'laurels', 'count', 'n',
]);
/** Records and "done up to" marks: the higher one is right. */
const HIGHEST = new Set([
  'updatedAt', 'best', 'clean', 'crafted', 'vet', 'open', 'endless', 'trainingBest', 'sortieBest', 'tier', 'ascension', 'featsV',
  'rulesVersion', 'claimedRound', 'patrolRound', 'reorganisedRound', 'mark', 'score', 'last',
]);
/** Records whose every number is a total, or a best. */
const SUM_MAPS = new Set(['kills', 'bled', 'nemesis', 'shardNemesis']);
const HIGHEST_MAPS = new Set(['trainingBests']);

/** Lists of things paid once each. The same one paid on both devices would pay twice if both sides' gains counted. */
const PAID_LISTS: string[][] = [['siegePaid'], ['nexus', 'duelsPaid'], ['nexus', 'journalsPaid'], ['nexus', 'garrisonsPaid'], ['nexus', 'runsPaid']];
const at = (v: unknown, path: string[]): unknown => path.reduce<unknown>((o, k) => (isObj(o) ? o[k] : undefined), v);
const strings = (v: unknown) => (Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === 'string') : []);

/**
 * The tracked games a battle log holds, as battle and side. A report typed in by hand has no battle to tell it by:
 * two of those may well be two different games, so both count.
 */
const games = (v: unknown) =>
  (Array.isArray(at(v, ['battleLog'])) ? (at(v, ['battleLog']) as unknown[]) : []).flatMap((r) =>
    isObj(r) && typeof r.battleId === 'string' ? [`${r.battleId} ${r.sideId ?? ''}`] : [],
  );

/** Did both devices collect the same once-only reward since they last agreed? */
export function paidTwice(base: unknown, mine: unknown, theirs: unknown): boolean {
  // The same finished battle recorded on both.
  const before = new Set(games(base));
  const there = new Set(games(theirs));
  if (games(mine).some((x) => !before.has(x) && there.has(x))) return true;
  for (const p of PAID_LISTS) {
    const had = new Set(strings(at(base, p)));
    const other = new Set(strings(at(theirs, p)));
    if (strings(at(mine, p)).some((x) => !had.has(x) && other.has(x))) return true;
  }
  const claimed = ['nexus', 'claimedRound'];
  const [b, m, t] = [at(base, claimed), at(mine, claimed), at(theirs, claimed)];
  // (Lower than before is the GM's fresh start, rules/cycle.ts, not a claim.)
  const paid = (x: unknown) => typeof x === 'number' && x > (typeof b === 'number' ? b : -1);
  if (paid(m) && paid(t)) return true;
  const feats = (v: unknown) => Object.keys((at(v, ['feats']) as Obj | undefined) ?? {});
  const had = new Set(feats(base));
  const other = new Set(feats(theirs));
  if (feats(mine).some((x) => !had.has(x) && other.has(x))) return true;
  const repeats = (v: unknown) => (at(v, ['featRepeats']) ?? {}) as Record<string, { key?: string; n?: number }>;
  const [rb, rm, rt] = [repeats(base), repeats(mine), repeats(theirs)];
  return Object.keys(rm).some((k) => rt[k] && rm[k].key && rm[k].key === rt[k].key && !same(rm[k], rb[k]) && !same(rt[k], rb[k]));
}

/** What a list's items are told apart by: their id. Undefined when they have none. */
function idsOf(...lists: unknown[][]): ((v: unknown) => string) | undefined {
  const all = lists.flat();
  if (!all.length) return undefined;
  for (const key of ['id', 'uid']) {
    if (all.every((v) => isObj(v) && typeof v[key] === 'string') && lists.every((l) => new Set(l.map((v) => (v as Obj)[key])).size === l.length)) {
      return (v) => (v as Obj)[key] as string;
    }
  }
  return undefined;
}

/** Items of `next` in the order of `theirs`; my new ones go to the front or the back, as I had them. */
function mergeById(base: unknown[], mine: unknown[], theirs: unknown[], id: (v: unknown) => string, where: string[], out: Clash[]): unknown[] {
  const b = new Map(base.map((v) => [id(v), v]));
  const m = new Map(mine.map((v) => [id(v), v]));
  const t = new Map(theirs.map((v) => [id(v), v]));
  const pick = (k: string): unknown => {
    const [vb, vm, vt] = [b.get(k), m.get(k), t.get(k)];
    if (vm !== undefined && vt !== undefined) return merge(vb, vm, vt, [...where, `#${k}`], out);
    const left = vm ?? vt;
    // On one side only: new there, or removed on the other. Removed counts, unless this side changed it since.
    return vb === undefined || !same(left, vb) ? left : undefined;
  };
  const shared = (l: unknown[]) => l.map(id).filter((k) => b.has(k) && m.has(k) && t.has(k));
  // Only I moved things about: my order stands.
  const mineFirst = !same(shared(mine), shared(base)) && same(shared(theirs), shared(base));
  const [lead, rest] = mineFirst ? [mine, theirs] : [theirs, mine];
  const order = lead.map(id);
  const known = new Set(order);
  const front: string[] = [];
  let seen = false;
  for (const v of rest) {
    const k = id(v);
    if (known.has(k)) seen = true;
    else if (seen || !order.length) order.push(k);
    else front.push(k);
  }
  return [...front, ...order].map(pick).filter((v) => v !== undefined);
}

/** Lists without ids: what each side added and removed. Undefined when both rewrote the same item. */
function mergeItems(base: unknown[], mine: unknown[], theirs: unknown[]): unknown[] | undefined {
  const minus = (a: unknown[], b: unknown[]) => {
    const left = [...b];
    return a.filter((v) => {
      const i = left.findIndex((x) => same(x, v));
      if (i >= 0) left.splice(i, 1);
      return i < 0;
    });
  };
  const gone = minus(base, mine);
  const added = minus(mine, base);
  const theirGone = minus(base, theirs);
  const theirAdded = minus(theirs, base);
  const bothGone = gone.length - minus(gone, theirGone).length;
  if (bothGone && added.length && theirAdded.length && !same(added, theirAdded)) return undefined;
  const out = minus(theirs, minus(gone, theirGone));
  // The same thing added on both sides (a tag, a trait) is there once.
  const extra = minus(added, theirAdded);
  const front = extra.length > 0 && mine.length > 0 && same(mine[0], extra[0]) && base.length > 0;
  return front ? [...extra, ...out] : [...out, ...extra];
}

/** What a passing record belongs to ("this round's used units", "this week's best"). */
const period = (v: Obj): string | number | undefined => (v.round ?? v.week ?? v.key) as string | number | undefined;

const totals = (where: string[]) => SUM_MAPS.has(where[where.length - 2] ?? '') || SUMS.has(where[where.length - 1] ?? '');

const keyOf = (run: unknown) => (isObj(run) ? runKey(run as unknown as Expedition) : undefined);

function merge(base: unknown, mine: unknown, theirs: unknown, where: string[], out: Clash[]): unknown {
  if (same(mine, base)) return theirs;
  if (same(theirs, base)) return mine;
  // The same new thing on both sides is one thing. Totals inside something both had still count both gains.
  if (same(mine, theirs) && (base === undefined || (!isObj(mine) && !Array.isArray(mine) && !totals(where)))) return theirs;
  const key = where[where.length - 1] ?? '';
  const parent = where[where.length - 2] ?? '';
  // Paid runs are only ever added (the oldest drop off): both devices' stay.
  if (key === 'runsPaid') return [...new Set([...strings(theirs), ...strings(mine)])].slice(-RUNS_KEPT);
  // Two different runs are never blended: the one set out since they last agreed stands.
  if (parent === 'nexus' && key === 'run' && isObj(mine) && isObj(theirs) && keyOf(mine) !== keyOf(theirs)) {
    if (keyOf(theirs) === keyOf(base)) return mine;
    if (keyOf(mine) !== keyOf(base)) out.push({ where, kept: mine });
    return theirs;
  }
  if (isObj(mine) && isObj(theirs)) {
    const [pm, pt] = [period(mine), period(theirs)];
    // Different rounds or weeks: the later one replaces the earlier.
    if (where.length && !key.startsWith('#') && pm !== undefined && pt !== undefined && pm !== pt) return pm > pt ? mine : theirs;
    const b = isObj(base) && period(base) === pm ? base : isObj(base) && pm === undefined ? base : {};
    const next: Obj = {};
    for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
      const v = merge(b[k], mine[k], theirs[k], [...where, k], out);
      if (v !== undefined) next[k] = v;
    }
    return next;
  }
  if (Array.isArray(mine) && Array.isArray(theirs)) {
    const b = Array.isArray(base) ? base : [];
    const id = idsOf(b, mine, theirs);
    if (id) return mergeById(b, mine, theirs, id, where, out);
    const items = mergeItems(b, mine, theirs);
    if (items) return items;
  }
  if (typeof mine === 'number' && typeof theirs === 'number') {
    const n = typeof base === 'number' ? base : 0;
    if (totals(where)) return mine + theirs - n;
    if (HIGHEST_MAPS.has(parent)) return Math.max(mine, theirs);
  }
  if (HIGHEST.has(key) && typeof mine === typeof theirs && mine !== undefined) return (mine as string) > (theirs as string) ? mine : theirs;
  // Removed on one side, changed on the other: the change is the one worth keeping.
  if (theirs === undefined) return mine;
  if (mine === undefined) return theirs;
  out.push({ where, kept: mine });
  return theirs;
}

/** Any total that both sides' spending took below nothing. */
const overspent = (v: unknown) => isObj(v) && typeof v.umbraShards === 'number' && v.umbraShards < 0;

/** An Expedition brought home on one device and stepped on the other is over: keeping the step would pay it again. */
function dropPaidRun({ value, clashes }: Merge): Merge {
  const nexus = at(value, ['nexus']);
  if (!isObj(nexus) || !isObj(nexus.run) || !strings(nexus.runsPaid).includes(keyOf(nexus.run)!)) return { value, clashes };
  // A copy: `value` can be one of the documents handed in.
  const { run: _, ...rest } = nexus;
  return { value: { ...(value as Obj), nexus: rest }, clashes: clashes.filter((x) => !(x.where[0] === 'nexus' && x.where[1] === 'run')) };
}

export function mergeDocs(base: unknown, mine: unknown, theirs: unknown): Merge {
  if (same(mine, theirs)) return { value: theirs, clashes: [] };
  // Counting both would pay (or spend) twice: the server's version stays, and mine is kept whole to choose from.
  if (paidTwice(base, mine, theirs)) return { value: theirs, clashes: [{ where: [], kept: mine }] };
  const found: Clash[] = [];
  const { value, clashes } = dropPaidRun({ value: merge(base, mine, theirs, [], found), clashes: found });
  if (overspent(value) && !overspent(mine) && !overspent(theirs)) return { value: theirs, clashes: [{ where: [], kept: mine }] };
  return { value, clashes };
}

export function mergeJson(base: string, mine: string, theirs: string): { json: string; clashes: Clash[] } {
  const { value, clashes } = mergeDocs(JSON.parse(base), JSON.parse(mine), JSON.parse(theirs));
  return { json: JSON.stringify(value), clashes };
}

/** Put a kept version in its place in `doc`. False when that part is gone. */
export function putBack(doc: unknown, where: string[], kept: unknown): boolean {
  let o: unknown = doc;
  for (const [i, k] of where.entries()) {
    const last = i === where.length - 1;
    if (k.startsWith('#') && Array.isArray(o)) {
      const j = o.findIndex((v) => isObj(v) && (v.id === k.slice(1) || v.uid === k.slice(1)));
      if (j < 0) return false;
      if (last) o[j] = kept;
      o = o[j];
    } else if (isObj(o)) {
      if (last) o[k] = kept;
      o = o[k];
    } else return false;
  }
  return where.length > 0;
}

/** The part of `doc` at `where`. */
export function partAt(doc: unknown, where: string[]): unknown {
  return where.reduce<unknown>((o, k) => {
    if (k.startsWith('#') && Array.isArray(o)) return o.find((v) => isObj(v) && (v.id === k.slice(1) || v.uid === k.slice(1)));
    return isObj(o) ? o[k] : undefined;
  }, doc);
}
