// Starting data: the Spears of Dothea book. Forces are never seeded; players build their own or sync them from the cloud.
// The Void Echoes book ships with the site: the AI side of patrols, sorties, guardians and auto-battles is built from it,
// so every player has it whether or not they're signed in or have imported it.
// Both are big, so they load when first needed, not with the first page: main.tsx fetches them before the first screen
// when this device has no save with them yet, and every page beyond it waits for Void Echoes (components/lazyPage.tsx).
import { normalizeBook } from '../armyforge/book';
import { DEFAULT_SETTINGS, type AppState, type CatalogBook } from './types';

export const ECHOES_UID = 'void-echoes-gf';

let echoes: CatalogBook | undefined;
let dothea: CatalogBook | undefined;
let loadingEchoes: Promise<void> | undefined;
let loadingStarter: Promise<void> | undefined;

/** Loads the Void Echoes book; quick once it is here. A failed load can be tried again. */
export const loadEchoes = (): Promise<void> =>
  (loadingEchoes ??= import('../../armies/void-echoes.gf.json').then(
    (m) => void (echoes = normalizeBook(m.default)),
    (err) => {
      loadingEchoes = undefined;
      throw err;
    },
  ));

/** Loads everything a new player starts with. */
export const loadStarter = (): Promise<void> =>
  (loadingStarter ??= Promise.all([loadEchoes(), import('../data/spears-of-dothea.raw.json').then((m) => void (dothea = normalizeBook(m.default)))]).then(
    () => {},
    (err) => {
      loadingStarter = undefined;
      throw err;
    },
  ));

/** Does this save (as text) already hold the built-in book, so nothing needs loading before the first screen? */
export const hasBuiltins = (raw: string | null): boolean => !!raw && raw.includes(`"uid":"${ECHOES_UID}"`) && raw.endsWith('}');

/** The Void Echoes book as it ships with the site. Loaded before any page that fights with it opens. */
export function builtinEchoes(): CatalogBook {
  if (!echoes) throw new Error('The Void Echoes book has not loaded yet. Reload the page.');
  return echoes;
}

/** The books with the built-in ones added where missing. A player's own (perhaps edited) copy is kept as it is. */
export function withBuiltinBooks(books: CatalogBook[]): CatalogBook[] {
  return !echoes || books.some((b) => b.uid === ECHOES_UID) ? books : [...books, structuredClone(echoes)];
}

export function buildSeedState(): AppState {
  return {
    version: 1,
    forces: [],
    books: withBuiltinBooks(dothea ? [structuredClone(dothea)] : []),
    settings: structuredClone(DEFAULT_SETTINGS),
  };
}
