import { describe, expect, it } from 'vitest';
import { newForce, newUnit } from '../model/factory';
import { DEFAULT_SETTINGS as settings, type Campaign, type Force } from '../model/types';
import { emptyUnitBattle, resolveBattle, type BattleInput } from './battle';
import { keepUndo, makeUndo, undoBlocked, undoCampaign, undoForce } from './undoBattle';

function report() {
  const f = newForce('Test');
  f.units.push(newUnit({ id: 'a', name: 'Alpha', xp: 8 }), newUnit({ id: 'b', name: 'Bravo' }));
  const before = structuredClone(f);
  const input: BattleInput = {
    date: '2026-10-18', opponent: 'Orks', result: 'win', vsAi: false, agendas: [], myBp: 10, oppBp: 10, notes: '',
    table: '', agendaRp: 0, units: Object.fromEntries(f.units.map((u) => [u.id, emptyUnitBattle(u)])), rewards: {},
  };
  let n = 0;
  resolveBattle(f, input, () => `id${n++}`);
  const recordId = f.battleLog![0].id;
  keepUndo(f, recordId, makeUndo(before, f));
  return { f, before, recordId };
}

/** What a report is allowed to change back: the parts of a force the player can see. */
const seen = (f: Force) => ({
  units: f.units.map((u) => [u.id, u.xp, u.upgrades, u.scars, u.status]),
  ledger: f.ledger, battles: f.battles ?? 0, wins: f.wins ?? 0, log: f.battleLog ?? [],
});

describe('undoing a battle report', () => {
  it('takes back XP, RP, Supply and the win', () => {
    const { f, before, recordId } = report();
    expect(f.units[0].xp).toBeGreaterThan(8);
    expect(undoBlocked(f, undefined, settings, recordId)).toBe('');
    undoForce(f, recordId);
    expect(seen(f)).toEqual(seen(before));
  });

  it('says why once a unit has changed or gone', () => {
    const { f, recordId } = report();
    f.units[0].xp += 1;
    expect(undoBlocked(f, undefined, settings, recordId)).toMatch(/Alpha has changed/);
    f.units.shift();
    expect(undoBlocked(f, undefined, settings, recordId)).toMatch(/removed/);
  });

  it('is offered on the latest report only', () => {
    const { f, recordId } = report();
    f.battleLog!.push({ ...f.battleLog![0], id: 'later', undo: undefined });
    expect(undoBlocked(f, undefined, settings, recordId)).toMatch(/latest/);
  });

  it('takes banked Materials and the logged win off the campaign', () => {
    const c = { sectors: [{ id: 's', bank: 5 }], factions: [{ id: 'A', bank: 100 }], log: [{ id: 'sk' }, { id: 'keep' }] } as unknown as Campaign;
    undoCampaign(c, { bank: [{ sectorId: 's', n: 2 }], skirmishId: 'sk' });
    expect(c.sectors[0].bank).toBe(3);
    expect(c.log.map((e) => e.id)).toEqual(['keep']);
  });
});
