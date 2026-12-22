/**
 * Combining campaign changes made on two devices at once, as plain logic so it can be tested without Firebase.
 *
 * The whole campaign is one cloud document, so a plain overwrite loses whatever anyone else changed since this device
 * last heard from the server. Instead each write compares three copies: `base` (the last one both sides agreed on),
 * `mine` and `theirs` (the server's now), and keeps both sides' changes. All three are cloud JSON (pictures as refs).
 */
import type { Campaign, CampaignFaction } from '../model/types';
import { recordBankMove } from '../rules/fieldCap';
import type { LocalDoc } from './sync';

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const has = (o: Obj, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** Same value, whatever order the keys are in. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!isObj(a) || !isObj(b)) return false;
  const ka = Object.keys(a).filter((k) => a[k] !== undefined);
  const kb = Object.keys(b).filter((k) => b[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => same(a[k], b[k]));
}

/** Lists whose items are told apart by these fields. */
const LIST_KEYS: Record<string, string[]> = {
  factions: ['id'], sectors: ['id'], log: ['id'], offers: ['id'], marauders: ['id'], duels: ['id'], journals: ['id'],
  assetsSpent: ['id'], runsBanked: ['id'], 'factions.*.grants': ['id'], 'factions.*.marks': ['id'], 'factions.*.recon': ['round'],
  rounds: ['round'], reports: ['round'], sortieBoard: ['week', 'forceId'], siegeBoard: ['week', 'forceId', 'mode'],
  siegePars: ['week', 'forceId', 'key'], siegeWins: ['week', 'forceId', 'mode'], sieges: ['forceId', 'sectorId'],
  'echoMarks.marks': ['sectorId'], 'sectors.*.garrisons': ['round', 'factionId'], 'sectors.*.garrisons.*.units': ['forceId', 'unitId'],
};
/** Lists of ids where only membership matters. */
const SETS = new Set([
  'factions.*.techs', 'factions.*.journalSeen', 'factions.*.recon.*.sectorIds', 'sectors.*.buildings', 'sectors.*.modifiers',
  'explored.*', 'gameNight.coming', 'movedFrom.met',
]);
/** Running totals: both sides' changes add up, and never go below 0 (the faction bank is handled apart: it can be owed). */
const TOTALS = new Set([
  'factions.*.research', 'factions.*.blueprints', 'factions.*.cores', 'factions.*.archives', 'sectors.*.bank', 'sectors.*.cut',
]);
/** Things that only make sense whole: one side's version is kept, never a blend. */
const WHOLE = new Set([
  'factions.*.warlord', 'factions.*.fallenWarlord', 'factions.*.thread', 'sectors.*.guardian', 'sectors.*.construction',
  'sectors.*.project', 'positions.*', 'movedFrom.positions.*', 'event', 'fieldCap', 'map', 'log.*.undo', 'log.*.loot',
  'offers.*', 'runsBanked.*', 'lateOrders.*', 'marauders.*', 'duels.*', 'journals.*', 'rounds.*', 'reports.*', 'sortieBoard.*', 'siegeBoard.*', 'siegePars.*', 'siegeWins.*',
]);
/** These belong to one round: a newer round's replaces an older one's. */
const ROUND_BOUND = new Set(['movedFrom', 'meetings', 'echoMarks', 'gameNight', 'event', 'crisis']);

const num = (v: unknown) => (typeof v === 'number' ? v : 0);
const roundOf = (v: unknown) => (isObj(v) ? num(v.round) : 0);

/** Both sides changed a thing that is kept whole: true to keep mine. */
function keepMine(path: string, m: unknown, t: unknown, newer: boolean): boolean {
  if (!isObj(m) || !isObj(t)) return newer;
  // A settled duel can't be reopened, nor a journal choice remade: its rewards were paid out.
  const done = path === 'duels.*' ? (x: Obj) => x.status === 'settled' : path === 'journals.*' ? (x: Obj) => x.picked !== undefined : undefined;
  if (done && (done(m) || done(t))) return !done(t);
  // Best runs: the better one stands.
  if ((path === 'sortieBoard.*' || path === 'siegeBoard.*') && num(m.score) !== num(t.score)) return num(m.score) > num(t.score);
  return newer;
}

