/** A half-filled battle report, kept in this browser so that leaving the page doesn't lose it. */
import type { BattleInput } from './battle';

export interface ReportDraft {
  input: BattleInput;
  step: number;
  /** "Start blank instead" was pressed on a filled-in report. */
  blank?: boolean;
}

export const draftKey = (forceId: string, battleId?: string) => `opr.report.${forceId}.${battleId ?? 'new'}`;

/** A saved draft over a fresh report: units gone since are dropped, new ones join as they would now. */
export function mergeDraft(fresh: BattleInput, saved: BattleInput): BattleInput {
  const units = Object.fromEntries(Object.entries(fresh.units).map(([id, u]) => [id, { ...u, ...saved.units?.[id] }]));
  return { ...fresh, ...saved, units };
}

export function loadDraft(key: string): ReportDraft | undefined {
  try {
    const d = JSON.parse(localStorage.getItem(key) ?? 'null') as ReportDraft | null;
    return d?.input ? d : undefined;
  } catch {
    return undefined;
  }
}

export function saveDraft(key: string, d: ReportDraft) {
  try { localStorage.setItem(key, JSON.stringify(d)); } catch { /* storage full or blocked: the report still works */ }
}

export function clearDraft(key: string) {
  try { localStorage.removeItem(key); } catch { /* nothing to clear */ }
}
