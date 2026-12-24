import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrainingRun } from '../rules/training';
import type { Fight } from '../rules/versus/fight';
import type { WarpathRun } from '../rules/warpath/types';
import type { SoundName } from './sound';

const played: SoundName[] = [];
const stopped: SoundName[] = [];
vi.mock('./sound', async (original) => ({
  ...(await original<typeof import('./sound')>()),
  play: (name: SoundName) => { played.push(name); return () => { stopped.push(name); }; },
}));

const { captured, endingCue, endingFor, fieldEar, fightEar, playBlows, trainingEar, trainingPhaseCue, warpathEar, zoneCue } = await import('./games');

const heard = () => played.splice(0);
beforeEach(() => { played.length = 0; stopped.length = 0; });

describe('endings', () => {
  it('sounds only for a game that ends while on screen', () => {
    expect(endingCue('playing', 'win')).toBe('win');
    expect(endingCue('playing', 'loss')).toBe('lose');
    expect(endingCue('win', 'win')).toBeNull();
    expect(endingCue(undefined, 'win')).toBeNull();
    expect(endingCue('playing', undefined)).toBeNull();
  });
  it('is a win or loss only for someone on one side', () => {
    expect(endingFor('a', ['a'])).toBe('win');
    expect(endingFor('b', ['a'])).toBe('loss');
    expect(endingFor('a', ['a', 'b'])).toBe('draw');
    expect(endingFor('draw', ['a'])).toBe('draw');
    expect(endingFor(undefined, ['a'])).toBe('playing');
    expect(endingFor(0, [0])).toBe('win'); // zone sides are numbers
  });
});

describe('Warpath', () => {
  it('plays each new effect once, and the end of the run', () => {
    const run = { phase: 'play', bossesDone: 0, enemies: [], fx: [{ kind: 'boom', x: 0, y: 0, n: 3, t: 1 }] } as unknown as WarpathRun;
    const listen = warpathEar(run);
    listen();
    expect(heard()).toEqual([]); // there before it was opened
    run.fx.push({ kind: 'shot', x: 0, y: 0, t: 1 }, { kind: 'dmg', x: 0, y: 0, t: 1 }, { kind: 'dmg', x: 0, y: 0, t: 1, hurt: true, hero: true });
    run.fx.push({ kind: 'heal', x: 0, y: 0, t: 1, hurt: true }); // an enemy's
    run.enemies.push({ boss: 'lord' } as WarpathRun['enemies'][number]);
    listen();
    expect(heard()).toEqual(['gun', 'hurt', 'boss']);
    run.phase = 'card';
    listen();
    listen();
    expect(heard()).toEqual(['level']);
    run.fx.push({ kind: 'level', x: 0, y: 0, t: 1 }); // the card picked
    run.phase = 'play';
    listen();
    expect(heard()).toEqual([]);
    run.fx.push({ kind: 'level', x: 0, y: 0, t: 1 }); // auto-play: cards opened and picked between two looks
    listen();
    expect(heard()).toEqual(['level']);
    run.phase = 'over';
    listen();
    expect(heard()).toEqual(['fall', 'lose']);
  });
});

it('Warpath: a squad losing a model is not the hero hurt, and a boss on a resumed run is no news', () => {
  const run = { phase: 'play', bossesDone: 0, enemies: [{ boss: 'lord' }], fx: [] } as unknown as WarpathRun;
  const listen = warpathEar(run);
  run.fx.push({ kind: 'dmg', x: 0, y: 0, t: 1, hurt: true });
  listen();
  expect(heard()).toEqual([]);
});

describe('Training', () => {
  it('sounds a wave, a leak and the end', () => {
    const run = { phase: 'build', baseHp: 10, enemies: [], fx: [] } as unknown as TrainingRun;
    const listen = trainingEar(run);
    run.phase = 'wave';
    listen();
    expect(heard()).toEqual(['wave']);
    run.baseHp = 8;
    listen();
    listen();
    expect(heard()).toEqual(['leak']);
    run.phase = 'over';
    listen();
    expect(heard()).toEqual(['lose']);
  });
  it('sounds a Victory once, not again when it is banked', () => {
    const fin = (victory: string) => ({ victory }) as unknown as TrainingRun['finale'];
    expect(trainingPhaseCue({ phase: 'build', finale: fin('pending') }, 'wave')).toEqual(['win']);
    expect(trainingPhaseCue({ phase: 'over', finale: fin('banked') }, 'build')).toBeNull();
    expect(trainingPhaseCue({ phase: 'build' }, 'wave')).toBeNull();
  });
});

