import { describe, expect, it } from 'vitest';
import { alive } from './profile';
import { garrisonShare, shortHand } from './shortHand';
import { mockBattle, mockProfile, type Mock } from './testKit';
import { BUILTIN_MISSIONS, STANDARD_MISSION, zoneMissionText } from '../missions';
import { ZONE } from './zoneData';

const army = (us: Omit<Mock, 'side'>[]) => us.map((m, i) => ({ p: mockProfile(`u${i}`, { side: 1, ...m }), points: m.points ?? 100 }));
const sizes = (us: ReturnType<typeof army>) => us.map((u) => alive(u.p).length);

describe('an under-strength garrison', () => {
  it('loses about its share of points in models, spread over its squads', () => {
    const us = army([{ models: 10, points: 200 }, { models: 10, points: 200 }, { tough: 12, points: 400 }]);
    expect(shortHand(us, 0.1)).toEqual({ models: 4, wounds: 0 });
    expect(sizes(us)).toEqual([8, 8, 1]);
  });
  it('takes wounds off lone models when there are no squads, never one down to half', () => {
    const us = army([{ tough: 12, points: 300 }, { tough: 12, points: 300 }]);
    expect(shortHand(us, 0.1)).toEqual({ models: 0, wounds: 2 });
    expect(us.map((u) => u.p.models[0].hurt)).toEqual([1, 1]);
    const spent = army([{ tough: 12, points: 300 }, { tough: 12, points: 300 }]);
    shortHand(spent, 5);
    expect(spent.every((u) => u.p.models[0].hurt < 6)).toBe(true);
  });
  it('starts at full strength where the mission already favours the attacker, and 10% short on the standard one', () => {
    expect(garrisonShare(STANDARD_MISSION.id)).toBe(0.1);
    expect(garrisonShare('opr-last-stand')).toBe(0);
    for (const id of Object.keys(ZONE.missions)) expect(BUILTIN_MISSIONS.some((m) => m.id === id), id).toBe(true);
  });
  it('plays fewer rounds where the mission data says so, and tells the player', () => {
    const last = BUILTIN_MISSIONS.find((m) => m.id === 'opr-last-stand')!;
    expect(mockBattle({ a: { side: 0, sq: 0 } }, { mission: last }).rounds).toBe(ZONE.missions[last.id].rounds);
    expect(zoneMissionText(last).win).toContain(`After ${ZONE.missions[last.id].rounds} rounds`);
  });
  it('leaves a squad two models, and nothing at all for no share', () => {
    const us = army([{ models: 3, points: 90 }]);
    expect(shortHand(us, 0)).toEqual({ models: 0, wounds: 0 });
    shortHand(us, 5);
    expect(sizes(us)).toEqual([2]);
  });
});
