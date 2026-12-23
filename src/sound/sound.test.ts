import { describe, expect, it } from 'vitest';
import { MAX_VOICES, Mixer, SOUNDS, TAKES, getSound, play, readPrefs, setSound, unheard, type SoundName } from './sound';

describe('sound', () => {
  it('has a recording for every sound, and a sound for every recording', () => {
    for (const [name, takes] of Object.entries(TAKES)) expect(takes.length, name).toBeGreaterThan(0);
    const all = Object.keys(import.meta.glob('./clips/*.mp3'));
    expect(Object.values(TAKES).flat().length).toBe(all.length);
  });

  it('thins out a crowded fight', () => {
    const m = new Mixer();
    const first = m.admit('gun', 0);
    m.started('gun', 5000);
    expect(first).toBe(SOUNDS.gun.vol);
    expect(m.admit('gun', SOUNDS.gun.gap - 1)).toBe(0);
    const second = m.admit('gun', SOUNDS.gun.gap);
    expect(second).toBeGreaterThan(0);
    expect(second).toBeLessThan(first);
    for (let i = 0; i < SOUNDS.gun.max; i++) m.started('gun', 5000);
    expect(m.admit('gun', 1000)).toBe(0);
    expect(m.admit('gun', 6000)).toBe(first);
  });

  it('lets a sound play now though the same one is planned for later', () => {
    const m = new Mixer();
    expect(m.admit('gun', 1000, 0)).toBeGreaterThan(0);
    m.started('gun', 1500, 1000);
    expect(m.admit('gun', 100, 100)).toBe(SOUNDS.gun.vol);
    expect(m.admit('gun', 1000 + SOUNDS.gun.gap - 1, 200)).toBe(0);
  });

  it('never rings more than the cap at once', () => {
    const m = new Mixer();
    let n = 0;
    for (let t = 0; t < 20_000; t += 10) for (const name of Object.keys(SOUNDS) as SoundName[]) if (m.admit(name, t)) { m.started(name, 1e9); n++; }
    expect(n).toBe(MAX_VOICES);
  });

  it('reads saved settings and shrugs off broken ones', () => {
    expect(readPrefs('{"volume":0.25,"muted":true}')).toEqual({ volume: 0.25, muted: true });
    expect(readPrefs('{"volume":9}')).toEqual({ volume: 1, muted: false });
    for (const bad of [null, '', 'null', '{', '{"volume":"loud"}']) expect(readPrefs(bad)).toEqual({ volume: 0.6, muted: false });
  });

  it('keeps mute and volume apart, and is safe with no audio', () => {
    setSound({ volume: 0.3 });
    setSound({ muted: true });
    expect(getSound()).toEqual({ volume: 0.3, muted: true });
    setSound({ muted: false });
    expect(getSound().volume).toBe(0.3);
    expect(() => play('gun')).not.toThrow();
  });

  it('hears each effect once', () => {
    const seen = new WeakSet<object>();
    const a = {}, b = {};
    expect(unheard([a], seen)).toEqual([a]);
    expect(unheard([a, b], seen)).toEqual([b]);
  });
});
