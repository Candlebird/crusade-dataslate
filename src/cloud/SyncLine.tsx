import { useEffect, useState } from 'react';
import { Modal, toast } from '../components/ui';
import { nowIso } from '../model/factory';
import { whatChanged } from '../model/gmFix';
import { downloadText } from '../model/io';
import { useStore } from '../model/store';
import type { Force } from '../model/types';
import { applyKept, clashTitle, docOf, inUse, settleClash, shown, useClashes, type Clash } from './clashes';
import { useCloud } from './CloudSync';
import { CAMPAIGN_PATH } from './docs';

/** How long connecting may take before it is worth a word. */
export const SLOW_MS = 10_000;

/** Has anyone signed in on this device? If not, a failed connection to the group is no news. */
const everSynced = (): boolean => {
  try {
    return Object.keys(localStorage).some((k) => k.startsWith('crusade-dataslate:synced:'));
  } catch {
    return false;
  }
};

const changes = (n: number) => (n === 1 ? '1 change' : `${n} changes`);

/** The most important thing wrong with the sync, if any. */
export function syncProblem(s: { status: string; slow: boolean; refused: number; waiting: number; clashes: number; /** Of those, changes the cloud refused. */ notTaken?: number }): { text: string; act: 'retry' | 'choose' } | null {
  if (s.clashes && s.clashes === s.notTaken) {
    return { text: `The campaign did not accept ${changes(s.clashes)}, and has moved on since. ${s.clashes === 1 ? 'It is' : 'They are'} kept on this device.`, act: 'choose' };
  }
  if (s.clashes) return { text: s.clashes === 1 ? 'Something was changed in two places.' : `${s.clashes} things were changed in two places.`, act: 'choose' };
  if (s.status === 'error') return { text: 'No connection to the campaign. Your changes are kept on this device.', act: 'retry' };
  if (s.refused) return { text: `The campaign did not accept ${changes(s.refused)}. ${s.refused === 1 ? 'It is' : 'They are'} kept on this device.`, act: 'retry' };
  if (s.slow) return { text: 'Still connecting. Your changes are kept on this device.', act: 'retry' };
  if (s.waiting) return { text: `${changes(s.waiting)} still to be sent. ${s.waiting === 1 ? 'It is' : 'They are'} kept on this device.`, act: 'retry' };
  return null;
}

/** One line under the top bar, only while something is wrong with sharing to the campaign. */
export default function SyncLine() {
  const cloud = useCloud();
  const clashes = useClashes(cloud.email);
  const connecting = cloud.status === 'loading' || cloud.status === 'syncing';
  const [slow, setSlow] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!connecting) return;
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(t);
  }, [connecting]);
  const p = syncProblem({ status: cloud.status, slow: slow && connecting, ...cloud.trouble, clashes: clashes.length, notTaken: clashes.filter((c) => c.refused).length });
  if (!p || (!cloud.email && !everSynced())) return null;
  return (
    <>
      <div className="sync-line" role="status">
        <span>{p.text}</span>
        <button onClick={() => (p.act === 'choose' ? setOpen(true) : cloud.retry())}>{p.act === 'choose' ? 'Choose' : 'Try again'}</button>
      </div>
      {open && cloud.email && clashes.length > 0 && <ClashModal me={cloud.email} clashes={clashes} onClose={() => setOpen(false)} />}
    </>
  );
}

const when = (at: string) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Both versions of what was changed in two places; the owner picks. */
export function ClashModal({ me, clashes, onClose }: { me: string; clashes: Clash[]; onClose: () => void }) {
  const { state, current, save, update } = useStore();
  const { isGm } = useCloud();
  const allRefused = clashes.every((c) => c.refused);
  const use = (c: Clash) => {
    // Tried on a copy first, so a version with no place left is said, not half done.
    const done = applyKept(structuredClone(current()), c, me, nowIso(), isGm);
    if (done !== 'done') {
      return toast(done === 'theirs' ? "That force is another player's now. Download your version to keep it." : 'Its place is gone. Download your version to keep it.', 'error');
    }
    update((d) => void applyKept(d, c, me, nowIso(), isGm));
    if (save()) settleClash(me, c.id);
    else toast('Your storage is full, so this is kept here until it can be saved.', 'error');
  };
  return (
    <Modal title={allRefused ? 'Changes not accepted' : 'Changed in two places'} onClose={onClose}>
      {!allRefused && (
        <p className="small muted">
          The same thing was changed here and somewhere else, such as on another device. One version is in use; the other is kept until you choose.
        </p>
      )}
      {clashes.map((c) => {
        const now = inUse(state, c);
        const gone = !c.where.length && docOf(state, c.path) === undefined;
        const force = c.path.startsWith('forces/') && !c.where.length;
        const diff = force && !gone ? whatChanged(now as Force, c.kept as Force) : [];
        return (
          <section key={c.id} className="clash">
            <h3>{clashTitle(state, c)}</h3>
            {c.refused ? (
              <p>The campaign did not accept your change of {when(c.at)}, and {gone ? 'this was deleted' : 'a newer version came in'} since. Your change is kept here until you choose.{c.path !== CAMPAIGN_PATH && !gone && ' Trying again replaces the newer version with yours.'}</p>
            ) : gone ? (
              <p>Deleted somewhere else. Your version is still here.</p>
            ) : force ? (
              <p>Your version differs in: {diff.join('; ') || 'details'}.</p>
            ) : (
              <dl>
                <dt>In use</dt><dd>{shown(now)}</dd>
                <dt>Your version</dt><dd>{shown(c.kept)}</dd>
              </dl>
            )}
            <div className="row">
              <button onClick={() => use(c)}>{c.refused ? 'Try again' : gone ? 'Put it back' : 'Use my version'}</button>
              <button onClick={() => settleClash(me, c.id)}>{c.refused ? 'Drop my change' : gone ? 'Leave it deleted' : 'Keep the one in use'}</button>
              <button className="ghost" onClick={() => downloadText(`crusade-my-version-${c.at.slice(0, 10)}.json`, JSON.stringify(c.kept ?? null, null, 2))}>Download my version</button>
            </div>
          </section>
        );
      })}
    </Modal>
  );
}
