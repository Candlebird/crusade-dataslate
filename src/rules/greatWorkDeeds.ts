import type { Campaign, Force, GreatWorkPayment, GreatWorkUse, Sector } from '../model/types';
import { recordBankMove } from './fieldCap';
import { factionIn, hasWork, stagesPaid, usesNow, workById, workSite, worksOf } from './greatWorks';
import { currentRound } from './nexus';
import { GREAT_WORK_SITES, type GreatWork, type GreatWorkId } from './nexusData';
import { positionOf, setPosition } from './movement';
import { buildingById, depositNearest, factionBanked, freeSlots, hasBuilding, isStation, produces } from './production';
import { siegeOf } from './sieges';

// Raising a Great Work, a stage a round, and using the ones that are used by hand (the Muster Field, the Crane Fleet). A stage
// is paid from the faction's Materials banks, its Supply bank and one of the payer's own forces' Umbra Shards. Whatever
// is done here can be taken back in the round it was done. What a Work's state means is in greatWorks.ts.

/** What a stage takes from, for the screens. */
export const workFunds = (c: Campaign, factionId: string) => ({ materials: factionBanked(c, factionId), supply: Math.max(0, factionIn(c, factionId)?.bank ?? 0) });

/** A stage paid for this round already, for any of the faction's Works. */
const paidThisRound = (c: Campaign, factionId: string) =>
  Object.values(factionIn(c, factionId)?.works ?? {}).some((w) => Object.values(w.paid).some((p) => p.round === currentRound(c)));

/** Why the faction can't pay for a stage of this Work now, if it can't. `payer`: whose Umbra Shards. */
function costBlock(c: Campaign, factionId: string, def: GreatWork, payer: Force | undefined): string | undefined {
  if (paidThisRound(c, factionId)) return 'One stage a round, and this round\'s is paid';
  const have = workFunds(c, factionId);
  const { materials, supply, shards } = def.cost;
  if (have.materials < materials) return `Needs ${materials} Materials (${have.materials} banked across your sectors)`;
  if (have.supply < supply) return `Needs ${supply} Supply from the faction bank (${have.supply} there)`;
  if ((payer?.umbraShards ?? 0) < shards) return `Needs ${shards} Umbra Shards${payer ? ` (${payer.name} has ${payer.umbraShards})` : ' from one of your forces'}`;
  return undefined;
}

/** Where the faction could raise a Work: a sector it holds, away from home, without one of its Works on it. */
export function workSites(c: Campaign, factionId: string): Sector[] {
  const taken = new Set(worksOf(c, factionId).filter((w) => w.status !== 'lost').map((w) => w.site?.id));
  return c.sectors.filter((s) => s.owner === factionId && GREAT_WORK_SITES.includes(s.type) && !taken.has(s.id));
}

/** Why the faction can't begin this Work (at this sector), if it can't. One it lost with its sector may be begun again elsewhere. */
export function beginBlock(c: Campaign, factionId: string, id: string, payer?: Force, sectorId?: string): string | undefined {
  const def = workById(id);
  if (!def || !factionIn(c, factionId)) return 'Only a faction raises a Great Work';
  const mine = worksOf(c, factionId);
  if (mine.some((w) => w.def.id === id && w.status !== 'lost')) return 'Already begun';
  const other = mine.find((w) => w.status === 'raising' && !w.ready);
  if (other) return `The ${other.def.name} is still being raised: one at a time`;
  const sites = workSites(c, factionId);
  if (sectorId ? !sites.some((s) => s.id === sectorId) : !sites.length) return 'Needs a planet, research station or space station you hold, without a Great Work';
  return costBlock(c, factionId, def, payer);
}

/** Why the Work's next stage can't be paid now, if it can't. */
export function stageBlock(c: Campaign, factionId: string, id: string, payer?: Force): string | undefined {
  const w = worksOf(c, factionId).find((x) => x.def.id === id);
  if (!w) return 'Not begun';
  if (w.status === 'lost') return 'You don\'t hold its sector';
  if (w.ready) return 'Every stage is paid';
  return costBlock(c, factionId, w.def, payer);
}

