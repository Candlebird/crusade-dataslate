import type { Campaign, Force } from '../model/types';
import { aiDefended } from './difficulty';
import type { Attack } from './orders';
import { defenderForce } from './overrun';

// Apart from zone/eligible.ts (the tests for a battle already set up), so the orders don't need the zone battle's code.

/** Why a declared attack is for the table, if it is: the same tests as `tableOnly` (zone/eligible.ts), before the battle is set up. */
export function attackTableOnly(c: Campaign, a: Attack, forces: Force[]): string | undefined {
  const s = c.sectors.find((x) => x.id === a.sectorId);
  if (!s) return 'The sector is gone';
  if (s.type === 'voidspawn') return 'The Voidspawn is fought at the table';
  if (s.type === 'home') return 'Home-sector challenges are fought at the table';
  if (!aiDefended(s) && defenderForce(c, a, forces)) return 'Battles between players are fought at the table';
  return undefined;
}
