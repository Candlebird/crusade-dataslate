import { describe, expect, it } from 'vitest';
import { mergeCampaignJson } from '../cloud/mergeCampaign';
import { newForce, newUnit } from '../model/factory';
import type { Campaign, Force, Sector } from '../model/types';
import { freshCampaign } from './cycle';
import { expeditionsLeft } from './downtime';
import { EXPEDITION } from './downtimeData';
import { allWorks, hasWork, workAt, worksOf } from './greatWorks';
import {
  beginBlock, beginWork, callToMuster, claimWorkBack, musterBlock, payStage, paymentBack, settleWorks, shipBlock, shipBuilding, shipsTo, stageBlock, takeBackStage, takeBackUse, useBackBlock,
} from './greatWorkDeeds';
import { positionOf, reach } from './movement';
import { EXPEDITION_DOCK, GREAT_WORKS, type GreatWorkId } from './nexusData';
import { buildReport } from './report';
import type { RoundEnd } from './rounds';
import { reconTargets } from './tasks';

// A's home at one end of a row, its world at the other, and a rival in between.
const sector = (id: string, q: number, type: Sector['type'], owner?: string): Sector => ({ id, name: id, type, notes: '', q, r: 0, ...(owner ? { owner } : {}) });
function war() {
  const c = { id: 'c', name: 'C', factions: [], sectors: [], log: [], updatedAt: '' } as unknown as Campaign;
  c.factions = [{ id: 'A', name: 'A', player: '', color: '#a00', bank: 2000 }, { id: 'B', name: 'B', player: '', color: '#00a' }];
  c.sectors = [sector('home', 0, 'home', 'A'), sector('near', 1, 'planet', 'A'), sector('theirs', 5, 'planet', 'B'), sector('gap', 9, 'empty'), sector('world', 10, 'planet', 'A'), sector('lab', 11, 'research', 'A')];
  c.map = { cols: 14, rows: 3 } as Campaign['map'];
  c.round = 5;
  for (const s of c.sectors) if (s.owner === 'A' && s.type !== 'research') s.bank = 2000;
  const f = { ...newForce(), id: 'f1', name: 'First', umbraShards: 200, nexus: { factionId: 'A' } } as Force;
  f.units = [{ ...newUnit(), id: 'u1', name: 'Scouts', points: 100 }];
  c.positions = { f1: { sectorId: 'home', factionId: 'A' } };
  let n = 0;
  return { c, f, id: () => `x${n++}` };
}
const at = (c: Campaign, id: string) => c.sectors.find((s) => s.id === id)!;
const A = (c: Campaign) => c.factions[0];

/** Raised over as many rounds as it takes, and standing. */
function raise(w: ReturnType<typeof war>, id: GreatWorkId, sectorId: string) {
  expect(beginWork(w.c, 'A', id, sectorId, w.f, '', w.id)).toBe(true);
  w.c.round!++;
  while (stageBlock(w.c, 'A', id, w.f) !== 'Every stage is paid') {
    expect(payStage(w.c, 'A', id, w.f, '', w.id)).toBe(true);
    w.c.round!++;
  }
}

