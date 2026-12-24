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
    expect(jumpBack([f], undefined, [f], undefined, none)).toBeUndefined();
  });

  it('offers the last game played, with what is saved', () => {
    const f = force('A');
    const got = jumpBack([f], undefined, [f], { forceId: f.id, mode: 'warpath' }, () => 'Saved run');
    expect(got).toMatchObject({ forceId: f.id, mode: 'warpath', saved: 'Saved run' });
  });

  it('skips a game the force can no longer open', () => {
    const f = force('A', 1);
    expect(jumpBack([f], undefined, [f], { forceId: f.id, mode: 'sortie' }, none)).toBeUndefined();
    expect(jumpBack([f], undefined, [f], { forceId: 'gone', mode: 'warpath' }, none)).toBeUndefined();
  });

  it('falls back to a run left half way', () => {
    const a = force('A');
    const b = force('B');
    const got = jumpBack([a, b], undefined, [a, b], undefined, (f, mode) => (f === b && mode === 'training' ? 'Saved at wave 4' : undefined));
    expect(got).toMatchObject({ forceId: b.id, mode: 'training', saved: 'Saved at wave 4' });
  });
});
