import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Unit, Weapon } from '../model/types';
import { normalizeBook } from '../armyforge/book';
import { newUnit } from '../model/factory';
import { actingSquad, autoStep, createRun, giveOrder, nextTurn, onField, skillTargets, skillsOf, squadByKey, startCombat, startRound, type SortieRun } from './sortie';
import { blowText, fightReport, foresee, lastTurn, outlook } from './sortieReport';

// What a Sortie fight tells the player: forecasts close to the dice, and a summary that only says what happened.

const book = normalizeBook(JSON.parse(readFileSync('armies/void-echoes.gf.json', 'utf8')));

const gun = (name: string, range: number, attacks: number, count: number, rules: string[] = []): Weapon =>
  ({ id: name, name, range, attacks, count, rules, traits: [] });
const party = (): Unit[] => [
  newUnit({ id: 'zerk', name: 'Berserkers', category: 'Infantry', size: 5, quality: 3, defense: 4, points: 130, weapons: [gun('Great Axes', 0, 3, 5, ['AP(1)'])] }),
  newUnit({ id: 'inf', name: 'Troopers', category: 'Infantry', size: 10, quality: 4, defense: 4, points: 120, weapons: [gun('Rifles', 24, 1, 10), gun('CCW', 0, 1, 10)] }),
  newUnit({ id: 'tank', name: 'Tank', category: 'Vehicle/Monster', size: 1, tough: 6, quality: 4, defense: 2, points: 210, rules: ['Tough(6)', 'Impact(3)'], weapons: [gun('Cannon', 30, 1, 1, ['AP(2)', 'Blast(3)', 'Deadly(3)']), gun('Heavy MG', 30, 3, 1, ['AP(1)'])] }),
];

/** Play a fight, telling `before` when an Echo is about to act or a party unit waits on its order. */
function play(seed: number, scale: number, before?: (run: SortieRun) => void): SortieRun {
  const run = createRun(party(), seed);
  run.scale = { fight: scale };
  startCombat(run, book, 'fight');
  const c = run.combat!;
  for (let i = 0; i < 3000 && !c.over; i++) {
    before?.(run);
    if (!c.over) autoStep(run, book);
  }
  return run;
}

