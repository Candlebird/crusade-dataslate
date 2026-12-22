import { describe, expect, it } from 'vitest';
import { newForce, newUnit } from '../model/factory';
import { DEFAULT_SETTINGS, type Campaign, type Force, type Marauder, type Sector } from '../model/types';
import type { BattleInput } from './battle';
import type { NightTable } from './gameNight';
import { echoesBook } from './echoForce';
import { bandBattle } from './bandBattle';
import { meetingBattle, type Meeting } from './meetings';
import { STANDARD_MISSION } from './missions';
import { attackBattle } from './overrun';
import { MANIPULATION_PREFIX, emptyNexus } from './nexus';
import { mulberry32 } from './zone/dice';
import {
  FORMATS, addExtras, assetTicked, assetUses, atCrisis, atSector, atTable, echoArmy, enemyPoints, jammed, loadForce, newBattle, reformat, sectorDefences,
  sectorGame, settleAssets, sidePoints, startProblem, suggestUnits, wizardPrefill,
} from './tracker';

// Setting a battle up at the table: what the sector, the game night plan and the round's Strategic Assets bring to it.

const sector = (id: string, q: number, more: Partial<Sector> = {}): Sector => ({ id, name: id, type: 'planet', notes: '', q, r: 0, ...more });
const campaign = (): Campaign => ({
  id: 'c', name: 'Test', updatedAt: '', round: 2, log: [],
  factions: [{ id: 'red', name: 'Red', player: '', color: '#f00' }, { id: 'blue', name: 'Blue', player: '', color: '#00f' }],
  sectors: [
    sector('fort', 0, { owner: 'blue', buildings: ['artillery', 'factory'] }),
    sector('next', 1, { owner: 'blue', buildings: ['jammer'] }),
    sector('away', 5, { owner: 'blue' }),
    sector('wild', 8, { difficulty: 900 }),
  ],
});
const unit = (name: string, points: number, status: 'active' | 'comatose' = 'active') => newUnit({ name, points, status });
const force = (name: string, factionId: string, ...units: ReturnType<typeof newUnit>[]): Force =>
  ({ ...newForce(name), nexus: emptyNexus(factionId), units });
const battle = (label = '1 v 1') => newBattle(STANDARD_MISSION, 'b', '', () => 0, FORMATS.find((f) => f.label === label));

describe('bringing an army', () => {
  it('names the comatose units that stay home, and takes only the ticked ones', () => {
    const f = force('Red Host', 'red', unit('Guard', 200), unit('Scouts', 100), unit('Tank', 300, 'comatose'));
    const b = battle();
    loadForce(b.sides[0], f, undefined, DEFAULT_SETTINGS, undefined, [f.units[1].id, f.units[2].id]);
    expect(b.sides[0].units.map((u) => u.name)).toEqual(['Scouts']);
    expect(b.sides[0].away).toEqual(['Tank']);
  });

  it('suggests last time’s units, then the latest list, then what fits the points', () => {
    const f = force('Red Host', 'red', unit('A', 400), unit('B', 700), unit('C', 500));
    const [a, b, c] = f.units.map((u) => u.id);
    expect(suggestUnits(f, 1000)).toEqual([a, c]);
    f.lists = [{ id: 'l', name: 'List', pointsLimit: 1000, unitIds: [b], joins: {}, notes: '', glossary: false, compact: false }];
    expect(suggestUnits(f, 1000)).toEqual([b]);
    expect(suggestUnits(f, 1000, [c, 'gone'])).toEqual([c]);
  });

  it('keeps the armies when the type of battle changes', () => {
    const f = force('Red Host', 'red', unit('Guard', 200));
    const b = battle();
    loadForce(b.sides[0], f, undefined, DEFAULT_SETTINGS);
    reformat(b, FORMATS.find((x) => x.label === '2 v AI')!);
    expect(b.sides.map((x) => [x.forceId, x.team, !!x.ai])).toEqual([[f.id, 'A', false], [undefined, 'A', false], [undefined, 'B', true]]);
    expect(new Set(b.sides.map((x) => x.id)).size).toBe(3);
  });
});

describe('starting a battle', () => {
  it('needs an army, unless it is a practice game', () => {
    const b = battle();
    expect(startProblem(b, undefined, [])).toBe('Pick a force first.');
    b.practice = true;
    expect(startProblem(b, undefined, [])).toBeUndefined();
  });

  it('refuses the same faction, or the same force, on both sides of a sector battle', () => {
    const c = campaign();
    const one = force('Red Host', 'red', unit('Guard', 200));
    const two = force('Red Vanguard', 'red', unit('Scouts', 200));
    const blue = force('Blue Host', 'blue', unit('Line', 200));
    const b = battle();
    atSector(b, c, [one, blue], DEFAULT_SETTINGS, 'fort', 'red');
    expect(startProblem(b, c, [one, two, blue])).toBeUndefined();
    loadForce(b.sides[1], two, undefined, DEFAULT_SETTINGS);
    expect(startProblem(b, c, [one, two, blue])).toMatch('Both sides are Red');
    loadForce(b.sides[1], one, undefined, DEFAULT_SETTINGS);
    expect(startProblem(b, c, [one, two, blue])).toMatch('on two sides');
  });
});

