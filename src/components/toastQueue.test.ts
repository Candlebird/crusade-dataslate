import { describe, expect, it } from 'vitest';
import { addToast, makeToast, toastTime } from './toastQueue';

describe('toasts', () => {
  it('stay longer for longer text, and longer still with a button', () => {
    expect(toastTime('Saved')).toBe(4000);
    expect(toastTime('x'.repeat(100))).toBe(8000);
    expect(toastTime('x'.repeat(1000))).toBe(15000);
    expect(toastTime('Removed', true)).toBe(10000);
  });

  it('queue instead of replacing each other', () => {
    const q = ['a', 'b', 'c', 'd'].reduce((all, t) => addToast(all, makeToast(t)), [] as ReturnType<typeof makeToast>[]);
    expect(q.map((t) => t.text)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('show the same words once, but keep every Undo', () => {
    let q = addToast([], makeToast('Saved'));
    const first = q[0].id;
    q = addToast(q, makeToast('Saved'));
    expect(q).toHaveLength(1);
    expect(q[0].id).not.toBe(first);
    q = addToast(q, makeToast('Removed', { action: { label: 'Undo', run: () => {} } }));
    q = addToast(q, makeToast('Removed', { action: { label: 'Undo', run: () => {} } }));
    expect(q).toHaveLength(3);
  });
});
