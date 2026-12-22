import { expect, it } from 'vitest';
import type { Campaign, SiegeWin } from '../model/types';
import { siegeAssets } from './siegeAssets';
import { siegeAssets as boardAssets } from './training/siegeBoard';

it('counts siege assets as the siege board does', () => {
  const win = (w: Partial<SiegeWin>) => w as SiegeWin;
  const siegeWins = [
    win({ factionId: 'a', round: 1 }), win({ factionId: 'a', round: 2, assets: 3 }), win({ factionId: 'a', round: 2 }),
    win({ factionId: 'a', round: 2, assets: 0 }), win({ factionId: 'b', round: 2 }), win({ round: 2 }),
  ];
  const at = (round?: number) => ({ round, siegeWins }) as Pick<Campaign, 'siegeWins' | 'round'>;
  expect(siegeAssets(at(2), 'a')).toBe(4);
  for (const c of [at(1), at(2), at(), {} as Pick<Campaign, 'siegeWins' | 'round'>])
    for (const f of ['a', 'b', 'none']) expect(siegeAssets(c, f)).toBe(boardAssets(c, f));
});
