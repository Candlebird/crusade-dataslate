/**
 * Two-way sync between the local app state and the cloud, as plain logic so it can be tested
 * without Firebase. Each synced thing (a force, the campaign, a book…) is one document at a path
 * like "forces/abc", holding its JSON. On most, the last write wins; on first sight of a document that differs on both
 * sides, the newer updatedAt wins.
 *
 * Combining paths (forces, battles, missions): when both sides changed since they last agreed, both sides' changes are
 * put together (the host's apply, cloud/mergeForce.ts) and the result is sent. What can't be combined is kept as a
 * clash for the owner to choose. A change the server refuses, or that hasn't got there, stays on this device.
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
  /** Combining paths: fingerprint of the copy this one was made from (set by the engine as it sends it). */
  from?: string;
}

/** A combining path's last agreed copy, kept between visits (saveBases). */
export interface SavedBase {
  /** Its fingerprint. */
  h: string;
  /** The copy itself, only while this device holds changes the server hasn't confirmed. */
  j?: string;
  /** Fingerprint of a write whose answer hadn't come yet. */
  sent?: string;
}

/** A short fingerprint of a document's JSON (two 32-bit FNV-style mixes and its length). */
export function textHash(s: string): string {
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x85ebca6b) ^ (b >>> 13);
  }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}-${s.length.toString(36)}`;
}

export interface RemoteDoc {
  path: string;
  json: string;
  updatedAt: string;
  owner?: string;
  /** False while the server hasn't acknowledged our own write yet. */
  confirmed: boolean;
  /** Combining paths: fingerprint of the copy it was made from. */
  from?: string;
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
  /** `over`: the server's copy it replaces, if any. */
  push(doc: LocalDoc, over?: RemoteDoc): Promise<void>;
  remove(path: string): Promise<void>;
  /**
   * Replace the local copy (null = delete it). May be slow, e.g. fetching pictures. On a merging or combining path,
   * `from` is the copy to measure this device's changes from. On a merging one it is the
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
  /** Is this a path where edits on two devices are put together by `apply`? */
  combines?(path: string): boolean;
  /** `kept` lost to another version of the same thing (null: to its deletion): keep it for its owner to choose. */
  clash?(path: string, kept: string): void;
  /** A change the server refused is about to be replaced by the server's copy (or its deletion). Not for combining paths.
   *  `base`: the copy it was made from, if known. */
  overwrote?(path: string, kept: string, base: string | undefined): void;
  /** Fingerprints of the refused changes, to keep between visits: they are known again by them. */
  saveRefused?(refused: Record<string, string>): void;
  /** The copies combining paths were last agreed on, to keep between visits. */
  saveBases?(bases: Record<string, SavedBase>): void;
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
  private failed = new Map<string, { json: string; passing: boolean }>();
  /** Writes without an answer yet, with the copy they were made from and when they went out. */
  private sending = new Map<string, { base: string | undefined; json: string; at: number }>();
  /** Combining paths: our last write and the copy it was made from, to notice it being overwritten unseen. */
  private sent = new Map<string, { base: string; json: string }>();
  /** Refused changes by fingerprint, those of earlier visits too. Not on combining paths. */
  private refusals: Map<string, string>;
  private bases = new Map<string, SavedBase>();
  private fingerprints = new Map<string, { json: string; h: string }>();
  /** Changes another tab of this browser made, by the JSON it left: that tab sends them, so they wait for release(). */
  private held = new Map<string, string | null>();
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
    /** Combining paths: what saveBases kept on the last visit. */
    savedBases: Record<string, SavedBase> = {},
    /** What saveRefused kept on the last visit. */
    refusals: Record<string, string> = {},
  ) {
    this.refusals = new Map(Object.entries(refusals));
    this.bases = new Map(Object.entries(savedBases));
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

  /** Changes the server refused: kept on this device, not sent again until retryFailed(). */
  get refused(): string[] {
    return this.failing(false);
  }

  /** Changes on their way for longer than `ms`, or put off by a passing error. */
  unsent(ms = 0): string[] {
    const late = [...this.sending].filter(([, s]) => this.now() - s.at >= ms).map(([p]) => p);
    return [...new Set([...late, ...this.waiting, ...this.failing(true)])];
  }

  private failing(passing: boolean): string[] {
    return [...this.failed].filter(([p, f]) => f.passing === passing && this.local.get(p)?.json === f.json).map(([p]) => p);
  }

  /** Send the refused changes again (or only those put off by a passing error). */
  retryFailed(onlyPassing = false): void {
    const paths = [...this.failed].filter(([, f]) => !onlyPassing || f.passing).map(([p]) => p);
    for (const p of paths) this.failed.delete(p);
    for (const c of new Set(paths.map(collectionOf))) if (this.ready.has(c)) this.reconcile(c);
    this.keepBases();
  }

  /** Is this document the same here and on the server, as far as is known (or gone here)? */
  inSync(path: string): boolean {
    const json = this.local.get(path)?.json;
    if (json === undefined) return true;
    return this.synced.get(path) === json && !this.sending.has(path) && !this.failed.has(path) && !this.held.has(path);
  }

  setLocal(docs: LocalDoc[]): void {
    this.local = new Map(docs.map((d) => [d.path, d]));
    for (const d of docs) this.landed.add(d.path);
    for (const c of this.ready) this.reconcile(c);
    this.keepBases();
  }

  /** The local state came from another tab, which is sending its changes itself: they aren't sent from here too, until
   *  release() (that tab may have been closed). */
  adopt(docs: LocalDoc[]): void {
    const next = new Map(docs.map((d) => [d.path, d.json]));
    for (const path of new Set([...this.local.keys(), ...next.keys()])) {
      const json = next.get(path) ?? null;
      if (json !== (this.local.get(path)?.json ?? null) || this.applying.has(path)) this.held.set(path, json);
    }
    this.setLocal(docs);
  }

  get holding(): boolean {
    return this.held.size > 0;
  }

  /** Go on with what adopt() held back, measured from what the other tab kept: `bases` (saveBases) and `merged` (saveBase). */
  release(bases: Record<string, SavedBase>, merged: Record<string, string>): void {
    for (const [path, json] of this.held) {
      const b = bases[path];
      if (this.merges(path)) {
        if (merged[path] !== undefined) this.synced.set(path, merged[path]);
      } else if (b && this.combines(path)) {
        const base = b.j ?? (json !== null && textHash(json) === b.h ? json : undefined);
        if (base === undefined) continue;
        this.bases.set(path, b);
        this.synced.set(path, base);
      }
    }
    this.held.clear();
    for (const c of this.ready) this.reconcile(c);
    this.keepBases();
  }

  private hash(path: string, json: string): string {
    const old = this.fingerprints.get(path);
    if (old?.json === json) return old.h;
    const h = textHash(json);
    this.fingerprints.set(path, { json, h });
    return h;
  }

  /** Note what each combining document was last agreed on. One being replaced right now keeps its earlier note, so a
   *  tab closed half way never takes the old copy for a new edit. */
  private keepBases(): void {
    if (!this.host.saveBases) return;
    for (const [path, L] of this.local) {
      if (!this.combines(path) || !L.canWrite || this.applying.has(path) || this.held.has(path)) continue;
      const out = this.sending.get(path);
      const base = out ? out.base : this.synced.get(path);
      if (base === undefined) continue;
      const kept = this.bases.get(path);
      const dirty = L.json !== base;
      const sent = out && textHash(out.json);
      if (kept && (kept.j !== undefined) === dirty && kept.sent === sent && kept.h === this.hash(path, base)) continue;
      this.bases.set(path, { h: this.hash(path, base), ...(dirty ? { j: base } : {}), ...(sent ? { sent } : {}) });
    }
    for (const path of this.bases.keys()) if (this.ready.has(collectionOf(path)) && !this.local.has(path)) this.bases.delete(path);
    this.host.saveBases(Object.fromEntries(this.bases));
  }

  /** First sight of a document that differs on both sides: what the last visit noted tells which side changed. */
  private recall(path: string, lj: string, rj: string): string | undefined {
    const b = this.bases.get(path);
    if (!b || this.synced.has(path)) return this.synced.get(path);
    const mine = textHash(lj);
    const theirs = textHash(rj);
    // The server's copy is the one we knew, or our own last write: only this side changed since.
    const base = theirs === b.h || theirs === b.sent ? rj : mine === b.h ? lj : b.j;
    if (base !== undefined) this.synced.set(path, base);
    return base;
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
    this.keepBases();
  }

  private reconcile(collection: string): void {
    const remote = this.remote.get(collection) ?? new Map<string, RemoteDoc>();
    const inCollection = (p: string) => collectionOf(p) === collection;
    const paths = new Set([...remote.keys(), ...[...this.local.keys()].filter(inCollection), ...[...this.synced.keys()].filter(inCollection)]);
    for (const path of paths) this.step(path, this.local.get(path), remote.get(path));
  }

  private step(path: string, L: LocalDoc | undefined, R: RemoteDoc | undefined): void {
    let S = this.synced.get(path);
    let rj = R?.json ?? null;
    // Our own write, shown before the server took it, and refused since: the server's real copy follows.
    if (R && !R.confirmed && !this.sending.has(path) && !this.merges(path) && this.owned(path)) return;
    if (S === undefined && L && R && L.json !== R.json && this.combines(path)) S = this.recall(path, L.json, R.json);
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
      this.held.delete(path);
      if (R?.confirmed || rj === null) this.noteRefused(path, null);
      if (rj === null) this.synced.delete(path);
      else {
        this.synced.set(path, rj);
        if (R?.confirmed) this.failed.delete(path);
        if (merging && S !== rj) this.host.saveBase?.(path, rj);
      }
      return;
    }
    if (this.held.has(path)) return;
    const blocked = L !== undefined && this.failed.get(path)?.json === lj;

    if (L && rj !== null) {
      const localChanged = lj !== S;
      const remoteChanged = rj !== S;
      if (!remoteChanged) {
        if (!L.canWrite) return this.pull(path, rj, true);
        // Refused, or put off: it stays here until it is tried again.
        return blocked ? undefined : this.push(L, R, rj);
      }
      if (this.combines(path)) return this.combine(path, L, R!, rj, S);
      if (!localChanged) return this.pull(path, rj, false, lj);
      if (merging && S !== undefined && L.canWrite && !blocked) return this.push(L, R, rj);
      if (L.canWrite && !blocked && L.updatedAt > (R?.updatedAt ?? '')) return this.push(L, R, rj);
      this.giveUp(path, L.json, S, blocked);
      return this.pull(path, rj, false, lj);
    }
    if (L) {
      if (this.known.has(path)) {
        // It was on the server before and isn't now: deleted elsewhere.
        this.forget(path);
        if (L.canWrite && S !== undefined && lj !== S && this.combines(path)) this.host.clash?.(path, L.json);
        else if (lj !== S) this.giveUp(path, L.json, S, blocked);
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

  private noteRefused(path: string, json: string | null): void {
    if (this.combines(path)) return;
    const h = json === null ? undefined : textHash(json);
    if (this.refusals.get(path) === h) return;
    if (h === undefined) this.refusals.delete(path);
    else this.refusals.set(path, h);
    this.host.saveRefused?.(Object.fromEntries(this.refusals));
  }

  /** The local copy is about to be replaced: if it holds a change the server didn't take, the host keeps it. */
  private giveUp(path: string, json: string, base: string | undefined, blocked: boolean): void {
    if (this.combines(path) || !(blocked || this.refusals.get(path) === textHash(json))) return;
    this.host.overwrote?.(path, json, base);
    this.failed.delete(path);
    this.noteRefused(path, null);
  }

  /** Has this device written it this visit, or does it combine? Then an unconfirmed copy is this device's own. */
  private owned(path: string): boolean {
    return this.combines(path) || this.failed.has(path);
  }

  /** The server's copy of a combining document changed. */
  private combine(path: string, L: LocalDoc, R: RemoteDoc, rj: string, S: string | undefined): void {
    const theirs = L.fields?.owner !== undefined && R.owner !== undefined && R.owner !== L.fields.owner;
    if (S !== undefined && L.json === S) {
      const last = this.sent.get(path);
      this.sent.delete(path);
      // Written over the copy we changed, by a device that hadn't seen our change yet: put our change back in.
      const unseen = last && last.json === S && R.from !== undefined && R.from === textHash(last.base) && last.base !== last.json;
      return this.pull(path, rj, false, unseen && L.canWrite && !theirs ? last.base : S);
    }
    if (!L.canWrite) return this.pull(path, rj);
    if (theirs) {
      // It changed hands with a change of ours unsent.
      this.host.clash?.(path, L.json);
      return this.pull(path, rj);
    }
    if (S !== undefined) return this.pull(path, rj, false, S);
    // Nothing to compare with: the later one is used, and the other kept if this side is known to have changed.
    const mine = L.updatedAt > R.updatedAt;
    if (this.bases.has(path)) this.host.clash?.(path, mine ? rj : L.json);
    return mine ? this.push(L, R, rj) : this.pull(path, rj);
  }

  private combines(path: string): boolean {
    return this.host.combines?.(path) ?? false;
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
    const { path } = L;
    const base = this.synced.get(path);
    // A write on top of one still on its way: until the first is confirmed, both are measured from the same copy.
    const first = this.sending.get(path);
    const mine = { base: first ? first.base : base, json: L.json, at: first ? first.at : this.now() };
    this.sending.set(path, mine);
    if (this.combines(path) && base !== undefined) this.sent.set(path, { base, json: L.json });
    this.pushing.set(path, R?.json ?? null);
    this.synced.set(path, L.json);
    this.failed.delete(path);
    const doc = this.combines(path) && base !== undefined ? { ...L, from: textHash(base) } : L;
    this.host.push(doc, R).then(
      () => {
        if (this.sending.get(path) !== mine) return;
        this.sending.delete(path);
        this.noteRefused(path, null);
        this.keepBases();
      },
      (err) => {
        const latest = this.sending.get(path) === mine;
        // A later write is on its way: it carries this change too, and its answer counts.
        if (!latest) return;
        this.sending.delete(path);
        this.sent.delete(path);
        this.pushing.delete(path);
        if (mine.base === undefined) this.synced.delete(path);
        else this.synced.set(path, mine.base);
        this.failed.set(path, { json: L.json, passing: passing(err) });
        this.noteRefused(path, L.json);
        this.host.failed(path, err);
        this.reconcile(collectionOf(path));
        this.keepBases();
      },
    );
  }

  private pushMerged(L: LocalDoc, base: string | null): void {
    const { path } = L;
    this.writing.add(path);
    this.host.pushMerged!(L, base).then(
      (w) => {
        this.writing.delete(path);
        this.written.set(path, w);
        this.noteRefused(path, null);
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
        this.failed.set(path, { json: L.json, passing: false });
        this.noteRefused(path, L.json);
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
    const merging = this.merges(path) || this.combines(path);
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
