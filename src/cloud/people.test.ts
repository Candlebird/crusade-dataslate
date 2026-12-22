import { beforeEach, describe, expect, it, vi } from 'vitest';
import { newForce, newUnit } from '../model/factory';
import { buildSeedState } from '../model/seed';
import { addClash, applyKept, clashesOf, clashTitle, settleClash } from './clashes';
import { mayDeleteDoc } from './mayDelete';
import { personName, type Names } from './names';
import { basesWriter, readBases } from './savedBases';
import { syncProblem } from './SyncLine';

let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});

describe('personName', () => {
  const n: Names = {
    me: 'me@x', myName: 'Me', gm: 'gm@x',
    members: [{ email: 'a@x', name: 'Ann' }, { email: 'b@x', name: 'b@x' }],
    forces: [{ owner: 'b@x', player: '', name: 'Iron Guard' }],
  };
  it('never shows an address', () => {
    expect(['me@x', 'a@x', 'gm@x', 'b@x', 'c@x', null].map((e) => personName(e, n))).toEqual(
      ['Me', 'Ann', 'the GM', 'the player of Iron Guard', 'another player', 'Nobody'],
    );
  });
});

describe('mayDeleteDoc', () => {
  it('lets the adder and the GM delete, and only the GM where nobody is noted', () => {
    expect(mayDeleteDoc('books/a', 'me@x', 'me@x', false)).toBe(true);
    expect(mayDeleteDoc('books/a', 'them@x', 'me@x', false)).toBe(false);
    expect(mayDeleteDoc('battles/a', undefined, 'me@x', false)).toBe(false);
    expect(mayDeleteDoc('battles/a', undefined, 'me@x', true)).toBe(true);
    expect(mayDeleteDoc('shared/missions', 'me@x', 'me@x', false)).toBe(false);
    expect(mayDeleteDoc('forces/a', 'them@x', 'me@x', true)).toBe(false);
  });
});

describe('clashes', () => {
  const me = 'me@x';
  const setup = () => {
    const s = buildSeedState();
    const f = { ...newForce('Iron Guard'), owner: me, units: [newUnit({ name: 'Vey', xp: 3 })] };
    s.forces = [f];
    return { s, f, where: ['units', `#${f.units[0].id}`, 'xp'] };
  };
  it('keeps both, once each, until the owner picks', () => {
    const { s, f, where } = setup();
    const c = { path: `forces/${f.id}`, at: 't', where, kept: 8, name: f.name };
    addClash(me, c);
    addClash(me, c);
    const [kept, ...rest] = clashesOf(me);
    expect(rest).toEqual([]);
    expect(clashTitle(s, kept)).toBe('Iron Guard: Vey, XP');
    expect(applyKept(s, kept, me, 'now')).toBe('done');
    expect(s.forces[0].units[0].xp).toBe(8);
    settleClash(me, kept.id);
    expect(clashesOf(me)).toEqual([]);
  });
  it('puts back a deleted force, and says when its place is gone or it is another player\'s', () => {
    const { s, f, where } = setup();
    const c = { id: '1', path: `forces/${f.id}`, at: 't', where, kept: 8, name: f.name };
    s.forces = [];
    expect(applyKept(s, c, me, 'now')).toBe('gone');
    expect(applyKept(s, { ...c, where: [], kept: f }, me, 'now')).toBe('done');
    expect(s.forces[0]).toMatchObject({ id: f.id, owner: me, updatedAt: 'now' });
    s.forces[0].owner = 'them@x';
    expect(applyKept(s, c, me, 'now')).toBe('theirs');
  });
});

describe('what each document was last agreed on', () => {
  it('two tabs do not undo each other\'s notes', () => {
    const a = basesWriter('me@x', {}, () => true);
    const b = basesWriter('me@x', {}, () => true);
    const base = (h: string) => ({ h }) as any;
    a({ 'forces/1': base('1') });
    b({ 'forces/2': base('2') });
    expect(Object.keys(readBases('me@x')).sort()).toEqual(['forces/1', 'forces/2']);
    a({});
    expect(Object.keys(readBases('me@x'))).toEqual(['forces/2']);
  });
});

describe('the line under the top bar', () => {
  const ok = { status: 'on', slow: false, refused: 0, waiting: 0, clashes: 0 };
  it('is empty while all is well, and says the worst thing otherwise', () => {
    expect(syncProblem(ok)).toBeNull();
    expect(syncProblem({ ...ok, waiting: 2 })?.text).toMatch(/^2 changes still to be sent/);
    expect(syncProblem({ ...ok, refused: 1, waiting: 2 })?.text).toMatch(/did not accept 1 change\. It is kept/);
    expect(syncProblem({ ...ok, status: 'loading' })).toBeNull();
    expect(syncProblem({ ...ok, status: 'loading', slow: true })?.text).toMatch(/^Still connecting/);
    expect(syncProblem({ ...ok, clashes: 1, refused: 1 })?.act).toBe('choose');
  });
});
