/** A half-filled battle report, kept in this browser so that leaving the page doesn't lose it. */
import type { BattleInput, UnitBattle } from './battle';

export interface ReportDraft {
  input: BattleInput;
  step: number;
  /** "Start blank instead" was pressed on a filled-in report. */
  blank?: boolean;
  /** The report as the battle tracker filled it in: what a resumed draft compares the tracker's values now against. */
  prefill?: BattleInput;
}

export const draftKey = (forceId: string, battleId?: string) => `opr.report.${forceId}.${battleId ?? 'new'}`;

/** What the battle tracker fills in (rules/tracker.ts wizardPrefill). Notes and agendas are handled on their own. */
const TRACKED = ['opponent', 'result', 'vsAi', 'agendaTally', 'myBp', 'oppBp', 'sectorId', 'sectorName', 'from', 'patrol', 'zone', 'keepManipulations', 'raid', 'raidUs', 'underdog'] as const;
/** Worked out by the tracker alone: there is nothing to type, so a draft from before `prefill` never keeps them. */
const DERIVED = new Set<string>(['agendaTally', 'keepManipulations', 'raid', 'raidUs', 'underdog']);
const UNIT_TRACKED = ['in', 'destroyed', 'killXp', 'kills'] as const;
const differs = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);

/**
 * The tracker's values over a resumed draft: what has moved in the tracker since the draft was filled in wins, and what
 * was changed in the report alone stays. Without `before` (an older draft) every value the tracker has wins.
 */
function followTracker(out: BattleInput, fresh: BattleInput, saved: BattleInput, before?: BattleInput) {
  const o = out as unknown as Record<string, unknown>;
  for (const k of TRACKED) {
    const v = fresh[k];
    if (before ? !differs(before[k], v) : !DERIVED.has(k) && (v === undefined || v === '' || v === 0)) continue;
    if (v === undefined) delete o[k];
    else o[k] = v;
  }
  if (!before || differs(before.agendas, fresh.agendas)) {
    const added = (saved.agendas ?? []).filter((a) => before && !before.agendas.includes(a) && !fresh.agendas.includes(a));
    out.agendas = [...fresh.agendas, ...added];
  }
  // Notes written after the tracker's summary move to the new summary; rewritten ones are left as typed.
  if (before && differs(before.notes, fresh.notes)) {
    if (saved.notes === before.notes) out.notes = fresh.notes;
    else if (before.notes && saved.notes.startsWith(before.notes)) out.notes = fresh.notes + saved.notes.slice(before.notes.length);
  }
  for (const [id, u] of Object.entries(fresh.units)) {
    const was = before?.units[id];
    const moved: Partial<UnitBattle> = {};
    for (const k of UNIT_TRACKED) {
      if (before ? was && differs(was[k], u[k]) : u[k]) Object.assign(moved, { [k]: u[k] });
    }
    out.units[id] = { ...out.units[id], ...moved };
  }
}

/**
 * A saved draft over a fresh report: units gone since are dropped, new ones join as they would now. For a report filled
 * in by the battle tracker, `tracked` brings in what the battle has done since (`before`: the draft's `prefill`).
 */
export function mergeDraft(fresh: BattleInput, saved: BattleInput, tracked?: { before?: BattleInput }): BattleInput {
  const units = Object.fromEntries(Object.entries(fresh.units).map(([id, u]) => [id, { ...u, ...saved.units?.[id] }]));
  const out: BattleInput = { ...fresh, ...saved, units };
  if (tracked) followTracker(out, fresh, saved, tracked.before);
  return out;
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
