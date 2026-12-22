import type { SavedRun, TrainingRun } from './types';

// Two saved runs per force in localStorage, one for your own run and one for the Weekly Siege, as JSON (the dice state
// with it, so it plays on as it would have).

export type SaveSlot = 'own' | 'siege';

export const slotOf = (run: Pick<TrainingRun, 'siege'>): SaveSlot => (run.siege ? 'siege' : 'own');

export const saveKey = (forceId: string, slot: SaveSlot = 'own') => `trainingRun:${forceId}${slot === 'siege' ? ':siege' : ''}`;

/** The save format this version reads (10: the boss card rebuild, no trinkets, dangerous terrain; 9: the Final wave, its Victory and Endless, the run's finale; 8: towers fire 4× as fast at waves 4× as thick, the base 4× the HP; 7: the playtest pass, default towers and one-kind waves); older saves are dropped (staleSave). */
export const SAVE_VERSION = 10;

/** The run as JSON; shots and blows on screen are left behind. */
export function serialize(run: TrainingRun): string {
  return JSON.stringify({ ...run, fx: [] });
}

/** Is it shaped like a run this version reads (the fields everything else leans on)? */
function isRun(x: unknown): x is TrainingRun {
  const r = x as Partial<TrainingRun> | null;
  return !!r && typeof r === 'object' && r.v === SAVE_VERSION && typeof r.forceId === 'string' && typeof r.rng === 'number'
    && typeof r.wave === 'number' && Array.isArray(r.pieces) && Array.isArray(r.enemies) && Array.isArray(r.queue)
    && !!r.draft && !!r.mods;
}

/** A run back from JSON, or null if it isn't one this version reads. */
export function deserialize(s: string): TrainingRun | null {
  try {
    const x = JSON.parse(s);
    if (!isRun(x)) return null;
    return { ...x, fx: [], cover: x.cover ?? [], cards: x.cards ?? [], banked: x.banked ?? {}, log: x.log ?? [] };
  } catch {
    return null;
  }
}

/** localStorage, or undefined where it is missing or locked away. */
function store(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** There was once a single save per force: a siege run still under that key moves to the siege's own. */
function splitOldSave(forceId: string): void {
  try {
    const raw = store()?.getItem(saveKey(forceId));
    if (!raw) return;
    const x = JSON.parse(raw) as Partial<SavedRun> | null;
    if (x?.v !== SAVE_VERSION || !x.run?.siege) return;
    const there = store()?.getItem(saveKey(forceId, 'siege'));
    let newer = '';
    try { newer = there ? (JSON.parse(there) as Partial<SavedRun>).savedAt ?? '' : ''; } catch { /* unreadable: replace it */ }
    if (!there || newer < (x.savedAt ?? '')) store()?.setItem(saveKey(forceId, 'siege'), raw);
    store()?.removeItem(saveKey(forceId));
  } catch {
    // Unreadable or blocked: left as it is.
  }
}

/** Save it under its force and kind (localStorage may throw or be missing: then it quietly doesn't). */
export function saveRun(run: TrainingRun): void {
  splitOldSave(run.forceId);
  try {
    const saved = { v: SAVE_VERSION, savedAt: new Date().toISOString(), run: JSON.parse(serialize(run)) };
    store()?.setItem(saveKey(run.forceId, slotOf(run)), JSON.stringify(saved));
  } catch {
    // Full or blocked: the run just isn't saved.
  }
}

function read(forceId: string, slot: SaveSlot): SavedRun | null {
  try {
    const raw = store()?.getItem(saveKey(forceId, slot));
    if (!raw) return null;
    const x = JSON.parse(raw) as Partial<SavedRun>;
    if (x?.v !== SAVE_VERSION) return null;
    const run = deserialize(JSON.stringify(x.run));
    if (!run || run.phase === 'over' || run.forceId !== forceId || slotOf(run) !== slot) return null;
    return { v: SAVE_VERSION, savedAt: typeof x.savedAt === 'string' ? x.savedAt : '', run };
  } catch {
    return null;
  }
}

/** The force's saved run of one kind, or null (none, unreadable, or already over). No kind: the newer of the two. */
export function loadRun(forceId: string, slot?: SaveSlot): SavedRun | null {
  splitOldSave(forceId);
  if (slot) return read(forceId, slot);
  const own = read(forceId, 'own');
  const siege = read(forceId, 'siege');
  if (!own || !siege) return own ?? siege;
  return siege.savedAt > own.savedAt ? siege : own;
}

/** Forces whose older save was dropped, until the note has been shown (ackStale). A render may run twice. */
const dropped = new Set<string>();

/** Was there a save from an older version? If so it is dropped, and this stays true until ackStale (the start
 *  screen's one-time note). */
export function staleSave(forceId: string): boolean {
  try {
    let current = false;
    let stale = false;
    for (const key of [saveKey(forceId), saveKey(forceId, 'siege')]) {
      const raw = store()?.getItem(key);
      if (!raw) continue;
      let v: unknown;
      try { v = (JSON.parse(raw) as Partial<SavedRun> | null)?.v; } catch { v = undefined; }
      if (v === SAVE_VERSION) { current = true; continue; }
      store()?.removeItem(key);
      stale = true;
    }
    if (stale) dropped.add(forceId);
    else if (current) dropped.delete(forceId);
    return dropped.has(forceId);
  } catch {
    return false;
  }
}

/** The note about a dropped save has been shown: staleSave says false from now on. */
export const ackStale = (forceId: string) => { dropped.delete(forceId); };

/** Drop the saved run of one kind (no kind: both). */
export function clearSave(forceId: string, slot?: SaveSlot): void {
  splitOldSave(forceId);
  try {
    for (const s of slot ? [slot] : ['own', 'siege'] as const) store()?.removeItem(saveKey(forceId, s));
  } catch {
    // Nothing to do.
  }
}
