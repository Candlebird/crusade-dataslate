import { describe, expect, it } from 'vitest';
import { mergeCampaignJson } from '../cloud/mergeCampaign';
import { newForce, newUnit } from '../model/factory';
import type { Campaign, Force, Sector } from '../model/types';
import { freshCampaign } from './cycle';
import { expeditionsLeft } from './downtime';
import { EXPEDITION } from './downtimeData';
import { allWorks, hasWork, workAt, worksOf } from './greatWorks';
import {
  beginBlock, beginWork, callToMuster, musterBlock, payStage, paymentBack, shipBlock, shipBuilding, shipsTo, stageBlock, takeBackStage, takeBackUse, useBackBlock,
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
  });

  it('is never better odds or income: the words say what it opens', () => {
    for (const g of GREAT_WORKS) expect(g.desc).not.toMatch(/Quality|Defense|to hit|Materials|Supply/);
    expect(allWorks(war().c)).toEqual([]);
  });
});
