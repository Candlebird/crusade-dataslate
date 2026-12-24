import { nowIso } from '../model/factory';
import { localDate } from '../model/date';
import { useStore } from '../model/store';
import type { Campaign, Force } from '../model/types';
import { toast } from './ui';

/** Sets a unit to a task (rules/tasks.ts) and saves it: returns the line for the log, or undefined (with a toast) when it can't. */
export function useSetTask() {
  const { update } = useStore();
  return (forceId: string, task: (f: Force, c: Campaign, date: string) => string): string | undefined => {
    let summary = '';
    try {
      update((s) => {
        const f = s.forces.find((x) => x.id === forceId);
        const c = s.campaign;
        if (!f || !c) throw new Error('The campaign is not loaded.');
        summary = task(f, c, localDate());
        f.updatedAt = nowIso();
        c.updatedAt = nowIso();
      });
    } catch (e) {
      toast((e as Error).message, 'error');
      return undefined;
    }
    return summary;
  };
}
