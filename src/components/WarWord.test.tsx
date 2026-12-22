import { readFileSync, readdirSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WORDS } from '../rules/words';
import { WarWord } from './WarWord';

describe('war words', () => {
  it('can be reached and pressed by keyboard when it has a rule to link to', () => {
    const html = renderToStaticMarkup(<WarWord say="Siege">siege</WarWord>);
    expect(html).toContain('role="button"');
    expect(html).toContain('tabindex="0"');
  });

  it('every word tapped in the war screens is in the word list', () => {
    const dir = new URL('.', import.meta.url);
    const used = readdirSync(dir)
      .filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx'))
      .flatMap((f) => [...readFileSync(new URL(f, dir), 'utf8').matchAll(/<WarWord say="([^"]+)"/g)].map((m) => m[1]));
    expect(used.length).toBeGreaterThan(0);
    for (const say of used) expect(WORDS.map((w) => w.say)).toContain(say);
  });
});
