import { useEffect, useState } from 'react';
import { useCloud } from '../../cloud/CloudSync';
import type { SkirmishDoc } from '../../rules/skirmish/cloud';

// This player's duels, live from Firestore: kept out of the synced app state, since only its two players may read one.

type Firebase = typeof import('../../cloud/firebase');
let fbp: Promise<Firebase> | null = null;
export const firebase = () => (fbp ??= import('../../cloud/firebase'));
/** Is a duel from older rules? Its games' code comes with the first list of duels, so the first screen doesn't wait for it. */
let stale: ((d: SkirmishDoc) => boolean) | undefined;
const duelRules = async () => {
  if (stale) return;
  const [{ vStale }, { staleDuel }] = await Promise.all([import('../../rules/versus/cloud'), import('../../rules/skirmish/cloud')]);
  stale = (d) => (d.mode ? vStale(d) : staleDuel(d));
};

export function useSkirmishes(): { games: SkirmishDoc[]; ready: boolean; error: string | null; online: boolean } {
  const cloud = useCloud();
  const online = !!cloud.email && (cloud.status === 'synced' || cloud.status === 'syncing');
  const [games, setGames] = useState<SkirmishDoc[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setGames([]);
    setReady(false);
    if (!online || !cloud.email) return;
    let off: (() => void) | undefined;
    let alive = true;
    Promise.all([firebase(), duelRules()]).then(([fb]) => {
      if (!alive) return;
      off = fb.watchSkirmishes(cloud.email!, (docs) => {
        setGames(docs.sort((x, y) => y.updatedAt.localeCompare(x.updatedAt)));
        setReady(true);
        setError(null);
      }, (err) => {
        console.error(err);
        setError(/permission/i.test(err.message) ? 'The game server turned this account away.' : err.message);
        setReady(true);
      });
    }, (err) => setError(String(err)));
    return () => {
      alive = false;
      off?.();
    };
  }, [online, cloud.email]);
  return { games, ready, error, online };
}

/** How many duels wait on this player (their move, or a challenge to answer). */
export const waitingOn = (games: SkirmishDoc[], email: string | null) => games.filter((g) => g.next === email && (g.status === 'active' || g.status === 'invited') && !stale?.(g)).length;
