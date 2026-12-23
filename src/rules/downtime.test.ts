import { ZONE_REWARDS } from './zone/rewards';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Campaign } from '../model/types';
import { newForce, newUnit } from '../model/factory';
import { applyExpedition, bringHome, broughtHome, expeditionsLeft, setOut, checkOdds, declinePatrol, scanSite, rollPatrolEnemy, chooseOption, currentEncounter, DEFAULT_NAMES, expeditionNames, fillNames, headHome, pressOn, scaledReward, squadBonus, startExpedition } from './downtime';
import { EXPEDITION, SOLO_PATROL } from './downtimeData';
import { EXPEDITION_SITES } from './expeditionSites';
import { emptyUnitBattle, participationXp, resolveBattle, rewardRows, type BattleInput } from './battle';
import { STANDARD_MISSION } from './missions';
import { patrolBattle, wizardPrefill } from './tracker';
import { PARTICIPATION_XP } from './data';
import { markUnitsUsed, unitsUsed } from './nexus';
import { busyReason, freeUnits } from './tasks';

// A rand that returns the given values in turn, then the last one forever.
const seq = (...xs: number[]) => {
  let i = 0;
  return () => xs[Math.min(i++, xs.length - 1)];
};
const roll = (n: number) => (n - 1) / 6 + 0.01; // rand value giving a D6 of n

const hulk = (rand = () => 0.5) => startExpedition('hulk', ['a', 'b', 'c', 'd'], rand);

