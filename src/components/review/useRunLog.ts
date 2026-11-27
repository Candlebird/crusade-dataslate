import { useCallback } from 'react';
import { useCloud } from '../../cloud/CloudSync';
import { nowIso, uid } from '../../model/factory';
import { useSandbox } from '../../model/store';
import type { RunLog } from '../../rules/runLog';
import { realForceId, realForceName } from '../../rules/sandbox';

/** Post a finished game for the GM's review (rules/runLog.ts): `make` builds it from its id, player and time. Nothing
 *  when signed out. A sandbox game (Playtest) is logged as a playtest of the real force, by whoever played it; it only
 *  adds a log, which the GM's review keeps apart. A log that fails to build or send never gets in the way of the game. */
export function useRunLog(): (make: (b: { id: string; owner: string; at: string }) => RunLog | null | undefined) => void {
  const cloud = useCloud();
  const sandbox = useSandbox();
  const { email, postRunLog } = cloud;
  return useCallback((make) => {
    if (!email) return;
    try {
      const l = make({ id: uid(), owner: email, at: nowIso() });
      if (l) postRunLog(sandbox ? { ...l, forceId: realForceId(l.forceId), forceName: realForceName(l.forceName), playtest: true } : l);
    } catch (e) {
      console.error('Could not build the run log', e);
    }
  }, [sandbox, email, postRunLog]);
}
