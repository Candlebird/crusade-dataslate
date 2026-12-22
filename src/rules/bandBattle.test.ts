import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Campaign, type Force, type Marauder } from '../model/types';
import { newForce } from '../model/factory';
import { bandBattle, bandHunters, foughtBand } from './bandBattle';
import { emptyNexus } from './nexus';

const force = (id: string, factionId: string): Force => ({ ...newForce(id), id, nexus: emptyNexus(factionId) });
const band = { id: 'm', name: 'The Band', strength: 500, sectorId: 'p1', since: 1 } as Marauder;
const c = {
  id: 'c', name: 'Test', updatedAt: '', round: 3, log: [], marauders: [band],
  factions: [{ id: 'A', name: 'A', player: '', color: '#f00' }, { id: 'B', name: 'B', player: '', color: '#00f' }],
  sectors: [
    { id: 'hA', name: 'A Home', type: 'home', owner: 'A', notes: '', q: 0, r: 0 },
    { id: 'p1', name: 'P1', type: 'planet', notes: '', q: 1, r: 0, difficulty: 1000 },
  ],
  positions: { a1: { sectorId: 'hA', factionId: 'A' }, a2: { sectorId: 'p1', factionId: 'A' }, b1: { sectorId: 'p1', factionId: 'B' } },
} as unknown as Campaign;
const forces = [force('a1', 'A'), force('a2', 'A'), force('b1', 'B')];

describe('fighting a marauder band', () => {
  it('offers the detachments standing where the band is', () => {
    expect(bandHunters(c, band, forces, 'A').map((f) => f.id)).toEqual(['a2']);
    expect(bandHunters(c, band, forces).map((f) => f.id)).toEqual(['a2', 'b1']);
  });

  it('sets up the chosen detachment against the band', () => {
    const b = bandBattle(c, band, 'A', forces, [], DEFAULT_SETTINGS, () => 0.5, 'a2');
    expect(b.sides.find((x) => !x.ai)!.forceId).toBe('a2');
    expect(b.sides.find((x) => x.ai)!.name).toBe('The Band');
  });

  it('allows one fight a round for each faction', () => {
    const log = [{ id: 'e', date: '', sectorId: 'p1', attacker: 'A', defender: 'marauders', winner: '', notes: '', round: 3, marauder: band }];
    expect(foughtBand({ ...c, log } as Campaign, band, 'A')).toBe(true);
    expect(foughtBand({ ...c, log } as Campaign, band, 'B')).toBe(false);
    expect(foughtBand({ ...c, log, round: 4 } as Campaign, band, 'A')).toBe(false);
  });
});