describe('expeditions', () => {
  it('starts with a squad of three and three encounters from the site', () => {
    const e = hulk();
    expect(e.squad).toEqual(['a', 'b', 'c']);
    expect(e.deck).toHaveLength(EXPEDITION.encounters);
    const ids = EXPEDITION_SITES[0].encounters.map((x) => x.id);
    for (const id of e.deck) expect(ids).toContain(id);
    expect(new Set(e.deck).size).toBe(e.deck.length);
    expect(currentEncounter(e)?.id).toBe(e.deck[0]);
    expect(() => startExpedition('nope', [])).toThrow();
  });

  it('has ten encounters a site, each in four variants with a way through, using only known name tokens', () => {
    for (const site of EXPEDITION_SITES) {
      expect(site.encounters).toHaveLength(10);
      expect(new Set(site.encounters.map((x) => x.id)).size).toBe(10);
      const tokens = [site.finish.text];
      for (const enc of site.encounters) {
        expect(enc.variants).toHaveLength(4);
        for (const v of enc.variants) {
          expect(v.choices.length).toBeGreaterThanOrEqual(2);
          tokens.push(v.title, v.text);
          for (const c of v.choices) {
            if (c.check) expect(c.lose).not.toBe('');
            tokens.push(c.label, c.win, c.lose);
          }
        }
      }
      for (const t of tokens) for (const [, k] of t.matchAll(/\{(\w+)\}/g)) expect(Object.keys(DEFAULT_NAMES)).toContain(k);
    }
  });

  it("fills an expedition's text with the force's own names, or plain words without a campaign", () => {
    const f = newForce('1st Warhost');
    f.faction = 'Battle Brothers';
    f.units.push(newUnit({ id: 'a', name: 'Magnus', xp: 9 }), newUnit({ id: 'b', name: 'Iron-Wake Guard' }), newUnit({ id: 'z', name: 'Old Kal', status: 'removed' }));
    const solo = expeditionNames(f, undefined, ['a'], () => 0);
    expect(solo).toMatchObject({ force: '1st Warhost', faction: 'Battle Brothers', unit: 'Magnus', other: 'Magnus', hero: 'Magnus', fallen: 'Old Kal', home: 'home', rival: 'a rival warband' });
    f.nexus = { factionId: 'f1', permanentTables: [], tempTables: [], traitTokens: 0, pending: [] };
    const c = {
      id: 'c', name: 'Nexus War', updatedAt: '', log: [],
      factions: [{ id: 'f1', name: "Emperor's Spears", warlord: { name: 'Lord Vex' } }, { id: 'f2', name: 'Red Maw' }],
      sectors: [
        { id: 'h', name: 'Bastion', type: 'home', owner: 'f1', q: 0, r: 0 },
        { id: 'p', name: 'Kethra', type: 'planet', owner: 'f1', q: 5, r: 0 },
        { id: 'n', name: 'Gloam', type: 'void', q: 1, r: 0 },
        { id: 'x', name: 'Far Reach', type: 'void', q: 6, r: 0 },
        { id: 'r', name: 'Maw Prime', type: 'home', owner: 'f2', q: 9, r: 0 },
      ],
    } as unknown as Campaign;
    const n = expeditionNames(f, c, ['a', 'b'], () => 0);
    expect(n).toMatchObject({ faction: "Emperor's Spears", army: 'Battle Brothers', home: 'Bastion', world: 'Kethra', near: 'Gloam', rival: 'Red Maw', rivalWorld: 'Maw Prime', unit: 'Magnus', other: 'Iron-Wake Guard', hero: 'Lord Vex', campaign: 'Nexus War' });
    expect(fillNames('A beacon from {world} points to {near}, past {nobody}.', n)).toBe('A beacon from Kethra points to Gloam, past {nobody}.');
    expect(fillNames('Word from {home}.')).toBe('Word from home.');
    const e = startExpedition('hulk', ['a'], () => 0, n);
    expect(e.names?.home).toBe('Bastion');
  });

  it('scans one of the six sites at random, and recording an Expedition there uses the scan up', () => {
    expect(EXPEDITION_SITES).toHaveLength(6);
    expect(new Set(EXPEDITION_SITES.map((x) => x.id)).size).toBe(6);
    expect(EXPEDITION_SITES.map((_, i) => scanSite(() => (i + 0.5) / 6))).toEqual(EXPEDITION_SITES.map((x) => x.id));
    const f = newForce('Test');
    f.units.push(newUnit({ id: 'a', name: 'Alpha' }));
    f.nexus = { factionId: 'f', permanentTables: [], tempTables: [], traitTokens: 0, pending: [], expeditionScan: 'forge' };
    const e = startExpedition('forge', ['a']);
    e.phase = 'done';
    applyExpedition(f, e, '2026-10-30', () => 'x');
    expect(f.nexus.expeditionScan).toBeUndefined();
  });

  it('draws a variant for each encounter', () => {
    const e = hulk(() => 0.99);
    expect(e.variants).toEqual([3, 3, 3]);
    const enc = EXPEDITION_SITES[0].encounters.find((x) => x.id === e.deck[0])!;
    expect(currentEncounter(e)?.title).toBe(fillNames(enc.variants[3].title));
    delete e.variants; // an expedition saved before variants meets the first
    expect(currentEncounter(e)?.title).toBe(fillNames(enc.variants[0].title));
  });

  it('gives bigger and more experienced squads a bonus, up to the cap', () => {
    expect(squadBonus([])).toBe(0);
    expect(squadBonus([newUnit({ xp: 0 })])).toBe(0);
    expect(squadBonus([newUnit({ xp: 0 }), newUnit({ xp: 0 })])).toBe(1);
    expect(squadBonus([newUnit({ xp: 40 })])).toBe(1); // level 3
    expect(squadBonus([newUnit({ xp: 20 }), newUnit({ xp: 20 }), newUnit({ xp: 20 })])).toBe(4); // three level 2s
    expect(squadBonus([newUnit({ xp: 200 }), newUnit({ xp: 200 }), newUnit({ xp: 200 })])).toBe(EXPEDITION.bonusCap);
  });

  it('makes harder checks harder, and the bonus help', () => {
    const tiers = ['safe', 'easy', 'medium', 'hard', 'heroic'] as const;
    for (let i = 1; i < tiers.length; i++) expect(checkOdds(tiers[i], 0)).toBeLessThan(checkOdds(tiers[i - 1], 0));
    for (const t of tiers.slice(1)) expect(checkOdds(t, 3)).toBeGreaterThan(checkOdds(t, 0));
    expect(checkOdds('safe', 0)).toBeCloseTo(5 / 6);
    expect(checkOdds('heroic', 0)).toBeLessThan(0.15);
    expect(checkOdds('heroic', EXPEDITION.bonusCap)).toBeGreaterThan(0.5);
  });

  it('scales XP, Supply and Materials with depth, not RP or shards', () => {
    expect(scaledReward({ xp: 1, supply: 25, rp: 1, us: 1 }, 0)).toEqual({ xp: 1, supply: 25, rp: 1, us: 1, materials: 0 });
    expect(scaledReward({ xp: 1, supply: 25, materials: 50 }, 1)).toEqual({ xp: 2, supply: 40, rp: 0, us: 0, materials: 75 });
    expect(scaledReward({ xp: 2, supply: 25 }, 2)).toEqual({ xp: 4, supply: 50, rp: 0, us: 0, materials: 0 });
  });

  it('pays a success, adds danger on a fail and more on a fumble', () => {
    // Force a medium check (3D6, 12+) onto the first encounter so the dice are known.
    const withMedium = () => {
      const e = hulk();
      const site = EXPEDITION_SITES[0];
      const enc = site.encounters.find((x) => x.id === e.deck[0])!;
      const v = enc.variants[e.variants![0]];
      const i = v.choices.findIndex((c) => c.check === 'medium');
      return { e, i: i >= 0 ? i : v.choices.findIndex((c) => !!c.check), check: v.choices[i >= 0 ? i : 0].check! };
    };
    const { e, i } = withMedium();
    const win = chooseOption(e, i, 0, () => roll(6))!;
    expect(win.success).toBe(true);
    expect(win.dice!.every((d) => d === 6)).toBe(true);
    expect(e.phase).toBe('crossroads');
    expect(e.danger).toBe(0);
    expect(e.log).toHaveLength(1);
    expect(e.log[0]).toMatch(/rolled 6\+6/);
    expect(chooseOption(e, i)).toBeUndefined(); // not at an encounter now

    const near = withMedium();
    const target = EXPEDITION.checks[near.check].target;
    const dice = EXPEDITION.checks[near.check].dice;
    // All dice show the same face, a little short of the target: a plain fail.
    const face = Math.floor((target - 1) / dice);
    const r = chooseOption(near.e, near.i, target - 1 - face * dice, () => roll(face))!;
    expect(r).toMatchObject({ success: false, fumble: false });
    expect(near.e.danger).toBe(EXPEDITION.failDanger);

    const fumble = withMedium();
    const f = chooseOption(fumble.e, fumble.i, 20, () => roll(1))!; // all 1s fail whatever the bonus
    expect(f).toMatchObject({ success: false, fumble: true });
    expect(fumble.e.danger).toBe(EXPEDITION.fumbleDanger);

    const short = withMedium();
    expect(chooseOption(short.e, short.i, 0, () => roll(2))!.fumble).toBe(true); // missed by a lot
  });

  it('heads home safely, or presses on into an ambush', () => {
    const home = hulk();
    chooseOption(home, 0, 0, () => roll(6));
    headHome(home);
    expect(home.phase).toBe('done');
    expect(home.finished).toBe(false);

    const deep = hulk();
    chooseOption(deep, 0, 0, () => roll(1));
    expect(deep.danger).toBe(EXPEDITION.fumbleDanger);
    // Press-on roll 1 (ambushed), pick the second squad unit, ambush roll 1 (scar), first scar.
    const r = pressOn(deep, seq(roll(1), 0.4, roll(1), 0))!;
    expect(r.ambush).toMatchObject({ unitId: 'b' });
    expect(r.ambush!.scar).toBeDefined();
    expect(deep.stage).toBe(1);
    expect(deep.phase).toBe('encounter');

    const lost = hulk();
    chooseOption(lost, 0, 0, () => roll(1));
    expect(pressOn(lost, seq(roll(1), 0, roll(6)))!.ambush).toEqual({ unitId: 'a' });
    const safe = hulk();
    chooseOption(safe, 0, 0, () => roll(1));
    expect(pressOn(safe, () => roll(6))!.ambush).toBeUndefined();
  });

  it('pays the site bonus for making it all the way', () => {
    const e = hulk();
    for (let i = 0; i < EXPEDITION.encounters; i++) {
      chooseOption(e, 0, 0, () => roll(6));
      if (i < EXPEDITION.encounters - 1) pressOn(e, () => roll(6));
    }
    expect(e.phase).toBe('done');
    expect(e.finished).toBe(true);
    expect(e.haul.us).toBeGreaterThanOrEqual(1);
  });

  it('pays XP, Supply, RP and shards to the force, with its injuries', () => {
    const f = newForce('Test');
    f.units.push(newUnit({ id: 'a', name: 'Alpha', xp: 0 }), newUnit({ id: 'b', name: 'Bravo', xp: 5 }), newUnit({ id: 'x', name: 'Home', xp: 0 }));
    const e = startExpedition('hulk', ['a', 'b']);
    e.squad = ['a', 'b', 'x'];
    e.haul = { xp: 2, supply: 45, rp: 2, us: 3, materials: 0 };
    e.injuries = [{ unitId: 'a', scar: 'Weakened Armor' }, { unitId: 'b' }];
    e.phase = 'done';
    let n = 0;
    const summary = applyExpedition(f, e, '2026-10-20', () => `id${n++}`);
    expect(f.units.map((u) => u.xp)).toEqual([2, 7, 2]);
    expect(f.units[0].scars.map((s) => s.name)).toEqual(['Weakened Armor']);
    expect(f.units[1].status).toBe('comatose');
    // Only Home came back unhurt, so a third of the haul comes home.
    expect(f.umbraShards).toBe(1);
    expect(f.ledger[f.ledger.length - 1]).toMatchObject({ rp: 1, supply: 15, us: 1, date: '2026-10-20' });
    expect(summary).toMatch(/^Expedition — Derelict Space Hulk: \+2 XP each.*\(1 of 3 units brought the haul home: 1\/3 of the \+45 Supply, \+2 RP, \+3 Umbra Shards found\)/);
    expect(summary).toMatch(/Bravo: Comatose/);
  });

  it('shares the haul out by the squad that comes home unhurt', () => {
    const e = startExpedition('hulk', ['a', 'b', 'c']);
    e.haul = { xp: 2, supply: 60, rp: 1, us: 3, materials: 100 };
    expect(broughtHome(e)).toEqual(e.haul);
    e.injuries = [{ unitId: 'c' }, { unitId: 'c', scar: 'Weakened Armor' }];
    expect(broughtHome(e)).toEqual({ xp: 2, supply: 40, rp: 1, us: 2, materials: 65 });
    const solo = startExpedition('hulk', ['a']);
    solo.haul = { ...e.haul };
    expect(broughtHome(solo)).toEqual({ xp: 2, supply: 20, rp: 0, us: 1, materials: 35 });
    solo.injuries = [{ unitId: 'a' }];
    expect(broughtHome(solo)).toEqual({ xp: 2, supply: 0, rp: 0, us: 0, materials: 0 });
  });

  it('names the bank its Materials went to instead of the bare amount', () => {
    const f = newForce('Test');
    f.units.push(newUnit({ id: 'a', name: 'Alpha', xp: 0 }));
    const e = startExpedition('hulk', ['a']);
    e.haul = { xp: 0, supply: 0, rp: 0, us: 0, materials: 300 };
    e.phase = 'done';
    expect(applyExpedition(structuredClone(f), e, '2026-10-20', () => 'x')).toMatch(/\+100 Materials \(1 of 3 units brought the haul home: 1\/3 of the \+300 Materials found\)$/);
    expect(applyExpedition(f, e, '2026-10-20', () => 'x', '+100 Materials to Vesta')).toBe('Expedition — Derelict Space Hulk: +100 Materials to Vesta (1 of 3 units brought the haul home: 1/3 of the +300 Materials found)');
  });
});