function pay(c: Campaign, factionId: string, def: GreatWork, payer: Force, date: string, newId: () => string) {
  const faction = factionIn(c, factionId)!;
  const { materials, supply, shards } = def.cost;
  const payId = newId();
  const p: GreatWorkPayment = { round: currentRound(c), materials: {} };
  // Biggest banks first, noting what each gave, so a payment taken back goes where it came from.
  let left = materials;
  for (const s of c.sectors.filter((x) => x.owner === factionId && x.bank).sort((a, b) => b.bank! - a.bank!)) {
    const k = Math.min(left, s.bank!);
    if (!k) break;
    p.materials[s.id] = k;
    s.bank! -= k;
    if (!s.bank) delete s.bank;
    left -= k;
  }
  if (supply) {
    p.supply = supply;
    faction.bank = (faction.bank ?? 0) - supply;
    recordBankMove(faction, `work-${payId}`, -supply);
  }
  if (shards) {
    p.shards = shards;
    p.forceId = payer.id;
    payer.umbraShards -= shards;
    payer.ledger.push({ id: newId(), date, label: `Nexus — ${def.name}, a stage`, rp: 0, supply: 0, us: -shards });
  }
  faction.works![def.id].paid[payId] = p;
}

/** Begin a Great Work at a sector, paying its first stage. False when it can't. */
export function beginWork(c: Campaign, factionId: string, id: string, sectorId: string, payer: Force, date: string, newId: () => string): boolean {
  if (beginBlock(c, factionId, id, payer, sectorId)) return false;
  const faction = factionIn(c, factionId)!;
  faction.works = { ...faction.works, [id]: { sectorId, paid: {} } };
  pay(c, factionId, workById(id)!, payer, date, newId);
  return true;
}

/** Pay a Work's next stage. False when it can't. */
export function payStage(c: Campaign, factionId: string, id: string, payer: Force, date: string, newId: () => string): boolean {
  if (stageBlock(c, factionId, id, payer)) return false;
  pay(c, factionId, workById(id)!, payer, date, newId);
  return true;
}

/** This round's payment for the Work, while it can be taken back: by whoever's force gave its Umbra Shards (`forces`: the ones the player may change). */
export function paymentBack(c: Campaign, factionId: string, id: string, forces: Force[]) {
  const found = Object.entries(factionIn(c, factionId)?.works?.[id]?.paid ?? {}).find(([, p]) => p.round === currentRound(c));
  if (!found) return undefined;
  const [payId, payment] = found;
  return !payment.forceId || forces.some((f) => f.id === payment.forceId) ? { payId, payment } : undefined;
}

/** Take back this round's payment: Materials to the banks they came from, Supply to the faction bank, shards to the force. A Work with nothing left paid is gone. */
export function takeBackStage(c: Campaign, factionId: string, id: string, forces: Force[], date: string, newId: () => string): boolean {
  const back = paymentBack(c, factionId, id, forces);
  const def = workById(id);
  if (!back || !def) return false;
  const faction = factionIn(c, factionId)!;
  const { payId, payment: p } = back;
  for (const [sectorId, n] of Object.entries(p.materials)) {
    const s = c.sectors.find((x) => x.id === sectorId && x.owner === factionId);
    // Even past the bank's cap, as when a building is cancelled; a sector lost since sends it to the nearest bank.
    if (s) s.bank = (s.bank ?? 0) + n;
    else depositNearest(c, factionId, n);
  }
  if (p.supply) {
    faction.bank = (faction.bank ?? 0) + p.supply;
    recordBankMove(faction, `work-${payId}-back`, p.supply);
  }
  const payer = forces.find((f) => f.id === p.forceId);
  if (payer && p.shards) {
    payer.umbraShards += p.shards;
    payer.ledger.push({ id: newId(), date, label: `Nexus — ${def.name}, a stage taken back`, rp: 0, supply: 0, us: p.shards });
  }
  const w = faction.works![id];
  delete w.paid[payId];
  if (!stagesPaid(def, w)) delete faction.works![id];
  if (!Object.keys(faction.works!).length) delete faction.works;
  return true;
}

// ---- using them ----

/** Put a use on record; last round's are dropped. */
function noteUse(c: Campaign, factionId: string, id: string, use: Omit<GreatWorkUse, 'round'>) {
  const faction = factionIn(c, factionId)!;
  const round = currentRound(c);
  faction.workUses = { ...Object.fromEntries(Object.entries(faction.workUses ?? {}).filter(([, u]) => u.round === round)), [id]: { ...use, round } };
}
const usedNow = (c: Campaign, factionId: string, work: GreatWorkId) => usesNow(c, factionId).some((u) => u.work === work);

/** Why the detachment can't be called to the Muster Field now, if it can't. */
export function musterBlock(c: Campaign, f: Force): string | undefined {
  const fid = f.nexus?.factionId;
  const site = fid && workSite(c, fid, 'musterField');
  if (!fid || !site) return 'No Muster Field stands';
  if (usedNow(c, fid, 'musterField')) return 'Already used this round';
  if (positionOf(c, f)?.id === site.id) return `${f.name} stands there now`;
  if (siegeOf(c, f.id)) return `${f.name} is pinned by its siege`;
  return undefined;
}

