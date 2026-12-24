import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Campaign } from '../model/types';
import { loadSeen } from './digest';
import { markRecapSeen, recap } from './recap';

// The recap on the campaign page: what is new to you, yours first, and never what the fog hides.

function war(): Campaign {
  return {
    id: 'c', name: 'Test', updatedAt: '', round: 4,
    factions: [
      { id: 'A', name: 'Alpha', player: '', color: '#f00' },
      { id: 'B', name: 'Bravo', player: '', color: '#0f0' },
      { id: 'C', name: 'Coda', player: '', color: '#00f' },
    ],
    sectors: [
      { id: 'hA', name: 'A Home', type: 'home', owner: 'A', notes: '', q: 0, r: 0 },
      { id: 'pA', name: 'A Planet', type: 'planet', owner: 'A', notes: '', q: 1, r: 0 },
      { id: 'near', name: 'Near', type: 'planet', owner: 'B', notes: '', q: 2, r: 0 },
      { id: 'hB', name: 'B Home', type: 'home', owner: 'B', notes: '', q: 30, r: 0 },
    ],
    log: [
      { id: 'old', date: '', sectorId: 'pA', attacker: 'B', defender: 'A', winner: 'A', notes: '', round: 2 },
      { id: 'theirs', date: '', sectorId: 'near', attacker: 'C', defender: 'B', winner: 'B', notes: '', round: 3 },
      { id: 'mine', date: '', sectorId: 'pA', attacker: 'B', defender: 'A', winner: 'A', notes: '', round: 3 },
      { id: 'hidden', date: '', sectorId: 'hB', attacker: 'C', defender: 'B', winner: 'B', notes: '', round: 3 },
    ],
    reports: [{ round: 3, date: '', lines: [
      { icon: '⚒', text: 'Banked 200', factions: ['A'] },
      { icon: '🏗', text: 'Walls stand', sectorId: 'pA', factions: ['A'] },
      { icon: '⚒', text: 'Bravo banked 300', factions: ['B'] },
      { icon: '☠', text: 'Something fell far off', sectorId: 'hB', factions: ['B', 'C'] },
      { icon: '☠', text: 'The threat is 3' },
    ] }],
  };
}
const texts = (c: Campaign, seen: Set<string> | null) => recap(c, 'A', seen).map((l) => l.entry.text);

const saved = new Map<string, string>();
const real = globalThis.localStorage;
beforeEach(() => {
  saved.clear();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v) } });
});
afterEach(() => { Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: real }); });

describe('the round recap', () => {
  it('puts your own news first, and what is said every round last', () => {
    const lines = recap(war(), 'A', null);
    expect(lines.map((l) => l.own)).toEqual([true, true, true, false, false]);
    expect(lines[0].entry.eventId).toBe('mine');
    expect(lines[2].entry.text).toBe('Banked 200');
  });

  it("never tells what the fog hides or what was meant for others' eyes", () => {
    const all = recap(war(), 'A', new Set());
    expect(all.some((l) => l.entry.eventId === 'hidden')).toBe(false);
    expect(all.map((l) => l.entry.text).join()).not.toMatch(/Bravo banked|far off/);
    expect(recap(war(), '-', null)).toEqual([]);
  });

  it('a first visit starts at the last round; a read report closes its round; later games are news', () => {
    const c = war();
    expect(recap(c, 'A', null).some((l) => l.entry.eventId === 'old')).toBe(false);
    expect(recap(c, 'A', new Set(['report:3']))).toEqual([]);
    c.log.push({ id: 'new', date: '', sectorId: 'near', attacker: 'A', defender: 'B', winner: 'A', notes: '', round: 4 });
    expect(recap(c, 'A', new Set(['report:3'])).map((l) => l.key)).toEqual(['log:new']);
    expect(recap(c, 'A', new Set(['report:3', 'log:new']))).toEqual([]);
  });

  it('marking it read empties it, and Home remembers too', () => {
    const c = war();
    const seen = markRecapSeen(c, 'A', [], recap(c, 'A', null));
    expect(texts(c, seen)).toEqual([]);
    expect(loadSeen()!.has('report:3')).toBe(true);
    expect(loadSeen()!.has('log:mine')).toBe(true);
  });
});