describe('solo patrols', () => {
  function setup() {
    const f = newForce('Test');
    const a = newUnit({ id: 'a', name: 'Alpha', xp: 0 });
    const c = newUnit({ id: 'c', name: 'Charlie', status: 'comatose' });
    f.units.push(a, c);
    const input: BattleInput = {
      date: '2026-10-20', opponent: 'Void Echoes', result: 'win', vsAi: true, agendas: [], myBp: 10, oppBp: 10, notes: '',
      table: '', agendaRp: 1, units: { a: { ...emptyUnitBattle(a), killXp: 2, marked: true }, c: emptyUnitBattle(c) }, rewards: {}, patrol: true,
    };
    return { f, input };
  }

  it('pays participation and kill XP and 1 RP: no reward rolls or Marked', () => {
    const { f, input } = setup();
    expect(rewardRows(input)).toEqual([]);
    expect(participationXp(input)).toBe(PARTICIPATION_XP);
    let n = 0;
    const out = resolveBattle(f, input, () => `id${n++}`);
    expect(f.units[0].xp).toBe(PARTICIPATION_XP + 2); // nothing for being Marked
    expect(out.rp).toBe(SOLO_PATROL.rp);
    expect(f.ledger[0].label).toMatch(/^Solo patrol vs/);
    expect(f.units[1].status).toBe('comatose'); // a patrol doesn't count as the battle a comatose unit sits out
    expect(f.battleLog![0].patrol).toBe(true);
  });

  it('pays the zone share of XP on the zone board', () => {
    const { f, input } = setup();
    let n = 0;
    const out = resolveBattle(f, { ...input, zone: 'quick' }, () => `id${n++}`);
    expect(f.units[0].xp).toBeCloseTo((PARTICIPATION_XP + 2) * ZONE_REWARDS.quick.xp);
    expect(out.rp).toBe(SOLO_PATROL.rp);
  });

  it('starts a 1 v AI battle with only the chosen units', () => {
    const f = newForce('Test');
    f.units.push(newUnit({ id: 'a', name: 'Alpha' }), newUnit({ id: 'b', name: 'Bravo' }), newUnit({ id: 'c', name: 'Charlie', status: 'comatose' }));
    const b = patrolBattle(STANDARD_MISSION, 'p', '2026-10-20', f, ['a', 'c'], DEFAULT_SETTINGS);
    expect(b.patrol).toBe(true);
    const me = b.sides.find((s) => !s.ai)!;
    expect(me.forceId).toBe(f.id);
    expect(me.units.map((u) => u.name)).toEqual(['Alpha']);
    expect(b.sides.some((s) => s.ai)).toBe(true);
    const { input } = setup();
    expect(wizardPrefill(b, me.id, { ...input, patrol: false }, f).patrol).toBe(true);
  });
});

