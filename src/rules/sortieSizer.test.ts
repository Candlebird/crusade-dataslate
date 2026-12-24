import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { normalizeBook } from '../armyforge/book';
import type { Unit } from '../model/types';
import { createRun, isSized, sizeInSlices, type SortieRun } from './sortie';
import { sortiePartyOf } from './sortieBot';
import { partySizer, sizerDesk, type SizerAsk, type SizerThread } from './sortieSizer';
import { SIEGE_FORCES } from './training/testForces';

const book = normalizeBook(JSON.parse(readFileSync('armies/void-echoes.gf.json', 'utf8')));
const party = (i: number): Unit[] => sortiePartyOf(SIEGE_FORCES[i].units, 777)!;
const yes = () => true;

/** A worker standing in: the real desk, with every message copied over as a browser would. */
function thread(asks: SizerAsk[] = []) {
  const t = { onmessage: null, onerror: null, onmessageerror: null, terminate: vi.fn() } as unknown as SizerThread;
  let on = true;
  const desk = sizerDesk((m) => void (on && t.onmessage?.call(t as Worker, { data: structuredClone(m) } as MessageEvent)), async () => {});
  t.postMessage = (m: unknown) => {
    const got = structuredClone(m) as SizerAsk;
    asks.push(got);
    setTimeout(() => void (on && desk(got)), 0);
  };
  t.terminate = vi.fn(() => { on = false; });
  return t;
}
/** The same run sized on the page, from scratch: a fresh copy of the book has no answers kept with it. */
const onPage = async (run: SortieRun) => {
  const same = structuredClone(run);
  await sizeInSlices(same, structuredClone(book), yes);
  return same.scale;
};

describe('Sizing a party up off the page’s thread', () => {
  it('gives a party exactly the sizes the page would, old way and new', async () => {
    const s = partySizer(thread);
    for (const [i, weekly] of [[0], [7], [13, '2026-W52']] as [number, string?][]) {
      const run = createRun(party(i), 40 + i, 'free', 'short', { weekly });
      const want = await onPage(run);
      await s.size(run, book, yes);
      expect(isSized(run)).toBe(true);
      expect(run.scale, `party ${i}`).toEqual(want);
    }
    s.close();
  }, 30_000);

  it('starts on a party early, and setting out with it asks nothing more', async () => {
    const asks: SizerAsk[] = [];
    const s = partySizer(() => thread(asks));
    s.ahead(createRun(party(0), 5), book);
    const run = createRun(party(0), 5);
    await s.size(run, book, yes);
    // Again, and with the copy of the book any change to the save makes.
    const again = createRun(party(0), 5);
    await s.size(again, structuredClone(book), yes);
    expect(again.scale).toEqual(run.scale);
    expect(asks).toHaveLength(1);
    s.close();
  });

  it('drops a party for the next one picked, sending the book only once', async () => {
    const asks: SizerAsk[] = [];
    const s = partySizer(() => thread(asks));
    s.ahead(createRun(party(0), 5), book);
    const run = createRun(party(2), 5);
    await s.size(run, book, yes);
    expect(run.scale).toEqual(await onPage(run));
    expect(asks.map((a) => !!a.book)).toEqual([true, false]);
    s.close();
  });

  it('leaves the run alone once the page has closed, and works again after', async () => {
    const s = partySizer(thread);
    const run = createRun(party(0), 5);
    let open = true;
    const sizing = s.size(run, book, () => open);
    open = false;
    s.close();
    await sizing;
    expect(run.scale).toBeUndefined();
    await s.size(run, book, yes);
    expect(isSized(run)).toBe(true);
    s.close();
  });

  it('sizes on the page where a worker can’t start, breaks or goes quiet, to the same answer', async () => {
    const mute = () => ({ onmessage: null, onerror: null, onmessageerror: null, postMessage: () => {}, terminate: () => {} }) as unknown as SizerThread;
    const starts: Record<string, () => SizerThread> = {
      blocked: () => { throw new Error('SecurityError'); },
      unloadable: () => { const t = mute(); setTimeout(() => t.onerror?.call(t as never, {} as ErrorEvent), 5); return t; },
      failing: () => { const t = thread(); const post = t.postMessage; t.postMessage = (m: SizerAsk) => post.call(t, { ...m, book: undefined }); return t; },
      quiet: mute,
    };
    const want = await onPage(createRun(party(0), 5));
    for (const [name, start] of Object.entries(starts)) {
      if (name === 'quiet') vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const started = vi.fn(start);
      const s = partySizer(started);
      const run = createRun(party(0), 5);
      const sizing = s.size(run, book, yes);
      if (name === 'quiet') { await vi.advanceTimersByTimeAsync(10_001); vi.useRealTimers(); }
      await sizing;
      expect(run.scale, name).toEqual(want);
      // It doesn't try again.
      await s.size(createRun(party(2), 5), book, () => false);
      expect(started, name).toHaveBeenCalledTimes(1);
    }
  }, 30_000);
});
