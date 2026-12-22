import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ECHOES_BOOK } from '../rules/echoForce';
import type { AppState, CatalogBook } from './types';
import { DEFAULT_SETTINGS } from './types';
import { newForce, newUnit } from './factory';
import { RULES_VERSION } from '../rules/migrate';

/**
 * A tiny stand-in for React's hooks, so StoreProvider can run as a plain function in node: state and refs live in
 * slots that survive "re-renders", callbacks keep their first identity (their deps never change here), and effects
 * run after a render when their deps changed.
 */
const h = vi.hoisted(() => {
  let slots: any[] = [];
  let i = 0;
  let effects: (() => void)[] = [];
  return {
    reset() {
      slots = [];
    },
    begin() {
      i = 0;
      effects = [];
    },
    flush() {
      effects.forEach((f) => f());
    },
    useState(init: unknown) {
      const k = i++;
      if (!(k in slots)) slots[k] = typeof init === 'function' ? (init as () => unknown)() : init;
      return [slots[k], (v: unknown) => void (slots[k] = typeof v === 'function' ? (v as (p: unknown) => unknown)(slots[k]) : v)];
    },
    useRef(init: unknown) {
      const k = i++;
      if (!(k in slots)) slots[k] = { current: init };
      return slots[k];
    },
    useCallback(fn: unknown) {
      const k = i++;
      if (!(k in slots)) slots[k] = fn;
      return slots[k];
    },
    useEffect(fn: () => void, deps: unknown[]) {
      const k = i++;
      const prev = slots[k] as unknown[] | undefined;
      if (!prev || deps.some((d, j) => !Object.is(d, prev[j]))) {
        slots[k] = deps;
        effects.push(fn);
      }
    },
  };
});

vi.mock('react', async (orig) => ({
  ...(await orig<typeof import('react')>()),
  useState: h.useState,
  useRef: h.useRef,
  useCallback: h.useCallback,
  useEffect: h.useEffect,
  useContext: () => null,
}));

const { StoreProvider, useStore } = await import('./store');
const { saveHealth, setSaveHealth, damagedDone } = await import('./saveHealth');

const KEY = 'opr-crusade-tracker:v1';
let storage: Map<string, string>;
let full = false;

beforeEach(() => {
  h.reset();
  setSaveHealth({ saving: 'ok', damaged: null });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  storage = new Map();
  full = false;
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
      storage.set(k, v);
    },
    removeItem: (k: string) => void storage.delete(k),
    key: (i: number) => [...storage.keys()][i] ?? null,
    get length() { return storage.size; },
  });
});

type Store = ReturnType<typeof useStore>;

/** Run the provider once (plus its effects) and hand back what it puts in the context. */
function render(): Store {
  h.begin();
  const el = StoreProvider({ children: null }) as unknown as { props: { value: Store } };
  h.flush();
  return el.props.value;
}

const saved = (): AppState => JSON.parse(storage.get(KEY)!);

function baseState(): AppState {
  return { version: 1, forces: [], books: [], settings: structuredClone(DEFAULT_SETTINGS) };
}

