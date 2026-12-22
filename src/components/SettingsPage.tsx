import { useStore } from '../model/store';
import { exportBackup } from '../model/io';
import { buildSeedState, loadStarter } from '../model/seed';
import { DEFAULT_SETTINGS, type Settings } from '../model/types';
import { Dropzone, Panel, Stepper, TextField, toast } from './ui';
import { useImporter } from './importer';
import { useCloud } from '../cloud/CloudSync';
import { PlayersPanel } from '../cloud/Players';
import { DEFAULT_PROXY } from '../armyforge/book';

const BP_LABELS: [keyof Settings['bp'], string][] = [
  ['normal', 'Normal trait'],
  ['unique', 'Unique trait'],
  ['scar', 'Battle scar'],
  ['Common', 'Common relic'],
  ['Rare', 'Rare relic'],
  ['Legendary', 'Legendary relic'],
];

export default function SettingsPage() {
  const { state, update, replaceState } = useStore();
  const importFiles = useImporter();
  const cloud = useCloud();
  const locked = !!cloud.email && !cloud.isGm;
  const s = state.settings;
  const set = (fn: (d: Settings) => void) => update((d) => fn(d.settings));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
        </div>
      </div>

      <div className="cols-2">
        <Panel
          id="settings.rules"
          title="House rules"
          extra={!locked && (
            <button className="ghost" onClick={() => set((d) => Object.assign(d, structuredClone(DEFAULT_SETTINGS), { armyForgeProxy: d.armyForgeProxy }))}>
              Reset to defaults
            </button>
          )}
        >
          <fieldset className="fields" disabled={locked}>
            <label className="field span-all">
              Supply per Requisition Point
              <Stepper value={s.supplyPerRp} step={50} min={0} onChange={(n) => set((d) => void (d.supplyPerRp = n))} />
            </label>
            {BP_LABELS.map(([k, label]) => (
              <label key={k} className="field">
                {label} BP
                <Stepper value={s.bp[k]} onChange={(n) => set((d) => void (d.bp[k] = n))} />
              </label>
            ))}
          </fieldset>
          <p className="muted small" style={{ marginTop: '0.75rem' }}>
            {locked
              ? 'Set by the GM for everyone in the campaign.'
              : cloud.isGm
                ? "You're the GM: these apply to every player."
                : "These apply only in this browser. Sign in to use the GM's house rules."}
          </p>
        </Panel>

        <div>
          <PlayersPanel />
          <Panel id="settings.proxy" title="Army Forge proxy">
            <label className="field">
              Proxy URL (optional)
              <TextField value={s.armyForgeProxy} placeholder={DEFAULT_PROXY || "https://your-worker.workers.dev"} onCommit={(v) => set((d) => void (d.armyForgeProxy = v.trim()))} />
            </label>
            <p className="muted small">
              Army Forge blocks other sites from fetching its books, so the app uses a small proxy (proxy/worker.js, a free Cloudflare
              Worker). {DEFAULT_PROXY ? 'The group proxy is built in. Set a URL only to use a different one.' : 'Paste its URL here.'}
            </p>
          </Panel>

          <Panel id="settings.data" title="Data">
            <p className="muted small">
              {cloud.email
                ? 'Your data is in this browser and the campaign database. Export a backup now and then anyway.'
                : 'Data is stored in this browser only. Export a backup regularly, especially before clearing browser data.'}
            </p>
            <div className="row" style={{ margin: '0.5rem 0 0.75rem' }}>
              <button className="primary" onClick={() => exportBackup(state)}>Export backup</button>
            </div>
            <Dropzone accept=".json,application/json" onFiles={importFiles}>
              Drop a <b>backup</b> file here to restore it.
            </Dropzone>
          </Panel>

          <Panel id="settings.credits" title="Credits">
            <p className="muted small">
              Game icons and emblem symbols by Lorc, Delapouite, Skoll, Caro Asercion and others from{' '}
              <a href="https://game-icons.net" target="_blank" rel="noreferrer">game-icons.net</a>, under{' '}
              <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noreferrer">CC BY 3.0</a>.
              Interface icons from <a href="https://lucide.dev" target="_blank" rel="noreferrer">Lucide</a>, under the{' '}
              <a href="https://lucide.dev/license" target="_blank" rel="noreferrer">ISC licence</a>.
            </p>
          </Panel>

          <div className="panel">
            <div className="panel-title"><h3>Danger zone</h3></div>
            {cloud.email && (
              <p className="muted small">Sign out first. While signed in, these would also delete your forces and the shared books for every player.</p>
            )}
            <div className="row">
              <button
                className="danger"
                disabled={!!cloud.email}
                onClick={async () => {
                  if (!window.confirm('Replace ALL data in this browser with the starter army book (no forces)? Export a backup first.')) return;
                  try {
                    await loadStarter();
                  } catch {
                    return toast('No connection. Try again in a moment.', 'error');
                  }
                  replaceState(buildSeedState());
                  toast('Reset to the starter data.');
                }}
              >
                Reset to starter data
              </button>
              <button
                className="danger"
                disabled={!!cloud.email}
                onClick={() => {
                  if (!window.confirm('Delete ALL forces and books in this browser? Export a backup first.')) return;
                  replaceState({ version: 1, forces: [], books: [], settings: structuredClone(s) });
                  toast('All data cleared.');
                }}
              >
                Clear everything
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
