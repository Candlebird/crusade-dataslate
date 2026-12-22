import type { NightTable } from '../rules/gameNight';

// What a player last picked on this device: the game night table on its way to the battle tracker, and the units
// each force brought to its last battle. Conveniences only, so a full or blocked storage is ignored.

const TABLE = 'opr-night-table';
const brought = (forceId: string) => `opr-brought:${forceId}`;

function read<T>(key: string): T | undefined {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? undefined;
  } catch {
    return undefined;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch { /* storage full or blocked */ }
}

/** `round`: the campaign round the table was planned in; `no`: its number on the page. */
export interface PickedTable { table: NightTable; campaignId: string; round: number; no: number }

export const pickTable = (t: PickedTable) => write(TABLE, t);
export const pickedTable = () => read<PickedTable>(TABLE);

export const rememberUnits = (forceId: string, ids: string[]) => write(brought(forceId), ids);
export const lastUnits = (forceId: string) => read<string[]>(brought(forceId));
