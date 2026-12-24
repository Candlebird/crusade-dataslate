import { describe, expect, it } from 'vitest';
import { newForce, newUnit } from '../model/factory';
import { jumpBack } from './playLast';

const force = (name: string, units = 3) => {
  const f = newForce(name);
  f.units = Array.from({ length: units }, () => newUnit({ unitType: 'Spear' }));
  return f;
};
const none = () => undefined;

describe('jumpBack', () => {
  it('offers nothing to a player who has not played', () => {
    const f = force('A');
    expect(jumpBack([f], undefined, [f], undefined, false, none)).toBeUndefined();
  });

  it('offers the last game played, with what is saved', () => {
    const f = force('A');
    const got = jumpBack([f], undefined, [f], { forceId: f.id, mode: 'warpath' }, false, () => 'Saved run');
    expect(got).toMatchObject({ forceId: f.id, mode: 'warpath', saved: 'Saved run' });
  });

  it('skips a game the force can no longer open', () => {
    const f = force('A', 1);
    expect(jumpBack([f], undefined, [f], { forceId: f.id, mode: 'sortie' }, false, none)).toBeUndefined();
    expect(jumpBack([f], undefined, [f], { forceId: 'gone', mode: 'warpath' }, false, none)).toBeUndefined();
  });

  it('falls back to a run left half way', () => {
    const a = force('A');
    const b = force('B');
    const got = jumpBack([a, b], undefined, [a, b], undefined, false, (f, mode) => (f === b && mode === 'training' ? 'Saved at wave 4' : undefined));
    expect(got).toMatchObject({ forceId: b.id, mode: 'training', saved: 'Saved at wave 4' });
  });

  it("leaves another player's patrol alone while signed out", () => {
    const f = { ...force('A'), owner: 'ben@test.local' };
    const sighted = (_: unknown, mode: string) => (mode === 'patrol' ? 'Enemy sighted' : undefined);
    expect(jumpBack([f], undefined, [f], undefined, false, sighted)).toBeUndefined();
    expect(jumpBack([f], undefined, [f], undefined, true, sighted)).toMatchObject({ mode: 'patrol' });
  });
});
