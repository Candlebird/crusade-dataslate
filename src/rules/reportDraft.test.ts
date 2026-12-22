import { describe, expect, it } from 'vitest';
import { newUnit } from '../model/factory';
import { emptyUnitBattle, type BattleInput } from './battle';
import { mergeDraft } from './reportDraft';

const input = (ids: string[]): BattleInput => ({
  date: '2026-10-18', opponent: '', result: 'win', vsAi: false, agendas: [], myBp: 0, oppBp: 0, notes: '',
  table: '', agendaRp: 0, units: Object.fromEntries(ids.map((id) => [id, emptyUnitBattle(newUnit({ id }))])), rewards: {},
});

describe('a saved report draft', () => {
  it('keeps what was typed, drops units gone since and adds new ones', () => {
    const saved = input(['gone', 'a']);
    saved.opponent = 'Orks';
    saved.units.a.killXp = 2;
    const out = mergeDraft(input(['a', 'new']), saved);
    expect(out.opponent).toBe('Orks');
    expect(Object.keys(out.units).sort()).toEqual(['a', 'new']);
    expect(out.units.a.killXp).toBe(2);
  });
});
