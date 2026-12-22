import { describe, expect, it } from 'vitest';
import { mergeJson } from './mergeForce';
import { SyncEngine, textHash, type LocalDoc, type RemoteDoc, type SavedBase, type SyncHost } from './sync';

const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(known: string[] = [], now = () => 0) {
  const log: string[] = [];
  const saved: string[][] = [];
  let fail = false;
  const host: SyncHost = {
    push: async (d) => {
      log.push(`push ${d.path} ${d.json}`);
      if (fail) throw new Error('denied');
    },
    remove: async (p) => void log.push(`remove ${p}`),
    apply: async (p, j) => void log.push(`apply ${p} ${j}`),
    canDelete: (r) => r.owner === 'me',
    readOnly: (p) => void log.push(`readonly ${p}`),
    failed: (p) => void log.push(`failed ${p}`),
    saveKnown: (p) => void saved.push(p),
  };
  const engine = new SyncEngine(host, new Set(known), now);
  return { engine, log, saved, failNext: () => (fail = true), succeed: () => (fail = false) };
}

const L = (id: string, json: string, updatedAt = '2026-01-01', canWrite = true): LocalDoc => ({ path: `forces/${id}`, json, updatedAt, canWrite });
const R = (id: string, json: string, updatedAt = '2026-01-01', owner = 'me'): RemoteDoc => ({ path: `forces/${id}`, json, updatedAt, owner, confirmed: true });