function mergeValue(path: string, b: unknown, m: unknown, t: unknown, newer: boolean): unknown {
  // Not "the same on both sides, so done": two players who each earned 1 end up on the same number, and both count.
  if (same(b, m)) return t;
  if (same(b, t)) return m;
  if (TOTALS.has(path)) {
    const cut = path === 'sectors.*.cut';
    const n = Math.max(0, Math.round((num(t) + num(m) - num(b)) * 100) / 100);
    return n === 0 && (m === undefined || t === undefined) ? undefined : cut ? Math.min(1, n) : n;
  }
  if (ROUND_BOUND.has(path) && isObj(m) && isObj(t) && roundOf(m) !== roundOf(t)) return roundOf(m) > roundOf(t) ? m : t;
  if (WHOLE.has(path)) return keepMine(path, m, t, newer) ? m : t;
  if (Array.isArray(m) || Array.isArray(t)) {
    const key = LIST_KEYS[path];
    if (key) return mergeList(path, key, b, m, t, newer);
    if (SETS.has(path)) return mergeSet(b, m, t);
    return newer ? m : t;
  }
  if (isObj(m) && isObj(t)) return mergeObj(path, isObj(b) ? b : {}, m, t, newer);
  return newer ? m : t;
}

function mergeObj(path: string, b: Obj, m: Obj, t: Obj, newer: boolean): Obj {
  const out: Obj = {};
  const named = path === 'explored' || path === 'positions' || path === 'movedFrom.positions';
  for (const k of new Set([...Object.keys(t), ...Object.keys(m)])) {
    const v = mergeValue(path ? `${path}.${named ? '*' : k}` : k, b[k], m[k], t[k], newer);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Items either side added are kept, items either side removed go, and items both changed are merged. Theirs sets the order. */
function mergeList(path: string, fields: string[], b: unknown, m: unknown, t: unknown, newer: boolean): unknown[] {
  const key = (x: unknown) => fields.map((f) => String((x as Obj)?.[f] ?? '')).join('|');
  const byKey = (v: unknown) => new Map(list(v).map((x) => [key(x), x]));
  const [B, M, T] = [byKey(b), byKey(m), byKey(t)];
  const out: { k: string; v: unknown }[] = [];
  for (const [k, x] of T) {
    if (M.has(k)) out.push({ k, v: mergeValue(`${path}.*`, B.get(k), M.get(k), x, newer) });
    else if (!B.has(k)) out.push({ k, v: x });
  }
  // My additions go after whatever they followed on my side.
  let prev: string | undefined;
  for (const [k, x] of M) {
    if (!T.has(k) && !B.has(k)) {
      const at = prev === undefined ? -1 : out.findIndex((o) => o.k === prev);
      out.splice(at + 1, 0, { k, v: x });
    }
    if (out.some((o) => o.k === k)) prev = k;
  }
  return out.map((o) => o.v);
}

function mergeSet(b: unknown, m: unknown, t: unknown): unknown[] {
  const [B, M, T] = [new Set(list(b)), new Set(list(m)), new Set(list(t))];
  return [...[...T].filter((x) => M.has(x) || !B.has(x)), ...[...M].filter((x) => !T.has(x) && !B.has(x))];
}

/**
 * One faction's bank. Every change to it is on record with an id (`bankMoves`), so a change that already reached the
 * server (from this player's other device, or a write whose answer got lost) isn't counted twice. If both sides spent
 * the same Supply, my handouts nobody has collected yet are cancelled; whatever is already in an army stays there, and
 * the bank is left owing it. Mutates `out`.
 */
function mergeBank(b: CampaignFaction | undefined, m: CampaignFaction, t: CampaignFaction, out: CampaignFaction, notes: string[]): void {
  const inBase = new Set((b?.bankMoves ?? []).map((x) => x.id));
  const onServer = new Set((t.bankMoves ?? []).map((x) => x.id));
  const fresh = (m.bankMoves ?? []).filter((x) => !inBase.has(x.id));
  const add = fresh.filter((x) => !onServer.has(x.id));
  const sum = (l: { n: number }[]) => l.reduce((n, x) => n + x.n, 0);
  // Changes with no record (an older version of the app made them).
  const loose = (m.bank ?? 0) - (b?.bank ?? 0) - sum(fresh);
  out.bank = (t.bank ?? 0) + sum(add) + loose;
  out.bankMoves = [...(t.bankMoves ?? [])];
  for (const x of add) recordBankMove(out, x.id, x.n);

  const baseGrants = new Set((b?.grants ?? []).map((g) => g.id));
  const theirGrants = new Set((t.grants ?? []).map((g) => g.id));
  const mineNew = (id: string) => !baseGrants.has(id) && !theirGrants.has(id);
  // The server has seen this handout and no longer holds it: collected, or cancelled.
  out.grants = (out.grants ?? []).filter((g) => !(mineNew(g.id) && onServer.has(g.id)));
  for (let i = out.grants.length - 1; i >= 0 && out.bank < 0; i--) {
    const g = out.grants[i];
    if (!mineNew(g.id)) continue;
    out.grants.splice(i, 1);
    out.bank += g.supply;
    recordBankMove(out, `cancel-${g.id}`, g.supply);
    notes.push(`Someone else spent from the faction bank first, so your ${g.supply} Supply handout was cancelled.`);
  }
  if (out.bank < 0 && (t.bank ?? 0) >= 0) {
    notes.push(`The faction bank was spent twice, so it now owes ${-out.bank} Supply. Supply earned past the Supply limit pays it back.`);
  }
  if (!out.grants.length) delete out.grants;
  if (!out.bankMoves.length) delete out.bankMoves;
  if (out.bank === 0 && t.bank === undefined && m.bank === undefined) delete out.bank;
}

/**
 * An Expedition recorded on two devices banked its Materials on both, and the sector banks add up both sides' changes:
 * what mine put in is taken out again. Mutates `out`.
 */
function mergeRunBanks(b: Campaign, m: Campaign, t: Campaign, out: Campaign): void {
  const inBase = new Set((b.runsBanked ?? []).map((x) => x.id));
  const onServer = new Set((t.runsBanked ?? []).map((x) => x.id));
  for (const run of m.runsBanked ?? []) {
    if (inBase.has(run.id) || !onServer.has(run.id)) continue;
    for (const x of run.banks) {
      const s = out.sectors.find((y) => y.id === x.sectorId);
      if (s?.bank !== undefined) s.bank = Math.max(0, s.bank - x.n);
    }
  }
}

export interface MergeResult {
  json: string;
  /** What the player should know: a cancelled handout, say. */
  notes: string[];
}

const mergeBanks = (b: Campaign, m: Campaign, t: Campaign, out: Campaign, notes: string[]) => {
  for (const f of out.factions) {
    const find = (c: Campaign) => c.factions.find((x) => x.id === f.id);
    const [fm, ft] = [find(m), find(t)];
    if (fm && ft) mergeBank(find(b), fm, ft, f, notes);
  }
};

/** Both sides' changes since `base` (null: unknown, so theirs stands). */
export function mergeCampaignJson(base: string | null, mine: string, theirs: string, isGm: boolean): MergeResult {
  if (mine === theirs || base === null || base === mine) return { json: theirs, notes: [] };
  if (base === theirs) return { json: mine, notes: [] };
  const [b, m, t] = [base, mine, theirs].map((j) => JSON.parse(j) as Campaign);
  // Two different campaigns are never blended: the GM may have just started a new one.
  if (m.id !== t.id || b.id !== t.id) return { json: isGm && m.id !== t.id && b.id === t.id ? mine : theirs, notes: [] };
  const notes: string[] = [];
  let out: Campaign;
  const round = (c: Campaign) => c.round ?? 1;
  if (round(m) < round(b)) {
    // Going back a round fits only the campaign it was checked against: what someone did since would be left half undone.
    notes.push('Someone else changed the campaign at the same moment, so going back to an earlier round was not done. Look at what changed, then try again.');
    return { json: theirs, notes };
  }
  if (round(m) !== round(b) && round(t) !== round(b)) {
    // Both ended the round: its results were rolled on each device, so keeping both would pay and raid everyone twice.
    out = structuredClone(t);
    notes.push('The round had already ended on another device, so its results stand. Check your last change to the campaign.');
    const factions = new Map(m.factions.map((f) => [f.id, f]));
    for (const f of out.factions) {
      const fm = factions.get(f.id);
      const fb = b.factions.find((x) => x.id === f.id);
      if (fm) f.grants = mergeList('factions.*.grants', ['id'], fb?.grants, fm.grants, f.grants, false) as CampaignFaction['grants'];
    }
  } else {
    const newer = m.updatedAt > t.updatedAt;
    out = mergeObj('', b as unknown as Obj, m as unknown as Obj, t as unknown as Obj, newer) as unknown as Campaign;
    out = structuredClone(out);
    if (newer) out.updatedAt = m.updatedAt;
    else out.updatedAt = t.updatedAt;
    mergeRunBanks(b, m, t, out);
  }
  mergeBanks(b, m, t, out, notes);
  return { json: same(out, t) ? theirs : JSON.stringify(out), notes };
}

// ---- What only the GM may change ----

const GM_FIELDS = ['name', 'difficulty', 'autoRounds', 'fieldCap', 'map'] as const;
const GM_FACTION_FIELDS = ['name', 'player', 'color', 'notoriety'] as const;

/** The GM's part of a campaign: its settings and who the factions are. Stored in a field of its own, which the rules guard. */
export function gmPart(json: string): string {
  const c = JSON.parse(json) as Campaign;
  const pick = (o: object, keys: readonly string[]) => Object.fromEntries(keys.filter((k) => (o as Obj)[k] !== undefined).map((k) => [k, (o as Obj)[k]]));
  return JSON.stringify({ ...pick(c, GM_FIELDS), factions: c.factions.map((f) => ({ id: f.id, ...pick(f, GM_FACTION_FIELDS) })) });
}

/**
 * Put the GM's part over a campaign, so nothing a player's device wrote there counts. A faction missing from the campaign
 * comes back as it was in `before` (the server's copy), one the GM doesn't list goes.
 */
export function overlayGm(json: string, gm: string | undefined, before?: string): string {
  if (!gm) return json;
  let part: Obj & { factions?: Obj[] };
  let c: Obj;
  try {
    part = JSON.parse(gm) as typeof part;
    c = JSON.parse(json) as Obj;
  } catch {
    return json;
  }
  const factions = part.factions;
  if (!Array.isArray(factions) || !Array.isArray(c.factions)) return json;
  const put = (o: Obj, from: Obj, keys: readonly string[]) => {
    for (const k of keys) {
      if (has(from, k)) o[k] = from[k];
      else delete o[k];
    }
  };
  const out = structuredClone(c) as Obj & { factions: Obj[] };
  put(out, part, GM_FIELDS);
  const listed = new Map(factions.map((f) => [f.id, f]));
  out.factions = out.factions.filter((f) => listed.has(f.id));
  const old = before ? ((JSON.parse(before) as { factions?: Obj[] }).factions ?? []) : [];
  for (const g of factions) {
    let f = out.factions.find((x) => x.id === g.id);
    if (!f) out.factions.push((f = { ...(old.find((x) => x.id === g.id) ?? { id: g.id }) }));
    put(f, g, GM_FACTION_FIELDS);
  }
  return same(out, c) ? json : JSON.stringify(out);
}

// ---- One write ----

/** The campaign document as stored. */
export interface CampaignDoc {
  data: string;
  updatedAt: string;
  id: string;
  /** Goes up by one with every write; the rules refuse a write that skipped reading the last one. */
  rev?: number;
  /** The GM's part (gmPart). */
  gm?: string;
  /** Fingerprints of the last changes written, so one whose answer got lost isn't made twice. */
  seen?: string[];
}

export interface Merged {
  /** What the server holds now. */
  json: string;
  rev?: number;
  /** What it held before (null: nothing). */
  replaced: string | null;
  notes: string[];
}

/** The campaign was deleted on the server since this device last saw it. */
export class CampaignGone extends Error {
  code = 'not-found';
  constructor() {
    super('The campaign was deleted.');
  }
}

/** A change this device tried to write, and the copy it was made on. */
export interface Sent {
  json: string;
  base: string | null;
}

const SEEN_KEPT = 20;

/** A short fingerprint of a change (cyrb53). `updatedAt` is in the JSON, so two different changes never look alike. */
export function fingerprint(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36);
}

/**
 * What to write, given the document as it is now. `base`: the copy my changes were made on (null: I'm creating it).
 * `sent`: changes this device tried to write before, by fingerprint, whose answers may have got lost. Only those made on
 * this same `base` count: once the base has moved on, it holds them already, and other people's changes with them.
 */
export function planCampaignWrite(
  server: CampaignDoc | undefined, d: LocalDoc, base: string | null, isGm: boolean, now: number, sent: Map<string, Sent> = new Map(),
): { write?: CampaignDoc; result: Merged } {
  const id = (JSON.parse(d.json) as { id: string }).id;
  const print = fingerprint(d.json);
  if (!server) {
    if (base !== null) throw new CampaignGone();
    const write: CampaignDoc = { data: d.json, updatedAt: d.updatedAt, id, rev: now, seen: [print], gm: gmPart(d.json) };
    return { write, result: { json: d.json, rev: now, replaced: null, notes: [] } };
  }
  const theirs = overlayGm(server.data, server.gm);
  const stands = (notes: string[] = []): { result: Merged } => ({ result: { json: theirs, rev: server.rev, replaced: theirs, notes } });
  const seen = server.seen ?? [];
  if (seen.includes(print)) return stands();
  // An earlier try did land: only what changed since then is new.
  const landed = [...seen].reverse().find((h) => sent.has(h) && sent.get(h)!.base === base);
  const m = mergeCampaignJson(landed ? sent.get(landed)!.json : base, d.json, theirs, isGm);
  const json = isGm ? m.json : overlayGm(m.json, server.gm, theirs);
  if (json !== m.json) m.notes.push("Only the GM can change the campaign's settings and factions, so that change was undone.");
  if (json === theirs) return stands(m.notes);
  const out = JSON.parse(json) as Campaign;
  const gm = isGm ? gmPart(json) : server.gm;
  // Numbered from the clock at first, so a deleted and remade campaign never counts below the old one.
  const rev = server.rev !== undefined ? server.rev + 1 : now;
  const write: CampaignDoc = { data: json, updatedAt: out.updatedAt, id: out.id, rev, seen: [...seen, print].slice(-SEEN_KEPT), ...(gm !== undefined ? { gm } : {}) };
  return { write, result: { json, rev, replaced: theirs, notes: m.notes } };
}
