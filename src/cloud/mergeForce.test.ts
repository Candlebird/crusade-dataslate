import { describe, expect, it } from 'vitest';
import { mergeDocs, mergeJson, partAt, paidTwice, putBack } from './mergeForce';

const base = {
  id: 'f', name: 'Echoes', description: '', umbraShards: 10, battles: 3, updatedAt: '2026-01-01',
  ledger: [{ id: 'l1', rp: 2 }], units: [{ id: 'u1', name: 'Scouts', xp: 4, traits: ['Fast'] }, { id: 'u2', name: 'Guard', xp: 0, traits: [] as string[] }],
  nexus: { claimedRound: 1, duelsPaid: [] as string[], usedUnits: { round: 1, ids: ['u1'] } },
  feats: {} as Record<string, string>,
};
const copy = () => structuredClone(base);

describe('mergeDocs', () => {
  it('keeps changes to different parts of a force', () => {
    const mine = copy();
    mine.units[0].name = 'Night Scouts';
    mine.updatedAt = '2026-01-03';
    const theirs = copy();
    theirs.description = 'Old and tired';
    theirs.units[1].name = 'Old Guard';
    theirs.updatedAt = '2026-01-02';
    const { value, clashes } = mergeDocs(base, mine, theirs);
    expect(clashes).toEqual([]);
    expect(value).toMatchObject({ description: 'Old and tired', updatedAt: '2026-01-03', units: [{ name: 'Night Scouts' }, { name: 'Old Guard' }] });
  });

  it('counts what both sides earned and spent', () => {
    const mine = copy();
    mine.umbraShards = 6;
    mine.units[0].xp = 6;
    mine.battles = 4;
    mine.ledger.unshift({ id: 'l2', rp: 1 });
    const theirs = copy();
    theirs.umbraShards = 13;
    theirs.units[0].xp = 5;
    theirs.battles = 4;
    theirs.ledger.unshift({ id: 'l3', rp: 5 });
    const v = mergeDocs(base, mine, theirs).value as typeof base;
    expect(v.umbraShards).toBe(9);
    expect(v.units[0].xp).toBe(7);
    expect(v.battles).toBe(5);
    expect(v.ledger.map((l) => l.id).sort()).toEqual(['l1', 'l2', 'l3']);
  });

  it('gives the owner the choice where both changed the same thing', () => {
    const mine = copy();
    mine.units[0].name = 'Mine';
    const theirs = copy();
    theirs.units[0].name = 'Theirs';
    const { value, clashes } = mergeDocs(base, mine, theirs);
    expect((value as typeof base).units[0].name).toBe('Theirs');
    expect(clashes).toEqual([{ where: ['units', '#u1', 'name'], kept: 'Mine' }]);
    expect(partAt(value, clashes[0].where)).toBe('Theirs');
    expect(putBack(value, clashes[0].where, clashes[0].kept)).toBe(true);
    expect((value as typeof base).units[0].name).toBe('Mine');
    expect(putBack(value, ['units', '#gone', 'name'], 'x')).toBe(false);
  });

  it('removes what one side removed, unless the other changed it', () => {
    const mine = copy();
    mine.units = [mine.units[0]];
    expect((mergeDocs(base, mine, { ...copy(), name: 'New' }).value as typeof base).units.map((u) => u.id)).toEqual(['u1']);
    const theirs = copy();
    theirs.units[1].xp = 9;
    expect((mergeDocs(base, mine, theirs).value as typeof base).units.map((u) => u.id)).toEqual(['u1', 'u2']);
  });

  it('keeps both sides new units, and my order when only I moved them', () => {
    const mine = copy();
    mine.units.push({ id: 'm', name: 'M', xp: 0, traits: [] });
    const theirs = copy();
    theirs.units.push({ id: 't', name: 'T', xp: 0, traits: [] });
    expect((mergeDocs(base, mine, theirs).value as typeof base).units.map((u) => u.id)).toEqual(['u1', 'u2', 't', 'm']);
    const moved = copy();
    moved.units.reverse();
    expect((mergeDocs(base, moved, theirs).value as typeof base).units.map((u) => u.id)).toEqual(['u2', 'u1', 't']);
  });

  it('merges plain lists by what was added and removed', () => {
    const mine = copy();
    mine.units[0].traits = ['Fast', 'Brave'];
    const theirs = copy();
    theirs.units[0].traits = ['Sly'];
    const v = mergeDocs(base, mine, theirs).value as typeof base;
    expect(v.units[0].traits).toEqual(['Sly', 'Brave']);
  });

  it('never pays the same reward twice: the whole version is kept to choose from', () => {
    const mine = copy();
    mine.nexus.claimedRound = 2;
    mine.umbraShards = 14;
    const theirs = copy();
    theirs.nexus.claimedRound = 2;
    theirs.umbraShards = 14;
    theirs.name = 'Renamed';
    expect(paidTwice(base, mine, theirs)).toBe(true);
    const { value, clashes } = mergeDocs(base, mine, theirs);
    expect((value as typeof base).umbraShards).toBe(14);
    expect(clashes).toEqual([{ where: [], kept: mine }]);
    const a = copy();
    a.feats = { first: '2026-01-02' };
    expect(paidTwice(base, a, a)).toBe(true);
    const b = copy();
    b.nexus.duelsPaid = ['d'];
    expect(paidTwice(base, b, a)).toBe(false);
    expect(paidTwice(base, b, b)).toBe(true);
  });

  it('pays one battle once, and two different battles twice', () => {
    const report = (id: string, battleId?: string) => {
      const d = copy() as typeof base & { battleLog?: { id: string; battleId?: string; sideId?: string }[] };
      d.battleLog = [{ id, ...(battleId ? { battleId, sideId: 's' } : {}) }];
      d.umbraShards += 4;
      return d;
    };
    // The same tracked battle reported on the phone and on the PC: one stays in use, the other is kept to choose.
    const [phone, pc] = [report('r1', 'g1'), report('r2', 'g1')];
    const once = mergeDocs(base, phone, pc);
    expect(once.value).toBe(pc);
    expect(once.clashes).toEqual([{ where: [], kept: phone }]);
    // Two battles, or two reports typed in by hand, both count.
    for (const [a, b] of [[report('r1', 'g1'), report('r2', 'g2')], [report('r1'), report('r2')]]) {
      const merged = mergeDocs(base, a, b);
      const value = merged.value as ReturnType<typeof report>;
      expect(merged.clashes).toEqual([]);
      expect(value.umbraShards).toBe(base.umbraShards + 8);
      expect(value.battleLog!.map((x) => x.id).sort()).toEqual(['r1', 'r2']);
    }
    // A battle both already knew about is not paid again.
    expect(paidTwice(phone, { ...phone, name: 'x' }, { ...phone, umbraShards: 1 })).toBe(false);
  });

  it('never spends below nothing', () => {
    const { value, clashes } = mergeDocs(base, { ...copy(), umbraShards: 2 }, { ...copy(), umbraShards: 1 });
    expect((value as typeof base).umbraShards).toBe(1);
    expect(clashes[0].where).toEqual([]);
  });

  it("takes the later round's record whole", () => {
    const mine = copy();
    mine.nexus.usedUnits = { round: 2, ids: ['u2'] };
    const theirs = copy();
    theirs.nexus.usedUnits = { round: 1, ids: ['u1', 'u2'] };
    expect((mergeDocs(base, mine, theirs).value as typeof base).nexus.usedUnits).toEqual({ round: 2, ids: ['u2'] });
  });

  it('works on cloud JSON, and changes nothing when nothing collides with nothing', () => {
    const j = JSON.stringify(base);
    expect(mergeJson(j, j, j)).toEqual({ json: j, clashes: [] });
  });
});

