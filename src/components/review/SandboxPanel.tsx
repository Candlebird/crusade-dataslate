import { Suspense, useMemo, useState } from 'react';
import { lazyPage } from '../lazyPage';
import { useCloud } from '../../cloud/CloudSync';
import { SandboxStoreProvider, useStore } from '../../model/store';
import type { AppState, Force } from '../../model/types';
import { sandboxId, sandboxState } from '../../rules/sandbox';
import { practiceBattle, practiceId } from '../../rules/zone/practice';
import type { TrackedBattle } from '../../rules/tracker';
import { href } from '../../route';
import { Icon, type IconName } from '../Icon';
import { Loading, Panel } from '../ui';

// The sandbox, the GM's (on the review page) and everyone's (the Playtest page): pick any force and play it in every
// between-games mode. It plays on a copy of the app state held in memory (model/store SandboxStoreProvider): nothing
// banks into the real force or campaign and nothing syncs. A finished game only adds a playtest log for the GM's
// review (useRunLog), kept apart from the players' own games. Training and Warpath keep a save of the copy's run on
// this device (under the copy's id, never the real force's), so a sandbox run can be resumed.

const TrainingModal = lazyPage(() => import('../training/TrainingModal'));
const SortieModal = lazyPage(() => import('../SortieModal'));
const WarpathModal = lazyPage(() => import('../warpath/WarpathModal'));
const ZoneFight = lazyPage(() => import('../ZoneFight'));

type Mode = 'training' | 'sortie' | 'warpath' | 'practice';

const pts = (f: Force) => f.units.filter((u) => u.status === 'active').reduce((n, u) => n + (u.points ?? 0), 0);

/** Inside the sandbox store: the copy of the force and the mode buttons. */
function SandboxPlay({ forceId }: { forceId: string }) {
  const { state } = useStore();
  const f = state.forces.find((x) => x.id === forceId);
  const [open, setOpen] = useState<Mode | null>(null);
  const [practice, setPractice] = useState<TrackedBattle | null>(null);
  if (!f) return <p className="muted">That force is gone from the copy.</p>;
  const c = state.campaign;
  const close = () => setOpen(null);
  const any = f.units.some((u) => u.status === 'active');
  const modes: { id: Mode; icon: IconName; name: string; text: string }[] = [
    { id: 'training', icon: 'g:archery-target', name: 'Training', text: 'Normal, Hard or Insane, or this week\'s Weekly Siege (pick on the start screen). Finals and Endless as the force has them open.' },
    { id: 'sortie', icon: 'g:broadsword', name: 'Sortie', text: 'Free or Shard runs, short or long, any tier the copy has open, and the weekly challenge.' },
    { id: 'warpath', icon: 'g:sprint', name: 'Warpath', text: 'Normal, or Hard once open. The Auto button lets the bot play.' },
    { id: 'practice', icon: 'g:crossed-swords', name: 'Practice battle', text: 'A zone battle against Void Echoes of about the same points.' },
  ];
  return (
    <>
      <p className="small">
        <b>{f.name}</b> · {f.faction} · {f.units.filter((u) => u.status === 'active').length} active units, {pts(f)} pts
        {f.trainingBest ? ` · Training best ${f.trainingBest}` : ''}{f.sortieBest ? ` · Sortie furthest ${f.sortieBest}` : ''}
      </p>
      <div className="review-modes">
        {modes.map((m) => (
          <div key={m.id} className="list-item downtime-mode">
            <span className="downtime-icon"><Icon name={m.icon} /></span>
            <span className="grow small"><b>{m.name}</b><span className="downtime-what">{m.text}</span></span>
            <button className="primary" disabled={!any} onClick={() => {
              if (m.id === 'practice') setPractice(practiceBattle(f, state.books, state.settings, c));
              setOpen(m.id);
            }}>Play</button>
          </div>
        ))}
      </div>
      <Suspense fallback={<Loading />}>
        {open === 'training' && <TrainingModal force={f} c={c} onClose={close} />}
        {open === 'sortie' && <SortieModal force={f} c={c} onClose={close} />}
        {open === 'warpath' && <WarpathModal force={f} c={c} onClose={close} />}
        {open === 'practice' && practice && (
          <ZoneFight id={practiceId(f.id)} title={`${f.name}: practice`} tracked={practice} ctx={{ kind: 'practice', forceId: f.id }} modes={['command', 'quick']} practice
            onApply={() => undefined} onClose={() => { setPractice(null); close(); }} />
        )}
      </Suspense>
    </>
  );
}

