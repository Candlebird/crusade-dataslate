import { describe, expect, it } from 'vitest';
import type { AppState, Campaign } from '../model/types';
import { applyKept, docOf, docTitle, keptWhenRefused, type Clash } from './clashes';
import { CAMPAIGN_PATH, SETTINGS_PATH } from './docs';

const emptyState = () => ({ forces: [], books: [], settings: {} }) as unknown as AppState;
const refused = (c: Partial<Clash>): Clash => ({ id: 'x', path: CAMPAIGN_PATH, at: '2026-01-02', where: [], kept: null, name: '', refused: true, ...c });
const campaign = (over: object = {}) => ({ id: 'c', name: 'Campaign', description: 'Old', factions: [], sectors: [], log: [], updatedAt: '1', ...over }) as unknown as Campaign;

describe('trying a refused change again', () => {
  it('puts only what was changed back into the campaign', () => {
    const d = emptyState();
    d.campaign = campaign({ name: 'Renamed since', updatedAt: '3' });
    const c = refused({ kept: campaign({ description: 'Mine', updatedAt: '2' }), base: JSON.stringify(campaign()) });
    expect(applyKept(d, c, 'me', '4', true)).toBe('done');
    expect(d.campaign).toMatchObject({ name: 'Renamed since', description: 'Mine', updatedAt: '4' });
  });

  it('leaves another campaign alone', () => {
    const d = emptyState();
    d.campaign = campaign({ id: 'other' });
    expect(applyKept(d, refused({ kept: campaign(), base: JSON.stringify(campaign()) }), 'me', '4', true)).toBe('gone');
    expect(d.campaign.id).toBe('other');
  });

  it('puts an army book back as the newest one, deleted or not', () => {
    const d = emptyState();
    d.books = [];
    const c = refused({ path: 'books/b', kept: { uid: 'b', name: 'Book', updatedAt: '1' } });
    expect(applyKept(d, c, 'me', '4')).toBe('done');
    expect(docOf(d, 'books/b')).toMatchObject({ name: 'Book', updatedAt: '4' });
    expect(c.kept).toMatchObject({ updatedAt: '1' });
  });

  it('knows what is worth keeping, and what to call it', () => {
    expect([CAMPAIGN_PATH, SETTINGS_PATH, 'books/b'].every(keptWhenRefused)).toBe(true);
    expect(keptWhenRefused('shared/run-1')).toBe(false);
    expect(docTitle(SETTINGS_PATH, {})).toBe('The house rules');
    expect(docTitle('books/b', { name: 'Book' })).toBe('Book');
  });
});
