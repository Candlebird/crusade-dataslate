import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { newForce, newUnit } from '../../model/factory';
import { armyOf } from '../../rules/skirmish/army';
import { newVMatch, toOrder } from '../../rules/versus/game';
import { BASTION, BASTION_RULES, SENDS, defCost, type BMatch, type BState } from '../../rules/versus/bastion';
import { vReplay } from '../../rules/versus/modes';
import { BastionPlay } from './BastionPlay';
import { ModeIntro } from './ModeIntro';

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });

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

  it('reads its rules from the game', () => {
    const html = renderToStaticMarkup(<ModeIntro mode="bastion" open />);
    expect(html).toContain(`You start with ${BASTION.gold}`);
    expect(html).toContain(`${Math.round(BASTION.send.income * 100)}% of their price`);
  });
});
