/**
 * A run (Training, Warpath) that has been paid out. Its saved copies go only once the pay itself is saved on this device,
 * so a full browser can't lose both. Until then it is remembered here, so it is never offered again and paid twice.
 */
import { onceSaved } from './saveHealth';

const paid = new Set<string>();
const waiting = new Set<string>();

export const runPaid = (key: string): boolean => paid.has(key);
/** Is a paid run whose key starts so still waiting for its pay to be saved? */
export const payWaiting = (prefix: string): boolean => [...waiting].some((k) => k.startsWith(prefix));

/** Mark the run paid and drop its copies: now if the pay saves, else once a save works. True if it was now. */
export function dropOnceSaved(key: string, save: () => boolean, drop: () => void): boolean {
  paid.add(key);
  waiting.add(key);
  const done = () => {
    waiting.delete(key);
    drop();
  };
  const stored = save();
  if (stored) done();
  else onceSaved(done);
  return stored;
}

/** Is this copy another run, saved since `ended`? Then a late drop must leave it alone. */
export const newerRun = (copy: { savedAt: string; run: { seed: number } } | null | undefined, seed: number, ended: string): boolean =>
  !!copy && copy.run.seed !== seed && copy.savedAt > ended;
