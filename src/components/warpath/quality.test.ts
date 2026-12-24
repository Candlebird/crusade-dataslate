import { describe, expect, it } from 'vitest';
import { LOOKS, Quality } from './quality';

const run = (q: Quality, ms: number, frames: number) => { for (let i = 0; i < frames; i++) q.frame(ms); };

describe('Warpath drawing quality', () => {
  it('keeps the full look at 60 frames a second, and through a few long frames or a stall', () => {
    const q = new Quality();
    run(q, 16.7, 1000);
    for (let i = 0; i < 1000; i++) q.frame(i % 30 ? 16.7 : 50);
    q.frame(4000);
    expect(q.level).toBe(0);
  });

  it('steps down while frames run long, and back up only after a good while of quick ones', () => {
    const q = new Quality();
    run(q, 34, 90);
    expect(q.level).toBe(1);
    run(q, 28, 90);
    expect(q.level).toBe(2);
    run(q, 16.7, 90 * 5);
    expect(q.level).toBe(2);
    run(q, 16.7, 90 * 40);
    expect(q.level).toBe(0);
  });

  it('steps down within seconds on a device that crawls', () => {
    const q = new Quality();
    run(q, 300, 15);
    expect(q.level).toBe(1);
  });

  it('gives the full look back, for good, when the screen itself runs at 30', () => {
    const q = new Quality();
    run(q, 33.3, 90 * LOOKS.length);
    expect(q.level).toBe(0);
    run(q, 33.3, 90 * 20);
    expect(q.level).toBe(0);
  });
});
