import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Unit, Weapon } from '../model/types';
import { normalizeBook } from '../armyforge/book';
import { newUnit } from '../model/factory';
import { autoStep, createRun, type SortieRun } from './sortie';
import { clearSortie, loadSortie, packSortie, readSortie, saveSortie, sortieKey } from './sortieSave';

const book = normalizeBook(JSON.parse(readFileSync('armies/void-echoes.gf.json', 'utf8')));
const gun = (name: string, range: number, attacks: number, count: number): Weapon => ({ id: name, name, range, attacks, count, rules: [], traits: [] });
const party = (): Unit[] => [
  newUnit({ id: 'inf', name: 'Troopers', category: 'Infantry', size: 10, quality: 4, defense: 4, points: 120, weapons: [gun('Rifles', 24, 1, 10), gun('CCW', 0, 1, 10)] }),
  newUnit({ id: 'hero', name: 'Captain', category: 'Hero', size: 1, tough: 3, quality: 3, defense: 3, points: 80, rules: ['Hero', 'Tough(3)'], weapons: [gun('Sword', 0, 3, 1)] }),
  newUnit({ id: 'snip', name: 'Snipers', category: 'Infantry', size: 3, quality: 3, defense: 5, points: 90, rules: ['Stealth'], weapons: [gun('Sniper Rifle', 36, 1, 3)] }),
];

/** The run without the hits still on screen, which are not saved. */
const bare = (r: SortieRun) => JSON.parse(JSON.stringify({ ...r, combat: r.combat ? { ...r.combat, fx: [] } : undefined }));

describe('the saved Sortie', () => {
  const held = new Map<string, string>();
  beforeEach(() => {
    held.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => held.get(k) ?? null,
      setItem: (k: string, v: string) => void held.set(k, v),
      removeItem: (k: string) => void held.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('plays on exactly as it would have when reloaded after every step', () => {
    for (const seed of [1, 7, 42]) {
      const straight = createRun(party(), seed, 'free', 'short');
      let resumed = createRun(party(), seed, 'free', 'short');
      for (let i = 0; i < 20000 && !straight.over; i++) {
        autoStep(straight, book);
        autoStep(resumed, book);
        if (!resumed.over) resumed = readSortie(packSortie(resumed))!;
      }
      expect(straight.over).toBeTruthy();
      expect(bare(resumed)).toEqual(bare(straight));
    }
  });

  it('keeps one run per force, and clears it', () => {
    const run = createRun(party(), 3, 'shard', 'short');
    expect(saveSortie('f1', run)).toBe(true);
    expect([...held.keys()]).toEqual([sortieKey('f1')]);
    expect(loadSortie('f1')?.mode).toBe('shard');
    expect(loadSortie('f2')).toBeNull();
    clearSortie('f1');
    expect(loadSortie('f1')).toBeNull();
  });

  it('does not offer a finished, broken or other-version save', () => {
    const run = createRun(party(), 3, 'free', 'short');
    expect(readSortie('not json')).toBeNull();
    expect(readSortie('{"v":1,"run":{}}')).toBeNull();
    expect(readSortie(JSON.stringify({ v: 99, run }))).toBeNull();
    expect(readSortie(packSortie({ ...run, over: 'quit' }))).toBeNull();
  });
});
