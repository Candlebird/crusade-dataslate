import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CrashScreen, RootBoundary } from './CrashScreen';

describe('the crash screen', () => {
  afterEach(() => vi.unstubAllGlobals());
  const saved = (text: string | null) => vi.stubGlobal('localStorage', { getItem: () => text });

  it('offers a reload, and a backup when there is a save', () => {
    saved('{"forces":[]}');
    const html = renderToString(<CrashScreen error={new Error('Broken bit')} />);
    for (const text of ['Reload', 'Download backup', 'Broken bit']) expect(html).toContain(text);
  });

  it('offers no backup when nothing is saved', () => {
    saved(null);
    const html = renderToString(<CrashScreen error={new Error('Broken bit')} />);
    expect(html).toContain('Reload');
    expect(html).not.toContain('Download backup');
  });

  it('says a first visit needs a connection', () => {
    saved(null);
    const html = renderToString(<CrashScreen offline />);
    expect(html).toContain('No connection');
    expect(html).not.toContain('Something went wrong');
  });

  it('takes over from a broken app', () => {
    expect(RootBoundary.getDerivedStateFromError(new Error('x')).error?.message).toBe('x');
  });
});
