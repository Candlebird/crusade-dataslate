import { describe, expect, it } from 'vitest';
import { dropOnceSaved, newerRun, payWaiting, runPaid } from './runPay';
import { setSaveHealth } from './saveHealth';

describe('a paid run', () => {
  it('drops its copies at once when the pay saves', () => {
    let drops = 0;
    expect(dropOnceSaved('t:a:1', () => true, () => drops++)).toBe(true);
    expect([drops, runPaid('t:a:1'), payWaiting('t:a:')]).toEqual([1, true, false]);
  });
  it('keeps them while the browser is full, and is not paid again', () => {
    setSaveHealth({ saving: 'full' });
    let drops = 0;
    expect(dropOnceSaved('t:b:1', () => false, () => drops++)).toBe(false);
    expect([drops, runPaid('t:b:1'), payWaiting('t:b:')]).toEqual([0, true, true]);
    setSaveHealth({ saving: 'ok' });
    setSaveHealth({ saving: 'full' });
    setSaveHealth({ saving: 'ok' });
    expect([drops, payWaiting('t:b:')]).toEqual([1, false]);
  });
  it('leaves a later run alone', () => {
    const copy = { savedAt: '2026-01-02', run: { seed: 2 } };
    expect(newerRun(copy, 1, '2026-01-01')).toBe(true);
    expect(newerRun(copy, 2, '2026-01-01')).toBe(false);
    expect(newerRun(copy, 1, '2026-01-03')).toBe(false);
    expect(newerRun(null, 1, '2026-01-01')).toBe(false);
  });
});
