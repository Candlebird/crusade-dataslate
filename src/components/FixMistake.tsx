import { useCallback, useEffect, useState } from 'react';
import { useClashes } from '../cloud/clashes';
import { useCloud } from '../cloud/CloudSync';
import { ClashModal } from '../cloud/SyncLine';
import { nowIso } from '../model/factory';
import { restoreCampaign } from '../model/restore';
import { downloadSafetyCopy, keepSafetyCopy, listSafetyCopies, safetyCopyCampaign, type SafetyCopy } from '../model/safetyCopies';
import { useStore } from '../model/store';
import type { Campaign } from '../model/types';
import { freshCampaign, freshForce } from '../rules/cycle';
import { currentRound } from '../rules/nexus';
import { roundEndCopy, undoneRound, undoRoundCheck } from '../rules/rounds';
import { lockedIn, useSealedOrders } from './sealedOrders';
import { confirmAction, Panel, toast } from './ui';

const when = (at: string) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** The safety copies, and taking back the last round end: shared by "Fix a mistake" and the campaign log. */
function useRoundUndo(c: Campaign) {
  const { state, current: now, update } = useStore();
  const cloud = useCloud();
  const { online, current, declared } = useSealedOrders(c);
  /** `was` is missing when that copy can't be read; it can still be downloaded. */
  const [copies, setCopies] = useState<(SafetyCopy & { was?: Campaign })[]>();
  const [why, setWhy] = useState<string[]>([]);
  const round = currentRound(c);

  const load = useCallback(async () => {
    try {
      const list = await listSafetyCopies();
      setCopies(await Promise.all(list.map(async (x) => ({ ...x, was: await safetyCopyCampaign(x.id).catch(() => undefined) }))));
    } catch (err) {
      console.error('Could not read the safety copies', err);
      setCopies([]);
    }
  }, []);
  // A copy is taken as the round ends, so look again when the round changes.
  useEffect(() => {
    void load();
    const again = setTimeout(() => void load(), 1500); // the write may still be under way
    return () => clearTimeout(again);
  }, [load, round]);

  const last = copies && roundEndCopy(c, copies.flatMap(({ was, ...x }) => (was ? [{ ...x, campaign: was, name: x.campaign }] : [])));

  /** Keeps a copy of things as they are, so going back can itself be taken back. */
  const keepNow = async () => {
    const ok = await keepSafetyCopy(now());
    if (!ok) toast("Couldn't keep a copy on this device, so nothing was changed.", 'error');
    return ok;
  };
  const restore = async (was: Campaign, still = () => true) => {
    if (!(await keepNow()) || !still()) return false;
    update((d) => restoreCampaign(d, was, nowIso()));
    await load();
    return true;
  };

  const undo = async () => {
    if (!last) return;
    if (cloud.email && (!online || !current)) return setWhy(['The orders are not loaded yet, so there is no telling who has locked in. Try again when you are connected.']);
    const locks = current ? lockedIn(c, state.forces, declared, current.round) : undefined;
    /** Asked again just before going back: someone's change may arrive while the question is up. */
    const look = () => {
      const s = now();
      const found = undoRoundCheck(s.campaign ?? c, last.campaign, s.forces, locks?.expected.filter(locks.isDeclared).length ?? 0);
      setWhy(found.blocked);
      return found;
    };
    const check = look();
    if (check.blocked.length) return;
    if (!confirmAction(`Undo the end of round ${round - 1}?\n\nThe campaign goes back to the copy made ${when(last.at)}, and round ${round - 1} starts its week again today. Also going back:\n- ${check.lost.join('\n- ')}\n\nForces are not changed. A copy of things as they are now is kept first.`)) return;
    if (await restore(undoneRound(last.campaign), () => !look().blocked.length)) toast(`Round ${round - 1} is open again.`);
  };

  /** Whether the undo would go through for this person right now. */
  const possible = () => {
    if ((cloud.email && (!cloud.isGm || !online || !current)) || round < 2 || !last) return false;
    const locks = current ? lockedIn(c, state.forces, declared, current.round) : undefined;
    return !undoRoundCheck(c, last.campaign, state.forces, locks?.expected.filter(locks.isDeclared).length ?? 0).blocked.length;
  };

  return { round, copies, last, why, undo, possible, load, keepNow, restore };
}