describe('SyncEngine', () => {
  it('waits for the first server snapshot', () => {
    const { engine, log } = setup();
    engine.setLocal([L('a', '1')]);
    engine.setRemote('forces', [], true);
    expect(log).toEqual([]);
    engine.setRemote('forces', [], false);
    expect(log).toEqual(['push forces/a 1']);
  });

  it('pushes local edits once, and not again while the write is in flight', () => {
    const { engine, log } = setup();
    engine.setLocal([L('a', '1')]);
    engine.setRemote('forces', [R('a', '1')], false);
    engine.setLocal([L('a', '2')]);
    engine.setLocal([L('a', '2')]);
    engine.setRemote('forces', [R('a', '2')], false);
    expect(log).toEqual(['push forces/a 2']);
  });

  it('applies remote edits, and waits for them to land before pushing again', () => {
    const { engine, log } = setup();
    engine.setLocal([L('a', '1')]);
    engine.setRemote('forces', [R('a', '1')], false);
    engine.setRemote('forces', [R('a', '2')], false);
    engine.setLocal([L('a', '1')]);
    engine.setLocal([L('a', '2')]);
    expect(log).toEqual(['apply forces/a 2']);
  });

  it('on first sight of a conflict, the newer side wins', () => {
    const a = setup();
    a.engine.setLocal([L('a', 'mine', '2026-02-01')]);
    a.engine.setRemote('forces', [R('a', 'theirs', '2026-01-01')], false);
    expect(a.log).toEqual(['push forces/a mine']);
    const b = setup();
    b.engine.setLocal([L('a', 'mine', '2026-01-01')]);
    b.engine.setRemote('forces', [R('a', 'theirs', '2026-02-01')], false);
    expect(b.log).toEqual(['apply forces/a theirs']);
  });

  it('takes back a force handed to another player without undoing anything', () => {
    const { engine, log } = setup();
    engine.setLocal([L('a', 'mine')]);
    engine.setRemote('forces', [R('a', 'mine')], false);
    engine.setRemote('forces', [R('a', 'given', '2026-02-01', 'other')], false);
    engine.setLocal([L('a', 'given', '2026-02-01', false)]);
    engine.setLocal([L('a', 'given', '2026-02-01', false)]);
    expect(log).toEqual(['apply forces/a given']);
  });

  it('undoes edits to things this user cannot change', () => {
    const { engine, log } = setup();
    engine.setLocal([L('a', '1', '', false)]);
    engine.setRemote('forces', [R('a', '1', '', 'other')], false);
    engine.setLocal([L('a', 'hacked', '', false)]);
    expect(log).toEqual(['readonly forces/a', 'apply forces/a 1']);
  });

  it('deletes remotely what was deleted locally, if allowed', () => {
    const { engine, log } = setup();
    engine.setLocal([L('a', '1'), L('b', '1', '', false)]);
    engine.setRemote('forces', [R('a', '1'), R('b', '1', '', 'other')], false);
    engine.setLocal([]);
    expect(log).toEqual(['remove forces/a', 'readonly forces/b', 'apply forces/b 1']);
  });

  it('deletes locally what was deleted remotely, even between visits', () => {
    const { engine, log } = setup(['forces/a']);
    engine.setLocal([L('a', '1'), L('new', '1')]);
    engine.setRemote('forces', [], false);
    expect(log).toEqual(['apply forces/a null', 'push forces/new 1']);
  });

  it('keeps a refused change here, and sends it again only when asked', async () => {
    const { engine, log, failNext, succeed } = setup();
    engine.setLocal([L('a', '1')]);
    engine.setRemote('forces', [R('a', '1')], false);
    failNext();
    engine.setLocal([L('a', '2', '2026-09-09')]);
    await flush();
    engine.setLocal([L('a', '2', '2026-09-09')]);
    engine.setRemote('forces', [R('a', '1')], false);
    expect(log).toEqual(['push forces/a 2', 'failed forces/a']);
    expect(engine.refused).toEqual(['forces/a']);
    succeed();
    engine.retryFailed(true);
    expect(engine.refused).toEqual(['forces/a']);
    engine.retryFailed();
    await flush();
    expect(log.slice(2)).toEqual(['push forces/a 2']);
    expect(engine.refused).toEqual([]);
  });

  describe('a refused change to a shared document', () => {
    const book = (json: string, updatedAt: string) => ({ path: 'books/b', json, updatedAt });
    const mine = (json: string, updatedAt = '2') => ({ ...book(json, updatedAt), canWrite: true });
    const theirs = (json: string, updatedAt = '1') => ({ ...book(json, updatedAt), owner: 'me', confirmed: true });
    const make = (refusals: Record<string, string> = {}, known: string[] = []) => {
      const kept: unknown[] = [];
      const log: string[] = [];
      let saved = refusals;
      const engine = new SyncEngine({
        push: async (d) => { log.push(`push ${d.json}`); throw new Error('denied'); },
        remove: async () => undefined,
        apply: async (_, j) => void log.push(`apply ${j}`),
        canDelete: () => true,
        readOnly: () => undefined,
        failed: () => undefined,
        saveKnown: () => undefined,
        overwrote: (path, json, base) => void kept.push([path, json, base]),
        saveRefused: (r) => (saved = r),
      }, new Set(known), () => 0, {}, {}, refusals);
      return { engine, kept, log, saved: () => saved };
    };

    it('is kept before the newer copy replaces it', async () => {
      const { engine, kept, log, saved } = make();
      engine.setLocal([mine('old', '1')]);
      engine.setRemote('books', [theirs('old')], false);
      engine.setLocal([mine('edit')]);
      await flush();
      expect(kept).toEqual([]);
      expect(Object.keys(saved())).toEqual(['books/b']);
      engine.setRemote('books', [theirs('newer', '3')], false);
      expect(kept).toEqual([['books/b', 'edit', 'old']]);
      expect(log).toEqual(['push edit', 'apply newer']);
      expect(saved()).toEqual({});
      // Tried again: the very same change goes out once more.
      engine.setLocal([mine('newer', '3')]);
      engine.setLocal([mine('edit')]);
      expect(log[log.length - 1]).toBe('push edit');
    });

    it('is kept when the document was deleted elsewhere', async () => {
      const { engine, kept } = make();
      engine.setLocal([mine('old', '1')]);
      engine.setRemote('books', [theirs('old')], false);
      engine.setLocal([mine('edit')]);
      await flush();
      engine.setRemote('books', [], false);
      expect(kept).toEqual([['books/b', 'edit', 'old']]);
    });

    it('is known again on the next visit', () => {
      const { engine, kept } = make({ 'books/b': textHash('edit') });
      engine.setLocal([mine('edit')]);
      engine.setRemote('books', [theirs('newer', '3')], false);
      expect(kept).toEqual([['books/b', 'edit', undefined]]);
    });

    it('says nothing of a copy that was only out of date', () => {
      const { engine, kept } = make();
      engine.setLocal([mine('old', '1')]);
      engine.setRemote('books', [theirs('newer', '3')], false);
      expect(kept).toEqual([]);
    });
  });

  it('uses cached snapshots once the server has answered', () => {
    const { engine, log } = setup();
    engine.setLocal([L('a', '1')]);
    engine.setRemote('forces', [R('a', '1')], false);
    engine.setRemote('forces', [R('a', '2')], true);
    expect(log).toEqual(['apply forces/a 2']);
  });

  it('keeps each collection waiting for its own first server snapshot', () => {
    const { engine, log } = setup();
    engine.setLocal([L('a', '1'), { path: 'campaign/current', json: 'c', updatedAt: '', canWrite: true }]);
    engine.setRemote('forces', [], false);
    expect(log).toEqual(['push forces/a 1']);
    engine.setRemote('campaign', [], false);
    expect(log).toEqual(['push forces/a 1', 'push campaign/current c']);
  });

  it('remembers only confirmed documents, to spot deletions on the next visit', () => {
    const { engine, saved } = setup();
    engine.setRemote('forces', [R('a', '1'), { ...R('b', '1'), confirmed: false }], false);
    expect(saved).toEqual([['forces/a']]);
    // Nothing new: not saved again.
    engine.setRemote('forces', [R('a', '1')], false);
    expect(saved.length).toBe(1);
  });

  it('on first sight of a conflict with the same updatedAt, the server copy wins', () => {
    const { engine, log } = setup();
    engine.setLocal([L('a', 'mine', '2026-02-01')]);
    engine.setRemote('forces', [R('a', 'theirs', '2026-02-01')], false);
    expect(log).toEqual(['apply forces/a theirs']);
  });

  it('never pushes over the server copy something this user cannot write, even if newer', () => {
    const { engine, log } = setup();
    engine.setLocal([L('a', 'mine', '2026-09-01', false)]);
    engine.setRemote('forces', [R('a', 'theirs', '2026-01-01', 'other')], false);
    expect(log).toEqual(['apply forces/a theirs']);
  });

  it('does not push what this user cannot write when it is missing from the server', () => {
    const { engine, log } = setup();
    engine.setLocal([L('a', '1', '', false)]);
    engine.setRemote('forces', [], false);
    expect(log).toEqual([]);
  });

  it('after an applied remote change lands, waits a grace period for the local copy to catch up', async () => {
    let t = 0;
    const { engine, log } = setup([], () => t);
    engine.setLocal([L('a', '1')]);
    engine.setRemote('forces', [R('a', '1')], false);
    engine.setRemote('forces', [R('a', '2')], false);
    await flush();
    // The local state hasn't picked the change up yet: don't push the stale copy back.
    t = 2000;
    engine.setLocal([L('a', '1')]);
    expect(log).toEqual(['apply forces/a 2']);
    // Past the grace period the local copy counts as a new edit again.
    t = 4000;
    engine.setLocal([L('a', '1', '2026-05-05')]);
    expect(log).toEqual(['apply forces/a 2', 'push forces/a 1']);
  });

  it('lets a later edit through after a refused write', async () => {
    const { engine, log, failNext, succeed } = setup();
    engine.setLocal([L('a', '1')]);
    engine.setRemote('forces', [R('a', '1')], false);
    failNext();
    engine.setLocal([L('a', '2', '2026-09-09')]);
    await flush();
    succeed();
    log.length = 0;
    // The server copy was applied locally; then the user edits again.
    engine.setLocal([L('a', '1')]);
    engine.setLocal([L('a', '3', '2026-09-10')]);
    expect(log).toEqual(['push forces/a 3']);
  });

  it('puts a document back when its deletion is refused', async () => {
    const log: string[] = [];
    const engine = new SyncEngine(
      {
        push: async () => {},
        remove: async (p) => {
          log.push(`remove ${p}`);
          throw new Error('denied');
        },
        apply: async (p, j) => void log.push(`apply ${p} ${j}`),
        canDelete: () => true,
        readOnly: () => {},
        failed: (p) => void log.push(`failed ${p}`),
        saveKnown: () => {},
      },
      new Set(),
    );
    engine.setLocal([L('a', '1')]);
    engine.setRemote('forces', [R('a', '1')], false);
    engine.setLocal([]);
    await flush();
    expect(log).toEqual(['remove forces/a', 'failed forces/a', 'apply forces/a 1']);
  });

  it('takes a third party edit that lands while our write is in flight', () => {
    const { engine, log } = setup();
    engine.setLocal([L('a', '1')]);
    engine.setRemote('forces', [R('a', '1')], false);
    engine.setLocal([L('a', '2')]);
    engine.setRemote('forces', [R('a', 'other')], false);
    expect(log).toEqual(['push forces/a 2', 'apply forces/a other']);
  });

  it('deletes a new document deleted before the server showed it, instead of bringing it back', () => {
    const { engine, log } = setup();
    engine.setRemote('forces', [], false);
    engine.setLocal([L('a', '1')]);
    engine.setLocal([]);
    expect(log).toEqual(['push forces/a 1', 'remove forces/a']);
    // The snapshots that follow (the write, then the delete) change nothing.
    engine.setRemote('forces', [{ ...R('a', '1'), confirmed: false }], false);
    engine.setRemote('forces', [], false);
    expect(log).toEqual(['push forces/a 1', 'remove forces/a']);
  });

  it('never deletes a document whose pulled copy the local state has not shown yet', async () => {
    let t = 0;
    const { engine, log } = setup([], () => t);
    engine.setLocal([]);
    engine.setRemote('forces', [], false);
    // Another device starts a document and keeps saving it, while this tab's local state lags far behind.
    engine.setRemote('forces', [R('a', '1')], false);
    await flush();
    t = 10_000;
    engine.setRemote('forces', [R('a', '2')], false);
    await flush();
    t = 20_000;
    engine.setLocal([]);
    expect(log).toEqual(['apply forces/a 1', 'apply forces/a 2', 'apply forces/a 2']);
    // Once it lands, deleting it here deletes it everywhere.
    engine.setLocal([L('a', '2')]);
    engine.setLocal([]);
    expect(log[log.length - 1]).toBe('remove forces/a');
  });
});

