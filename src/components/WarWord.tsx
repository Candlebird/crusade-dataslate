import type { ReactNode } from 'react';
import { WORDS } from '../rules/words';

/** A war word a new player may not know: hover or tap it to read what the word list says it means. */
export function WarWord({ say, children }: { say: string; children: ReactNode }) {
  return <span className="war-word" tabIndex={0} data-tip={WORDS.find((w) => w.say === say)?.means}>{children}</span>;
}
