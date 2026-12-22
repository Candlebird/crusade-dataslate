import type { Campaign } from '../model/types';

/** Strategic Assets a faction has won from sieges this round, as training/siegeBoard.ts counts them. Written out here so
 *  the first screen, which only needs this sum, doesn't bring Siege and Sortie with it (siegeAssets.test.ts compares the two). */
export const siegeAssets = (c: Pick<Campaign, 'siegeWins' | 'round'>, factionId: string): number =>
  (c.siegeWins ?? []).filter((w) => w.factionId === factionId && w.round === (c.round ?? 1)).reduce((n, w) => n + (w.assets ?? 1), 0);