describe('raising a Great Work', () => {
  it('takes a stage a round and stands when the round of the last one is over', () => {
    const w = war();
    const def = GREAT_WORKS.find((x) => x.id === 'starRoad')!;
    expect(beginWork(w.c, 'A', 'starRoad', 'world', w.f, '', w.id)).toBe(true);
    expect(w.f.umbraShards).toBe(200 - def.cost.shards);
    expect(w.f.ledger[w.f.ledger.length - 1]).toMatchObject({ us: -def.cost.shards, rp: 0, supply: 0 });
    expect(A(w.c).bank).toBe(2000 - def.cost.supply);
    expect(at(w.c, 'home').bank! + at(w.c, 'near').bank! + at(w.c, 'world').bank!).toBe(6000 - def.cost.materials);
    expect(stageBlock(w.c, 'A', 'starRoad', w.f)).toContain('One stage a round');
    for (let i = 1; i < def.stages; i++) {
      w.c.round!++;
      expect(worksOf(w.c, 'A')[0]).toMatchObject({ paid: i, status: 'raising', ready: false });
      expect(payStage(w.c, 'A', 'starRoad', w.f, '', w.id)).toBe(true);
    }
    expect(worksOf(w.c, 'A')[0]).toMatchObject({ status: 'raising', ready: true });
    expect(hasWork(w.c, 'A', 'starRoad')).toBe(false);
    w.c.round!++;
    expect(hasWork(w.c, 'A', 'starRoad')).toBe(true);
    expect(hasWork(w.c, 'B', 'starRoad')).toBe(false);
  });

  it('is refused at home, on another Work, twice, or two at a time, and when it costs too much', () => {
    const w = war();
    expect(beginBlock(w.c, 'A', 'starRoad', w.f, 'home')).toContain('Needs a planet');
    expect(beginBlock(w.c, 'A', 'starRoad', w.f, 'theirs')).toContain('Needs a planet');
    expect(beginBlock(w.c, 'A', 'starRoad', { ...w.f, umbraShards: 0 }, 'world')).toContain('Umbra Shards');
    A(w.c).bank = 0;
    expect(beginBlock(w.c, 'A', 'starRoad', w.f, 'world')).toContain('faction bank');
    expect(beginBlock(w.c, 'A', 'deepArray', w.f, 'world')).toBeUndefined();
    A(w.c).bank = 2000;
    beginWork(w.c, 'A', 'deepArray', 'world', w.f, '', w.id);
    expect(beginBlock(w.c, 'A', 'deepArray', w.f)).toBe('Already begun');
    expect(beginBlock(w.c, 'A', 'craneFleet', w.f, 'lab')).toContain('one at a time');
    w.c.round!++;
    payStage(w.c, 'A', 'deepArray', w.f, '', w.id);
    w.c.round!++;
    expect(beginBlock(w.c, 'A', 'craneFleet', w.f, 'world')).toContain('without a Great Work');
    expect(beginBlock(w.c, 'A', 'craneFleet', w.f, 'lab')).toBeUndefined();
    for (const s of w.c.sectors) delete s.bank;
    expect(beginBlock(w.c, 'A', 'craneFleet', w.f, 'lab')).toContain('Materials');
  });

  it('gives everything back when this round\'s stage is taken back, and not after', () => {
    const w = war();
    const before = structuredClone([w.c.sectors, A(w.c).bank, w.f.umbraShards]);
    beginWork(w.c, 'A', 'musterField', 'world', w.f, '', w.id);
    expect(paymentBack(w.c, 'A', 'musterField', [])).toBeUndefined();
    expect(takeBackStage(w.c, 'A', 'musterField', [w.f], '', w.id)).toBe(true);
    expect([w.c.sectors, A(w.c).bank, w.f.umbraShards]).toEqual(before);
    expect(A(w.c).works).toBeUndefined();
    beginWork(w.c, 'A', 'musterField', 'world', w.f, '', w.id);
    w.c.round!++;
    expect(takeBackStage(w.c, 'A', 'musterField', [w.f], '', w.id)).toBe(false);
  });

  it('stops while its sector is lost, gives the captor nothing, and may be begun again elsewhere', () => {
    const w = war();
    raise(w, 'deepArray', 'world');
    at(w.c, 'world').owner = 'B';
    expect(worksOf(w.c, 'A')[0].status).toBe('lost');
    expect(hasWork(w.c, 'A', 'deepArray') || hasWork(w.c, 'B', 'deepArray')).toBe(false);
    expect(workAt(w.c, 'world')).toBeUndefined();
    expect(beginBlock(w.c, 'A', 'deepArray', w.f, 'lab')).toBeUndefined();
    at(w.c, 'world').owner = 'A';
    expect(hasWork(w.c, 'A', 'deepArray')).toBe(true);
    at(w.c, 'world').owner = 'B';
    beginWork(w.c, 'A', 'deepArray', 'lab', w.f, '', w.id);
    expect(worksOf(w.c, 'A')[0]).toMatchObject({ paid: 1, status: 'raising', site: { id: 'lab' } });
  });

  it('merges two players\' payments, and one player\'s with another\'s news', () => {
    const w = war();
    beginWork(w.c, 'A', 'starRoad', 'world', w.f, '', w.id);
    w.c.round!++;
    const [mine, theirs] = [structuredClone(w.c), structuredClone(w.c)];
    payStage(mine, 'A', 'starRoad', w.f, '', () => 'mine');
    at(theirs, 'gap').owner = 'B';
    mine.updatedAt = '2';
    theirs.updatedAt = '3';
    const both = JSON.parse(mergeCampaignJson(JSON.stringify(w.c), JSON.stringify(mine), JSON.stringify(theirs), false).json) as Campaign;
    expect(worksOf(both, 'A')[0].paid).toBe(2);
    expect(at(both, 'gap').owner).toBe('B');
    expect(A(both).bank).toBe(A(mine).bank);
  });

  /** Two teammates act on the same campaign at once, and the sync puts it together. */
  const atOnce = (c: Campaign, ...deeds: ((c: Campaign) => void)[]) => deeds.reduce((server, deed, i) => {
    const mine = structuredClone(c);
    deed(mine);
    mine.updatedAt = `${i + 1}`;
    return JSON.parse(mergeCampaignJson(JSON.stringify(c), JSON.stringify(mine), JSON.stringify(server), false).json) as Campaign;
  }, structuredClone(c));
  const second = (w: ReturnType<typeof war>) => ({ ...structuredClone(w.f), id: 'f2', name: 'Second' }) as Force;

  it('two teammates paying one stage at once have paid one: the other gets everything back, once', () => {
    const w = war();
    const g = second(w);
    beginWork(w.c, 'A', 'starRoad', 'world', w.f, '', w.id);
    w.c.round!++;
    const alone = structuredClone(w.c);
    payStage(alone, 'A', 'starRoad', structuredClone(w.f), '', () => 'a');
    const both = atOnce(w.c, (c) => payStage(c, 'A', 'starRoad', w.f, '', () => 'a'), (c) => payStage(c, 'A', 'starRoad', g, '', () => 'b'));
    expect(Object.keys(A(both).works!.starRoad.paid)).toHaveLength(3);
    expect(worksOf(both, 'A')[0].paid).toBe(2);
    // Both devices put it right before either hears of it from the other.
    const settled = atOnce(both, (c) => settleWorks(c, 'A'), (c) => settleWorks(c, 'A'));
    expect(settleWorks(settled, 'A')).toBe(false);
    expect(A(settled).bank).toBe(A(alone).bank);
    expect(settled.sectors).toEqual(alone.sectors);
    expect(worksOf(settled, 'A')[0].paid).toBe(2);
    expect(claimWorkBack(settled, w.f, '', w.id)).toBe(false);
    const stale = structuredClone(settled);
    expect(claimWorkBack(settled, g, '', w.id)).toBe(true);
    expect(g.umbraShards).toBe(200);
    expect(A(settled).workBack).toBeUndefined();
    claimWorkBack(stale, g, '', w.id);
    expect(g.umbraShards).toBe(200);
  });

  it('gives back no more Materials than the banks held, however many paid at once', () => {
    const w = war();
    const cost = GREAT_WORKS.find((x) => x.id === 'starRoad')!.cost.materials;
    for (const s of w.c.sectors) delete s.bank;
    at(w.c, 'home').bank = cost + 10;
    const pays = ['a', 'b', 'c'].map((id) => (c: Campaign) => void beginWork(c, 'A', 'starRoad', 'world', second(w), '', () => id));
    const all = atOnce(w.c, ...pays);
    expect(Object.keys(A(all).works!.starRoad.paid)).toHaveLength(3);
    settleWorks(all, 'A');
    expect(at(all, 'home').bank).toBe(10);
    expect(worksOf(all, 'A')[0].paid).toBe(1);
  });

  it('two teammates beginning two Works at once have begun one', () => {
    const w = war();
    const all = atOnce(w.c, (c) => void beginWork(c, 'A', 'starRoad', 'world', w.f, '', () => 'b'), (c) => void beginWork(c, 'A', 'deepArray', 'lab', second(w), '', () => 'a'));
    settleWorks(all, 'A');
    expect(worksOf(all, 'A').map((x) => x.def.id)).toEqual(['deepArray']);
  });

  it('a stage taken back on two devices is given back once, past a full bank, and from a lost sector to the home', () => {
    const w = war();
    beginWork(w.c, 'A', 'starRoad', 'world', w.f, '', w.id);
    const p = Object.values(A(w.c).works!.starRoad.paid)[0];
    const total = () => w.c.sectors.reduce((n, s) => n + (s.bank ?? 0), 0);
    const left = total();
    const twice = atOnce(w.c, ...[1, 2].map(() => (c: Campaign) => void takeBackStage(c, 'A', 'starRoad', [structuredClone(w.f)], '', w.id)));
    expect(A(twice).bank).toBe(2000);
    expect(twice.sectors.reduce((n, s) => n + (s.bank ?? 0), 0)).toBe(6000);
    at(w.c, Object.keys(p.materials)[0]).owner = 'B';
    takeBackStage(w.c, 'A', 'starRoad', [w.f], '', w.id);
    expect(total()).toBe(left + GREAT_WORKS.find((x) => x.id === 'starRoad')!.cost.materials);
  });

  it('two uses of a Work at once: the second is undone, and no building stands twice', () => {
    const w = war();
    at(w.c, 'near').buildings = ['depot'];
    raise(w, 'craneFleet', 'lab');
    const to = (sector: string, id: string) => (c: Campaign) => void shipBuilding(c, 'A', 'near', sector, 'depot', () => id);
    const both = atOnce(w.c, to('world', 'a'), to('home', 'b'));
    expect([at(both, 'world').buildings, at(both, 'home').buildings]).toEqual([['depot'], ['depot']]);
    expect(settleWorks(both, 'A')).toBe(true);
    expect([at(both, 'near').buildings, at(both, 'world').buildings, at(both, 'home').buildings]).toEqual([undefined, ['depot'], undefined]);
    expect(Object.keys(A(both).workUses!)).toEqual(['a']);

    const v = war();
    const g = second(v);
    v.c.positions!.f2 = { sectorId: 'near', factionId: 'A' };
    raise(v, 'musterField', 'world');
    const called = atOnce(v.c, (c) => void callToMuster(c, v.f, () => 'a'), (c) => void callToMuster(c, g, () => 'b'));
    settleWorks(called, 'A');
    expect([positionOf(called, v.f)?.id, positionOf(called, g)?.id]).toEqual(['world', 'near']);
  });

  it('is told to everyone at round end, with no sector to hide it behind', () => {
    const w = war();
    beginWork(w.c, 'A', 'craneFleet', 'world', w.f, '', w.id);
    const end = { round: 5, nextEvent: '', threat: 1, threatBefore: 1, taken: [], lost: [], fresh: [], faded: [], reclaimed: [], cleared: [], spread: [] } as unknown as RoundEnd;
    w.c.round = 6;
    const lines = buildReport(w.c, end, {}, '', () => 0).lines.filter((l) => l.text.includes('Crane Fleet'));
    expect(lines.map((l) => [l.factions, l.sectorId])).toEqual([[['A'], 'world'], [['B'], undefined]]);
  });

  it('a round started afresh keeps what was paid and opens the uses again', () => {
    const w = war();
    raise(w, 'musterField', 'world');
    callToMuster(w.c, w.f, w.id);
    freshCampaign(w.c, '2027-01-01T00:00:00Z', '2027-01-01');
    expect(worksOf(w.c, 'A')[0].status).toBe('stands');
    expect(A(w.c).workUses).toEqual({});
    // Paid last round and this one: both still count.
    const v = war();
    beginWork(v.c, 'A', 'starRoad', 'world', v.f, '', v.id);
    v.c.round!++;
    payStage(v.c, 'A', 'starRoad', v.f, '', v.id);
    freshCampaign(v.c, '2027-01-01T00:00:00Z', '2027-01-01');
    expect(worksOf(v.c, 'A')[0].paid).toBe(2);
    expect(settleWorks(v.c, 'A')).toBe(false);
    expect(stageBlock(v.c, 'A', 'starRoad', v.f)).toBeUndefined();
  });
});

