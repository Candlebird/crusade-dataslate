import { Component, type ReactNode } from 'react';
import { backupName, downloadText, rawBackup } from '../model/io';
import { STORAGE_KEY } from '../model/storageKey';

// The last resort: something outside any page broke. It reads the save itself, since the app that normally does is what
// failed, so the player can always take their data with them.

const savedText = (): string | null => {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
};

/** `offline`: nothing broke, but a first visit needs the connection. */
export function CrashScreen({ error, offline }: { error?: Error; offline?: boolean }) {
  const saved = savedText();
  return (
    <div className="crash-screen">
      <div className="panel empty">
        <h1>{offline ? 'No connection' : 'Something went wrong'}</h1>
        {offline ? <p>The first visit needs a connection. Check yours, then reload.</p>
          : saved ? <p>Your saved data is still on this device. Reload to carry on. If this keeps coming back, download a backup and send it to the GM.</p>
            : <p>Reload to try again. If this keeps coming back, tell the GM.</p>}
        <div className="row load-again">
          <button className="primary" onClick={() => window.location.reload()}>Reload</button>
          {saved && <button onClick={() => downloadText(backupName(), rawBackup(saved))}>Download backup</button>}
        </div>
        {error && !offline && <p className="muted small">{error.message}</p>}
      </div>
    </div>
  );
}

/** Around the whole app. */
export class RootBoundary extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error(error);
  }
  render() {
    return this.state.error ? <CrashScreen error={this.state.error} /> : this.props.children;
  }
}
