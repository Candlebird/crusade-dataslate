import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { WORDS } from '../rules/words';

describe('war words', () => {
  it('every word tapped in the war screens is in the word list', () => {
    const dir = new URL('.', import.meta.url);
    const used = readdirSync(dir)
      .filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx'))
      .flatMap((f) => [...readFileSync(new URL(f, dir), 'utf8').matchAll(/<WarWord say="([^"]+)"/g)].map((m) => m[1]));
    expect(used.length).toBeGreaterThan(0);
    for (const say of used) expect(WORDS.map((w) => w.say)).toContain(say);
  });
});
