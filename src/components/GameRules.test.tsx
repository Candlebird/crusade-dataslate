import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { GameRules } from './GameRules';
import { NEXUS_TEXT } from '../rules/rulesText';

describe('GameRules', () => {
  it('shows only a button until it is opened', () => {
    const html = renderToStaticMarkup(<GameRules game="sortie" />);
    expect(html).toContain('>Rules</button>');
    expect(html).not.toContain('party of three');
  });

  it('has rules for every game', () => {
    for (const k of ['expedition', 'patrol', 'training', 'siege', 'feats', 'warpath', 'sortie', 'duels'] as const) {
      expect(NEXUS_TEXT[k].length).toBeGreaterThan(0);
    }
  });
});
