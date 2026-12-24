import type { Campaign, Force, Settings, Unit, Upgrade } from '../model/types';
import { avgAttacks } from './autoBattle';
import { MAX_NORMAL_TRAITS } from './data';
import { forceTotals } from './engine';
import { ruleName } from './lists';
import { currentRound, unitsUsed } from './nexus';
import { REFIT_COST, REFIT_SHARE, REFITS, type Refit } from './nexusData';

// Refits (Nexus Wars): a costly change to one favourite unit, a new way to use it with something given up for it. A refit is
// kept as a normal trait that takes no level, so the unit's battle points rise by one normal upgrade, and it prints on the
// unit's sheet and lists, in older versions of the app too. One to a unit.

export const refitByName = (name: string): Refit | undefined => REFITS.find((r) => r.name === name);
export const refitOf = (u: Unit): Upgrade | undefined => u.upgrades.find((x) => refitByName(x.name));

const hasGuns = (u: Unit) => u.weapons.some((w) => w.range > 0);

/** Its attacks at range, and in melee (bare hands when it lists none, as the battles read it). */
function attacksOf(u: Unit) {
  const sum = (ranged: boolean) => u.weapons.filter((w) => w.range > 0 === ranged).reduce((n, w) => n + w.count * avgAttacks(w.attacks), 0);
  return { ranged: sum(true), melee: sum(false) || Math.max(1, u.size || 1) };
}

/** Why the unit wouldn't miss what the refit gives up, if it wouldn't: then it would be plain better, which a refit never is. */
function noLoss(u: Unit, refit: Refit, named: string[]): string | undefined {
  const { ranged, melee } = attacksOf(u);
  const still = ['immobile', 'artillery'].some((r) => named.includes(r));
  switch (refit.gives) {
    case 'moves': return still ? 'It hardly moves as it is' : named.includes('slow') ? 'It is Slow already' : undefined;
    case 'armour': return still ? 'It hardly moves as it is' : (u.defense ?? 4) >= 6 ? 'It has no armour to strip' : undefined;
    case 'shoots': return ranged < melee * REFIT_SHARE ? 'It does its work in melee, so shooting worse costs it nothing' : undefined;
    case 'fights': return still || melee < ranged * REFIT_SHARE ? 'It hardly ever charges, so charging worse costs it nothing' : undefined;
    default: return undefined;
  }
}

/** The refits a unit's category can take. */
export const refitsFor = (u: Unit): Refit[] => REFITS.filter((r) => r.for.includes(u.category));

/** Why this unit can't take the refit (any refit, when none is given), if it can't. */
export function refitBlock(u: Unit, refit?: Refit): string | undefined {
  if (u.status === 'removed') return 'It has fallen';
  if (refitOf(u)) return `It has a refit already: ${refitOf(u)!.name}`;
  if (u.upgrades.filter((x) => !x.unique).length >= MAX_NORMAL_TRAITS) return `It has ${MAX_NORMAL_TRAITS} normal traits, the most a unit can have`;
  if (!refit) return refitsFor(u).length ? undefined : `No refit for ${u.category} units`;
  if (!refit.for.includes(u.category)) return `Not for ${u.category} units`;
  if (refit.guns && !hasGuns(u)) return 'It has no ranged weapons';
  const named = [...u.rules, ...u.upgrades.map((x) => x.name)].map((n) => ruleName(n).toLowerCase());
  if (refit.rule && named.includes(refit.rule.toLowerCase())) return `It has ${refit.rule} already`;
  return noLoss(u, refit, named);
}

/** Why the force can't pay for a refit, if it can't. */
export function refitCostBlock(f: Force, s: Settings): string | undefined {
  const rp = forceTotals(f, s).rp;
  if (rp < REFIT_COST.rp) return `Needs ${REFIT_COST.rp} RP (you have ${rp})`;
  if (f.umbraShards < REFIT_COST.us) return `Needs ${REFIT_COST.us} Umbra Shards (you have ${f.umbraShards})`;
  return undefined;
}

/** Refit a unit and pay for it. False when it can't. */
export function buyRefit(f: Force, c: Campaign, unitId: string, name: string, s: Settings, date: string, label: string, newId: () => string): boolean {
  const u = f.units.find((x) => x.id === unitId);
  const refit = refitByName(name);
  if (!u || !refit || refitBlock(u, refit) || refitCostBlock(f, s)) return false;
  f.umbraShards -= REFIT_COST.us;
  f.ledger.push({ id: newId(), date, label: `Refit: ${label}, ${refit.name}`, rp: -REFIT_COST.rp, supply: 0, us: -REFIT_COST.us });
  u.upgrades.push({ id: newId(), name: refit.name, unique: false, nexus: true, free: true, refit: { round: currentRound(c), battles: u.battles } });
  return true;
}

/** Why a unit's refit can't be taken back for what it cost, if it can't. */
export function refitBackBlock(f: Force, c: Campaign | undefined, u: Unit): string | undefined {
  const at = refitOf(u)?.refit;
  if (!at || !c || at.round !== currentRound(c)) return 'Only in the round it was bought';
  // Out this round before or after: the app can't tell which, so it stays.
  return at.battles !== u.battles || unitsUsed(f, c).includes(u.id) ? 'It has been out with it' : undefined;
}

/** Take this round's refit back off, for what it cost. */
export function takeBackRefit(f: Force, c: Campaign, unitId: string, date: string, label: string, newId: () => string): boolean {
  const u = f.units.find((x) => x.id === unitId);
  if (!u || refitBackBlock(f, c, u)) return false;
  const up = refitOf(u)!;
  u.upgrades = u.upgrades.filter((x) => x.id !== up.id);
  // On the list the sync checks, so taking it back on two devices at once gives the price back once (cloud/mergeForce.ts).
  if (f.nexus) (f.nexus.duelsPaid ??= []).push(`refit-${up.id}`);
  f.umbraShards += REFIT_COST.us;
  f.ledger.push({ id: newId(), date, label: `Refit taken back: ${label}, ${up.name}`, rp: REFIT_COST.rp, supply: 0, us: REFIT_COST.us });
  return true;
}
