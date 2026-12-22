/**
 * The campaign as this device last agreed on it with the server: its changes are measured from here (cloud/sync.ts).
 * Kept out of the app state (nothing draws it) but saved with it, in one write (store.tsx).
 */
export interface SyncBase {
  /** The account it belongs to. */
  email: string;
  json: string;
}

let base: SyncBase | undefined;

export const syncBase = () => base;
export const setSyncBase = (b: SyncBase | undefined) => void (base = b);
