import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Unit, Weapon } from '../model/types';
import { normalizeBook } from '../armyforge/book';
import { newUnit } from '../model/factory';
import { BOON_TIERS, SORTIE, SORTIE_BOONS, type SortieBoonId, type SortieBoonTier } from './downtimeData';
import {
  actingSquad, autoStep, createRun, echoShots, giveOrder, gunReach, hpOf, maxOf, nextSlots, nextTurn, partyLine, slotOf, skillsOf, skillTargets,
  squadByKey, startCombat, startRound, type SortieFightKind, type SortieRun, type SortieSquad,
} from './sortie';
import { foresee } from './sortieReport';
import { packSortie, readSortie } from './sortieSave';

// The boons that change how a party fights: who acts first, who charges, who is shot at, what follows a kill.

const book = normalizeBook(JSON.parse(readFileSync('armies/void-echoes.gf.json', 'utf8')));
const gun = (name: string, range: number, attacks: number, count: number, rules: string[] = []): Weapon =>
  ({ id: name, name, range, attacks, count, rules, traits: [] });
const party = (): Unit[] => [
  newUnit({ id: 'zerk', name: 'Berserkers', category: 'Infantry', size: 5, quality: 3, defense: 4, points: 130, weapons: [gun('Great Axes', 0, 3, 5, ['AP(1)'])] }),
  newUnit({ id: 'inf', name: 'Troopers', category: 'Infantry', size: 10, quality: 4, defense: 4, points: 120, weapons: [gun('Rifles', 24, 1, 10), gun('CCW', 0, 1, 10)] }),
  newUnit({ id: 'tank', name: 'Tank', category: 'Vehicle/Monster', size: 1, tough: 6, quality: 4, defense: 2, points: 210, weapons: [gun('Pistol cannon', 12, 6, 1, ['AP(2)'])] }),
];

const TIER: SortieBoonTier[] = ['Common', 'Rare', 'Legendary'];
/** A fight about to start its first round, the party holding a boon at a level. */
function fight(id: SortieBoonId | null, level = 1, seed = 5, scale = 1): SortieRun {
  const run = createRun(party(), seed);
  run.scale = { fight: scale };
  if (id) { run.boons = [id]; run.boonTier = { [id]: TIER[level - 1] }; }
  startCombat(run, book, 'fight');
  return run;
}
const front = (run: SortieRun) => partyLine(run.combat!)[0];
/** Play on until the game waits on this unit's order (or the fight ends). */
function until(run: SortieRun, key: string): boolean {
  for (let i = 0; i < 400 && !run.combat!.over; i++) {
    if (run.combat!.need === 'order' && actingSquad(run)?.key === key) return true;
    autoStep(run, book);
  }
  return false;
}
/** Leave one Echo squad on the field, at a distance and with these wounds a model. */
function lone(run: SortieRun, dist: number, hp?: number): SortieSquad {
  const c = run.combat!;
  c.enemies = [c.enemies[0]];
  const e = c.enemies[0];
  e.arrives = undefined;
  e.dist = dist;
  if (hp !== undefined) e.models.forEach((m, i) => (m.hp = i ? 0 : hp));
  c.queue = c.queue.filter((t) => t.key === e.key || t.key.startsWith('p'));
  return e;
}

