import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newForce, newUnit } from './factory';
import { fixArrived, fixGoesOn, gmMayWrite, noteGmFix, setGmFixing, unsentFixes, whatChanged } from './gmFix';

const f = () => ({ ...newForce('Iron Guard'), owner: 'them@x', units: [newUnit({ name: 'Vey', xp: 3 })] });
const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
});
afterEach(() => vi.unstubAllGlobals());

describe('the GM fixing a force', () => {
  it('does nothing while the switch is off', () => {
    const force = f();
    const before = JSON.stringify(force);
    noteGmFix(force, '2026-12-22', 'now');
    expect(JSON.stringify(force)).toBe(before);
    expect(gmMayWrite(force.id)).toBe(false);
  });

  it('writes one line in the force\'s own log, says it was the GM, and leaves the owner', () => {
    const force = f();
    const log = force.ledger.length;
    setGmFixing(force, true);
    force.units[0].xp = 5;
    noteGmFix(force, '2026-12-22', 'one');
    force.wins += 1;
    noteGmFix(force, '2026-12-22', 'two');
    expect(force.ledger.length).toBe(log + 1);
    expect(force.ledger.slice(-1)[0]).toMatchObject({ label: 'GM fix: wins 0 to 1; Vey: XP 3 to 5', rp: 0, supply: 0 });
    expect(force).toMatchObject({ owner: 'them@x', updatedAt: 'two' });
    // Still writable after the switch, until the fix has reached the campaign.
    setGmFixing(force, false);
    expect(gmMayWrite(force.id)).toBe(true);
    expect(unsentFixes()).toEqual([force.id]);
    fixArrived(force.id);
    expect(gmMayWrite(force.id)).toBe(false);
  });

  it('takes the line back when the fix is undone', () => {
    const force = f();
    const log = force.ledger.length;
    setGmFixing(force, true);
    force.wins = 1;
    noteGmFix(force, 'd', 'a');
    force.wins = 0;
    noteGmFix(force, 'd', 'b');
    expect(force.ledger.length).toBe(log);
    setGmFixing(force, false);
    fixArrived(force.id);
  });

  it('does not claim what the player changed meanwhile', () => {
    const force = f();
    setGmFixing(force, true);
    force.wins = 1;
    noteGmFix(force, 'd', 'a');
    force.units[0].kills = 9;
    fixGoesOn(force);
    force.wins = 2;
    noteGmFix(force, 'd', 'b');
    expect(force.ledger.slice(-2).map((e) => e.label)).toEqual(['GM fix: wins 0 to 1', 'GM fix: wins 1 to 2']);
    setGmFixing(force, false);
    fixArrived(force.id);
  });
});

describe('whatChanged', () => {
  it('names units added, removed and changed, and only names the rest', () => {
    const a = f();
    const b = structuredClone(a);
    expect(whatChanged(a, b)).toEqual([]);
    b.units = [newUnit({ name: 'New' })];
    expect(whatChanged(a, b)).toEqual(['added New', 'removed Vey']);
    const c = structuredClone(a);
    c.description = 'something';
    expect(whatChanged(a, c)).toEqual(['description']);
  });
});
