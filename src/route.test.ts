import { describe, expect, it } from 'vitest';
import { PLAY_MODES, href, parseRoute } from './route';

describe('routes', () => {
  it('opens Home for an empty or unknown link', () => {
    for (const h of ['', '#', '#/', '#/nowhere']) expect(parseRoute(h)).toEqual({ page: 'home' });
  });
  it('gives the five places their own links', () => {
    expect(parseRoute(href.home()).page).toBe('home');
    expect(parseRoute(href.campaign()).page).toBe('campaign');
    expect(parseRoute(href.play()).page).toBe('play');
    expect(parseRoute(href.forces()).page).toBe('forces');
    expect(parseRoute(href.more()).page).toBe('more');
  });
  it('opens a game for a force from its link', () => {
    expect(parseRoute(href.play('f1'))).toEqual({ page: 'play', forceId: 'f1', mode: undefined });
    for (const mode of PLAY_MODES) expect(parseRoute(href.play('f1', mode))).toEqual({ page: 'play', forceId: 'f1', mode });
    expect(parseRoute('#/play/f1/nope')).toEqual({ page: 'play', forceId: 'f1', mode: undefined });
  });
  it('keeps old Custom games links working', () => {
    expect(parseRoute('#/force/f1/games')).toEqual({ page: 'play', forceId: 'f1' });
  });
});