describe('the size of the enemy army', () => {
  const red = force('Red Host', 'red', unit('Guard', 450), unit('Scouts', 300));
  const blue = force('Blue Host', 'blue', unit('Line', 500));

  it('matches every army loaded in the Nexus Crisis', () => {
    const c = campaign();
    c.crisis = { round: 2, lord: 'x', sectorId: 'wild' } as never;
    const b = battle('2 v AI');
    atCrisis(b, c, [red, blue], DEFAULT_SETTINGS);
    expect(enemyPoints(b, b.sides[2], c, [red, blue])).toBe(1250);
  });

  it('is the garrison for a sector, the raiders for a raid, and the table’s points with nothing loaded', () => {
    const c = campaign();
    const b = battle('1 v AI');
    atSector(b, c, [red], DEFAULT_SETTINGS, 'wild', 'red');
    expect(enemyPoints(b, b.sides[1], c, [red])).toBe(900);
    b.raid = true;
    expect(enemyPoints(b, b.sides[1], c, [red])).toBe(red.startingSupply);
    const plain = battle('1 v AI');
    plain.points = 1200;
    expect(enemyPoints(plain, plain.sides[1], undefined, [])).toBe(1200);
  });
});

it('makes an Echo army close to the points asked for, with names you can tell apart', () => {
  const b = battle('1 v AI');
  echoArmy(b, b.sides[1], undefined, echoesBook([]), 1000, mulberry32(7));
  expect(b.sides[1].name).toBe('Void Echoes');
  expect(sidePoints(b.sides[1])).toBeGreaterThan(700);
  expect(sidePoints(b.sides[1])).toBeLessThanOrEqual(1000);
  const names = b.sides[1].units.map((u) => u.name);
  expect(new Set(names).size).toBe(names.length);
});

it('a practice game over a sector changes nothing on the map', () => {
  const c = campaign();
  const red = force('Red Host', 'red', unit('Guard', 200));
  const b = battle();
  atSector(b, c, [red], DEFAULT_SETTINGS, 'fort', 'red');
  expect(sectorGame(b, c, [red])).toBeDefined();
  b.practice = true;
  expect(sectorGame(b, c, [red])).toBeUndefined();
});

describe('sector defences', () => {
  it('lists the buildings that matter at the table, and a jammer next door', () => {
    const c = campaign();
    expect(sectorDefences(c, 'fort').map((d) => [d.id, d.from])).toEqual([['artillery', undefined], ['jammer', 'next']]);
    expect(sectorDefences(c, 'away')).toEqual([]);
    const red = force('Red Host', 'red', unit('Guard', 200));
    const b = battle();
    atSector(b, c, [red], DEFAULT_SETTINGS, 'fort', 'red');
    expect(b.sides.map((x) => jammed(b, x, c))).toEqual([true, false]);
  });
});