describe('loading saved data', () => {
  it('starts from the seed when nothing is saved, and saves it', () => {
    const { state } = render();
    expect(state.forces).toEqual([]);
    expect(state.books.map((b) => b.name)).toEqual(['The Spears of Dothea', 'Void Echoes']);
    expect(saved().books.map((b) => b.uid)).toEqual(state.books.map((b) => b.uid));
  });

  it('starts from the seed when the saved data is not JSON', () => {
    storage.set(KEY, '{broken');
    expect(render().state.books.length).toBe(2);
  });

  it('keeps a force with a damaged unit, tells the player, and lets the cloud copy go first', () => {
    const f = { ...newForce('Mine'), owner: 'me@x', units: [null] };
    const raw = JSON.stringify({ ...baseState(), forces: [f] });
    storage.set(KEY, raw);
    storage.set('crusade-dataslate:bases:me@x', JSON.stringify({ [`forces/${f.id}`]: { h: 'agreed' }, 'forces/other': { h: 'o' } }));
    const { state } = render();
    expect(state.forces[0]).toMatchObject({ name: 'Mine', units: [] });
    expect(state.forces[0].updatedAt < '1971').toBe(true);
    expect(saveHealth().damaged).toMatchObject({ lost: ['a unit of Mine'], raw, kept: true });
    expect(JSON.parse(storage.get('crusade-dataslate:bases:me@x')!)).toEqual({ [`forces/${f.id}`]: { h: 'damaged' }, 'forces/other': { h: 'o' } });
  });

  it('brings old saved data up to date: forces, the tracked battle and missing settings', () => {
    const f = newForce('Old');
    f.rulesVersion = 1;
    const old = {
      version: 1,
      forces: [f],
      books: [],
      settings: { supplyPerRp: 150, bp: { normal: 3 } },
      campaign: { id: 'c', name: 'Kept', sectors: [] },
      battle: { id: 'b', attacker: 'b', control: [], sides: { a: { name: 'A' }, b: { name: 'B' } } },
    };
    storage.set(KEY, JSON.stringify(old));
    const { state } = render();
    expect(state.forces[0].rulesVersion).toBe(RULES_VERSION);
    expect(state.settings).toEqual({ ...DEFAULT_SETTINGS, supplyPerRp: 150, bp: { ...DEFAULT_SETTINGS.bp, normal: 3 } });
    expect((state.battle as any).sides.map((s: any) => s.team)).toEqual(['A', 'B']);
    expect(state.battle!.attacker).toBe('B');
    expect(state.campaign?.name).toBe('Kept');
    // The built-in Void Echoes book is added to any save that lacks it.
    expect(state.books.map((b) => b.uid)).toEqual([ECHOES_BOOK]);
  });

  it('loads data saved before settings existed', () => {
    storage.set(KEY, JSON.stringify({ version: 1, forces: [], books: [] }));
    expect(render().state.settings).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps a save it cannot read under its own key before the seed replaces it', () => {
    storage.set(KEY, '{broken');
    expect(render().state.books.length).toBe(2);
    expect(storage.get('opr-crusade-tracker:unreadable')).toBe('{broken');
    expect(saveHealth().damaged).toMatchObject({ raw: '{broken', kept: true });
    // The next one is kept beside it, not over it.
    h.reset();
    storage.set(KEY, '{broken too');
    render();
    expect([...storage.entries()].filter(([k]) => k.startsWith('opr-crusade-tracker:unreadable')).map(([, v]) => v)).toEqual(['{broken', '{broken too']);
  });

  it('drops only the damaged part, and keeps the unread save', () => {
    const raw = JSON.stringify({ ...baseState(), forces: [newForce('Sound'), { id: 'x', name: 'Bad' }] });
    storage.set(KEY, raw);
    expect(render().state.forces.map((f) => f.name)).toEqual(['Sound']);
    expect(saveHealth().damaged).toEqual({ lost: ['the force Bad'], raw, kept: true });
  });

  it('does not overwrite an unread save it could not keep a copy of', () => {
    storage.set(KEY, '{broken');
    full = true;
    render();
    full = false;
    const store = render();
    store.update((d) => void (d.settings.supplyPerRp = 5));
    render();
    expect(storage.get(KEY)).toBe('{broken');
    damagedDone();
    expect(store.save()).toBe(true);
    expect(saved().settings.supplyPerRp).toBe(5);
  });
});

