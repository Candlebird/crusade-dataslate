import { describe, expect, it } from 'vitest';
import { newForce } from '../../model/factory';
import { TRAINING } from '../downtimeData';
import { trainingFeats, trainingRepeats } from '../feats';
import { featFacts } from './featFacts';
import { newFinale } from './finale';
import { blankRun } from './testRun';
import type { TrainingRun } from './types';

// The Weekly Siege's damage feats count the best single damage check; the weekly repeat counts the whole attempt.

const siege = (o: Partial<TrainingRun>, week = TRAINING.siege.checksFrom): TrainingRun =>
  Object.assign(blankRun(), { siege: week, finale: newFinale(TRAINING.finale.from, week) }, o);

describe('Weekly Siege damage feats', () => {
  it('count the best single check, not the checks added up', () => {
    const facts = featFacts(newForce('t'), siege({ checks: [9000, 9500.4, 8000] }));
    expect(facts).toMatchObject({ siege: 26500, siegeBest: 9500 });
    expect(trainingFeats(0, 0, facts)).toEqual(['siege6']);
    expect(trainingRepeats(0, 0, facts)).toEqual(['siegeRep']);
  });

  it('count an earlier check when it was the best', () => {
    const facts = featFacts(newForce('t'), siege({ checks: [4000, 25000, 100] }));
    expect(trainingFeats(0, 0, facts)).toContain('siege25');
  });

  it('pay nothing before the first check', () => {
    expect(trainingFeats(0, 0, featFacts(newForce('t'), siege({})))).toEqual([]);
  });
});
