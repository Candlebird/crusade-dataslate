// Giving sealed orders on the map: what a tap on a sector means for the detachment you have selected, and what an order says.
import type { Campaign, Force, Sector } from '../model/types';
import { moveTargets, positionOf } from './movement';
import { HOLD, attackPick, isAttackPick, parsePick } from './orders';

/** The orders a sector can take from a detachment: a move, an attack, or (open empty space) either. Each is the pick to save. */
export interface OrderChoice {
  sector: Sector;
  move?: string;
  attack?: string;
}

/** Every sector a detachment can be ordered to this round, by sector id. */
export function orderChoices(c: Campaign, f: Force): Map<string, OrderChoice> {
  const { moves, attacks } = moveTargets(c, f);
  const out = new Map<string, OrderChoice>();
  for (const s of moves) out.set(s.id, { sector: s, move: s.id });
  for (const s of attacks) out.set(s.id, { ...(out.get(s.id) ?? { sector: s }), attack: attackPick(s, f.nexus!.factionId) });
  return out;
}

/** A saved pick, read back: `lost` when its sector is out of reach now. */
export type OrderRead =
  | { kind: 'none' }
  | { kind: 'hold'; target?: Sector }
  | { kind: 'move' | 'attack'; target: Sector }
  | { kind: 'lost' };

export function readOrder(c: Campaign, f: Force, pick: string): OrderRead {
  if (!pick) return { kind: 'none' };
  if (pick === HOLD) return { kind: 'hold', target: positionOf(c, f) };
  const { moves, attacks } = moveTargets(c, f);
  const parsed = parsePick(pick);
  const claim = isAttackPick(parsed);
  // Open empty space is in both lists: a plain pick moves there, a marked one attacks it.
  const move = claim ? undefined : moves.find((s) => s.id === parsed.sectorId);
  if (move) return { kind: 'move', target: move };
  const attack = attacks.find((s) => s.id === parsed.sectorId);
  return attack ? { kind: 'attack', target: attack } : { kind: 'lost' };
}

/** The pick a detachment has for this round (older orders were keyed by its faction). */
export const pickOf = (picks: Record<string, string> | undefined, f: Force) => picks?.[f.id] ?? picks?.[f.nexus!.factionId] ?? '';