describe('two tabs', () => {
  it('goes on from what the other tab saved', () => {
    storage.set(KEY, JSON.stringify(baseState()));
    const store = render();
    render();
    const other = saved();
    other.forces.push(newForce('From the other tab'));
    storage.set(KEY, JSON.stringify(other));
    store.update((d) => void d.forces.push(newForce('From this tab')));
    render();
    expect(saved().forces.map((f) => f.name)).toEqual(['From the other tab', 'From this tab']);
    expect(store.adopted()).toBe(1);
  });

  it('keeps a table battle running in the other tab', () => {
    storage.set(KEY, JSON.stringify(baseState()));
    const store = render();
    render();
    const battle = { id: 'b', round: 3, attacker: 'A', control: [], sides: [{ team: 'A', name: 'A' }, { team: 'B', name: 'B' }] };
    storage.set(KEY, JSON.stringify({ ...saved(), battle }));
    store.update((d) => void (d.settings.supplyPerRp = 7));
    render();
    expect((saved().battle as any).round).toBe(3);
    expect(saved().settings.supplyPerRp).toBe(7);
  });

  it('holds on to what it could not save itself', () => {
    storage.set(KEY, JSON.stringify(baseState()));
    const store = render();
    render();
    full = true;
    store.update((d) => void d.forces.push(newForce('Unsaved')));
    render();
    storage.set(KEY, JSON.stringify(baseState()));
    store.update((d) => void (d.settings.supplyPerRp = 7));
    expect(store.current().forces.map((f) => f.name)).toEqual(['Unsaved']);
  });
});

describe('update', () => {
  it('changes a copy, never the state it started from', () => {
    storage.set(KEY, JSON.stringify(baseState()));
    const store = render();
    const before = store.state;
    store.update((d) => void d.forces.push(newForce('New')));
    expect(before.forces).toEqual([]);
    expect(render().state.forces.map((f) => f.name)).toEqual(['New']);
  });

  it('lets two changes in the same tick both land, each seeing the one before', () => {
    storage.set(KEY, JSON.stringify(baseState()));
    const store = render();
    store.update((d) => void d.forces.push(newForce('First')));
    let seen: string[] = [];
    store.update((d) => {
      seen = d.forces.map((f) => f.name);
      d.forces.push(newForce('Second'));
    });
    expect(seen).toEqual(['First']);
    expect(render().state.forces.map((f) => f.name)).toEqual(['First', 'Second']);
  });

  it('saves every change to browser storage', () => {
    storage.set(KEY, JSON.stringify(baseState()));
    const store = render();
    store.update((d) => void (d.settings.supplyPerRp = 999));
    render();
    expect(saved().settings.supplyPerRp).toBe(999);
  });

  it('warns, without throwing, when browser storage is full', () => {
    storage.set(KEY, JSON.stringify(baseState()));
    const store = render();
    full = true;
    store.update((d) => void (d.settings.supplyPerRp = 1));
    expect(() => render()).not.toThrow();
    expect(saveHealth().saving).toBe('full');
    expect(render().state.settings.supplyPerRp).toBe(1);
    // It says so until a save works again.
    full = false;
    expect(store.save()).toBe(true);
    expect(saveHealth().saving).toBe('ok');
    expect(saved().settings.supplyPerRp).toBe(1);
  });

  it('builds on a replaced state', () => {
    storage.set(KEY, JSON.stringify(baseState()));
    const store = render();
    store.update((d) => void d.forces.push(newForce('Gone')));
    store.replaceState({ ...baseState(), forces: [newForce('Restored')] });
    store.update((d) => void d.forces.push(newForce('After')));
    expect(render().state.forces.map((f) => f.name)).toEqual(['Restored', 'After']);
    expect(saved().forces.map((f) => f.name)).toEqual(['Restored', 'After']);
  });
});

