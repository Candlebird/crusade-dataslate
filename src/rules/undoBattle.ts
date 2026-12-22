/**
 * "Undo this" on a battle report. The report remembers what it changed, and can be taken back only while the force
 * and the campaign still stand as it left them: nothing later may depend on it.
 */
import type { Campaign, Force, Settings } from '../model/types';
import type { FinishedBattle, TrackedBattle } from './tracker';
import { same } from '../cloud/mergeCampaign';
import { forceTotals } from './engine';
import { recordBankMove } from './fieldCap';
import { assetsOf } from './rounds';

type Obj = Record<string, unknown>;
interface Change { b: unknown; a: unknown }

/** What the report did to the campaign. */
export interface CampaignUndo {
  round?: number;
  /** Materials it banked. */
  bank?: { sectorId: string; n: number }[];
  /** The skirmish win it logged. */
  skirmishId?: string;
  /** A sector's one-off reward it took, and whether it was already marked taken. */
  oneOff?: { sectorId: string; had: boolean };
  /** The tracked battle side it marked as recorded. */
  side?: { battleId: string; sideId: string };
}

export interface BattleUndo extends CampaignUndo {
  /** Per unit, the fields that matter (`k`), before and after. */
  units: { id: string; k: string[]; b: Obj; a: Obj }[];
  counters: { umbraShards: number; battles: number; wins: number };
  nexus: (Change & { key: string })[];
  /** Units the report marked as used this round. */
  used: string[];
  relicVault?: Change;
  /** The veterancy noted on the force, raised by the report's XP. */
  finale?: Change;
  ledger: string[];
  /** Supply over the field cap that went to the faction bank because of this report. */
  swept: { id: string; n: number }[];
}

const COUNTERS = ['umbraShards', 'battles', 'wins'] as const;
/** Always compared on a changed unit: anything spent from the report's XP shows up in one of these. */
const WATCHED = ['xp', 'upgrades', 'scars', 'status'];

const copy = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)) as T);
const pick = (o: Obj, keys: string[]) => Object.fromEntries(keys.map((k) => [k, copy(o[k])]));
const changed = (a: Obj, b: Obj) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !same(a[k], b[k]));

/** What applying a report changed, from the force as it was before and as it is now. */
export function makeUndo(before: Force, after: Force, campaign: CampaignUndo = {}): BattleUndo {
  const units = after.units.flatMap((u) => {
    const was = before.units.find((x) => x.id === u.id) as unknown as Obj | undefined;
    if (!was) return [];
    const keys = changed(was, u as unknown as Obj).filter((k) => k !== 'image');
    if (!keys.length) return [];
    const k = [...new Set([...keys, ...WATCHED])];
    return [{ id: u.id, k, b: pick(was, k), a: pick(u as unknown as Obj, k) }];
  });
  const nb = (before.nexus ?? {}) as unknown as Obj;
  const na = (after.nexus ?? {}) as unknown as Obj;
  const ids = new Set(before.ledger.map((l) => l.id));
  const usedBefore = new Set(before.nexus?.usedUnits?.ids ?? []);
  return {
    ...campaign,
    units,
    counters: Object.fromEntries(COUNTERS.map((k) => [k, (after[k] ?? 0) - (before[k] ?? 0)])) as BattleUndo['counters'],
    nexus: changed(nb, na).filter((k) => k !== 'usedUnits').map((key) => ({ key, b: copy(nb[key]), a: copy(na[key]) })),
    used: (after.nexus?.usedUnits?.ids ?? []).filter((id) => !usedBefore.has(id)),
    ...(same(before.relicVault, after.relicVault) ? {} : { relicVault: { b: copy(before.relicVault), a: copy(after.relicVault) } }),
    ...(same(before.finale, after.finale) ? {} : { finale: { b: copy(before.finale), a: copy(after.finale) } }),
    // Supply handed out from the bank that happened to arrive at the same moment isn't the report's to take back.
    ledger: after.ledger.filter((l) => !ids.has(l.id) && !l.id.startsWith('grant-')).map((l) => l.id),
    swept: after.ledger.filter((l) => !ids.has(l.id) && l.label.endsWith('to the faction bank')).map((l) => ({ id: l.id, n: -l.supply })),
  };
}

/** Keep the undo on this report only: an earlier one can no longer be taken back. */
export function keepUndo(f: Force, recordId: string, undo: BattleUndo) {
  for (const r of f.battleLog ?? []) delete r.undo;
  const r = f.battleLog?.find((x) => x.id === recordId);
  if (r) r.undo = undo;
}