describe('one fight per unit per round', () => {
  it('tracks the units used this round and frees them next round', () => {
    const f = newForce('Test');
    f.nexus = { factionId: 'A', permanentTables: [], tempTables: [], traitTokens: 0, pending: [] };
    const c = { id: 'c', name: 'C', updatedAt: '', round: 2, threat: 0, factions: [], sectors: [], log: [] } as unknown as Campaign;
    expect(unitsUsed(f, c)).toEqual([]);
    markUnitsUsed(f, c, ['a', 'b']);
    markUnitsUsed(f, c, ['b', 'c']);
    expect(unitsUsed(f, c)).toEqual(['a', 'b', 'c']);
    expect(unitsUsed(f, undefined)).toEqual([]);
    c.round = 3;
    expect(unitsUsed(f, c)).toEqual([]);
    markUnitsUsed(f, c, ['d']);
    expect(f.nexus.usedUnits).toEqual({ round: 3, ids: ['d'] });
  });

  it('forgets the first time round when the campaign goes back and plays the same rounds again', () => {
    const f = newForce('Test');
    f.units.push(newUnit({ id: 'a' }), newUnit({ id: 'b' }));
    f.nexus = { factionId: 'A', permanentTables: [], tempTables: [], traitTokens: 0, pending: [] };
    const at = (round: number, roundStarted: string) => ({ id: 'c', name: 'C', updatedAt: '', round, roundStarted, factions: [], sectors: [], log: [] }) as unknown as Campaign;
    markUnitsUsed(f, at(8, '2026-12-14'), ['a']);
    expect(unitsUsed(f, at(8, '2026-12-14'))).toEqual(['a']);
    expect(unitsUsed(f, at(8, '2026-12-28'))).toEqual([]);
    markUnitsUsed(f, at(8, '2026-12-28'), ['b']);
    expect(unitsUsed(f, at(8, '2026-12-28'))).toEqual(['b']);
    // Marks and tasks from before the day was noted don't count once the round has a start.
    f.nexus.usedUnits = { round: 7, ids: ['a'] };
    f.nexus.tasks = { round: 7, units: { a: 'recon' } };
    expect(unitsUsed(f, at(7, '2026-11-30'))).toEqual([]);
    expect(freeUnits(f, at(7, '2026-11-30')).map((u) => u.id)).toEqual(['a', 'b']);
  });
});