describe('noting veterancy', () => {
  const force = (name: string, owner?: string) => ({ ...newForce(name), owner, units: [newUnit({ name: 'U', xp: 7 })] });

  it('notes it only on forces this device may change: no owner, or owned by the signed-in account', () => {
    const mine = force('Mine', 'me@x.com');
    const theirs = force('Theirs', 'them@x.com');
    const local = force('Local');
    storage.set(KEY, JSON.stringify({ ...baseState(), forces: [mine, theirs, local] }));
    const store = render();
    store.setSignedIn('me@x.com');
    store.update((d) => void (d.settings.supplyPerRp = 1));
    const [a, b, c] = render().state.forces;
    expect(a.finale?.vet).toBe(7);
    expect(c.finale?.vet).toBe(7);
    // Another player's force is left exactly as the cloud sent it, or the sync would undo the change, over and over.
    expect(b.finale).toBeUndefined();
    expect(b).toEqual(theirs);
  });

  it('leaves every owned force alone while signed out', () => {
    const owned = force('Owned', 'me@x.com');
    storage.set(KEY, JSON.stringify({ ...baseState(), forces: [owned, force('Local')] }));
    const store = render();
    store.update((d) => void (d.settings.supplyPerRp = 1));
    const [a, b] = render().state.forces;
    expect(a.finale).toBeUndefined();
    expect(b.finale?.vet).toBe(7);
  });

  it('changes nothing once noted', () => {
    storage.set(KEY, JSON.stringify({ ...baseState(), forces: [force('Local')] }));
    const store = render();
    store.update(() => {});
    const once = JSON.stringify(render().state.forces);
    store.update(() => {});
    expect(JSON.stringify(render().state.forces)).toBe(once);
  });
});

describe('updateForce and updateUnit', () => {
  it('change one force and stamp it as updated', () => {
    const f = { ...newForce('A'), updatedAt: '2000-01-01T00:00:00.000Z', units: [newUnit({ name: 'U' })] };
    const other = { ...newForce('B'), updatedAt: '2000-01-01T00:00:00.000Z' };
    storage.set(KEY, JSON.stringify({ ...baseState(), forces: [f, other] }));
    const store = render();
    store.updateUnit(f.id, f.units[0].id, (u) => void (u.xp = 5));
    store.updateForce(f.id, (x) => void (x.wins = 1));
    const [a, b] = render().state.forces;
    expect(a.units[0].xp).toBe(5);
    expect(a.wins).toBe(1);
    expect(a.updatedAt > '2000').toBe(true);
    expect(a.updatedAt).not.toBe(f.updatedAt);
    expect(b.updatedAt).toBe(other.updatedAt);
  });

  it('do nothing for a force or unit that is not there', () => {
    const f = { ...newForce('A'), updatedAt: '2000-01-01T00:00:00.000Z' };
    storage.set(KEY, JSON.stringify({ ...baseState(), forces: [f] }));
    const store = render();
    const fn = vi.fn();
    store.updateForce('nope', fn);
    store.updateUnit(f.id, 'nope', fn);
    expect(fn).not.toHaveBeenCalled();
    expect(render().state.forces[0].name).toBe('A');
  });
});

describe('addBook', () => {
  const book = (over: Partial<CatalogBook> = {}) => ({ uid: 'bk', name: 'Book', units: [], ...over }) as unknown as CatalogBook;

  it('replaces a book with the same uid, keeping the unit tags given in the app', () => {
    storage.set(KEY, JSON.stringify({ ...baseState(), books: [book({ name: 'Old', unitTags: { u1: ['Elite'] } })] }));
    const store = render();
    store.addBook(book({ name: 'Fresh' }));
    const books = render().state.books.filter((b) => b.uid !== ECHOES_BOOK);
    expect(books.length).toBe(1);
    expect(books[0].name).toBe('Fresh');
    expect(books[0].unitTags).toEqual({ u1: ['Elite'] });
    expect(books[0].updatedAt).toBeTruthy();
  });

  it("uses the new book's own tags when it has some", () => {
    storage.set(KEY, JSON.stringify({ ...baseState(), books: [book({ unitTags: { u1: ['Old'] } })] }));
    const store = render();
    store.addBook(book({ unitTags: { u2: ['New'] } }));
    expect(render().state.books.find((b) => b.uid === 'bk')!.unitTags).toEqual({ u2: ['New'] });
  });
});

describe('useStore', () => {
  it('refuses to work outside the provider', () => {
    expect(() => useStore()).toThrow('useStore outside StoreProvider');
  });
});