/** A device whose forces combine (mergeForce.ts), with its own local state and a server it shares. */
type Force = { id: string; owner: string; name: string; description: string; umbraShards: number; updatedAt: string };
const F = (over: Partial<Force> = {}): Force => ({ id: 'a', owner: 'me', name: 'A', description: '', umbraShards: 5, updatedAt: '1', ...over });

function device(start: Force | null, known: string[] = [], saved: Record<string, SavedBase> = {}) {
  const d = {
    force: start,
    bases: saved,
    clashes: [] as { path: string; kept: string }[],
    parts: [] as unknown[],
    sent: [] as LocalDoc[],
    error: null as { code: string } | null,
    hold: false,
    release: [] as (() => void)[],
  };
  let t = 0;
  const host: SyncHost = {
    combines: (p) => p.startsWith('forces/'),
    push: async (doc) => {
      if (d.hold) await new Promise<void>((r) => d.release.push(r));
      if (d.error) throw d.error;
      d.sent.push(doc);
    },
    remove: async () => {},
    apply: async (_, json, from) => {
      if (json === null) return void (d.force = null);
      const mine = d.force && JSON.stringify(d.force);
      if (from === undefined || !mine || mine === from) d.force = JSON.parse(json) as Force;
      else {
        const m = mergeJson(from, mine, json);
        d.force = JSON.parse(m.json) as Force;
        d.parts.push(...m.clashes);
      }
      return JSON.stringify(d.force);
    },
    canDelete: () => true,
    readOnly: () => {},
    failed: () => {},
    saveKnown: () => {},
    clash: (path, kept) => void d.clashes.push({ path, kept }),
    saveBases: (b) => void (d.bases = structuredClone(b)),
  };
  const engine = new SyncEngine(host, new Set(known), () => t, {}, saved);
  const local = () => engine.setLocal(d.force ? [{ path: 'forces/a', json: JSON.stringify(d.force), updatedAt: d.force.updatedAt, canWrite: d.force.owner === 'me', fields: { owner: d.force.owner } }] : []);
  const remote = (f: Force | null, extra: Partial<RemoteDoc> = {}) =>
    engine.setRemote('forces', f ? [{ path: 'forces/a', json: JSON.stringify(f), updatedAt: f.updatedAt, owner: f.owner, confirmed: true, ...extra }] : [], false);
  return { d, engine, local, remote, wait: (ms: number) => void (t += ms) };
}

