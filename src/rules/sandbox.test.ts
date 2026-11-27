import { describe, expect, it } from 'vitest';
import { buildSeedState } from '../model/seed';
import { newForce } from '../model/factory';
import { realForceId, realForceName, sandboxId, sandboxState } from './sandbox';

describe('sandboxState', () => {
  it('renames the force everywhere, leaves the real state alone, and frees it to be changed', () => {
    const real = buildSeedState();
    const f = newForce('Beasts');
    real.forces.push(f, newForce('Other'));
    f.owner = 'player@example.com';
    real.trainingRuns = [{ forceId: f.id, owner: f.owner, device: 'd', updatedAt: '', saved: { v: 10, savedAt: '', run: { forceId: f.id } as never } }];
    const before = JSON.stringify(real);
    const s = sandboxState(real, f.id, { unlock: true, gm: true })!;
    expect(JSON.stringify(real)).toBe(before);
    const g = s.forces.find((x) => x.id === sandboxId(f.id))!;
    expect(g.owner).toBeUndefined();
    expect(g.name).toContain('(sandbox)');
    expect(s.forces.some((x) => x.id === f.id)).toBe(false);
    expect(s.trainingRuns?.[0].forceId).toBe(sandboxId(f.id));
    expect(g.umbraShards).toBeGreaterThanOrEqual(99);
    expect(g.warpath?.hard).toBeTruthy();
  });
  it("starts a player's Playtest fresh: no one's runs in progress, and the real state untouched", () => {
    const real = buildSeedState();
    const f = newForce('Beasts');
    f.owner = 'owner@example.com';
    real.forces.push(f);
    real.trainingRuns = [{ forceId: f.id, owner: f.owner, device: 'd', updatedAt: '', saved: { v: 10, savedAt: '', run: { forceId: f.id } as never } }];
    real.warpathRuns = [{ forceId: f.id } as never];
    real.zoneSaves = [{ id: `practice-${f.id}` } as never];
    const before = JSON.stringify(real);
    const s = sandboxState(real, f.id)!;
    expect(JSON.stringify(real)).toBe(before);
    expect(s.trainingRuns).toBeUndefined();
    expect(s.warpathRuns).toBeUndefined();
    expect(s.zoneSaves).toBeUndefined();
    expect(s.forces.find((x) => x.id === sandboxId(f.id))?.owner).toBeUndefined();
  });
  it('maps a copy back to the real force for its playtest log', () => {
    expect(realForceId(sandboxId('abc'))).toBe('abc');
    expect(realForceId('abc')).toBe('abc');
    expect(realForceName('Beasts (sandbox)')).toBe('Beasts');
  });
  it('is null for a force that is not there', () => {
    expect(sandboxState(buildSeedState(), 'nope')).toBeNull();
  });
});