/** `gm`: the GM's sandbox (a player's runs in progress are in the copy). Otherwise a player's Playtest: every mode starts
 *  fresh and the force picker goes to the Playtest page. */
export function SandboxPanel({ forceId, gm }: { forceId?: string; gm?: boolean }) {
  const { state } = useStore();
  const cloud = useCloud();
  const [unlock, setUnlock] = useState(false);
  // A new copy each time the force, the unlock or Reset changes; otherwise the copy lives on while the page is open.
  const [gen, setGen] = useState(0);
  const forces = [...state.forces].sort((a, b) => a.name.localeCompare(b.name));
  const real = state.forces.find((f) => f.id === forceId);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const copy: AppState | null = useMemo(() => (forceId ? sandboxState(state, forceId, { unlock, gm }) : null), [forceId, unlock, gen, gm]);
  const to = (id?: string) => (gm ? href.review('sandbox', id) : href.playtest(id));

  const title = <><Icon name="g:test-tubes" /> {gm ? 'Sandbox' : 'Playtest'}</>;
  const id = gm ? 'review.sandbox' : 'playtest';

  // Signed out with no army on this device, there is nothing to pick.
  if (cloud.status === 'signed-out' && !forces.length) return (
    <Panel id={id} title={title} fold={false}>
      <p className="small">Sign in to join your group's campaign.</p>
      <button className="primary" onClick={cloud.signIn}>Sign in with Google</button>
    </Panel>
  );

  return (
    <Panel id={id} title={title}>
      <p className="small">
        Play any army in the campaign in every between-games mode{gm ? '' : ', to help check that the armies are balanced'}. It all happens on a
        copy held in this tab: nothing banks into the real force (no XP, records, feats, bests or siege scores) and nothing reaches the
        campaign or its owner. Each finished game is sent to the GM as a playtest, kept apart from the players' own games. Training and
        Warpath keep the copy's run on this device, so you can leave and resume.
        {gm ? ' A run the player has in progress is in the copy too, so you can open it and look at their maze as it stands.' : ' Every mode starts fresh: a run the owner has under way stays theirs.'}
      </p>
      <div className="row">
        <label className="small sandbox-pick">Force{' '}
          <select value={forceId ?? ''} onChange={(e) => { window.location.hash = to(e.target.value || undefined); }}>
            <option value="">Pick a force…</option>
            {forces.map((f) => <option key={f.id} value={f.id}>{f.name} · {f.faction}{f.player ? ` (${f.player})` : ''}</option>)}
          </select>
        </label>
        <label className="small" data-tip="Off: the copy plays exactly as the force stands. On: Warpath Hard, the top Sortie tier and Ascension, and 99 Umbra Shards for Shard Sorties">
          <input type="checkbox" checked={unlock} onChange={(e) => setUnlock(e.target.checked)} /> Unlock everything
        </label>
        {copy && <button onClick={() => setGen((n) => n + 1)} data-tip="Throw the copy away and take a fresh one from the real force">Reset copy</button>}
      </div>
      {forceId && !real && <p className="muted small">That force isn't on this device.</p>}
      {copy && forceId && (
        <SandboxStoreProvider key={`${forceId}|${unlock}|${gen}`} initial={copy}>
          <SandboxPlay forceId={sandboxId(forceId)} />
        </SandboxStoreProvider>
      )}
    </Panel>
  );
}