describe('solo patrol sightings', () => {
  it('finds an enemy between the patrol limits, in whole steps', () => {
    expect(rollPatrolEnemy(() => 0)).toBe(SOLO_PATROL.enemyMin);
    expect(rollPatrolEnemy(() => 0.9999)).toBe(SOLO_PATROL.enemyMax);
    for (let i = 0; i < 200; i++) {
      const p = rollPatrolEnemy();
      expect(p).toBeGreaterThanOrEqual(400);
      expect(p).toBeLessThanOrEqual(700);
      expect((p - SOLO_PATROL.enemyMin) % SOLO_PATROL.enemyStep).toBe(0);
    }
  });

  it('turning back gives each patrolling unit pity XP and logs it', () => {
    const f = newForce('Test');
    const a = { ...newUnit(), id: 'a', name: 'Alpha', status: 'active' as const, xp: 2 };
    const b = { ...newUnit(), id: 'b', name: 'Beta', status: 'active' as const, xp: 0 };
    const c = { ...newUnit(), id: 'c', name: 'Gamma', status: 'active' as const, xp: 0 };
    f.units = [a, b, c];
    const summary = declinePatrol(f, ['a', 'b'], 550, '2026-10-20', () => 'x');
    expect(f.units.map((u) => u.xp)).toEqual([2 + SOLO_PATROL.declineXp, SOLO_PATROL.declineXp, 0]);
    expect(summary).toContain('550 pts');
    expect(f.ledger[f.ledger.length - 1]).toMatchObject({ rp: 0, supply: 0, label: summary });
  });
});

