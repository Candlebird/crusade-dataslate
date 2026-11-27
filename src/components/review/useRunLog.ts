import { useCallback } from 'react';
import { useCloud } from '../../cloud/CloudSync';
import { nowIso, uid } from '../../model/factory';
import { useSandbox } from '../../model/store';
import type { RunLog } from '../../rules/runLog';

/** Post a finished game for the GM's review (rules/runLog.ts): `make` builds it from its id, player and time. Nothing
 *  when signed out or in the GM's sandbox; a log that fails to build or send never gets in the way of the game. */
export function useRunLog(): (make: (b: { id: string; owner: string; at: string }) => RunLog | null | undefined) => void {
  const cloud = useCloud();
  const sandbox = useSandbox();
  const { email, postRunLog } = cloud;
  return useCallback((make) => {
    if (sandbox || !email) return;
    try {
      const l = make({ id: uid(), owner: email, at: nowIso() });
      if (l) postRunLog(l);
    } catch (e) {
      console.error('Could not build the run log', e);
    }
  }, [sandbox, email, postRunLog]);
}
