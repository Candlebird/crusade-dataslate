/**
 * Two-way sync between the local app state and the cloud, as plain logic so it can be tested
 * without Firebase. Each synced thing (a force, the campaign, a book…) is one document at a path
 * like "forces/abc", holding its JSON. Last write wins per document; on first sight of a document
 * that differs on both sides, the newer updatedAt wins.
 *
 * Merging paths (the campaign, which everyone edits) work differently: the host's write reads the server's copy first
 * and combines both sides' changes since the last copy they agreed on, so nobody overwrites anyone. That write can't
 * be made offline: it waits (`paused`) and is made again on `resume`.
 */

export interface LocalDoc {
  path: string;
  json: string;
  updatedAt: string;
  canWrite: boolean;
  /** Extra fields stored beside the data (e.g. owner), which the security rules check. */
  fields?: Record<string, string>;
}

export interface RemoteDoc {
  path: string;
  json: string;
  updatedAt: string;
  owner?: string;
  /** False while the server hasn't acknowledged our own write yet. */
  confirmed: boolean;
  /** Merging paths: counts the writes, so an old snapshot is told from a new one. */
  rev?: number;
  /** The campaign: does it hold the GM's part in a field of its own yet? */
  guarded?: boolean;
}

/** What a merging write left on the server. */
export interface MergedWrite {
  json: string;
  rev?: number;
  /** What the server held before it (null: nothing). */
  replaced: string | null;
  notes?: string[];
}

export interface SyncHost {
  push(doc: LocalDoc): Promise<void>;
  remove(path: string): Promise<void>;
  /**
   * Replace the local copy (null = delete it). May be slow, e.g. fetching pictures. On a merging path, `from` is the
   * local copy `json` takes the place of: changes made since are kept, and what the local copy became is returned
   * (null: it has been deleted meanwhile).
   */
  apply(path: string, json: string | null, from?: string): Promise<string | null | void>;
  canDelete(remote: RemoteDoc): boolean;
  /** A local edit to something this user can't change was undone. */
  readOnly(path: string): void;
  failed(path: string, err: unknown): void;
  /** Paths the server has confirmed, kept between visits to spot remote deletions. */
  saveKnown(paths: string[]): void;
  /** Is this a path both sides' changes are combined on? Then the members below are needed too. */
  merges?(path: string): boolean;
  /** Combine `doc` with the server's copy. `base`: the copy it was changed from (null: there was none). */
  pushMerged?(doc: LocalDoc, base: string | null): Promise<MergedWrite>;
  /** The copy both sides now agree on, kept between visits: later changes are measured from it. */
  saveBase?(path: string, json: string): void;
  /** A merging write went through, with anything the player should know. */
  wrote?(path: string, notes: string[]): void;
  /** A merging write couldn't reach the server; it waits for resume(). */
  paused?(path: string, err: unknown): void;
}

const collectionOf = (path: string) => path.slice(0, path.indexOf('/'));

/** How long to wait for an applied remote change to show up in the local state. */
const APPLY_GRACE_MS = 3000;

