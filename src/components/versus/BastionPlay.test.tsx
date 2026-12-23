import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { newForce, newUnit } from '../../model/factory';
import { armyOf } from '../../rules/skirmish/army';
import { newVMatch, OLDER_RULES, toOrder, UNREADABLE } from '../../rules/versus/game';
import { BASTION, BASTION_RULES, SENDS, defCost, isPriced, type BMatch, type BState } from '../../rules/versus/bastion';
import { vReplay } from '../../rules/versus/modes';
import { BastionPlay, styleOf } from './BastionPlay';
import { ModeIntro } from './ModeIntro';
import { mustPass } from './VersusShell';
import { practiceKey, practiceWaiting, readPractice } from '../duelPractice';

const saved = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v) });

const gun = (name: string, range: number, attacks: number) => ({ id: name, name, count: 5, range, attacks, rules: [], traits: [] });
const list = [
  newUnit({ id: 'r', name: 'Rifles', size: 5, points: 120, quality: 4, defense: 4, weapons: [gun('Rifle', 24, 2)] }),
  newUnit({ id: 'k', name: 'Knives', size: 5, points: 90, quality: 4, defense: 4, weapons: [gun('Knife', 0, 3)] }),
];
const army = (who: string) => armyOf(newForce(who), list, `${who}@x`, who, '#8fc7ff');
const match = () => ({ ...newVMatch('bastion', army('Ann'), 3), b: army('Bo') }) as BMatch;
const screen = (m: BMatch) => renderToStaticMarkup(<BastionPlay match={m} mine={['a', 'b']} names={{ a: 'Ann', b: 'Bo' }} onOrder={async () => {}} onClose={() => {}} />);
const price = (m: BMatch) => [m.a, m.b!].forEach((x) => x.units.forEach(defCost));
/** The screen once the prices are known. */
const show = (m: BMatch) => {
  price(m);
  return screen(m);
};

describe('the Bastion screen', () => {
  it('says it is busy while it works out the prices, then opens', () => {
    const m = match();
    m.a.units[0].points += 1;
    expect(screen(m)).toMatch(/to set its price: \d of 4/);
    price(m);
    expect(screen(m)).not.toContain('to set its price');
    expect(screen(m)).toContain('10 Grunts');
  });

  it('refuses a match that is out of date or has a broken list, without working out a price first', () => {
    const old = match();
    old.a.units[0].points += 2;
    expect(screen({ ...old, v: old.v - 1 })).toContain(OLDER_RULES.replace("'", '&#x27;'));
    expect(isPriced(old.a.units[0])).toBe(false);
    const bad = match();
    (bad.b!.units[1] as { guns: unknown }).guns = null;
    const html = screen(bad);
    expect(html).toContain(UNREADABLE.split("'")[0]);
    expect(html).not.toContain('to set its price');
    expect(html).not.toContain('Lock in orders');
  });

  it('prices a finished game behind the busy screen too, unless nothing was ever played in it', () => {
    const m = match();
    m.a.units[0].points += 3;
    const over = () => renderToStaticMarkup(<BastionPlay match={m} mine={['a']} names={{ a: 'Ann', b: 'Bo' }} ended="Over." endedAs="a" onOrder={async () => {}} onClose={() => {}} />);
    expect(over()).not.toContain('to set its price');
    m.orders.push({}, {});
    expect(over()).toContain('to set its price');
  });

  it('passing one phone, it changes hands once a round, as whoever orders last also orders first in the next', () => {
    const m = match();
    let holder = toOrder(m);
    const passed: boolean[] = [];
    for (let k = 0; k < 6; k++) {
      m.orders.push({});
      passed.push(mustPass(['a', 'b'], holder, toOrder(m)));
      expect(mustPass(['a'], holder, toOrder(m))).toBe(false);
      holder = toOrder(m);
    }
    expect(passed).toEqual([true, false, true, false, true, false]);
  });

  it('says how each shooter really fights: Skirmishers and Artillery fall back, short guns step up', () => {
    const html = renderToStaticMarkup(<ModeIntro mode="bastion" open />);
    expect(html).toContain('Skirmishers and Artillery fall back');
    const [rifles] = match().a.units;
    const shooter = { ...rifles, guns: rifles.guns.filter((g) => !g.melee) };
    const reach = (range: number) => shooter.guns.map((g) => ({ ...g, range }));
    expect(styleOf([{ ...shooter, role: 'gunline', guns: reach(24) }], 0)).toMatch(/^Shoots from its post \(24"\)\./);
    expect(styleOf([{ ...shooter, role: 'gunline', guns: reach(6) }], 0)).toMatch(/^Steps forward to shoot \(6"\)\./);
    for (const role of ['skirmisher', 'artillery'] as const) expect(styleOf([{ ...shooter, role, guns: reach(24) }], 0)).toMatch(/^Shoots from its post \(24"\), and falls back/);
  });

  it('a raider tile says what its bonus is', () => {
    expect(show(match())).toMatch(/\+\d+<span class="bn-sr"> income a wave/);
  });

  it('while planning, shows the wave to come, every unit with its price, and the raiders', () => {
    const m = match();
    const html = show(m);
    expect(html).toContain('10 Grunts');
    for (const u of m.a.units) expect(html).toContain(`${u.name}</span><span class="cw-cost">${defCost(u)}g`);
    for (const x of SENDS) expect(html).toContain(x.name);
  });

  it('marks what the other player sent, and says after a wave what moved the ground and why', () => {
    const m = match();
    const first = toOrder(m);
    // The one going first holds nothing and sends raiders; the other sends none back.
    m.orders.push({ send: [0] }, {}, {});
    const { s } = vReplay(m) as { s: BState };
    expect(s.wave).toBe(1);
    // Now it is the turn of the one who sent; the one sent at sees them coming on their own turn.
    m.orders.pop();
    const html = show(m);
    expect(toOrder(m)).not.toBe(first);
    expect(html).toContain('sent at you');
    expect(html).toMatch(/Wave 1: no ground changed hands: \+30 through .* lane \(10 Grunts\)/);
  });

  it('has a card to pick before the orders can go', () => {
    const m = match();
    while ((vReplay(m).s as BState).wave < BASTION.cardsEvery) m.orders.push(BASTION_RULES.bot(vReplay(m).s as BState, m, toOrder(m)));
    expect(show(m)).toContain('Pick a card first');
  });

  it('the Play page knows whether a practice game is waiting without playing it through', () => {
    const m = match();
    m.a.units[0].points += 4;
    m.orders.push({ p: [[0, 3, 6]] }, { p: [[0, 3, 6]] });
    const save = (o: object) => saved.set(practiceKey('bastion', 'f'), JSON.stringify({ match: m, bot: true, ...o }));
    save({});
    expect(practiceWaiting('bastion', 'f')).toBe(true);
    expect(isPriced(m.a.units[0])).toBe(false);
    save({ over: true });
    expect(practiceWaiting('bastion', 'f')).toBe(false);
    save({ match: { ...m, a: { ...m.a, units: [null] } } });
    expect(readPractice('bastion', 'f')).toBeNull();
    save({ match: { ...m, v: m.v - 1 } });
    expect(practiceWaiting('bastion', 'f')).toBe(false);
  });

  it('reads its rules from the game', () => {
    const html = renderToStaticMarkup(<ModeIntro mode="bastion" open />);
    expect(html).toContain(`You start with ${BASTION.gold}`);
    expect(html).toContain(`${Math.round(BASTION.send.income * 100)}% of their price`);
  });
});