/** Call a detachment to the Muster Field at once: it keeps its order for the round. */
export function callToMuster(c: Campaign, f: Force, newId: () => string): boolean {
  if (musterBlock(c, f)) return false;
  const factionId = f.nexus!.factionId;
  noteUse(c, factionId, newId(), { work: 'musterField', forceId: f.id, from: c.positions?.[f.id]?.sectorId ?? '' });
  setPosition(c, f.id, { sectorId: workSite(c, factionId, 'musterField')!.id, factionId });
  return true;
}

/** Why the building can't be shipped from one of the faction's sectors to another, if it can't. */
export function shipBlock(c: Campaign, factionId: string, fromId: string, toId: string, building: string): string | undefined {
  const at = (id: string) => c.sectors.find((s) => s.id === id && s.owner === factionId);
  const [from, to, b] = [at(fromId), at(toId), buildingById(building)];
  if (!hasWork(c, factionId, 'craneFleet')) return 'No Crane Fleet stands';
  if (usedNow(c, factionId, 'craneFleet')) return 'Already used this round';
  if (!from || !to || from === to || !b || !hasBuilding(from, building)) return 'Pick a building in another of your sectors';
  if (b.homeOnly) return `The ${b.name} can only stand at home`;
  if (!produces(to) && !isStation(to)) return 'Nothing can be built here';
  if (b.producing && isStation(to)) return `A space station can't use a ${b.name}`;
  if (hasBuilding(to, building) || to.construction?.id === building) return `There is a ${b.name} here already`;
  if (freeSlots(to, c) <= 0) return 'No free slot here';
  return undefined;
}

/** The buildings the Crane Fleet could bring to a sector, and where from. */
export const shipsTo = (c: Campaign, factionId: string, toId: string) => c.sectors.filter((s) => s.owner === factionId && s.id !== toId)
  .flatMap((from) => (from.buildings ?? []).filter((b) => !shipBlock(c, factionId, from.id, toId, b)).map((id) => ({ from, building: buildingById(id)! })));

function move(from: Sector, to: Sector, building: string) {
  from.buildings = from.buildings!.filter((b) => b !== building);
  if (!from.buildings.length) delete from.buildings;
  to.buildings = [...(to.buildings ?? []), building];
}

/** Ship a finished building to another of the faction's sectors. */
export function shipBuilding(c: Campaign, factionId: string, fromId: string, toId: string, building: string, newId: () => string): boolean {
  if (shipBlock(c, factionId, fromId, toId, building)) return false;
  const at = (id: string) => c.sectors.find((s) => s.id === id)!;
  move(at(fromId), at(toId), building);
  noteUse(c, factionId, newId(), { work: 'craneFleet', from: fromId, to: toId, building });
  return true;
}

/** Why a use can't be taken back any more, if it can't. */
export function useBackBlock(c: Campaign, factionId: string, useId: string, forces: Force[]): string | undefined {
  const u = usesNow(c, factionId).find((x) => x.id === useId);
  if (!u) return 'That was another round';
  if (u.work === 'craneFleet') {
    const [from, to] = [u.from, u.to].map((id) => c.sectors.find((s) => s.id === id && s.owner === factionId));
    return !from || !to || !hasBuilding(to, u.building ?? '') || hasBuilding(from, u.building ?? '') || freeSlots(from, c) <= 0 ? 'The building can\'t go back any more' : undefined;
  }
  const f = forces.find((x) => x.id === u.forceId);
  if (!f) return 'Only its own player can send it back';
  // It must still stand at the field, and its old place must still be the faction's (or open space it stood in).
  const from = c.sectors.find((s) => s.id === u.from);
  const moved = positionOf(c, f)?.id !== workSite(c, factionId, 'musterField')?.id;
  return moved || (u.from && (!from || (from.owner && from.owner !== factionId))) ? 'It can\'t go back any more' : undefined;
}

/** Take back a use made this round, by mistake. */
export function takeBackUse(c: Campaign, factionId: string, useId: string, forces: Force[]): boolean {
  if (useBackBlock(c, factionId, useId, forces)) return false;
  const faction = factionIn(c, factionId)!;
  const u = faction.workUses![useId];
  if (u.work === 'craneFleet') move(c.sectors.find((s) => s.id === u.to)!, c.sectors.find((s) => s.id === u.from)!, u.building!);
  else setPosition(c, u.forceId!, u.from ? { sectorId: u.from, factionId } : null);
  delete faction.workUses![useId];
  if (!Object.keys(faction.workUses!).length) delete faction.workUses;
  return true;
}
