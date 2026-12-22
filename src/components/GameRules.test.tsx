import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { GAMES, GameRules } from './GameRules';

describe('GameRules', () => {
  it('shows only a button until it is opened', () => {
    const html = renderToStaticMarkup(<GameRules game="sortie" />);
    expect(html).toContain('>Rules</button>');
    expect(html).not.toContain('party of three');
  });

  it('has rules for every game', () => {
    for (const [, lines] of Object.values(GAMES)) expect(lines.length).toBeGreaterThan(0);
  });
});
