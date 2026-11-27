import { describe, expect, it } from 'vitest';
import type { Campaign, SiegeBoardEntry, SiegePar } from '../../model/types';
import { TRAINING } from '../downtimeData';
import { benchRun } from './bench';
import { needsPar, parFor, parKey, parOf, parRanking, parSeeds, parText, putPar, vsPar } from './siegePar';
import { FAIR_FORCES } from './testForces';

// The Weekly Siege par: the bot's damage at each check with a force's own units, and the "vs par" board built on it.

const WEEK = TRAINING.siege.checksFrom;
const entry = (forceId: string, checks: number[], o: Partial<SiegeBoardEntry> = {}): SiegeBoardEntry =>
  ({ week: WEEK, forceId, force: forceId, player: 'p', score: 30, cleared: 30, checks, date: '2026-11-20', ...o });
const par = (forceId: string, p: (number | null)[], o: Partial<SiegePar> = {}): SiegePar => ({ week: WEEK, forceId, key: 'k', par: p, at: '2026-11-20', ...o });

describe('a siege par', () => {
  it('is each check\'s median over the bot runs that met it, null where none did', () => {
    expect(parOf([[100, 1000], [300, 3000, 9000], [200]], 3)).toEqual([200, 2000, 9000]);
    expect(parOf([[100]], 3)).toEqual([100, null, null]);
  });

  it('is keyed by the units: a level-up or a new unit wants a new one, other forces\' changes don\'t', () => {
    const u = FAIR_FORCES[0].units;
    const k = parKey(u);
    expect(parKey([...u].reverse())).toBe(k);
    expect(parKey(u.map((x, i) => (i ? x : { ...x, xp: x.xp + 1000 })))).not.toBe(k);
    expect(parKey(u.map((x, i) => (i ? x : { ...x, status: 'removed' as const })))).not.toBe(k);
    const c = { siegePars: [par('f', [1], { key: k })] };
    expect(needsPar(c, WEEK, 'f', k)).toBe(false);
    expect(needsPar(c, WEEK, 'f', k + 'x')).toBe(true);
    expect(needsPar(c, WEEK, 'g', k)).toBe(true);
    expect(needsPar(undefined, WEEK, 'f', k)).toBe(true);
  });

  it('is the same every time for the same units (fixed seeds), and real damage', () => {
    const units = FAIR_FORCES[0].units;
    const runs = () => parSeeds().slice(0, 2).map((s) => benchRun(units, s, { siege: WEEK }).checks ?? []);
    const a = parOf(runs());
    expect(a).toEqual(parOf(runs()));
    expect(a[0]).toBeGreaterThan(0);
  });

  it('keeps one a force a week, the newest, and drops weeks gone from the board', () => {
    const c = { siegeBoard: [entry('f', [1])], siegePars: [par('f', [1]), par('g', [5]), par('f', [9], { week: '2026-W01' })] };
    const out = putPar(c, par('f', [2], { key: 'k2' }));
    expect(out.filter((p) => p.forceId === 'f')).toEqual([par('f', [2], { key: 'k2' })]);
    expect(out.find((p) => p.forceId === 'g')).toBeDefined();
    expect(parFor({ siegePars: out }, WEEK, 'f')?.key).toBe('k2');
  });
});

describe('the "vs par" board', () => {
  const c: Pick<Campaign, 'siegeBoard' | 'siegePars'> = {
    siegeBoard: [
      entry('strong', [1000, 80000]), entry('weak', [600, 30000]), entry('nopar', [5000, 99999]),
      entry('hard', [400], { mode: 'hard' }), entry('short', [700]),
    ],
    siegePars: [par('strong', [1000, 100000]), par('weak', [400, 20000]), par('short', [1400, null]), par('hard', [800])],
  };

  it('ranks a check by share of par, so a weaker army played well tops it; no par last', () => {
    expect(parRanking(c, WEEK, 1).map((e) => e.forceId)).toEqual(['weak', 'strong', 'nopar']);
    expect(parRanking(c, WEEK, 0).map((e) => e.forceId)).toEqual(['weak', 'strong', 'short', 'nopar']);
    expect(vsPar(30000, parFor(c, WEEK, 'weak'), 1)).toBe(1.5);
    expect(vsPar(80000, parFor(c, WEEK, 'strong'), 1)).toBe(0.8);
    expect(vsPar(700, parFor(c, WEEK, 'short'), 1)).toBeUndefined();
  });

  it('takes Hard and Insane against the same (Normal) par, on their own boards', () => {
    expect(parRanking(c, WEEK, 0, 'hard').map((e) => e.forceId)).toEqual(['hard']);
    expect(vsPar(400, parFor(c, WEEK, 'hard'), 0)).toBe(0.5);
    expect(parText(1.316)).toBe('132% of par');
  });
});
