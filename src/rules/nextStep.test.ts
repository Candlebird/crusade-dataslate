import { describe, expect, it } from 'vitest';
import type { Campaign, Force } from '../model/types';
import { newForce, newUnit } from '../model/factory';
import { inStepOrder, roundIdeas, stepWord } from './nextStep';
import { roundTodos, type RoundTodo } from './roundStatus';

const todo = (key: string): RoundTodo => ({ key, icon: '✦', text: key, href: '#/' });

function war(): Campaign {
  return {
    id: 'c', name: 'Test', updatedAt: '', round: 5,
    factions: [{ id: 'A', name: 'Alpha', player: '', color: '#f00' }],
    sectors: [
      { id: 'hA', name: 'A Home', type: 'home', owner: 'A', notes: '', q: 0, r: 0 },
      { id: 'p1', name: 'Planet 1', type: 'planet', owner: 'A', notes: '', q: 1, r: 0 },
    ],
    log: [],
  };
}

function mine(): Force {
  const f = newForce('Vigil');
  f.nexus = { factionId: 'A', permanentTables: [], tempTables: [], traitTokens: 0, pending: [], claimedRound: 4 };
  return f;
}
const keys = (c: Campaign, f = mine()) => roundIdeas(c, [f], 'A').map((t) => t.key);

describe('the next step', () => {
  it('puts orders before battles, and what keeps after what is lost', () => {
    expect(inStepOrder(['build:p1', 'income', 'attack:p1:f', 'orders', 'mark:p1', 'meeting:x'].map(todo)).map((t) => t.key))
      .toEqual(['meeting:x', 'orders', 'attack:p1:f', 'mark:p1', 'income', 'build:p1']);
  });

  it('has a word for the button of every line, also one it does not know', () => {
    expect(stepWord(todo('income'))).toBe('Claim it');
    expect(stepWord(todo('something:new'))).toBe('Open');
    expect(inStepOrder([todo('something:new'), todo('orders')])[0].key).toBe('orders');
  });

  it('knows every kind of line the round makes', () => {
    const c = war();
    c.gameNight = { round: 5, coming: [] };
    c.echoMarks = { round: 5, marks: [{ sectorId: 'p1' }] };
    c.marauders = [{ id: 'm', name: 'Reavers', sectorId: 'p1', strength: 500, since: 3, barred: { sectorId: 'p1', by: ['A'], round: 4 } }];
    const lines = roundTodos(c, [mine()], 'A');
    expect(lines.map((t) => t.key)).toContain('band:m');
    for (const t of lines) expect(stepWord(t), t.key).not.toBe('Open');
  });
});

describe('roundIdeas', () => {
  it('points at the richest sector that can start a building, and only while one can', () => {
    const c = war();
    expect(keys(c)).toEqual([]);
    c.sectors[1].bank = 800;
    expect(keys(c)).toContain('build:p1');
    c.sectors[1].construction = { id: 'walls', round: 5, supply: 100, shards: 0 };
    expect(keys(c)).toEqual(['full:p1']);
  });

  it('says when there is Research enough for something', () => {
    const c = war();
    c.factions[0].research = 2;
    expect(keys(c)).not.toContain('research');
    c.factions[0].research = 3;
    expect(keys(c)).toContain('research');
  });

  it('counts the units free to be sent out', () => {
    const f = mine();
    f.units.push(newUnit());
    expect(keys(war(), f)).toContain('send');
    f.units[0].status = 'comatose';
    expect(keys(war(), f)).not.toContain('send');
  });

  it('is empty for someone who runs no force there', () => {
    expect(roundIdeas(war(), [], 'A')).toEqual([]);
  });
});
