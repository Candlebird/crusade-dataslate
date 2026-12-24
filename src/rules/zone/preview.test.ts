import { describe, expect, it } from 'vitest';
import { attackNow, act } from './engine';
import { explain, tellingLines } from './explain';
import { previewAttack, previewText } from './preview';
import type { LogLine } from './state';
import { mockBattle } from './testKit';

describe('the preview of an attack', () => {
  it('says what a shot, a charge and a fight are likely to do, and leaves the battle and its dice alone', () => {
    const b = mockBattle({
      guns: { side: 0, sq: 0, models: 5, range: 24, attacks: 2, quality: 3 }, axes: { side: 0, sq: 9, models: 5, attacks: 3, quality: 3 },
      weak: { side: 1, sq: 11, models: 3, defense: 6 }, tank: { side: 1, sq: 3, tough: 12, defense: 2 },
    }, { seed: 5 });
    const before = JSON.stringify(b);
    const [guns, axes, weak, tank] = b.units;
    const easy = previewAttack(b, guns, weak, 'shoot'), hard = previewAttack(b, guns, tank, 'shoot');
    expect(easy.wounds).toBeGreaterThan(2);
    expect(easy.kill).toBeGreaterThan(0.5);
    expect(hard.wounds).toBeLessThan(2);
    expect(hard.kill).toBe(0);
    expect(easy.back).toBe(0);
    const charge = previewAttack(b, axes, tank, 'charge');
    expect(charge.back).toBeGreaterThan(0);
    expect(JSON.stringify(b)).toBe(before);
    // Its own dice: the same whatever the battle's next roll is.
    b.rng.seed = 99;
    expect(previewAttack(b, guns, weak, 'shoot')).toEqual(easy);
    expect(previewText(easy, weak, 'shoot')).toMatch(/^about 3 wounds of 3 · \d+% destroyed$/);
    expect(previewText({ wounds: 0, back: 0, kill: 0, shake: 0, lose: 0 }, tank, 'shoot')).toBe('hardly a scratch');
    expect(previewText({ wounds: 2, back: 0.4, kill: 0, shake: 0.5, lose: 0 }, tank, 'charge')).toBe('about 2 wounds of 12 · 50% Shaken · under 1 wound back');
  });

  it('comes near what really happens over many battles', () => {
    let dealt = 0;
    const mk = (seed: number) => mockBattle({ guns: { side: 0, sq: 0, models: 5, range: 24, attacks: 2 }, tank: { side: 1, sq: 3, tough: 24 } }, { seed });
    for (let i = 0; i < 200; i++) { const b = mk(i * 31); act(b, { unit: 'guns', action: 'hold', target: 'tank' }, true); attackNow(b, 'tank'); dealt += b.units[1].p.models[0].hurt; }
    const b = mk(1);
    expect(Math.abs(previewAttack(b, b.units[0], b.units[1], 'shoot', undefined, 200).wounds - dealt / 200)).toBeLessThan(0.5);
  });
});

describe('results in words', () => {
  const line = (l: Partial<LogLine>): LogLine => ({ round: 1, kind: 'shoot', text: '', ...l });
  it('adds the dice up', () => {
    const dice = [{ label: 'Rifle ×5 to hit', need: 4, rolls: [1, 2, 4, 5, 6], ok: 3 }, { label: 'Tank Defense', need: 4, rolls: [1, 4, 5], ok: 2 }];
    expect(explain(line({ dice }))).toBe('5 shots, 3 hit, 1 got through');
    expect(explain(line({ kind: 'melee', dice: [{ ...dice[0], rolls: [1], ok: 0 }] }))).toBe('1 blow, none hit');
    expect(explain(line({ dice: [dice[0], { ...dice[1], rolls: [4, 4, 4], ok: 3 }] }))).toBe('5 shots, 3 hit, all saved');
    expect(explain(line({ kind: 'morale', dice: [{ label: 'Morale (half strength)', need: 4, rolls: [2], ok: 0 }] }))).toBe('rolled 2, needed 4+');
    expect(explain(line({ kind: 'move' }))).toBe('');
  });
  it('tells the blows of an activation rather than its move', () => {
    const move = line({ kind: 'move', text: 'moves' }), hit = line({ text: 'shoots' });
    expect(tellingLines([move, hit])).toEqual([hit]);
    expect(tellingLines([move])).toEqual([move]);
    expect(tellingLines([])).toEqual([]);
  });
});
