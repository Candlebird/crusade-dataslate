// Checks for the Requisition shop: what can be bought, for which unit.
import type { Unit } from '../model/types';
import type { RelicTier, Requisition } from './data';
import { relicTaken, type RelicHolder } from './engine';
import { carryProblem } from './relicVault';

export const RELIC_TIER: Record<string, RelicTier> = { 'Common Relic': 'Common', 'Rare Relic': 'Rare', 'Legendary Relic': 'Legendary' };
/** Requisitions whose effect the shop applies itself; the rest are recorded in the ledger only. */
export const NEEDS_UNIT = new Set(['Remove a Scar', 'Off Duty Training', 'Elite Reinforcements', 'Heroic Rise', ...Object.keys(RELIC_TIER)]);

/** XP a unit starts with after Elite Reinforcements (the number in its description, rules/data.ts). */
export const ELITE_XP = 10;
/** The Tough a Heroic Rise gives. */
export const RISEN_TOUGH = 3;

/** Why this unit can't take this requisition (undefined if it can): never charge for something that would not help. */
export function requisitionReason(name: string, u: Unit): string | undefined {
  if (name === 'Remove a Scar') return u.scars.length ? undefined : 'No scars.';
  if (name === 'Elite Reinforcements') return u.xp < ELITE_XP ? undefined : `Already has ${ELITE_XP}+ XP.`;
  if (name === 'Heroic Rise') {
    if (u.category === 'Hero') return 'Already a Hero.';
    if (u.heroicRise) return 'Has already risen.';
    return u.tough > RISEN_TOUGH ? `Heroic Rise would lower it to Tough(${RISEN_TOUGH}).` : undefined;
  }
  const tier = RELIC_TIER[name];
  return tier ? carryProblem(u, { tier }) : undefined;
}
export const requisitionEligible = (name: string, u: Unit): boolean => !requisitionReason(name, u);

/** Why the purchase can't go ahead, or null. Re-checked after every buy, since the shop keeps its selection. */
export function requisitionProblem(sel: Requisition | null, rp: number, unit: Unit | undefined, choice: string, held: Map<string, RelicHolder[]>): string | null {
  if (!sel) return 'Choose a requisition.';
  if (sel.cost > rp) return `Needs ${sel.cost} RP (you have ${rp}).`;
  if (NEEDS_UNIT.has(sel.name) && !unit) return 'Choose a unit.';
  const reason = unit && requisitionReason(sel.name, unit);
  if (reason) return reason;
  const tier = RELIC_TIER[sel.name];
  if (sel.name === 'Remove a Scar' && !unit!.scars.some((x) => x.id === choice)) return 'Choose a scar.';
  if (tier) {
    if (!choice) return 'Choose a relic.';
    const taken = relicTaken(held, choice);
    if (taken) return `${choice}: ${taken}.`;
  }
  return null;
}