/** The same "Undo this round end", on the GM's campaign log: only there while it can be done. */
export function UndoRoundRow({ c }: { c: Campaign }) {
  const { round, why, undo, possible } = useRoundUndo(c);
  if (!possible() && !why.length) return null;
  return (
    <div className="list-item small">
      <span className="grow">Round {round - 1} has ended.{why.length > 0 && <span className="warn-text" role="alert"> It can't be undone safely: {why.join(' ')}</span>}</span>
      {possible() && <button className="small" onClick={undo}>Undo this</button>}
    </div>
  );
}

/** GM only: take back the last round end, or go back to one of the safety copies this device keeps. */
export default function FixMistake({ c }: { c: Campaign }) {
  const cloud = useCloud();
  const { update } = useStore();
  const kept = useClashes(cloud.email ?? null);
  const [choosing, setChoosing] = useState(false);
  const { round, copies, last, why, undo, load, keepNow, restore } = useRoundUndo(c);
  if (cloud.email && !cloud.isGm) return null;
  const afresh = async () => {
    if (!confirmAction(`Start round ${round} afresh for everyone?\n\n- The round's week starts again today, and new orders open. Orders given so far no longer count, but detachments stay where they are.\n- Patrols, Expeditions, tasks, match bonuses, reorganising, Warlord journals and spent Strategic Assets open again, and so do the weekly XP limit and weekly feats.\n- Income for round ${round} and later is paid again when those rounds end.\n- The map, the battle log, weekly scores and everything earned so far stay.\n\nEach player's forces follow when they next open the app. A copy of the campaign is kept on this device first.`)) return;
    if (!(await keepNow())) return;
    update((d) => {
      if (!d.campaign) return;
      const at = nowIso();
      freshCampaign(d.campaign, at);
      d.campaign.updatedAt = at;
      for (const f of d.forces) if ((cloud.email ? f.owner === cloud.email : true) && freshForce(d.campaign, f)) f.updatedAt = at;
    });
    await load();
    toast(`Round ${round} starts afresh. Orders are open.`);
  };
  const own = copies?.filter((x) => !x.was || x.was.id === c.id) ?? [];

  return (
    <Panel id="campaign.fix" domId="fix-mistake" title="Fix a mistake" collapsed>
      {round > 1 && (
        <>
          <div className="row">
            <button disabled={!last} onClick={undo}>Undo this round end</button>
            {copies && !last && <span className="muted small">No safety copy of round {round - 1} on this device.</span>}
          </div>
          {why.length > 0 && (
            <div className="warn-text small" role="alert">
              <p>It can't be undone safely:</p>
              <ul>{why.map((x) => <li key={x}>{x}</li>)}</ul>
              <p>Fix the one thing by hand instead, or restore a copy below if you accept losing what came after it.</p>
            </div>
          )}
        </>
      )}
      <h4 style={{ marginTop: 16 }}>Start this round afresh</h4>
      <p className="muted small">
        For when the war went back a round but the forces kept the marks of the rounds they had played. Everyone's round, weekly and daily limits open
        again, so some rewards can be earned twice.
      </p>
      <button onClick={afresh}>Start round {round} afresh for everyone</button>
      <h4 style={{ marginTop: 16 }}>Safety copies</h4>
      <p className="muted small">This device keeps the last few, one from before each round ends. A copy puts back the campaign, not forces.</p>
      <ul className="fix-copies">
        {own.map((x) => (
          <li key={x.id}>
            <span className="grow">Round {x.round} <span className="muted small">{when(x.at)}{!x.was && ', damaged: it can only be downloaded'}</span></span>
            <button className="small tap" onClick={() => downloadSafetyCopy(x).catch(() => toast('That copy could not be read.', 'error'))}>Download</button>
            {x.was && <button className="small tap" onClick={async () => {
              if (!x.was || !confirmAction(`Put the campaign back to round ${x.round}, as it was ${when(x.at)}? Everything recorded in the campaign since then goes, for everyone. A copy of things as they are now is kept first.`)) return;
              if (await restore(x.was)) toast(`The campaign is back to the copy from ${when(x.at)}.`);
            }}>Restore</button>}
          </li>
        ))}
      </ul>
      <button onClick={async () => { if (await keepNow()) { await load(); toast('Safety copy kept.'); } }}>Save a safety copy now</button>
      {kept.length > 0 && (
        <>
          <h4 style={{ marginTop: 16 }}>Changes that were not taken</h4>
          <p className="muted small">Your changes that the campaign did not accept, or that clashed with a newer one. They stay on this device until you choose.</p>
          <button onClick={() => setChoosing(true)}>Look at {kept.length === 1 ? 'the change' : `the ${kept.length} changes`}</button>
        </>
      )}
      {choosing && kept.length > 0 && cloud.email && <ClashModal me={cloud.email} clashes={kept} onClose={() => setChoosing(false)} />}
    </Panel>
  );
}
