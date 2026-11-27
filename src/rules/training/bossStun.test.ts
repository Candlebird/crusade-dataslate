import { describe, expect, it } from 'vitest';
import { TRAINING } from '../downtimeData';
import { BASE } from './board';
import { afflict } from './harm';
import { LEGS } from './map';
import { blankRun } from './testRun';
import type { Enemy, Tower } from './types';

// A boss (the siege's colossus too) stays stunned a shorter while than other enemies: stuns still land on it, but a
// stream of them can't pin it in place under every gun on the route.

const enemy = (o: Partial<Enemy> = {}): Enemy =>
  ({ id: 1, kind: 'swarm', x: BASE.x, y: BASE.y, leg: LEGS - 1, hp: 100, maxHp: 100, flies: false, status: {}, dots: [], regrab: 0, ...o }) as Enemy;
const t = { kind: 'unit', id: 9 } as unknown as Tower;

describe('stuns on bosses', () => {
  it('last the full time on an ordinary enemy', () => {
    const e = enemy();
    afflict(blankRun(), t, e, 'stun');
    expect(e.status.stun).toBe(TRAINING.status.stun);
  });

  it('last bossStun of it on a boss and on the colossus, but still land', () => {
    const boss = enemy({ kind: 'brute', final: true, hp: 1e9, maxHp: 1e9 });
    afflict(blankRun(), t, boss, 'stun');
    expect(TRAINING.bossStun).toBeGreaterThan(0);
    expect(TRAINING.bossStun).toBeLessThan(1);
    expect(boss.status.stun).toBeCloseTo(TRAINING.status.stun * TRAINING.bossStun, 6);
  });

  it('leave other statuses on a boss as they were', () => {
    const boss = enemy({ kind: 'brute', final: true, hp: 1e9, maxHp: 1e9 });
    afflict(blankRun(), t, boss, 'slow');
    expect(boss.status.slow).toBe(TRAINING.status.slow);
  });
});