it('Barrage: a shell is heard leaving once its wait is over, then landing', () => {
  const listen = fieldEar([]);
  const shell = { done: false, wait: 5, gun: { melee: false, blast: 3 } };
  listen([], [shell]);
  expect(heard()).toEqual([]);
  shell.wait = 0;
  listen([], [shell]);
  listen([], [shell]);
  expect(heard()).toEqual(['launch', 'whistle']);
  expect(stopped).toEqual([]);
  shell.done = true;
  listen([{ k: 'boom', x: 0, y: 0, r: 20 } as Parameters<typeof listen>[0][number]], [shell]);
  expect(heard()).toEqual(['bigboom']);
  expect(stopped).toEqual(['whistle']);
});

it('Barrage: a gun without Blast (a blast of 1) sounds as a gun, not a launcher', () => {
  const listen = fieldEar([]);
  listen([], [{ done: true, wait: 0, gun: { melee: false, blast: 1 } }]);
  expect(heard()).toEqual(['cannon']);
  listen([], [{ done: false, wait: 0, gun: { melee: false, blast: 1 } }]);
  expect(heard()).toEqual(['cannon']);
});

it('Castle War: shots, deaths and hits on the castle', () => {
  const castle = { struct: true, tag: -1, hp: 50 };
  const f = { shots: [], dead: [], agents: [castle] } as unknown as Fight;
  const listen = fightEar();
  listen([f, undefined]);
  expect(heard()).toEqual([]);
  f.shots.push({ melee: false } as Fight['shots'][number]);
  castle.hp = 40;
  listen([f]);
  listen([f]);
  expect(heard()).toEqual(['gun', 'leak']);
});

it('Castle War: a tower rings when hit and crashes when it falls, once', () => {
  const tower = { struct: true, tag: -2, hp: 50, out: false };
  const f = { shots: [], dead: [], agents: [tower] } as unknown as Fight;
  const listen = fightEar();
  listen([f]);
  tower.hp = 20;
  listen([f]);
  tower.hp = 0;
  tower.out = true;
  listen([f]);
  listen([f]);
  expect(heard()).toEqual(['ricochet', 'bigboom']);
});

it('Bastion: a creep that gets through sounds once, a dead one and Castle War units do not', () => {
  const creep = { hp: 3, tag: 1, out: false };
  const f = { shots: [], dead: [], agents: [creep, { hp: 0, tag: 1, out: true }] } as unknown as Fight;
  const bastion = fightEar(true);
  const castle = fightEar();
  bastion([f]);
  expect(heard()).toEqual([]);
  creep.out = true;
  castle([f]);
  expect(heard()).toEqual([]);
  bastion([f]);
  bastion([f]);
  expect(heard()).toEqual(['leak']);
});

it('Sortie: a blow each, and a rout', () => {
  playBlows([
    { n: 1, from: 'a', to: 'b', hits: 2, dmg: 1, melee: false, mine: true },
    { n: 2, from: 'b', to: 'a', hits: 0, dmg: 0, melee: true, mine: false, routed: true },
  ], 100);
  expect(heard()).toEqual(['gun', 'swing', 'fall']);
  playBlows([{ n: 3, from: 'a', to: 'a', hits: 0, dmg: 0, melee: false, mine: true, mended: 2 }, { n: 4, from: 'a', to: 'a', hits: 2, dmg: 2, melee: false, mine: true, sure: true }], 100);
  expect(heard()).toEqual(['heal', 'spell']);
});

it('Zone battle: a marker taken is a capture, one lost is not', () => {
  expect(captured(['', 1], [0, 1])).toBe(true);
  expect(captured([0], [1])).toBe(true);
  expect(captured([0, 1], ['x', 1])).toBe(false);
  expect(captured([], [0])).toBe(false);
  expect(zoneCue({ kind: 'burst', miss: false })).toEqual(['boom']);
});
