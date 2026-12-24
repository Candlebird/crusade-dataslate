import type { CatalogBook } from '../model/types';
import { isSized, sizeInSlices, type Sizable, type SortieFightKind } from './sortie';

// Sizing a Sortie party up takes a second or more of trial fights and runs (sortie.ts sizeUp), so it's done in a Web
// Worker, a thread of its own (sortieSizer.worker.ts). Where one can't start, or goes quiet, the page does the same work
// itself in short slices. Both run the same code on the same dice, so a party gets the same answer either way.

type Scale = NonNullable<Sizable['scale']>;
/** A party for the worker to size up, dropping whatever it was on. The book comes along the first time only. */
export interface SizerAsk { id: number; run: Sizable; book?: CatalogBook }
/** The worker's word back: still at it (nothing but the id), the answer, or what went wrong. */
export interface SizerSay { id: number; scale?: Scale; error?: string }

/** How long the worker works before it looks for a newer ask, in ms. */
const SLICE = 200;
/** Not a word from the worker for this long and the page takes over; and an idle one is let go after a while. */
const QUIET = 10_000;
const IDLE = 60_000;

/** The worker's side: answers the newest ask. `ready` loads what the fights need before the first one. */
export function sizerDesk(say: (m: SizerSay) => void, ready: () => Promise<void>) {
  let book: CatalogBook | undefined;
  let newest = 0;
  return async ({ id, run, book: sent }: SizerAsk) => {
    book = sent ?? book;
    newest = id;
    try {
      say({ id });
      await ready();
      await sizeInSlices(run, book!, () => {
        if (newest !== id) return false;
        say({ id });
        return true;
      }, SLICE);
      if (isSized(run)) say({ id, scale: run.scale });
    } catch (e) {
      say({ id, error: String(e) });
    }
  };
}

/** The part of a Worker used here, so a test can stand in for one. */
export type SizerThread = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror' | 'onmessageerror'>;

/** The page's side: one worker at most, started when first asked. */
export function partySizer(start: () => SizerThread) {
  let thread: SizerThread | undefined;
  /** No worker to be had: every size-up is done on the page from here on. */
  let broken = false;
  /** The worker has said something, so it can be had: gone quiet, it's only this one that is given up on. */
  let heard = false;
  /** The book the worker holds, as text. */
  let theirs: string | undefined;
  let ids = 0;
  let job: { id: number; key: string; answer: Promise<Scale | undefined>; done: (s?: Scale) => void } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The book last asked with, as text too: every change to the save makes a new copy of the same book. */
  let last: { book?: CatalogBook; text: string } = { text: '' };
  /** Answers got with that book, so going back to a party, or setting out with it again, doesn't wait. */
  const known = new Map<string, Scale>();

  const wait = (ms: number, then: () => void) => {
    clearTimeout(timer);
    timer = setTimeout(then, ms);
  };
  /** Stop the worker; whoever waits on it hears there's no answer. */
  const close = () => {
    clearTimeout(timer);
    thread?.terminate();
    thread = undefined;
    theirs = undefined;
    job?.done();
    job = undefined;
  };
  const fail = () => {
    broken = true;
    close();
  };
  const quiet = () => (heard ? close() : fail());

  const ask = (run: Sizable, book: CatalogBook): Promise<Scale | undefined> => {
    if (last.book !== book) {
      const text = JSON.stringify(book);
      if (text !== last.text) known.clear();
      last = { book, text };
    }
    const { text } = last;
    const key = JSON.stringify([run.party.map((m) => m.unit), run.boss, !!run.even, run.scale]);
    const had = known.get(key);
    if (had) return Promise.resolve(had);
    if (job?.key === key && theirs === text) return job.answer;
    if (broken) return Promise.resolve(undefined);
    job?.done();
    job = undefined;
    try {
      if (!thread) {
        const mine = (thread = start());
        mine.onmessage = ({ data }: MessageEvent<SizerSay>) => {
          if (thread !== mine || !job) return;
          heard = true;
          if (data.id === job.id && data.error) return fail();
          if (data.id !== job.id || !data.scale) return wait(QUIET, quiet);
          known.set(job.key, data.scale);
          job.done(data.scale);
          job = undefined;
          wait(IDLE, close);
        };
        mine.onerror = mine.onmessageerror = () => { if (thread === mine) fail(); };
      }
      let done!: (s?: Scale) => void;
      const answer = new Promise<Scale | undefined>((ok) => (done = ok));
      const id = ++ids;
      // Only what sizing needs: the rest of a run can't be told apart by it anyway.
      thread.postMessage({ id, run: { party: run.party.map((m) => ({ unit: m.unit })), boss: run.boss, even: run.even, scale: run.scale }, ...(theirs === text ? {} : { book }) } satisfies SizerAsk);
      theirs = text;
      job = { id, key, answer, done };
      wait(QUIET, quiet);
      return answer;
    } catch {
      fail();
      return Promise.resolve(undefined);
    }
  };

  return {
    /** Size a run's party up. Stops when `alive` says so. */
    async size(run: Sizable, book: CatalogBook, alive: () => boolean) {
      const scale = await ask(run, book);
      if (!alive()) return;
      if (!scale) return sizeInSlices(run, book, alive);
      // A fight entered meanwhile may have worked some out already: the same answer.
      run.scale ??= {};
      for (const k of Object.keys(scale) as SortieFightKind[]) run.scale[k] ??= scale[k];
    },
    /** Start on a party that may set out soon. Only in the worker: the page has better things to do. */
    ahead(run: Sizable, book: CatalogBook) {
      void ask(run, book);
    },
    close,
  };
}

/** The site's own sizer. */
export const sizer = partySizer(() => new Worker(new URL('./sortieSizer.worker.ts', import.meta.url), { type: 'module', name: 'sortie-sizer' }));
