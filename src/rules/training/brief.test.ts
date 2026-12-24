import { describe, expect, it } from 'vitest';
import { TRAINING_ENEMIES, type TrainingEnemyKind } from '../downtimeData';
import { foeBrief, foeCount, towerBrief, towerWeak } from './brief';
import { shardPiece } from './shards';
import { blankRun, testEnemy, testUnit } from './testRun';

const at = { x: 10, y: 10 };

describe('a tower in short', () => {
  it('says what it can’t hit', () => {
    expect(towerWeak(shardPiece(1, at, 'blast', 2, false))).toMatch(/flyers \(can’t hit them\)/);
    expect(towerWeak(shardPiece(1, at, 'firepower', 2, false))).toBe('Weak at: walkers (can’t hit them).');
    expect(towerWeak(shardPiece(1, at, 'assault', 2, false))).toMatch(/short reach/);
  });

  it('calls a gun light against armour only when armour takes half of it or more', () => {
    const gun = testUnit().guns[0];
    expect(towerWeak(testUnit())).toMatch(/armour/);
    expect(towerWeak(testUnit({ guns: [{ ...gun, deadly: 3 }] }))).not.toMatch(/armour/);
    expect(towerWeak(testUnit({ guns: [{ ...gun, rending: true }] }))).not.toMatch(/armour/);
  });

  it('ranks it by the damage it did, once a wave has been fought', () => {
    const run = blankRun();
    const a = testUnit({ id: 1 });
    const b = testUnit({ id: 2, x: 30 });
    run.pieces = [a, b];
    expect(towerBrief(run, a).strong).toMatch(/^About [\d.]+ damage a second/);
    a.waveDealt = 30;
    b.waveDealt = 10;
    expect(towerBrief(run, a).strong).toMatch(/^75% of the damage last wave \(the most\)/);
    expect(towerBrief(run, b).strong).toMatch(/^25% of the damage last wave \(2nd of 2\)/);
    b.waveDealt = 0;
    expect(towerBrief(run, b).strong).toMatch(/^No damage last wave/);
  });
});

describe('an enemy in short', () => {
  it('has every kind’s ability, numbers and answer', () => {
    for (const kind of Object.keys(TRAINING_ENEMIES) as TrainingEnemyKind[]) {
      const b = foeBrief(testEnemy({ kind, hp: 4.26, maxHp: 10 }), 2);
      expect(b.does.length).toBeGreaterThan(10);
      expect(b.strong).toContain('4.3 of 10 wounds left');
      if (kind !== 'lord') expect(b.weak).toMatch(/^Weak to: /);
    }
    expect(foeBrief(testEnemy({ kind: 'mirror' }), 2).weak).toContain('melee');
    expect(foeBrief(testEnemy({ flies: true }), 1).does).toMatch(/Flyers/);
  });

  it('counts them', () => {
    expect(foeCount('brute', 1)).toBe('1 Brute');
    expect(foeCount('drone', 12)).toBe('12 Echo Drones');
  });
});