describe('boons that change how the party fights', () => {
  it('the reworked boons still come at every rarity a save may hold them at', () => {
    for (const id of ['salvo', 'relay', 'packs', 'ward', 'drill', 'rotation', 'momentum'] as const) expect(Object.keys(SORTIE_BOONS[id].tiers)).toEqual(BOON_TIERS);
    for (const id of ['finisher', 'decoy', 'riposte']) expect(SORTIE.unlocks[id]).toBeDefined();
  });

  it('Battle Drill: the Front (then the Middle too) acts before every Echo; Blitz puts the whole party first in round 1', () => {
    for (let seed = 1; seed <= 25; seed++) {
      expect(fight('drill', 1, seed).combat!.queue[0].key).toBe('p0');
      expect(fight('drill', 3, seed).combat!.queue.slice(0, 2).map((t) => t.key).sort()).toEqual(['p0', 'p1']);
      expect(fight('blitz', 3, seed).combat!.queue.slice(0, 3).every((t) => t.key.startsWith('p'))).toBe(true);
      const run = fight('drill', 2, seed, 3);
      while (!run.combat!.over && run.combat!.round < 2) autoStep(run, book);
      if (!run.combat!.over && run.combat!.need === 'start') expect(run.combat!.queue[0].key).toBe(front(run).key);
    }
    // For three rounds: after that an Echo may go before the Front again.
    const echoFirst = new Set<number>();
    for (let seed = 1; seed <= 40; seed++) {
      const run = fight('drill', 2, seed, 3);
      for (let i = 0; i < 600 && !run.combat!.over; i++) {
        const c = run.combat!;
        if (c.need === 'start' && !c.queue[0].key.startsWith('p')) echoFirst.add(c.round);
        autoStep(run, book);
      }
    }
    expect(Math.min(...echoFirst)).toBe(4);
  });

  it('Opening Salvo: guns reach a step further in round 1, then every distance, then for two rounds', () => {
    const reach = (level: number, round: number) => {
      const run = fight(level ? 'salvo' : null, level);
      run.combat!.round = round;
      const tank = run.combat!.party[2];
      return gunReach(run, tank, tank.models[0].guns.find((g) => !g.melee)!);
    };
    expect([reach(0, 1), reach(1, 1), reach(1, 2)]).toEqual([0, 0, 0]);
    expect([reach(2, 1), reach(2, 2)]).toEqual([3, 0]);
    expect([reach(3, 2), reach(3, 3)]).toEqual([3, 0]);
    const run = fight('salvo', 1);
    const inf = run.combat!.party[1];
    const rifle = inf.models[0].guns.find((g) => !g.melee)!;
    expect(gunReach(run, inf, rifle)).toBe(2);
    run.combat!.round = 2;
    expect(gunReach(run, inf, rifle)).toBe(1);
  });

  it('Vox Relay: a squad the Middle unit shoots is marked, this round and next', () => {
    let marked = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const run = fight('relay', 1, seed, 3);
      const e = lone(run, 1);
      if (!until(run, 'p1') || run.combat!.round > 1) continue;
      const hp = hpOf(e);
      giveOrder(run, 'shoot', e.key);
      if (hpOf(e) < hp && run.combat!.round === 1) { expect(e.status.mark).toBe(2); marked++; }
    }
    expect(marked).toBeGreaterThan(5);
  });

  it('Jump Packs (Rare): the Middle unit can charge, and swaps places with the Front', () => {
    const plain = fight('packs', 1);
    until(plain, 'p1');
    expect(skillsOf(plain).find((s) => s.id === 'charge')!.blocked).toBeTruthy();
    const run = fight('packs', 2, 5, 3);
    const e = lone(run, 3);
    expect(until(run, 'p1')).toBe(true);
    const [mid, was] = [squadByKey(run.combat!, 'p1')!, front(run).key];
    expect(slotOf(mid)).toBe(1);
    const sk = skillsOf(run).find((s) => s.id === 'charge')!;
    expect(skillTargets(run, sk)).toContain(e.key);
    const round = run.combat!.round;
    giveOrder(run, 'charge', e.key);
    if (run.combat!.round === round) expect(partyLine(run.combat!).slice(0, 2).map((p) => p.key)).toEqual(['p1', was]);
    expect(run.combat!.log.some((l) => l.text.includes('leap past'))).toBe(true);
  });

  it('Echo-Ward: one attack a fight leaves the last model up on 1 wound; at Legendary, one for each unit', () => {
    const saves = (level: number) => {
      let most = 0;
      for (let seed = 1; seed <= 30; seed++) {
        const run = fight('ward', level, seed, 6);
        while (!run.combat!.over) autoStep(run, book);
        const n = run.combat!.log.filter((l) => l.text.startsWith('Echo-Ward')).length;
        expect(n).toBe(run.combat!.warded?.length ?? 0);
        most = Math.max(most, n);
      }
      return most;
    };
    expect(saves(1)).toBe(1);
    expect(saves(3)).toBeGreaterThan(1);
  });

  it('Rotation Drill: a unit that stands fast keeps the Front for the next round, once told', () => {
    const run = fight('rotation', 2, 5, 3);
    expect(until(run, 'p0')).toBe(true);
    expect(nextSlots(run.combat!).p0).toBe(2);
    giveOrder(run, 'stand');
    expect(run.combat!.need).toBe('order');
    expect(nextSlots(run.combat!).p0).toBe(0);
    expect(skillsOf(run).some((s) => s.id === 'stand')).toBe(false);
    giveOrder(run, 'atwill');
    while (run.combat!.round === 1 && !run.combat!.over) autoStep(run, book);
    expect(run.combat!.over).toBeUndefined();
    expect(front(run).key).toBe('p0');
    expect(run.combat!.upFront).toBe('p0');
  });

  it('Momentum: finishing a squad off gives another attack at will, once a fight at Common', () => {
    const run = fight('momentum', 1, 5, 3);
    const c = run.combat!;
    const extra = structuredClone(c.enemies[0]);
    const e = lone(run, 1, 1);
    c.enemies.push({ ...extra, key: 'e9', dist: 1, arrives: undefined });
    while (c.need !== 'order' || actingSquad(run)?.key !== 'p0') { if (c.need === 'start') startRound(run); else if (c.need === 'next') nextTurn(run); else giveOrder(run, 'regroup'); }
    giveOrder(run, 'melee', e.key);
    expect(hpOf(e)).toBe(0);
    expect(c.log.filter((l) => l.text.startsWith('Momentum'))).toHaveLength(1);
    expect(c.fx!.some((f) => f.from === 'p0' && f.to === 'e9')).toBe(true);
    for (let seed = 1; seed <= 15; seed++) {
      const r = fight('momentum', 1, seed);
      while (!r.combat!.over) autoStep(r, book);
      expect(r.combat!.log.filter((l) => l.text.startsWith('Momentum')).length).toBeLessThan(2);
    }
  });

  it('Finish Them: hits a squad at half strength more often', () => {
    const dealt = (id: SortieBoonId | null) => {
      let n = 0;
      for (let seed = 1; seed <= 120; seed++) {
        const run = fight(id, 1, seed);
        const e = lone(run, 1, 30);
        startRound(run);
        if (!until(run, 'p1') || run.combat!.round > 1) continue;
        const hp = hpOf(e);
        giveOrder(run, 'shoot', e.key);
        n += hp - hpOf(e);
      }
      return n;
    };
    expect(dealt('finisher')).toBeGreaterThan(dealt(null) * 1.05);
  });

  it('Bright Colours: Echo shots that can reach the Front go nowhere else', () => {
    let shots = 0;
    let others = 0;
    for (let seed = 1; seed <= 40; seed++) for (const id of ['decoy', null] as const) {
      const run = fight(id, 1, seed, 2);
      for (let i = 0; i < 300 && !run.combat!.over; i++) {
        const c = run.combat!;
        const e = c.need === 'next' ? squadByKey(c, c.queue[0].key) : undefined;
        if (!e?.echo || e.intent !== 'shoot' || !e.models.every((m) => echoShots(run, e, m).some((x) => slotOf(x.t) === 0))) { autoStep(run, book); continue; }
        const f = front(run).key;
        const from = c.fxSeq ?? 0;
        nextTurn(run);
        const at = (c.fx ?? []).filter((x) => x.n > from && x.from === e.key && !x.melee && !x.sure && !x.mended);
        if (id) { shots += at.length; expect(at.every((x) => x.to === f)).toBe(true); } else others += at.filter((x) => x.to !== f).length;
      }
    }
    expect(shots).toBeGreaterThan(5);
    expect(others).toBeGreaterThan(0);
  });

  it('Riposte: the Front strikes back once a fight at a squad that fights it', () => {
    let n = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const run = fight('riposte', 2, seed, 2);
      let rounds = 0;
      while (!run.combat!.over) {
        const round = run.combat!.round;
        const was = run.combat!.log.length;
        while (!run.combat!.over && run.combat!.round === round) autoStep(run, book);
        const back = run.combat!.log.slice(was).filter((l) => l.text.includes('(riposte)')).length;
        expect(back).toBeLessThan(3);
        if (back) rounds++;
      }
      expect(rounds).toBeLessThan(2);
      n += rounds;
    }
    expect(n).toBeGreaterThan(10);
  });

  it('a run with every boon plays to its end the same after a save in the middle', () => {
    const ids = (Object.keys(SORTIE_BOONS) as SortieBoonId[]).filter((id) => !SORTIE_BOONS[id].curse);
    for (const tier of TIER) {
      const run = createRun(party(), 11);
      run.scale = { fight: 6 };
      run.boons = [...ids];
      run.boonTier = Object.fromEntries(ids.map((id) => [id, SORTIE_BOONS[id].tiers[tier] ? tier : Object.keys(SORTIE_BOONS[id].tiers)[0]])) as SortieRun['boonTier'];
      run.boonUnit = Object.fromEntries(ids.filter((id) => SORTIE_BOONS[id].unit).map((id) => [id, 0]));
      startCombat(run, book, 'fight');
      for (let i = 0; i < 6; i++) autoStep(run, book);
      const again = readSortie(packSortie(run))!;
      for (const r of [run, again]) for (let i = 0; i < 2000 && !r.combat!.over; i++) autoStep(r, book);
      expect(run.combat!.over).toBeDefined();
      expect(again.combat!.log).toEqual(run.combat!.log);
      for (const p of run.combat!.party) expect(hpOf(p)).toBeLessThanOrEqual(maxOf(p));
    }
  });

  it('every boon at every rarity plays out in every kind of fight, for shooters, brawlers and a mixed party', () => {
    const [zerk, inf, tank] = party();
    const rifles = { ...inf, weapons: inf.weapons.filter((w) => w.range) };
    const parties: Unit[][] = [party(), [rifles, { ...rifles, id: 'inf2' }, tank], [zerk, { ...zerk, id: 'zerk2' }, { ...inf, weapons: inf.weapons.filter((w) => !w.range) }]];
    const kinds: [SortieFightKind, boolean][] = [['fight', false], ['fight', true], ['elite', false], ['boss', false]];
    let n = 0;
    for (const id of Object.keys(SORTIE_BOONS) as SortieBoonId[]) for (const tier of TIER) {
      if (!SORTIE_BOONS[id].tiers[tier]) continue;
      for (const [k, units] of parties.entries()) {
        const [kind, ambush] = kinds[n % kinds.length];
        const run = createRun(units, 900 + n++);
        run.scale = { fight: 1.5, elite: 1.5, boss: 1.5 };
        // As a save from before boons were reworked has it: the boon alone.
        run.boons = [id];
        run.boonTier = { [id]: tier };
        if (SORTIE_BOONS[id].unit) run.boonUnit = { [id]: 0 };
        startCombat(run, book, kind, kind === 'elite' ? 'armoured' : undefined, ambush);
        // One unit starts Shaken.
        for (const m of run.combat!.party[n % 3].models) m.shaken = true;
        const name = `${id} ${tier}, party ${k}, ${kind}`;
        for (let i = 0; i < 3000 && !run.combat!.over; i++) {
          const c = run.combat!;
          const e = c.need === 'next' ? squadByKey(c, c.queue[0].key) : undefined;
          const at = c.fxSeq ?? 0;
          const says = e?.echo ? foresee(run, e) : undefined;
          if (says) nextTurn(run); else autoStep(run, book);
          const fx = (c.fx ?? []).filter((f) => f.n > at && f.from === e?.key && !f.sure && !f.mended);
          if (says?.kind === 'melee') expect(fx.every((f) => f.melee && f.to === says.at), `${name}: ${says.text}`).toBe(true);
          if (says?.kind === 'shoot') expect(fx.length > 0 && fx.every((f) => !f.melee), `${name}: ${says.text}`).toBe(true);
          if (says?.kind === 'advance' || says?.kind === 'waiting') expect(fx.length, `${name}: ${says.text}`).toBe(0);
          for (const s of [...c.party, ...c.enemies]) for (const m of s.models) expect(m.hp >= 0 && m.hp <= m.max && s.shield >= 0, `${name}: ${s.name} ${m.hp}/${m.max}`).toBe(true);
        }
        expect(run.combat!.over, name).toBeDefined();
      }
    }
  }, 60000);
});
