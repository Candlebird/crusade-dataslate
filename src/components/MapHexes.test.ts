import { describe, expect, it } from 'vitest';
import { toPixel } from '../rules/hexmap';
import { stepHex } from './MapHexes';

describe('moving over the map with the arrow keys', () => {
  it('goes one hex the way the arrow points, and back again', () => {
    for (const from of [{ q: 3, r: 2 }, { q: 3, r: 3 }]) {
      const a = toPixel(from, 10);
      const left = toPixel(stepHex(from, 'ArrowLeft')!, 10), right = toPixel(stepHex(from, 'ArrowRight')!, 10);
      expect(left.x).toBeLessThan(a.x);
      expect(right.x).toBeGreaterThan(a.x);
      expect(toPixel(stepHex(from, 'ArrowUp')!, 10).y).toBeLessThan(a.y);
      expect(toPixel(stepHex(from, 'ArrowDown')!, 10).y).toBeGreaterThan(a.y);
      expect(stepHex(stepHex(from, 'ArrowUp')!, 'ArrowDown')).toEqual(from);
    }
  });
  it('leaves other keys alone', () => expect(stepHex({ q: 0, r: 0 }, 'Tab')).toBeUndefined());
});