describe('SyncEngine, combining forces', () => {
  it('puts both sides changes together and sends the result', async () => {
    const { d, local, remote } = device(F());
    local();
    remote(F());
    d.force = F({ name: 'Mine', umbraShards: 7, updatedAt: '2' });
    remote(F({ description: 'Theirs', umbraShards: 4, updatedAt: '3' }));
    // The engine still had the old local copy: the edit made meanwhile survives the pull.
    await flush();
    expect(d.force).toEqual(F({ name: 'Mine', description: 'Theirs', umbraShards: 6, updatedAt: '3' }));
    local();
    expect(JSON.parse(d.sent[0].json)).toEqual(d.force);
    expect(d.clashes).toEqual([]);
  });

  it('knows on the next visit that only the server changed, whatever the clocks say', async () => {
    const a = device(F({ updatedAt: '5' }));
    a.local();
    a.remote(F({ updatedAt: '5' }));
    const b = device(F({ updatedAt: '5' }), ['forces/a'], a.d.bases);
    b.local();
    b.remote(F({ name: 'Theirs', updatedAt: '2' }));
    await flush();
    expect(b.d.force?.name).toBe('Theirs');
    expect(b.d.sent).toEqual([]);
  });

  it('combines a change made offline on the last visit', async () => {
    const a = device(F());
    a.local();
    a.remote(F());
    a.d.hold = true;
    a.d.force = F({ name: 'Mine', updatedAt: '2' });
    a.local();
    // Closed before the server answered.
    const b = device(a.d.force, ['forces/a'], a.d.bases);
    b.local();
    b.remote(F({ description: 'Theirs', updatedAt: '3' }));
    await flush();
    expect(b.d.force).toMatchObject({ name: 'Mine', description: 'Theirs' });
  });

  it('sends a change made offline on the last visit when nobody else changed it', async () => {
    const a = device(F());
    a.local();
    a.remote(F());
    a.d.hold = true;
    a.d.force = F({ name: 'Mine', updatedAt: '2' });
    a.local();
    const b = device(a.d.force, ['forces/a'], a.d.bases);
    b.local();
    b.remote(F());
    expect(b.d.sent.length).toBe(1);
  });

  it('counts a write once when its answer got lost and more was changed since', async () => {
    const a = device(F());
    a.local();
    a.remote(F());
    a.d.hold = true;
    a.d.force = F({ umbraShards: 7 });
    a.local();
    const b = device(F({ umbraShards: 8 }), ['forces/a'], a.d.bases);
    b.local();
    b.remote(F({ umbraShards: 7 }));
    await flush();
    expect(b.d.force?.umbraShards).toBe(8);
    expect(JSON.parse(b.d.sent[0].json).umbraShards).toBe(8);
  });

  it('puts its change back when a device that had not seen it wrote over it', async () => {
    const a = device(F());
    a.local();
    a.remote(F());
    a.d.force = F({ name: 'Mine', umbraShards: 7 });
    a.local();
    await flush();
    a.remote(a.d.force);
    a.remote(F({ description: 'Theirs', umbraShards: 6 }), { from: textHash(JSON.stringify(F())) });
    await flush();
    expect(a.d.force).toMatchObject({ name: 'Mine', description: 'Theirs', umbraShards: 8 });
    // Written on top of ours, it is simply newer.
    const b = device(F());
    b.local();
    b.remote(F());
    b.d.force = F({ umbraShards: 7 });
    b.local();
    await flush();
    b.remote(F({ umbraShards: 7 }));
    b.remote(F({ umbraShards: 8 }), { from: textHash(JSON.stringify(F({ umbraShards: 7 }))) });
    await flush();
    expect(b.d.force?.umbraShards).toBe(8);
  });

  it('keeps a refused change through the server showing its old copy again', async () => {
    const { d, engine, local, remote } = device(F());
    local();
    remote(F());
    d.error = { code: 'permission-denied' };
    d.force = F({ name: 'Mine' });
    local();
    remote(F({ name: 'Mine' }), { confirmed: false });
    await flush();
    remote(F());
    await flush();
    expect(d.force?.name).toBe('Mine');
    expect(engine.refused).toEqual(['forces/a']);
    // Another device's change is combined with it, and that is tried again.
    d.error = null;
    remote(F({ description: 'Theirs' }));
    await flush();
    local();
    await flush();
    expect(d.sent.length).toBe(1);
    expect(JSON.parse(d.sent[0].json)).toMatchObject({ name: 'Mine', description: 'Theirs' });
    expect(engine.refused).toEqual([]);
  });

  it('waits, and tries again, when the server is only busy', async () => {
    const { d, engine, local, remote, wait } = device(F());
    local();
    remote(F());
    d.error = { code: 'resource-exhausted' };
    d.force = F({ name: 'Mine' });
    local();
    await flush();
    expect(engine.refused).toEqual([]);
    expect(engine.unsent()).toEqual(['forces/a']);
    d.error = null;
    d.hold = true;
    engine.retryFailed(true);
    expect(engine.unsent(10_000)).toEqual([]);
    wait(10_000);
    expect(engine.unsent(10_000)).toEqual(['forces/a']);
    d.release.forEach((r) => r());
    await flush();
    expect(engine.unsent()).toEqual([]);
  });

  it('keeps a change whole when the force was deleted or handed over meanwhile', async () => {
    for (const next of [null, F({ owner: 'other', updatedAt: '9' })]) {
      const { d, local, remote } = device(F());
      local();
      remote(F());
      d.hold = true;
      d.error = { code: 'permission-denied' };
      d.force = F({ name: 'Mine' });
      local();
      d.release.forEach((r) => r());
      await flush();
      remote(next);
      await flush();
      expect(d.force).toEqual(next);
      expect(d.clashes.map((c) => JSON.parse(c.kept).name)).toEqual(['Mine']);
    }
  });

  it('takes a deletion elsewhere quietly when nothing was changed here', async () => {
    const { d, local, remote } = device(F());
    local();
    remote(F());
    remote(null);
    await flush();
    expect(d.force).toBe(null);
    expect(d.clashes).toEqual([]);
  });

  it('lets the cloud copy go first when the one here was damaged, and keeps the other', async () => {
    const { d, local, remote } = device(F({ name: 'Mended', updatedAt: '0' }), ['forces/a'], { 'forces/a': { h: 'damaged' } });
    local();
    remote(F({ name: 'Whole', updatedAt: '1' }));
    await flush();
    local();
    expect(d.force?.name).toBe('Whole');
    expect(d.sent).toEqual([]);
    expect(d.clashes).toHaveLength(1);
  });

  it("leaves another tab's change to that tab, and sends it itself only when that tab is gone", async () => {
    const adoptIn = (b: ReturnType<typeof device>) =>
      b.engine.adopt([{ path: 'forces/a', json: JSON.stringify(b.d.force), updatedAt: '2', canWrite: true, fields: { owner: 'me' } }]);
    const a = device(F());
    const b = device(F());
    for (const t of [a, b]) { t.local(); t.remote(F()); }
    a.d.force = b.d.force = F({ umbraShards: 7 });
    a.local();
    adoptIn(b);
    // Changed again in this tab before the other's write is seen.
    b.d.force = F({ umbraShards: 8 });
    b.local();
    b.remote(F());
    await flush();
    expect(b.d.sent).toEqual([]);
    a.remote(F({ umbraShards: 7 }));
    b.remote(F({ umbraShards: 7 }));
    b.engine.release(a.d.bases, {});
    await flush();
    expect(JSON.parse(b.d.sent[0].json).umbraShards).toBe(8);
    expect(b.d.sent[0].from).toBe(textHash(JSON.stringify(F({ umbraShards: 7 }))));

    const c = device(F());
    c.local();
    c.remote(F());
    c.d.force = F({ umbraShards: 7 });
    adoptIn(c);
    await flush();
    expect(c.d.sent).toEqual([]);
    c.engine.release({}, {});
    expect(c.d.sent.length).toBe(1);
  });
});
