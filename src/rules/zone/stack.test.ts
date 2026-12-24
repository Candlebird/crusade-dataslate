import { describe, expect, it } from 'vitest';
import { ATTACK_DEFEND_MISSIONS, FACE_OFF_MISSIONS, STANDARD_MISSION } from '../missions';
import { idx } from './board';
import { act, arriveSquares, canStand, chargeTargets, createBattle, deploy, deploySquares, isLarge, moves, pickDeploy, startDeploy, toDeploy } from './engine';
import { mulberry32, playOut, randomArmy, simSetup } from './sim';
import { onTable, type ZBattle } from './state';
import { books, mockBattle } from './testKit';

const at = (b: ZBattle, x: number, y: number) => idx(b.board, x, y);

/** Squares where a side has more than two units, or a large one with company. */
const crowded = (b: ZBattle) => onTable(b).filter((u) => {
  const mates = onTable(b).filter((x) => x.sq === u.sq && x.side === u.side && x !== u);
  return mates.length > 1 || (mates.length > 0 && isLarge(u));
});

describe('the limit on a square', () => {
  it('takes two units of a side, or one large one', () => {
    const b = mockBattle({ a: { side: 0, sq: 0 }, b: { side: 0, sq: 0 }, c: { side: 0, sq: 1 }, big: { side: 0, sq: 4, tough: 12 }, mid: { side: 0, sq: 20, tough: 6 }, foe: { side: 1, sq: 63 } });
    const [a, , c, big, mid] = b.units;
    expect(canStand(b, c, 0), 'a third unit').toBe(false);
    expect(canStand(b, a, 0), 'its own square').toBe(true);
    expect(canStand(b, c, 4), 'beside a large one').toBe(false);
    expect(canStand(b, big, 1), 'a large one beside another').toBe(false);
    expect(canStand(b, c, 20), 'beside a Tough(6) one').toBe(true);
    expect(isLarge(mid)).toBe(false);
    // The whole zone still holds four slots.
    expect(canStand(b, mid, 1)).toBe(false);
  });

  it('keeps full squares out of moves, charges and arrivals, but not out of the way', () => {
    const b = mockBattle({ me: { side: 0, sq: 0 }, x: { side: 0, sq: 1 }, y: { side: 0, sq: 1 }, foe: { side: 1, sq: 3 } });
    const me = b.units[0];
    expect(moves(b, me, 'rush').has(1)).toBe(false);
    expect(moves(b, me, 'rush').has(2), 'past the pair').toBe(true);
    b.units[1].sq = b.units[2].sq = 2;
    expect(chargeTargets(b, me).flatMap((c) => c.froms)).not.toContain(2);
    b.units[1].sq = b.units[2].sq = 40;
    expect(arriveSquares(b, me)).not.toContain(40);
  });

  it('lets a bigger pile from an older save stay and leave, but not grow', () => {
    const b: ZBattle = JSON.parse(JSON.stringify(mockBattle({ a: { side: 0, sq: 9 }, b: { side: 0, sq: 9 }, c: { side: 0, sq: 9 }, d: { side: 0, sq: 12 }, foe: { side: 1, sq: 63 } })));
    const [a, , , d] = b.units;
    expect(moves(b, a, 'advance').has(9), 'it may stay').toBe(true);
    expect(moves(b, a, 'advance').size).toBeGreaterThan(4);
    expect(moves(b, d, 'rush').has(at(b, 1, 1))).toBe(false);
    act(b, { unit: 'a', action: 'hold' });
    expect(a.sq).toBe(9);
    playOut(b);
    expect(b.phase).toBe('ended');
  });

  it('gives a unit a place beside a full deployment zone, never in the enemy\'s', () => {
    const units = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`u${i}`, { side: 0 as const, tough: 18 }]));
    const b = mockBattle({ ...units, foe: { side: 1 } }, { deploy: true });
    startDeploy(b);
    const zone = b.board.deploy[0];
    for (let n = 0; b.phase === 'deploy' && n < 20; n++) {
      const u = toDeploy(b, b.turn)[0];
      const opts = deploySquares(b, u);
      expect(opts.length, u.id).toBeGreaterThan(0);
      deploy(b, u.id, opts[0]);
    }
    expect(b.phase).toBe('battle');
    const out = b.units.filter((u) => u.side === 0 && !zone.includes(u.sq));
    expect(out.length).toBeGreaterThan(0);
    for (const u of out) expect(b.board.deploy[1]).not.toContain(u.sq);
    expect(crowded(b)).toEqual([]);
  });

  it('is kept by the AI and Auto-deploy all battle long', () => {
    const [E, D] = [books.echoes(), books.dothea()];
    for (const [i, m] of [STANDARD_MISSION, FACE_OFF_MISSIONS[0], ...ATTACK_DEFEND_MISSIONS].entries()) {
      const rng = mulberry32(i + 1);
      const b = createBattle(simSetup(m, { book: D, units: randomArmy(D, 2000, rng, 'd') }, { book: E, units: randomArmy(E, 2000, rng, 'e') }, i));
      startDeploy(b);
      for (let n = 0; b.phase === 'deploy' && n < 200; n++) { const u = toDeploy(b, b.turn)[0]; const to = pickDeploy(b, u); if (to === -1) { playOut(b, [0, 1], 0); break; } deploy(b, u.id, to); }
      for (let n = 0; b.phase === 'battle' && n < 500; n++) { playOut(b, [0, 1], 1); expect(crowded(b), m.id).toEqual([]); }
      expect(b.phase, m.id).toBe('ended');
    }
  });
});