/** Why the report can't be taken back, or '' when it can. */
export function undoBlocked(f: Force, c: Campaign | undefined, s: Settings, recordId: string): string {
  const log = f.battleLog ?? [];
  const u = log[log.length - 1]?.id === recordId ? log[log.length - 1].undo : undefined;
  if (!u) return 'Only the latest battle report can be undone.';
  if (u.round !== undefined && (!c || (c.round ?? 1) !== u.round)) return 'The campaign has moved on to another round since.';
  for (const x of u.units) {
    const now = f.units.find((y) => y.id === x.id) as unknown as Obj | undefined;
    if (!now) return 'A unit that fought has since been removed.';
    if (x.k.some((k) => !same(now[k], x.a[k]))) return `${(now.name || now.unitType || 'A unit') as string} has changed since (XP, upgrades or scars).`;
  }
  const nx = (f.nexus ?? {}) as unknown as Obj;
  if (u.nexus.some((x) => !same(nx[x.key], x.a))) return 'The campaign rewards from this battle have been used or changed since.';
  if (u.relicVault && !same(f.relicVault, u.relicVault.a)) return 'The relics have been moved since.';
  if (u.ledger.some((id) => !f.ledger.some((l) => l.id === id))) return 'Its ledger entries have since been removed.';
  if ((f.umbraShards ?? 0) < u.counters.umbraShards) return 'The Umbra Shards from this battle have been spent.';
  const ids = new Set(u.ledger);
  const without = { ...f, ledger: f.ledger.filter((l) => !ids.has(l.id)) };
  const now = forceTotals(f, s);
  const then = forceTotals(without, s);
  if (then.rp < 0 && then.rp < now.rp) return 'The Requisition (RP) from this battle has been spent.';
  if (then.pointsUsed > then.supplyLimit && now.pointsUsed <= now.supplyLimit) return 'The army now needs the Supply this battle gave.';
  if (u.bank?.some((x) => (c?.sectors.find((y) => y.id === x.sectorId)?.bank ?? 0) < x.n)) return 'The Materials from this battle have been spent from the bank.';
  const swept = u.swept.reduce((n, x) => n + x.n, 0);
  if (swept && (c?.factions.find((x) => x.id === f.nexus?.factionId)?.bank ?? 0) < swept)
    return 'The Supply this battle sent to the faction bank has been spent.';
  // A skirmish win also earned a Strategic Asset: it can't go back once the faction has spent more than it would keep.
  const win = c && u.skirmishId ? c.log.find((e) => e.id === u.skirmishId) : undefined;
  if (win?.winner) {
    const after = assetsOf({ ...c!, log: c!.log.filter((e) => e !== win) }, win.winner);
    // Past the round's cap another win still counts, so nothing is lost by taking this one back.
    if (after.spent.length > after.earned && after.earned < assetsOf(c!, win.winner).earned) return 'The Strategic Asset this win earned has been spent.';
  }
  return '';
}

/** Take the report back off the force. Call undoBlocked first. */
export function undoForce(f: Force, recordId: string) {
  const u = f.battleLog?.find((x) => x.id === recordId)?.undo;
  if (!u) return;
  for (const x of u.units) {
    const unit = f.units.find((y) => y.id === x.id) as unknown as Obj | undefined;
    if (!unit) continue;
    for (const k of x.k) {
      if (x.b[k] === undefined) delete unit[k];
      else unit[k] = copy(x.b[k]);
    }
  }
  for (const k of COUNTERS) if (u.counters[k]) f[k] = (f[k] ?? 0) - u.counters[k];
  const nx = f.nexus as unknown as Obj | undefined;
  if (nx) {
    for (const x of u.nexus) {
      if (x.b === undefined) delete nx[x.key];
      else nx[x.key] = copy(x.b);
    }
    if (f.nexus!.usedUnits) f.nexus!.usedUnits.ids = f.nexus!.usedUnits.ids.filter((id) => !u.used.includes(id));
  }
  if (u.relicVault) f.relicVault = copy(u.relicVault.b) as Force['relicVault'];
  if (u.finale) f.finale = copy(u.finale.b) as Force['finale'];
  const ids = new Set(u.ledger);
  f.ledger = f.ledger.filter((l) => !ids.has(l.id));
  f.battleLog = f.battleLog!.filter((x) => x.id !== recordId);
}

/** A side whose report was taken back can be claimed again: on a battle still running, and on its copy in the history. */
export function unrecordSide(d: { battle?: TrackedBattle; battleHistory?: FinishedBattle[] }, side: NonNullable<CampaignUndo['side']>) {
  for (const b of [d.battle, ...(d.battleHistory ?? [])])
    if (b?.id === side.battleId) b.recorded = b.recorded.filter((x) => x !== side.sideId);
}

/** Take back what the report did to the campaign. */
export function undoCampaign(c: Campaign, u: CampaignUndo & Partial<Pick<BattleUndo, 'swept'>>, factionId?: string) {
  const faction = c.factions.find((x) => x.id === factionId);
  for (const x of faction ? u.swept ?? [] : []) {
    faction!.bank = (faction!.bank ?? 0) - x.n;
    recordBankMove(faction!, `undo-${x.id}`, -x.n);
  }
  for (const x of u.bank ?? []) {
    const s = c.sectors.find((y) => y.id === x.sectorId);
    if (!s) continue;
    s.bank = Math.max(0, (s.bank ?? 0) - x.n);
    if (!s.bank) delete s.bank;
  }
  if (u.skirmishId) c.log = c.log.filter((e) => e.id !== u.skirmishId);
  if (u.oneOff && !u.oneOff.had) {
    const s = c.sectors.find((y) => y.id === u.oneOff!.sectorId);
    if (s) delete s.rewardClaimed;
    if (u.side) for (const e of c.log) if (e.battleId === u.side.battleId && e.sectorId === u.oneOff.sectorId) delete e.rewardTaken;
  }
}
