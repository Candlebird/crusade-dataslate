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

describe('a draft made mid-game, opened after the battle', () => {
  const mid = () => {
    const i = input(['a', 'b']);
    Object.assign(i, { result: 'loss', myBp: 1000, notes: 'Hold, 2–3 VP after round 2.', agendas: ['Slay'], underdog: 2 });
    Object.assign(i.units.a, { in: true, killXp: 1, kills: 1 });
    return i;
  };
  const end = () => {
    const i = mid();
    delete i.underdog;
    Object.assign(i, { result: 'win', notes: 'Hold, 6–3 VP after round 4.' });
    Object.assign(i.units.a, { killXp: 3, kills: 3 });
    i.units.b.destroyed = true;
    return i;
  };

  it('takes the final result and kills, and keeps what was typed in the report', () => {
    const saved = mid();
    saved.opponent = 'Typed name';
    saved.notes += ' Great game.';
    saved.agendaRp = 1;
    saved.agendas = ['Slay', 'Added by hand'];
    saved.units.a.holding = true;
    saved.units.b.killXp = 2;
    const out = mergeDraft(end(), saved, { before: mid() });
    expect(out.result).toBe('win');
    expect(out.underdog).toBeUndefined();
    expect(out.units.a).toMatchObject({ killXp: 3, kills: 3, holding: true });
    expect(out.units.b).toMatchObject({ destroyed: true, killXp: 2 });
    expect(out).toMatchObject({ opponent: 'Typed name', agendaRp: 1, agendas: ['Slay', 'Added by hand'], notes: 'Hold, 6–3 VP after round 4. Great game.' });
  });

  it('keeps a correction to something the tracker has not changed', () => {
    const saved = end();
    saved.result = 'draw';
    saved.units.a.killXp = 4;
    const out = mergeDraft(end(), saved, { before: end() });
    expect(out.result).toBe('draw');
    expect(out.units.a.killXp).toBe(4);
  });

  it('takes the tracker over a draft saved without its prefill', () => {
    const saved = mid();
    saved.table = 'winner';
    saved.units.b.killXp = 2;
    const out = mergeDraft(end(), saved, {});
    expect(out).toMatchObject({ result: 'win', table: 'winner' });
    expect(out.underdog).toBeUndefined();
    expect(out.units.a).toMatchObject({ killXp: 3, kills: 3 });
    expect(out.units.b).toMatchObject({ destroyed: true, killXp: 2 });
  });
});
