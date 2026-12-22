import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setSaveHealth } from '../model/saveHealth';
import { loadPiece, NoConnection } from './lazyPage';

let reload: ReturnType<typeof vi.fn>;
const missing = () => Promise.reject(new Error('Failed to fetch dynamically imported module'));
const reach = (ok: boolean) => vi.stubGlobal('fetch', vi.fn(() => (ok ? Promise.resolve({ ok }) : Promise.reject(new TypeError('offline')))));

beforeEach(() => {
  const kept = new Map<string, string>();
  reload = vi.fn();
  vi.stubGlobal('window', { location: { href: 'http://x/#/a', reload } });
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('sessionStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
  setSaveHealth({ saving: 'ok' });
});
afterEach(() => {
  setSaveHealth({ saving: 'ok' });
  vi.unstubAllGlobals();
});

describe('a piece of the app that fails to load', () => {
  it('never reloads without a connection', async () => {
    reach(false);
    await expect(loadPiece(missing)).rejects.toBeInstanceOf(NoConnection);
    vi.stubGlobal('navigator', { onLine: false });
    await expect(loadPiece(missing)).rejects.toBeInstanceOf(NoConnection);
    expect(reload).not.toHaveBeenCalled();
  });
  it('reloads once for a new version, then says so', async () => {
    reach(true);
    void loadPiece(missing);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    await expect(loadPiece(missing)).rejects.toThrow(/dynamically/);
    expect(reload).toHaveBeenCalledTimes(1);
  });
  it('does not reload over changes that could not be saved', async () => {
    reach(true);
    setSaveHealth({ saving: 'full' });
    await expect(loadPiece(missing)).rejects.toThrow(/dynamically/);
    expect(reload).not.toHaveBeenCalled();
  });
});