describe('what a Great Work does', () => {
  it('Star Road: home and its sector are next to each other', () => {
    const w = war();
    expect(reach(w.c, w.f).has('world')).toBe(false);
    raise(w, 'starRoad', 'world');
    expect(reach(w.c, w.f).get('world')?.kind).toBe('move');
    // And past it only as far as the detachment's own move goes.
    expect(reach(w.c, w.f).has('theirs')).toBe(false);
    at(w.c, 'world').owner = 'B';
    expect(reach(w.c, w.f).has('world')).toBe(false);
  });

  it('Deep Array: Recon reaches the whole map', () => {
    const w = war();
    w.c.sectors.push(sector('far', 13, 'planet'), sector('off', 0, 'planet'));
    at(w.c, 'far').r = 2;
    delete at(w.c, 'off').q;
    at(w.c, 'world').owner = 'B';
    at(w.c, 'lab').owner = 'B';
    const before = reconTargets(w.c, 'A').map((s) => s.id);
    expect(before).not.toContain('far');
    raise(w, 'deepArray', 'near');
    expect(reconTargets(w.c, 'A').map((s) => s.id)).toContain('far');
    expect(reconTargets(w.c, 'A').map((s) => s.id)).not.toContain('off');
  });

  it('Expedition Dock: one more Expedition', () => {
    const w = war();
    expect(expeditionsLeft(w.f, [w.f], w.c)).toBe(EXPEDITION.perFaction);
    raise(w, 'expeditionDock', 'world');
    expect(expeditionsLeft(w.f, [w.f], w.c)).toBe(EXPEDITION.perFaction + EXPEDITION_DOCK);
  });

  it('Muster Field: calls one detachment a round, and can send it back', () => {
    const w = war();
    expect(musterBlock(w.c, w.f)).toBe('No Muster Field stands');
    raise(w, 'musterField', 'world');
    expect(callToMuster(w.c, w.f, w.id)).toBe(true);
    expect(positionOf(w.c, w.f)?.id).toBe('world');
    expect(musterBlock(w.c, w.f)).toBe('Already used this round');
    const use = Object.keys(A(w.c).workUses!)[0];
    expect(useBackBlock(w.c, 'A', use, [])).toContain('its own player');
    expect(takeBackUse(w.c, 'A', use, [w.f])).toBe(true);
    expect(positionOf(w.c, w.f)?.id).toBe('home');
    w.c.sieges = [{ forceId: 'f1', factionId: 'A', sectorId: 'theirs', since: w.c.round!, until: w.c.round! + 1 }];
    expect(musterBlock(w.c, w.f)).toContain('pinned');
  });

  it('Crane Fleet: ships one finished building a round, to where it may stand', () => {
    const w = war();
    at(w.c, 'near').buildings = ['depot'];
    at(w.c, 'home').buildings = ['barracks'];
    expect(shipBlock(w.c, 'A', 'near', 'world', 'depot')).toBe('No Crane Fleet stands');
    raise(w, 'craneFleet', 'lab');
    expect(shipsTo(w.c, 'A', 'world').map((x) => x.building.id)).toContain('depot');
    expect(shipBuilding(w.c, 'A', 'near', 'world', 'depot', w.id)).toBe(true);
    expect([at(w.c, 'near').buildings, at(w.c, 'world').buildings]).toEqual([undefined, ['depot']]);
    expect(shipBlock(w.c, 'A', 'home', 'world', 'barracks')).toBe('Already used this round');
    expect(takeBackUse(w.c, 'A', Object.keys(A(w.c).workUses!)[0], [])).toBe(true);
    expect([at(w.c, 'near').buildings, at(w.c, 'world').buildings]).toEqual([['depot'], undefined]);
    expect(shipBlock(w.c, 'A', 'near', 'theirs', 'depot')).toContain('another of your sectors');
    // Not once it was used there: ship, buy, take back, ship again.
    shipBuilding(w.c, 'A', 'near', 'world', 'depot', w.id);
    at(w.c, 'world').bank! -= 50;
    expect(useBackBlock(w.c, 'A', Object.keys(A(w.c).workUses!)[0], [])).toContain('spent there');
  });

  it('is never better odds or income: the words say what it opens', () => {
    for (const g of GREAT_WORKS) expect(g.desc).not.toMatch(/Quality|Defense|to hit|Materials|Supply/);
    expect(allWorks(war().c)).toEqual([]);
  });
});