describe('forecasts', () => {
  it('an order’s forecast is close to what it does on average', () => {
    let said = 0;
    let did = 0;
    for (let seed = 1; seed <= 60; seed++) play(seed, 0.8, (run) => {
      const c = run.combat!;
      const me = c.need === 'order' && actingSquad(run);
      if (!me) return;
      const opts = skillsOf(run).filter((s) => s.reach && !s.wait && !s.blocked)
        .flatMap((sk) => skillTargets(run, sk).map((key) => ({ sk, key, n: outlook(run, me, sk, key) ?? 0 })));
      const best = opts.sort((a, b) => b.n - a.n)[0];
      if (!best) return;
      const from = c.fxSeq ?? 0;
      giveOrder(run, best.sk.id, best.key);
      said += best.n;
      did += (c.fx ?? []).filter((f) => f.n > from && f.from === me.key && f.to === best.key && !f.sure).reduce((n, f) => n + f.dmg, 0);
    });
    expect(did).toBeGreaterThan(200);
    expect(said / did).toBeGreaterThan(0.85);
    expect(said / did).toBeLessThan(1.15);
  });

  it('a charge’s forecast counts its impact hits', () => {
    let said = 0;
    let fists = 0;
    let did = 0;
    let n = 0;
    for (let seed = 1; seed <= 250; seed++) {
      const [zerk, inf, tank] = party();
      const run = createRun([tank, zerk, inf], seed);
      run.scale = { fight: 3 };
      startCombat(run, book, 'fight');
      const c = run.combat!;
      for (let i = 0; i < 200 && !c.over; i++) {
        const me = c.need === 'order' && actingSquad(run);
        const sk = me && me.impact ? skillsOf(run).find((s) => s.kind === 'charge' && s.reach && !s.wait && !s.blocked) : undefined;
        const key = sk && skillTargets(run, sk)[0];
        if (!me || !sk || !key) { autoStep(run, book); continue; }
        said += outlook(run, me, sk, key)!;
        const impact = me.impact;
        me.impact = 0;
        fists += outlook(run, me, sk, key)!;
        me.impact = impact;
        const from = c.fxSeq ?? 0;
        giveOrder(run, sk.id, key);
        did += (c.fx ?? []).filter((f) => f.n > from && f.from === me.key && f.to === key && !f.sure).reduce((x, f) => x + f.dmg, 0);
        n++;
        break;
      }
    }
    expect(n).toBeGreaterThan(150);
    expect(said).toBeGreaterThan(fists * 1.2);
    expect(said / did).toBeGreaterThan(0.85);
    expect(said / did).toBeLessThan(1.15);
    if (process.env.SORTIE_PROBE) console.log(`charges ${n}: forecast ${(said / n).toFixed(2)}, without impact ${(fists / n).toFixed(2)}, dealt ${(did / n).toFixed(2)}`);
  });

  it('a charge’s forecast counts what only a charging unit gets: Jump Packs at Legendary and Onslaught', () => {
    const told = (give: (run: SortieRun) => void) => {
      const run = createRun(party(), 5);
      run.scale = { fight: 3 };
      give(run);
      startCombat(run, book, 'fight');
      const c = run.combat!;
      const me = c.party[0];
      const at = onField(c)[0];
      at.dist = 2;
      const of = (id: string, kind: 'charge' | 'weapon') => outlook(run, me, { id, kind, name: id, melee: true, reach: 1, wait: 0, text: '' }, at.key)!;
      return { charge: of('charge', 'charge'), fight: of('melee', 'weapon') };
    };
    const plain = told(() => {});
    for (const give of [
      (run: SortieRun) => { run.boons = ['packs']; run.boonTier = { packs: 'Legendary' }; },
      (run: SortieRun) => { run.party[0].spec = 'onslaught'; },
    ]) {
      const with1 = told(give);
      expect(with1.charge).toBeGreaterThan(plain.charge * 1.05);
      // Not in a round it only fights.
      expect(with1.fight).toBe(plain.fight);
    }
  });

  it('a fight’s forecast counts Bayonets, and Finish Them on a squad at half strength', () => {
    const said = (boon: 'bayonets' | 'finisher' | null, tier: 'Common' | 'Legendary', hurt: boolean) => {
      const run = createRun(party(), 5);
      run.scale = { fight: 3 };
      if (boon) { run.boons = [boon]; run.boonTier = { [boon]: tier }; }
      startCombat(run, book, 'fight');
      const c = run.combat!;
      const at = onField(c)[0];
      at.dist = 1;
      at.defense = 3;
      if (hurt) at.models.forEach((m, i) => { if (i >= Math.floor(at.models.length / 2)) m.hp = 0; });
      if (hurt && at.models.length < 2) at.models[0].hp = Math.floor(at.models[0].max / 2);
      return outlook(run, c.party[0], { id: 'melee', kind: 'weapon', name: 'm', melee: true, reach: 1, wait: 0, text: '' }, at.key)!;
    };
    expect(said('bayonets', 'Legendary', false)).toBeGreaterThan(said('bayonets', 'Common', false));
    expect(said('bayonets', 'Common', false)).toBeGreaterThan(said(null, 'Common', false) * 1.05);
    expect(said('finisher', 'Legendary', true)).toBeGreaterThan(said(null, 'Common', true) * 1.05);
    expect(said('finisher', 'Legendary', false)).toBe(said(null, 'Common', false));
    expect(said('finisher', 'Common', true)).toBeGreaterThan(said(null, 'Common', true));
  });

  it('forecasts with Bayonets come out about as the dice do', () => {
    let told = 0;
    let did = 0;
    for (let seed = 1; seed <= 250; seed++) {
      const run = createRun(party(), seed);
      run.scale = { fight: 3 };
      run.boons = ['bayonets'];
      run.boonTier = { bayonets: 'Legendary' };
      startCombat(run, book, 'fight');
      const c = run.combat!;
      for (let i = 0; i < 200 && !c.over; i++) {
        const me = c.need === 'order' && actingSquad(run);
        const sk = me ? skillsOf(run).find((s) => s.kind === 'weapon' && s.melee && s.reach && !s.wait && !s.blocked) : undefined;
        const key = sk && skillTargets(run, sk)[0];
        if (!me || !sk || !key) { autoStep(run, book); continue; }
        told += outlook(run, me, sk, key)!;
        const from = c.fxSeq ?? 0;
        giveOrder(run, sk.id, key);
        did += (c.fx ?? []).filter((f) => f.n > from && f.from === me.key && f.to === key && !f.sure).reduce((x, f) => x + f.dmg, 0);
      }
    }
    if (process.env.SORTIE_PROBE) console.log(`bayonets: forecast ${told.toFixed(0)}, dealt ${did.toFixed(0)}`);
    expect(did).toBeGreaterThan(200);
    expect(told / did).toBeGreaterThan(0.8);
    expect(told / did).toBeLessThan(1.15);
  });

  it('an Echo does what its card says, for about as many wounds', () => {
    let said = 0;
    let did = 0;
    for (let seed = 1; seed <= 60; seed++) play(seed, 1.2, (run) => {
      const c = run.combat!;
      const e = c.need === 'next' && squadByKey(c, c.queue[0].key);
      if (!e || !e.echo) return;
      const f = foresee(run, e);
      const lines = c.log.length;
      const from = c.fxSeq ?? 0;
      nextTurn(run);
      // (Its turn only: a new round may follow it.)
      const fx = (c.fx ?? []).filter((x) => x.n > from && x.from === e.key && !x.sure && !x.mended);
      if (f.kind === 'melee' || f.kind === 'charge') expect(fx.every((x) => x.melee && x.to === f.at)).toBe(true);
      if (f.kind === 'shoot') expect(fx.length > 0 && fx.every((x) => !x.melee)).toBe(true);
      if (f.kind === 'charge') expect(c.log.slice(lines).some((l) => l.text.includes('charges'))).toBe(true);
      if (f.kind === 'advance') expect(fx).toHaveLength(0);
      if (f.dmg === undefined) return;
      said += f.dmg;
      did += fx.reduce((n, x) => n + x.dmg, 0);
    });
    expect(did).toBeGreaterThan(200);
    expect(said / did).toBeGreaterThan(0.85);
    expect(said / did).toBeLessThan(1.15);
  });

  it('an Echo’s ability says what the rest of its squad does too, and it does that', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      const run = createRun(party(), seed);
      run.scale = { fight: 1.5 };
      startCombat(run, book, 'fight');
      const c = run.combat!;
      for (const e of c.enemies) e.abilities = [...e.abilities, { source: 'Ward', effects: [{ kind: 'shield', n: 1, every: 1 }] }];
      for (let i = 0; i < 400 && !c.over; i++) {
        const e = c.need === 'next' ? squadByKey(c, c.queue[0].key) : undefined;
        if (!e?.echo) { autoStep(run, book); continue; }
        const f = foresee(run, e);
        const from = c.fxSeq ?? 0;
        nextTurn(run);
        const fx = (c.fx ?? []).filter((x) => x.n > from && x.from === e.key && !x.sure && !x.mended);
        // (A barrage strikes on its own account.)
        if (f.kind !== 'ability' || f.text.includes(' hits on ')) continue;
        if (f.text.endsWith('fight the Front')) { seen.add('melee'); expect(fx.length > 0 && fx.every((x) => x.melee)).toBe(true); }
        else if (f.text.endsWith('rest shoot')) { seen.add('shoot'); expect(fx.length > 0 && fx.every((x) => !x.melee)).toBe(true); }
        else expect(fx).toHaveLength(0);
      }
    }
    expect([...seen].sort()).toEqual(['melee', 'shoot']);
  });

  it('reading a fight changes nothing in it', () => {
    const a = play(7, 1);
    const b = play(7, 1, (run) => {
      const c = run.combat!;
      for (const e of onField(c)) foresee(run, e);
      lastTurn(run);
      const me = actingSquad(run);
      if (me) for (const sk of skillsOf(run)) for (const k of skillTargets(run, sk)) outlook(run, me, sk, k);
    });
    expect(b.combat!.log).toEqual(a.combat!.log);
    expect(b.rng).toBe(a.rng);
  });
});