describe('a saved expedition', () => {
  const setUp = () => {
    const f = newForce('1st Warhost');
    f.nexus = { factionId: 'f1', permanentTables: [], tempTables: [], traitTokens: 0, pending: [], expeditionScan: 'hulk' };
    for (const id of ['a', 'b', 'c', 'd']) f.units.push(newUnit({ id, name: id }));
    const c = { id: 'c', name: 'War', updatedAt: '', log: [], factions: [{ id: 'f1', name: 'A' }], sectors: [] } as unknown as Campaign;
    return { f, c };
  };

  it('keeps the squad out and counts against the faction from the moment it sets out', () => {
    const { f, c } = setUp();
    setOut(f, c, startExpedition('hulk', ['a', 'b'], () => 0.5));
    expect(f.nexus!.run?.squad).toEqual(['a', 'b']);
    expect(unitsUsed(f, c)).toEqual(['a', 'b']);
    expect(busyReason(f, c, 'a')).toBe('Out on an Expedition.');
    expect(busyReason(f, c, 'c')).toBeUndefined();
    expect(expeditionsLeft(f, [f], c)).toBe(EXPEDITION.perFaction - 1);
    // Not a second one on top.
    setOut(f, c, startExpedition('hulk', ['c'], () => 0.5));
    expect(f.nexus!.run?.squad).toEqual(['a', 'b']);
  });

  it('still keeps the squad out if the round ends before it comes home', () => {
    const { f, c } = setUp();
    setOut(f, c, startExpedition('hulk', ['a'], () => 0.5));
    f.nexus!.usedUnits = undefined;
    expect(freeUnits(f, c).map((u) => u.id)).toEqual(['b', 'c', 'd']);
  });

  it('is paid once', () => {
    const { f, c } = setUp();
    setOut(f, c, startExpedition('hulk', ['a'], () => 0.5));
    f.nexus!.run!.haul.xp = 2;
    expect(bringHome(f, c, '2026-01-01', () => 'l1')).not.toBeNull();
    expect(f.units[0].xp).toBe(2);
    expect(f.nexus!.run).toBeUndefined();
    expect(f.nexus!.expeditionScan).toBeUndefined();
    expect(expeditionsLeft(f, [f], c)).toBe(EXPEDITION.perFaction - 1);
    expect(bringHome(f, c, '2026-01-01', () => 'l2')).toBeNull();
    expect(f.units[0].xp).toBe(2);
  });

  it('gives each run its own id as it sets out', () => {
    const [a, b] = [startExpedition('hulk', ['a'], () => 0.5), startExpedition('hulk', ['a'], () => 0.5)];
    expect(a.id).toBeTruthy();
    expect(b.id).not.toBe(a.id);
  });

  it('pays nothing for a leftover copy of a run already recorded', () => {
    const { f, c } = setUp();
    c.sectors = [{ id: 's', name: 'S', owner: 'f1', type: 'home', bank: 0 }] as unknown as Campaign['sectors'];
    setOut(f, c, startExpedition('hulk', ['a'], () => 0.5));
    Object.assign(f.nexus!.run!.haul, { xp: 2, materials: 10 });
    const leftover = structuredClone(f.nexus!.run!);
    bringHome(f, c, '2026-01-01', () => 'l1');
    const after = structuredClone({ units: f.units, ledger: f.ledger, sectors: c.sectors });
    f.nexus!.run = leftover;
    expect(bringHome(f, c, '2026-01-02', () => 'l2')).toBe('paid');
    expect(f.nexus!.run).toBeUndefined();
    expect({ units: f.units, ledger: f.ledger, sectors: c.sectors }).toEqual(after);
  });

  it("doesn't bank a run's Materials the campaign already has", () => {
    const { f, c } = setUp();
    c.sectors = [{ id: 's', name: 'S', owner: 'f1', type: 'home', bank: 0 }] as unknown as Campaign['sectors'];
    setOut(f, c, startExpedition('hulk', ['a'], () => 0.5));
    Object.assign(f.nexus!.run!.haul, { xp: 2, materials: 10 });
    const unpaid = structuredClone(f);
    bringHome(f, c, '2026-01-01', () => 'l1');
    const banked = c.sectors[0].bank;
    expect(banked).toBeGreaterThan(0);
    bringHome(unpaid, c, '2026-01-01', () => 'l2');
    expect(c.sectors[0].bank).toBe(banked);
    expect(unpaid.units[0].xp).toBe(2);
  });

  it('pays two different runs both', () => {
    const { f, c } = setUp();
    for (const [n, unit] of [[1, 'a'], [2, 'b']] as const) {
      setOut(f, c, startExpedition('hulk', [unit], () => 0.5));
      f.nexus!.run!.haul.xp = 2;
      expect(bringHome(f, c, '2026-01-01', () => `l${n}`)).toMatchObject({ run: { squad: [unit] } });
    }
    expect([f.units[0].xp, f.units[1].xp]).toEqual([2, 2]);
  });
});
