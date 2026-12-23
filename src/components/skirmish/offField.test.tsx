import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { newForce, newUnit } from '../../model/factory';
import { armyOf } from '../../rules/skirmish/army';
import { newMatch } from '../../rules/skirmish/game';
import { newVMatch } from '../../rules/versus/game';
import { BastionPlay } from '../versus/BastionPlay';
import { MusterPlay } from '../versus/MusterPlay';
import type { BMatch } from '../../rules/versus/bastion';
import type { MMatch } from '../../rules/versus/muster';
import { angleText, wrapAngle } from './BarrageDock';
import { SkirmishPlay } from './SkirmishPlay';

// The skirmish screen remembers its notes pill on the device.
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });

// A duel ended by resigning or a claim: nothing on the field says who won, and the same result card shows.
describe('a duel ended off the field', () => {
  const army = (who: string) => armyOf(newForce(who), [newUnit({ id: who })], `${who}@x`, who, '#8fc7ff');
  const names = { a: 'Ann', b: 'Bo' };
  const none = async () => {};
  const off = { names, mine: ['a' as const], onClose: () => {}, ended: 'The game is over: you won.', endedAs: 'a' as const };

  it('shows the card in a skirmish', () => {
    const match = { ...newMatch(army('Ann'), 1), b: army('Bo') };
    const html = renderToStaticMarkup(<SkirmishPlay {...off} match={match} onTurn={none} onSetup={none} />);
    expect(html).toContain('Victory');
    expect(html).toContain('earn no XP');
    expect(renderToStaticMarkup(<SkirmishPlay match={match} names={names} mine={['a']} onTurn={none} onSetup={none} onClose={() => {}} />)).not.toContain('earn no XP');
  });

  it("opens a match with a turn that can't be read, and says whose move it is", () => {
    const match = { ...newMatch(army('Ann'), 1), b: army('Bo'), deploy: [[], []], turns: [null as never] };
    const html = renderToStaticMarkup(<SkirmishPlay match={match} names={names} mine={['a']} onTurn={none} onSetup={none} onClose={() => {}} />);
    expect(html).toContain('Round 1');
    expect(html).toMatch(/turn…|Your turn|Waiting for/);
  });

  it('names the field and tells a screen reader whose turn it is', () => {
    const match = { ...newMatch(army('Ann'), 1), b: army('Bo'), deploy: [[], []] };
    const html = renderToStaticMarkup(<SkirmishPlay match={match} names={names} mine={['a', 'b']} onTurn={none} onSetup={none} onClose={() => {}} />);
    expect(html).toMatch(/<canvas[^>]*role="img"[^>]*aria-label="The field: \w+\. Ann has 1 units? left/);
    expect(html).toMatch(/aria-live="polite"><p>(Ann|Bo) to play\./);
  });

  it('keeps an aim inside what a turn may send, however far it is turned', () => {
    for (const [a, b] of [[450, 450], [2700, -900], [-905, 2695], [7200, 0], [-3600, 0]]) expect(wrapAngle(a)).toBe(b);
    expect(angleText(450)).toBe('45.0° ▶');
    expect(angleText(1350)).toBe('◀ 45.0°');
  });

  it('shows the card in the versus modes', () => {
    const bastion = { ...newVMatch('bastion', army('Ann'), 1), b: army('Bo') } as BMatch;
    const muster = { ...newVMatch('muster', army('Ann'), 1), b: army('Bo') } as MMatch;
    expect(renderToStaticMarkup(<BastionPlay {...off} match={bastion} onOrder={none} />)).toContain('earn no XP');
    expect(renderToStaticMarkup(<MusterPlay {...off} endedAs="b" match={muster} onOrder={none} />)).toContain('Defeat');
  });
});
