import { useStore } from '../model/store';
import { exportBackup } from '../model/io';
import { buildSeedState, loadStarter } from '../model/seed';
import { DEFAULT_SETTINGS, type Settings } from '../model/types';
import { Dropzone, Panel, Stepper, TextField, confirmAction, toast } from './ui';
import { SoundControls } from './SoundButton';
import soundCredits from '../sound/credits.json';
import { warm } from '../sound/sound';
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
        <div>
          <Panel id="settings.account" title="Account and backup" fold={false}>
            <div className="row" style={{ marginBottom: '0.75rem' }}>
              {cloud.email ? (
                <>
                  <span>Signed in as <b>{cloud.name ?? cloud.nameOf(cloud.email)}</b>{cloud.isGm && ' (GM)'}</span>
                  <span className="spacer" />
                  <button onClick={() => confirmAction('Sign out? Your data stays in this browser but stops syncing.') && cloud.signOut()}>Sign out</button>
                </>
              ) : (
                <>
                  <span>You are not signed in.</span>
                  <span className="spacer" />
                  <button onClick={cloud.signIn}>Sign in</button>
                </>
              )}
            </div>
            <p className="muted small">
              Your data lives in this browser and syncs with the group while you're signed in.
              {cloud.email ? ' Export a backup now and then anyway.' : ' Export a backup regularly, especially before clearing browser data.'}
            </p>
            <div className="row" style={{ margin: '0.5rem 0 0.75rem' }}>
              <button className="primary" onClick={() => exportBackup(state)}>Export backup</button>
            </div>
            <Dropzone accept=".json,application/json" onFiles={importFiles}>
              Drop a <b>backup</b> file here to restore it.
            </Dropzone>
            {cloud.email && <p className="muted small">While you're signed in, a restore brings back only your own forces.</p>}
          </Panel>
          <PlayersPanel />
        </div>

        <div>
          <Panel
            id="settings.rules"
            title="House rules"
            fold={false}
            extra={!locked && (
              <button className="ghost tap" onClick={() => {
                if (!confirmAction(`Put every house rule back to the default${cloud.isGm ? ', for every player' : ''}? Your own numbers are lost.`)) return;
                set((d) => Object.assign(d, structuredClone(DEFAULT_SETTINGS), { armyForgeProxy: d.armyForgeProxy }));
              }}>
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

          <Panel id="settings.sound" title="Sound" fold={false}>
            <div onPointerEnter={warm} onFocus={warm}><SoundControls /></div>
            <p className="muted small">For the minigames, on this device only.</p>
          </Panel>

          <Panel id="settings.credits" title="Credits" fold={false}>
            <p className="muted small">
              Game icons and emblem symbols by Lorc, Delapouite, Skoll, Caro Asercion and others from{' '}
              <a href="https://game-icons.net" target="_blank" rel="noreferrer">game-icons.net</a>, under{' '}
              <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noreferrer">CC BY 3.0</a>.
              Interface icons from <a href="https://lucide.dev" target="_blank" rel="noreferrer">Lucide</a>, under the{' '}
              <a href="https://lucide.dev/license" target="_blank" rel="noreferrer">ISC licence</a>.
            </p>
            <details className="small">
              <summary>Sound recordings ({soundCredits.length})</summary>
              <p className="muted small">
                From <a href="https://freesound.org" target="_blank" rel="noreferrer">Freesound</a>, all given to the public domain (CC0 1.0). Shortened and mixed for the games.
              </p>
              <ul className="muted small">
                {soundCredits.map((c) => <li key={c.id}><a href={c.url} target="_blank" rel="noreferrer">{c.title}</a> by {c.by}</li>)}
              </ul>
            </details>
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
                  if (!confirmAction('Replace ALL data in this browser with the starter army book (no forces)? Export a backup first.')) return;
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
                  if (!confirmAction('Delete ALL forces and books in this browser? Export a backup first.')) return;
                  replaceState({ version: 1, forces: [], books: [], settings: structuredClone(s) });
                  toast('All data cleared.');
                }}
              >
                Clear everything
              </button>
            </div>
          </div>

          <Panel id="settings.proxy" title="Advanced: Army Forge proxy" collapsed>
            <label className="field">
              Proxy URL (optional)
              <TextField value={s.armyForgeProxy} placeholder={DEFAULT_PROXY || "https://your-worker.workers.dev"} onCommit={(v) => set((d) => void (d.armyForgeProxy = v.trim()))} />
            </label>
            <p className="muted small">
              Army Forge blocks other sites from fetching its books, so the app uses a small proxy (proxy/worker.js, a free Cloudflare
              Worker). {DEFAULT_PROXY ? 'The group proxy is built in. Set a URL only to use a different one.' : 'Paste its URL here.'}
            </p>
          </Panel>

        </div>
      </div>
    </>
  );
}