describe('mergeDocs and an Expedition', () => {
  const run = (id: string, stage = 0) => ({ id, site: 'hulk', stage });
  type Doc = typeof base & { nexus: { run?: ReturnType<typeof run>; runsPaid?: string[] } };
  const out = (): Doc => ({ ...copy(), nexus: { ...copy().nexus, run: run('r1') } });
  const paid = (): Doc => {
    const d = out();
    delete d.nexus.run;
    d.nexus.runsPaid = ['r1'];
    d.units[0].xp = 6;
    d.ledger.unshift({ id: 'paid', rp: 0 });
    return d;
  };
  const stepped = (): Doc => {
    const d = out();
    d.nexus.run = run('r1', 1);
    return d;
  };

  it("doesn't bring a paid run back from a device that hadn't heard, whichever side it is on", () => {
    for (const [mine, theirs] of [[paid(), stepped()], [stepped(), paid()]]) {
      const before = structuredClone({ mine, theirs });
      const { value, clashes } = mergeDocs(out(), mine, theirs);
      expect(clashes).toEqual([]);
      expect((value as Doc).nexus).not.toHaveProperty('run');
      expect((value as Doc).nexus.runsPaid).toEqual(['r1']);
      expect((value as Doc).units[0].xp).toBe(6);
      expect({ mine, theirs }).toEqual(before);
    }
  });

  it('pays a run recorded on both devices once', () => {
    const [mine, theirs] = [paid(), paid()];
    mine.ledger[0].id = 'other';
    const { value, clashes } = mergeDocs(out(), mine, theirs);
    expect(value).toBe(theirs);
    expect(clashes).toEqual([{ where: [], kept: mine }]);
  });

  it('keeps the next run when a stale device steps the paid one, and both sides of the paid list', () => {
    const next = paid();
    next.nexus.run = run('r2');
    for (const [mine, theirs] of [[next, stepped()], [stepped(), next]]) {
      const { value, clashes } = mergeDocs(out(), mine, theirs);
      expect(clashes).toEqual([]);
      expect((value as Doc).nexus.run).toEqual(run('r2'));
    }
    const full = Array.from({ length: 20 }, (_, i) => `old${i}`);
    const at = (ids: string[]): Doc => ({ ...copy(), nexus: { ...copy().nexus, runsPaid: ids } });
    const { value, clashes } = mergeDocs(at(full), at([...full.slice(1), 'x']), at([...full.slice(1), 'y']));
    expect(clashes).toEqual([]);
    expect((value as Doc).nexus.runsPaid).toEqual([...full.slice(2), 'y', 'x']);
  });
});
