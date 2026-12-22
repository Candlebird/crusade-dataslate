import { Component, lazy, type ComponentType, type ReactNode } from 'react';
import { loadEchoes } from '../model/seed';
import { saveHealth } from '../model/saveHealth';

// A new deploy renames the code files a page loads on first visit, so a tab opened before it asks for files that are
// gone. Reloading once fetches the new ones; a second failure soon after is shown instead of reloading in a loop.
// Without a connection a reload would only lose the page, so then the player is told and can try again.
const KEY = 'chunkReloadAt';
const QUIET_MS = 15_000;

export class NoConnection extends Error {
  constructor() {
    super('No connection.');
    this.name = 'NoConnection';
  }
}

/** Can the site itself be reached right now? */
export async function siteReachable(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  try {
    return (await fetch(window.location.href.split('#')[0], { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout?.(8000) })).ok;
  } catch {
    return false;
  }
}

/** Reloads the app to pick up a new deploy, unless it just did; says whether it will. */
export function reloadForNewDeploy(): boolean {
  // What couldn't be saved is only on this page.
  if (saveHealth().saving !== 'ok') return false;
  let last = 0;
  try { last = Number(sessionStorage.getItem(KEY)) || 0; } catch { /* storage blocked */ }
  if (Date.now() - last < QUIET_MS) return false;
  try { sessionStorage.setItem(KEY, String(Date.now())); } catch { /* storage blocked */ }
  window.location.reload();
  return true;
}

/** Loads a piece of the app. If it fails: reload once for a new version, or say there is no connection. */
export function loadPiece<T>(load: () => Promise<T>): Promise<T> {
  return load().catch(async (err) => {
    if (!(await siteReachable())) throw new NoConnection();
    if (reloadForNewDeploy()) return new Promise<never>(() => {});
    throw err;
  });
}

/** Pages whose code failed to load: React remembers the failure, so "Try again" starts them afresh. */
const failed = new Set<() => void>();
const tryAgain = () => {
  failed.forEach((again) => again());
  failed.clear();
};

/** React.lazy for a page or window of the app; it also waits for the Void Echoes book, which the battles need. */
export function lazyPage<P extends object>(load: () => Promise<{ default: ComponentType<P> }>) {
  let loaded: Promise<{ default: ComponentType<P> }> | undefined;
  const get = () => (loaded ??= Promise.all([load(), loadEchoes()]).then(([m]) => m));
  const start = () =>
    lazy(() =>
      loadPiece(get).catch((err) => {
        loaded = undefined;
        failed.add(() => void (Inner = start()));
        throw err;
      }),
    ) as unknown as ComponentType<P>;
  let Inner = start();
  const Page = (props: P) => <Inner {...props} />;
  /** Fetch the code ahead of time, so the page opens at once (and without a connection). */
  Page.preload = () => void get().catch(() => void (loaded = undefined));
  return Page;
}

/** Shows a page that failed to load (or crashed) with a way on, instead of a blank screen. */
export class PageBoundary extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error(error);
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (error instanceof NoConnection) {
      return (
        <div className="panel empty">
          <p>No connection. This page needs one the first time you open it. Nothing you saved is lost.</p>
          <div className="row load-again">
            <button className="primary" onClick={() => { tryAgain(); this.setState({ error: undefined }); }}>Try again</button>
            <button onClick={() => window.history.back()}>Back</button>
          </div>
        </div>
      );
    }
    return (
      <div className="panel empty">
        <p>This page didn’t load. The app may have just been updated, or something went wrong here.</p>
        <button className="primary" onClick={() => window.location.reload()}>Reload</button>
        <p className="muted small">{error.message}</p>
      </div>
    );
  }
}