describe('Strategic Assets and free manipulations', () => {
  const spent = (id: string, asset: string, factionId = 'red', round = 2) => ({ id, asset, factionId, round, date: '' });

  it('gives them to the faction’s first side once, and to one battle only', () => {
    const c = campaign();
    c.sectors.push(sector('port', 12, { owner: 'red', benefit: 'spacePort' }));
    c.assetsSpent = [spent('1', 'manipulation'), spent('2', 'rerolls'), spent('3', 'forcedMarch'), spent('4', 'reserve', 'blue'), spent('5', 'tie', 'red', 1)];
    const red = force('Red Host', 'red', unit('Guard', 200));
    const b = battle('1 v AI');
    loadForce(b.sides[0], red, undefined, DEFAULT_SETTINGS);
    addExtras(b, c, [red]);
    addExtras(b, c, [red]);
    expect(b.sides[0].assets!.map((a) => a.key)).toEqual(['manipulation', 'rerolls']);
    expect(b.sides[0].manipulations.map((m) => m.text)).toEqual([`${MANIPULATION_PREFIX}: any (Militarized Space Port)`, `${MANIPULATION_PREFIX}: any (Covert support)`]);
    settleAssets(b, c);
    expect(c.assetsSpent!.map((a) => a.battleId)).toEqual(['b', 'b', undefined, undefined, undefined]);
    const later = { ...battle('1 v AI'), id: 'b2' };
    loadForce(later.sides[0], red, undefined, DEFAULT_SETTINGS);
    addExtras(later, c, [red]);
    expect(later.sides[0].assets).toEqual([]);
  });

  it('does not pile up a Space Port manipulation kept from an earlier zone battle', () => {
    const c = campaign();
    c.sectors.push(sector('port', 12, { owner: 'red', benefit: 'spacePort' }));
    const red = force('Red Host', 'red', unit('Guard', 200));
    red.nexus!.pending = [`${MANIPULATION_PREFIX}: any (Militarized Space Port)`];
    const b = battle('1 v AI');
    loadForce(b.sides[0], red, undefined, DEFAULT_SETTINGS);
    addExtras(b, c, [red]);
    expect(b.sides[0].manipulations).toHaveLength(1);
  });

  it('spends only the ticked assets in a zone or quick battle, and Covert support', () => {
    const c = campaign();
    c.assetsSpent = [spent('1', 'manipulation'), spent('2', 'rerolls'), spent('3', 'reserve')];
    const red = force('Red Host', 'red', unit('Guard', 200));
    const b = battle('1 v AI');
    loadForce(b.sides[0], red, undefined, DEFAULT_SETTINGS);
    addExtras(b, c, [red]);
    b.auto = { winner: 'A', dealt: {} };
    b.sides[0].assets![1].rolled = 1;
    settleAssets(b, c);
    expect(c.assetsSpent!.map((a) => a.battleId)).toEqual(['b', 'b', undefined]);
  });

  it('counts a re-roll at a time, and an older ticked one as both', () => {
    expect(assetUses('rerolls')).toBe(2);
    expect(assetTicked({ key: 'rerolls', used: false, rolled: 1 })).toBe(1);
    expect(assetTicked({ key: 'rerolls', used: true })).toBe(2);
    expect(assetTicked({ key: 'mission', used: false })).toBe(0);
  });

  it('reach the battles set up from orders, a band and a meeting', () => {
    const c = campaign();
    c.sectors.push(sector('port', 12, { owner: 'red', benefit: 'spacePort' }));
    c.assetsSpent = [spent('1', 'rerolls')];
    const red = force('Red Host', 'red', unit('Guard', 200));
    const blue = force('Blue Host', 'blue', unit('Line', 200));
    const attack = attackBattle(c, { email: '', forceId: red.id, factionId: 'red', sectorId: 'fort', defender: 'blue', flags: [] }, [red, blue], [], DEFAULT_SETTINGS, () => 0.5);
    const band = bandBattle(c, { id: 'm', name: 'Reavers', strength: 500, sectorId: 'fort' } as Marauder, 'red', [red], [], DEFAULT_SETTINGS, () => 0.5);
    const meet = meetingBattle(c, { key: 'k', sides: [red.id, blue.id], sectorId: 'fort' } as Meeting, [red, blue], DEFAULT_SETTINGS, () => 0.5);
    for (const b of [attack, band, meet]) {
      const side = b.sides.find((x) => x.forceId === red.id)!;
      expect(side.assets?.map((a) => a.key)).toEqual(['rerolls']);
      expect(side.manipulations.map((m) => m.text)).toEqual([`${MANIPULATION_PREFIX}: any (Militarized Space Port)`]);
    }
  });
});

describe('a game night table', () => {
  const table = (more: Partial<NightTable>): NightTable =>
    ({ kind: 'ai', factions: ['red'], points: 900, mission: { ...STANDARD_MISSION, id: 'x', name: 'Breakthrough' }, notes: ['Held open'], ...more });
  const red = force('Red Host', 'red', unit('Guard', 200));
  const blue = force('Blue Host', 'blue', unit('Line', 200));
  const at = (t: NightTable) => atTable(t, 'b', '', campaign(), [red, blue], DEFAULT_SETTINGS, () => 0);

  it('carries the mission, points, sides, raid and notes', () => {
    const b = at(table({ sectorId: 'wild', forceId: red.id, raid: true, foe: 'The garrison' }));
    expect(b).toMatchObject({ points: 900, raid: true, sectorId: 'wild', attacker: 'A', brief: ['Held open.'], mission: { name: 'Breakthrough' } });
    expect(b.sides.map((x) => [x.name, !!x.ai])).toEqual([['Red Host', false], ['The garrison', true]]);
  });

  it('sets up a skirmish and a Marauder table without a sector', () => {
    const duel = at(table({ kind: 'skirmish', factions: ['blue', 'red'] }));
    expect(duel.sides.map((x) => x.forceId)).toEqual([blue.id, red.id]);
    const band = at(table({ kind: 'marauder', sectorId: 'wild', foe: 'Raiders' }));
    expect(band.sectorId).toBeUndefined();
    expect(band.sides[1].name).toBe('Raiders');
  });

  it('picks my own force when the faction has several', () => {
    const second = force('Red Reserve', 'red', unit('Guard', 200));
    const t = table({ kind: 'skirmish', factions: ['red', 'blue'] });
    const pick = (mine: string[]) => atTable(t, 'b', '', campaign(), [red, second, blue], DEFAULT_SETTINGS, () => 0, mine).sides.map((x) => x.forceId);
    expect(pick([second.id])).toEqual([second.id, blue.id]);
    expect(pick([])).toEqual([red.id, blue.id]);
  });
});

it('hands the agenda tallies to the report', () => {
  const red = force('Red Host', 'red', unit('Guard', 200));
  const b = battle('1 v AI');
  loadForce(b.sides[0], red, undefined, DEFAULT_SETTINGS);
  b.sides[0].agendas = [{ name: 'Hold the line', count: 2, done: true }];
  const blank = { units: {}, agendas: [] } as unknown as BattleInput;
  expect(wizardPrefill(b, b.sides[0].id, blank, red)).toMatchObject({ agendas: ['Hold the line'], agendaTally: [{ name: 'Hold the line', count: 2, done: true }] });
});
