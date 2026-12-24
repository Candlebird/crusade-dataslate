import { describe, expect, it } from 'vitest';
import { nextSpot, nextStep, tooSoon } from './nextStep';
import { placeDraft } from './shards';
import { startProblem } from './run';
import { blankRun } from './testRun';
import type { DrawnShard, TrainingRun } from './types';

const HAND: DrawnShard[] = [1, 2, 3, 4, 5].map(() => ({ type: 'swift', grade: 1 }));
const placing = (): TrainingRun => ({ ...blankRun(), draft: { step: 'place', hand: HAND.map((h) => ({ ...h })), placed: [] } });

describe('the main button', () => {
  it('counts the draft down, then asks for the keep, then starts the wave', () => {
    const run = placing();
    expect(nextStep(run)).toEqual({ kind: 'place', label: 'Tap the map: Shard 1 of 5' });
    placeDraft(run, 0, 20, 20);
    expect(nextStep(run).label).toBe('Tap the map: Shard 2 of 5');
    expect(nextStep(run, { spot: true }).label).toBe('Place Shard 2 of 5');
    for (let i = 1; i < 5; i++) placeDraft(run, 0, 20 + 3 * i, 20);
    expect(nextStep(run).kind).toBe('keep');
    run.draft = { step: 'done', hand: [], placed: [] };
    expect(nextStep(run)).toEqual({ kind: 'start', label: 'Start wave 1' });
  });

  it('only offers to start a wave that can start', () => {
    const run = blankRun();
    run.offer = [{ id: 'ace', rarity: 'Common' }];
    expect(nextStep(run).kind).toBe('card');
    run.offer = undefined;
    run.finale = { final: 25, victory: 'pending' } as TrainingRun['finale'];
    expect(nextStep(run).kind).toBe('victory');
    run.finale = undefined;
    expect(nextStep(run).kind).toBe('start');
    expect(startProblem(run)).toBeNull();
  });

  it('takes the second tap of a double tap for no tap', () => {
    expect(tooSoon(1000, 1150)).toBe(true);
    expect(tooSoon(1000, 1500)).toBe(false);
    expect(tooSoon(-Infinity, 0)).toBe(false);
  });

  it('pauses and resumes a wave', () => {
    const run = { ...blankRun(), phase: 'wave' as const };
    expect(nextStep(run).label).toBe('Pause');
    expect(nextStep(run, { paused: true }).label).toBe('Resume');
  });

  it('takes a blueprint’s spots in order, skipping filled and blocked ones', () => {
    const run = placing();
    const spots = [{ x: 20, y: 20 }, { x: 30, y: 30 }];
    expect(nextSpot(run, spots)).toEqual(spots[0]);
    placeDraft(run, 0, 20, 20);
    expect(nextSpot(run, spots)).toEqual(spots[1]);
    placeDraft(run, 0, 31, 31);
    expect(nextSpot(run, spots)).toBeUndefined();
  });
});
