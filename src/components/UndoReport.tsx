import { useStore } from '../model/store';
import type { Force } from '../model/types';
import { undoBlocked, undoCampaign, undoForce } from '../rules/undoBattle';
import { confirmAction, toast } from './ui';

/** "Undo this" on the latest battle report, or why it can no longer be undone. */
export default function UndoReport({ force, recordId }: { force: Force; recordId: string }) {
  const { state, current, update } = useStore();
  if (!force.battleLog?.find((x) => x.id === recordId)?.undo) return null;
  const why = undoBlocked(force, state.campaign, state.settings, recordId);
  if (why) return <p className="muted small">Can't be undone: {why}</p>;

  const undo = () => {
    if (!confirmAction('Undo this battle report? It takes back the XP, RP, Supply, Materials, scars and the win.')) return;
    const now = current();
    const f = now.forces.find((x) => x.id === force.id);
    const rec = f?.battleLog?.find((x) => x.id === recordId)?.undo;
    if (!f || !rec) return;
    const late = undoBlocked(f, now.campaign, now.settings, recordId);
    if (late) return toast(late, 'error');
    update((d) => {
      const mine = d.forces.find((x) => x.id === force.id);
      if (!mine) return;
      undoForce(mine, recordId);
      mine.updatedAt = new Date().toISOString();
      if (d.campaign && (rec.bank?.length || rec.skirmishId || rec.oneOff || rec.swept.length)) {
        undoCampaign(d.campaign, rec, mine.nexus?.factionId);
        d.campaign.updatedAt = new Date().toISOString();
      }
      if (rec.side && d.battle?.id === rec.side.battleId) d.battle.recorded = d.battle.recorded.filter((x) => x !== rec.side!.sideId);
    });
    toast('Battle report undone.');
  };

  return <p><button type="button" className="small" onClick={undo}>Undo this</button></p>;
}
