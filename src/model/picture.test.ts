import { afterEach, describe, expect, it, vi } from 'vitest';
import { readImageAsDataUrl } from './io';

describe('adding a picture', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('fills the background before drawing, so clear parts do not turn black', async () => {
    const calls: string[] = [];
    const ctx = {
      set fillStyle(c: string) { calls.push(`colour ${c}`); },
      fillRect: (...a: number[]) => calls.push(`fill ${a.join(' ')}`),
      drawImage: () => calls.push('draw'),
    };
    const canvas = { width: 0, height: 0, getContext: () => ctx, toDataURL: (type: string) => `data:${type}` };
    vi.stubGlobal('document', { documentElement: {}, createElement: () => canvas });
    vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => ' #123456 ' }));
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
    vi.stubGlobal('Image', class {
      width = 1024;
      height = 512;
      onload = () => {};
      set src(_: string) { queueMicrotask(() => this.onload()); }
    });
    expect(await readImageAsDataUrl({} as File)).toBe('data:image/jpeg');
    expect(calls).toEqual(['colour #123456', 'fill 0 0 512 256', 'draw']);
  });
});
