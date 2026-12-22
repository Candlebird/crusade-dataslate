import { describe, expect, it } from 'vitest';
import { SCAR_TABLE } from './data';
import { rollScarEntry } from './engine';

describe('rollScarEntry', () => {
  it('never gives a scar the unit already has', () => {
    const held = SCAR_TABLE.slice(0, 3).map((s) => ({ name: s.name }));
    for (let i = 0; i < 20; i++) expect(held.map((s) => s.name)).not.toContain(rollScarEntry(held, () => i / 20).name);
  });

  it('can leave Comatose out', () => {
    expect(rollScarEntry([], () => 0.999).name).toBe('Comatose');
    expect(rollScarEntry([], () => 0.999, false).name).not.toBe('Comatose');
  });
});