/** Errors of a merging write that pass: offline, a busy server, or the document changing (or going) under it. */
const PASSING = new Set([
  'unavailable', 'deadline-exceeded', 'aborted', 'cancelled', 'internal', 'unknown', 'resource-exhausted', 'failed-precondition', 'not-found',
]);
const passing = (err: unknown) => PASSING.has(String((err as { code?: unknown } | null)?.code ?? '').replace(/^firestore\//, ''));

export class SyncEngine {
  private local = new Map<string, LocalDoc>();
  private remote = new Map<string, Map<string, RemoteDoc>>();
  private ready = new Set<string>();
  /** Last JSON both sides agreed on. */
  private synced = new Map<string, string>();
  /** Writes in flight: the remote JSON from before the write (null = no doc). */
  private pushing = new Map<string, string | null>();
  /** Remote changes being applied locally: local edits to these wait until they land. */
  private applying = new Map<string, { json: string | null; until: number }>();
  /** Writes the server refused, so they aren't retried in a loop. */
  private failed = new Map<string, string>();
  /** Documents the local state has shown since we last pulled them: only these can be deleted locally. */
  private landed = new Set<string>();
  /** Merging paths: writes in flight, writes waiting for the server, and what the last one left there. */
  private writing = new Set<string>();
  private waiting = new Set<string>();
  private written = new Map<string, MergedWrite>();

  constructor(
    private host: SyncHost,
    private known: Set<string>,
    private now: () => number = Date.now,
    /** Merging paths: the copies saved by saveBase on the last visit. */
    bases: Record<string, string> = {},
  ) {
    for (const [path, json] of Object.entries(bases)) this.synced.set(path, json);
  }

  /** Are writes waiting for the server? */
  get paused(): boolean {
    return this.waiting.size > 0;
  }

  /** Try the waiting writes again. */
  resume(): void {
    const paths = [...this.waiting];
    this.waiting.clear();
    for (const c of new Set(paths.map(collectionOf))) if (this.ready.has(c)) this.reconcile(c);
  }

  setLocal(docs: LocalDoc[]): void {
    this.local = new Map(docs.map((d) => [d.path, d]));
    for (const d of docs) this.landed.add(d.path);
    for (const c of this.ready) this.reconcile(c);
  }

  /** A snapshot of one collection. Cached snapshots before the first server one are ignored. */
  setRemote(collection: string, docs: RemoteDoc[], fromCache: boolean): void {
    if (fromCache && !this.ready.has(collection)) return;
    this.remote.set(collection, new Map(docs.map((d) => [d.path, d])));
    this.ready.add(collection);
    if (!fromCache) for (const p of [...this.waiting]) if (collectionOf(p) === collection) this.waiting.delete(p);
    const before = this.known.size;
    for (const d of docs) if (d.confirmed) this.known.add(d.path);
    if (this.known.size !== before) this.host.saveKnown([...this.known]);
    this.reconcile(collection);
  }

  private reconcile(collection: string): void {
    const remote = this.remote.get(collection) ?? new Map<string, RemoteDoc>();
    const inCollection = (p: string) => collectionOf(p) === collection;
    const paths = new Set([...remote.keys(), ...[...this.local.keys()].filter(inCollection), ...[...this.synced.keys()].filter(inCollection)]);
    for (const path of paths) this.step(path, this.local.get(path), remote.get(path));
  }

  private step(path: string, L: LocalDoc | undefined, R: RemoteDoc | undefined): void {
    const S = this.synced.get(path);
    let rj = R?.json ?? null;
    const merging = this.merges(path);
    if (merging) {
      if (this.writing.has(path) || this.waiting.has(path)) return;
      rj = this.afterWrite(path, R);
    }
    if (this.pushing.has(path)) {
      // Until the snapshot shows our write, act as if it already landed.
      if (this.pushing.get(path) === rj) rj = S ?? null;
      else this.pushing.delete(path);
    }
    const lj = L?.json ?? null;
    const app = this.applying.get(path);
    if (app) {
      if (lj === app.json || this.now() > app.until) this.applying.delete(path);
      else return;
    }
    if (lj === rj) {
      if (rj === null) this.synced.delete(path);
      else {
        this.synced.set(path, rj);
        if (merging && S !== rj) this.host.saveBase?.(path, rj);
      }
      return;
    }
    const blocked = L !== undefined && this.failed.get(path) === lj;

    if (L && rj !== null) {
      const localChanged = lj !== S;
      const remoteChanged = rj !== S;
      if (!remoteChanged) return L.canWrite && !blocked ? this.push(L, R, rj) : this.pull(path, rj, !L.canWrite, lj);
      if (!localChanged) return this.pull(path, rj, false, lj);
      if (merging && S !== undefined && L.canWrite && !blocked) return this.push(L, R, rj);
      if (L.canWrite && !blocked && L.updatedAt > (R?.updatedAt ?? '')) return this.push(L, R, rj);
      return this.pull(path, rj, false, lj);
    }
    if (L) {
      if (this.known.has(path)) {
        // It was on the server before and isn't now: deleted elsewhere.
        this.forget(path);
        return this.pull(path, null);
      }
      if (L.canWrite && !blocked) this.push(L, R, rj);
      return;
    }
    if (rj === null) return;
    if (S !== undefined) {
      // A pulled copy that never reached the local state (a background tab can lag well past the grace period)
      // wasn't deleted here: pull it again rather than delete it for everyone.
      if (!this.landed.has(path)) return this.pull(path, rj);
      // Deleted locally since the last sync. With no remote copy yet, it is our own new document whose write
      // hasn't shown up in a snapshot: take it back.
      if (R ? this.host.canDelete(R) : this.pushing.has(path) || this.written.has(path)) return this.remove(path, merging && R ? R.json : rj);
      return this.pull(path, rj, true);
    }
    this.pull(path, rj);
  }

  private merges(path: string): boolean {
    return this.host.merges?.(path) ?? false;
  }

  /** What the server holds, for a snapshot that may be from before our last merging write. */
  private afterWrite(path: string, R: RemoteDoc | undefined): string | null {
    const w = this.written.get(path);
    if (!w) return R?.json ?? null;
    const stale = !R ? w.replaced === null : R.rev !== undefined && w.rev !== undefined ? R.rev < w.rev : R.json === w.replaced;
    if (stale) return w.json;
    this.written.delete(path);
    return R?.json ?? null;
  }

  private push(L: LocalDoc, R: RemoteDoc | undefined, rj: string | null): void {
    if (this.merges(L.path)) return this.pushMerged(L, this.synced.get(L.path) ?? rj);
    this.pushing.set(L.path, R?.json ?? null);
    this.synced.set(L.path, L.json);
    this.host.push(L).catch((err) => {
      this.pushing.delete(L.path);
      this.synced.delete(L.path);
      this.failed.set(L.path, L.json);
      this.host.failed(L.path, err);
      this.reconcile(collectionOf(L.path));
    });
  }

  private pushMerged(L: LocalDoc, base: string | null): void {
    const { path } = L;
    this.writing.add(path);
    this.host.pushMerged!(L, base).then(
      (w) => {
        this.writing.delete(path);
        this.written.set(path, w);
        this.host.wrote?.(path, w.notes ?? []);
        this.synced.set(path, w.json);
        if (w.json === L.json) this.host.saveBase?.(path, w.json);
        else if (this.local.has(path)) this.pull(path, w.json, false, L.json);
        this.reconcile(collectionOf(path));
      },
      (err) => {
        this.writing.delete(path);
        if (passing(err)) {
          this.waiting.add(path);
          this.host.paused?.(path, err);
          return;
        }
        this.failed.set(path, L.json);
        this.host.failed(path, err);
        this.reconcile(collectionOf(path));
      },
    );
  }

  private remove(path: string, rj: string): void {
    this.written.delete(path);
    this.pushing.set(path, rj);
    this.synced.delete(path);
    this.forget(path);
    this.host.remove(path).catch((err) => {
      this.pushing.delete(path);
      this.host.failed(path, err);
      this.reconcile(collectionOf(path));
    });
  }

  private pull(path: string, json: string | null, readOnly = false, from: string | null = null): void {
    const merging = this.merges(path);
    const before = this.synced.get(path);
    this.landed.delete(path);
    if (json === null) this.synced.delete(path);
    else this.synced.set(path, json);
    const entry: { json: string | null; until: number } = { json, until: Infinity };
    this.applying.set(path, entry);
    if (readOnly) this.host.readOnly(path);
    this.host.apply(path, json, merging && from !== null ? from : undefined).then(
      (became) => {
        entry.until = this.now() + APPLY_GRACE_MS;
        if (!merging || became === undefined) return;
        entry.json = became;
        // Deleted here while the change came in: that deletion still counts.
        if (became === null && json !== null) this.landed.add(path);
      },
      (err) => {
        this.applying.delete(path);
        // The local copy is still the old one: its changes are still measured from what it was made from.
        if (merging && before !== undefined) this.synced.set(path, before);
        this.host.failed(path, err);
      },
    );
  }

  private forget(path: string): void {
    if (this.known.delete(path)) this.host.saveKnown([...this.known]);
  }
}
