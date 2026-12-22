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

  it('shows the card in the versus modes', () => {
    const bastion = { ...newVMatch('bastion', army('Ann'), 1), b: army('Bo') } as BMatch;
    const muster = { ...newVMatch('muster', army('Ann'), 1), b: army('Bo') } as MMatch;
    expect(renderToStaticMarkup(<BastionPlay {...off} match={bastion} onOrder={none} />)).toContain('earn no XP');
    expect(renderToStaticMarkup(<MusterPlay {...off} endedAs="b" match={muster} onOrder={none} />)).toContain('Defeat');
  });
});
