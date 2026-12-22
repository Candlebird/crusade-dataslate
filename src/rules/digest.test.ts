import { describe, expect, it } from 'vitest';
import { newForce } from '../model/factory';
import type { Campaign } from '../model/types';
import { digest, freshItems } from './digest';

// Since You Last Looked: your faction's news and your forces' feats, each with a key to remember it by.

function campaign(): Campaign {
  return {
    id: 'c', name: 'Test', updatedAt: '', round: 2,
    factions: [
      { id: 'A', name: 'Alpha', player: '', color: '#f00' },
      { id: 'B', name: 'Bravo', player: '', color: '#0f0' },
    ],
    sectors: [
      { id: 'hA', name: 'A Home', type: 'home', owner: 'A', notes: '', q: 0, r: 0 },
      { id: 'pA', name: 'A Planet', type: 'planet', owner: 'A', notes: '', q: 1, r: 0 },
      { id: 'hB', name: 'B Home', type: 'home', owner: 'B', notes: '', q: 30, r: 0 },
    ],
    log: [
      { id: 'g1', date: '', sectorId: 'pA', attacker: 'B', defender: 'A', winner: 'A', notes: '', round: 1 },
      { id: 'g2', date: '', sectorId: 'hB', attacker: 'B', defender: '', winner: 'B', notes: '', round: 1, skirmish: true },
    ],
  };
}

const FIELDCAP_NEWS = ['fieldcap:intro', 'fieldcap:bank', 'fieldcap:send', 'fieldcap:ratings', 'fieldcap:raid', 'fieldcap:muster'];

describe('digest', () => {
  it("has only feats when you aren't in the campaign", () => {
    const f = { ...newForce('Iron'), id: 'f', feats: { firstBlood: '2026-10-20' } };
    expect(digest(campaign(), [f]).map((i) => i.key)).toEqual(['feat:f:firstBlood']);
  });

  it('tells of raids on your sectors, the report, games you know of and what waits on you', () => {
    const c = campaign();
    c.reports = [{ round: 1, date: '', lines: [
      { icon: '🏴', text: 'Raiders hit A Planet', sectorId: 'pA' },
      { icon: '🏴', text: 'Raiders hit B Home', sectorId: 'hB' },
    ] }];
    c.gameNight = { round: 2, coming: ['B'] };
    c.duels = [{ id: 'd', date: '', round: 2, status: 'open', challenger: { factionId: 'B', forceId: 'x', wager: {} }, challenged: { factionId: 'A', forceId: 'y', wager: {} } }];
    const items = digest(c, [], 'A');
    expect(items.map((i) => i.key)).toEqual([...FIELDCAP_NEWS, 'report:1', 'raid:1:pA', 'night:2', 'duel:d', 'log:g1']);
    expect(items.find((i) => i.key === 'log:g1')!.href).toBe('#/campaign/log/g1');
    expect(items.find((i) => i.key === 'raid:1:pA')!.href).toBe('#/campaign/map/pA');
  });

  it("shows the faction bank, linking to your faction on the War page", () => {
    const c = campaign();
    c.factions[0].bank = 400;
    const f = newForce('Mine');
    f.nexus = { factionId: 'A' } as never;
    const bank = digest(c, [f], 'A').find((i) => i.key.startsWith('bank:'))!;
    expect(bank).toMatchObject({ key: 'bank:2:400', href: '#/campaign/map/faction' });
    expect(bank.text).toContain('400 Supply');
    expect(digest(c, [f], 'B').some((i) => i.key.startsWith('bank:'))).toBe(false);
  });
});

describe('rounds since your last visit', () => {
  const report = (round: number) => ({ round, date: '2026-01-01', lines: [] });
  const c = { ...campaign(), reports: [report(1), report(2), report(3)] } as unknown as Campaign;
  const items = digest(c, [], 'A').filter((i) => i.key.startsWith('report:'));

  it('lists every kept round, newest first', () => {
    expect(items.map((i) => i.key)).toEqual(['report:3', 'report:2', 'report:1']);
  });

  it('shows each round after the newest you marked seen, and none before it', () => {
    expect(freshItems(items, new Set(['report:1'])).map((i) => i.key)).toEqual(['report:3', 'report:2']);
    expect(freshItems(items, new Set(['report:2'])).map((i) => i.key)).toEqual(['report:3']);
  });
});