describe('the summary after a fight', () => {
  it('counts only what happened: hits, losses and flights agree with the fight itself', () => {
    let lost = 0;
    let fled = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const max = { mine: 0, foe: 0 };
      const run = play(seed, seed % 2 ? 0.8 : 3, (r) => {
        for (const f of r.combat!.fx ?? []) if (!f.sure && !f.mended) max[f.mine ? 'mine' : 'foe'] = Math.max(max[f.mine ? 'mine' : 'foe'], f.dmg);
      });
      const c = run.combat!;
      for (const f of c.fx ?? []) if (!f.sure && !f.mended) max[f.mine ? 'mine' : 'foe'] = Math.max(max[f.mine ? 'mine' : 'foe'], f.dmg);
      const r = fightReport(run)!;
      expect(r.won).toBe(c.over === 'won');
      expect(c.facts?.best?.mine?.dmg ?? 0).toBe(max.mine);
      expect(c.facts?.best?.foe?.dmg ?? 0).toBe(max.foe);
      for (const p of c.party) {
        const down = p.models.filter((m) => m.hp <= 0).length;
        expect((c.facts?.fallen ?? []).filter((f) => f.key === p.key).reduce((n, f) => n + f.n, 0)).toBe(down);
        const line = r.lines.find((l) => l.head === p.name || l.head === `${p.name} lost` || l.head === `${p.name} fled`);
        const gone = p.models.every((m) => m.hp <= 0 || m.routed);
        expect(!!line).toBe(down > 0 || gone);
        if (gone) expect(line!.head).toBe(`${p.name} ${p.models.some((m) => m.hp > 0) ? 'fled' : 'lost'}`);
        else if (down) expect(line!.text).toContain(`Lost ${down} of`);
      }
      lost += r.won ? 0 : 1;
      fled += r.lines.some((l) => l.head === 'Echoes that broke') ? 1 : 0;
      if (!r.won) expect(r.lines.some((l) => l.head === 'Still standing')).toBe(true);
      expect(r.lines.some((l) => l.head === 'No losses')).toBe(r.won && !c.facts?.fallen?.length && !c.facts?.out?.some((o) => o.key.startsWith('p')));
      expect(r.lines.every((l) => !/undefined|NaN/.test(l.head + l.text))).toBe(true);
    }
    expect(lost).toBeGreaterThan(3);
    expect(fled).toBeGreaterThan(0);
  });

  it('says nothing of a unit that came in wiped out, and nothing it was not told in an older saved fight', () => {
    const run = createRun(party(), 3);
    run.scale = { fight: 0.5 };
    for (const m of run.party[1].models) m.hp = 0;
    startCombat(run, book, 'fight');
    while (!run.combat!.over) autoStep(run, book);
    expect(fightReport(run)!.lines.some((l) => l.head.startsWith('Troopers'))).toBe(false);
    delete run.combat!.facts;
    const old = fightReport(run)!;
    expect(old.lines.some((l) => l.head === 'No losses' || l.head === 'Your biggest hit')).toBe(false);
  });

  it('puts the latest turn in words', () => {
    const run = createRun(party(), 5);
    run.scale = { fight: 1 };
    startCombat(run, book, 'fight');
    startRound(run);
    while (run.combat!.need !== 'next') autoStep(run, book);
    const t = lastTurn(run)!;
    expect(t.lines.length).toBeGreaterThan(0);
    expect(t.key).toBe(run.combat!.last!.key);
    const c = run.combat!;
    const f = { n: 1, from: c.party[0].key, to: c.enemies[0].key, hits: 3, dmg: 2, melee: true, mine: true };
    const [a, b] = [c.party[0].name, c.enemies[0].name];
    expect(blowText(c, f)).toBe(`${a} on ${b}: 2 wounds`);
    expect(blowText(c, { ...f, dmg: 0 })).toBe(`${a} on ${b}: all saved`);
    expect(blowText(c, { ...f, dmg: 1, down: 1, gone: true })).toBe(`${a} on ${b}: 1 wound, destroyed`);
    expect(blowText(c, { ...f, routed: true })).toBe(`${a} on ${b}: 2 wounds, broken and fleeing`);
    expect(blowText(c, { ...f, from: f.to, sure: true, why: 'Bleeding' })).toBe(`Bleeding on ${b}: 2 wounds`);
  });
});
