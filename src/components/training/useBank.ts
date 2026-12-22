import { useCallback, useRef } from 'react';
import { useStore } from '../../model/store';
import type { Campaign, Force } from '../../model/types';
import { localDate } from '../../model/date';
import { nowIso, uid } from '../../model/factory';
import { bankOffTableXp, offTableKey } from '../../rules/downtime';
import { awardFeats, featFaction, trainingFeats, trainingRepeats } from '../../rules/feats';
import { weekKey } from '../../rules/sortie';
import {
  bestAfter, bankDrill, bankFinale, checkDmg, bankHonours, bankShared, drillNews, featFacts, hasChecks, lordsSlain, modeName, mvp, payMilestones, postSiege, settleSieges, siegeDmg, siegeScore, takeXp, weekSettled, type TrainingRun,
} from '../../rules/training';
import { toast } from '../ui';
import { siegeWinLine } from './useSiegeSettle';
import { startPar } from './siegePar';
import { useRunLog } from '../review/useRunLog';
import { trainingLog } from '../../rules/runLog';

// Paying a run out to the force: XP as it lands (within the off-table limit), then at the end the best score, feats,
// who led the defence, records, titles and tales (records.ts bankHonours), the Final-wave ladder (veterancy.ts bankFinale) and the feats it earns (featFacts.ts), the Sortie layer (shared.ts bankShared), the
// Drill Honours (drillBank.ts) and, for a Weekly Siege in a campaign, its board (siegeBoard.ts postSiege). A run the
// Auto (debug) button played (run.auto) banks nothing more.

/** XP a unit earned this session, and what the off-table limit let it bank. */
export interface Gain { name: string; earned: number; got: number }

/** What the end of a run banked into the force, for the run summary (the toast fades): each unit's XP, the Final
 *  ladder's news (a Victory, a deeper Endless, a Final opened) and the feats earned with their rewards. */
export interface BankNews {
  xp: Gain[];
  finale: string[];
  feats: string[];
  /** Records, titles, Drill Honours, milestones and siege wins. */
  notes: string[];
  /** The siege week closed before this run ended, so its score is on no board. */
  late?: string;
}

export function useBank(force: Force, c?: Campaign, onBanked?: (news: BankNews) => void) {
  const { update, updateForce } = useStore();
  const gains = useRef<Record<string, Gain>>({});
  const done = useRef(false);
  const postLog = useRunLog();

  /** Bank whatever XP the run has earned since last time; a toast says who got it. */
  const bankXp = useCallback((run: TrainingRun, quiet = false) => {
    if (run.auto) return;
    const xp = takeXp(run);
    const ids = Object.keys(xp);
    if (!ids.length) return;
    const key = offTableKey(c, localDate());
    const lines: string[] = [];
    updateForce(force.id, (f) => {
      for (const id of ids) {
        const u = f.units.find((x) => x.id === id);
        if (!u) continue;
        const got = bankOffTableXp(u, xp[id], key);
        const name = run.recipes.find((r) => r.unitId === id)?.name ?? u.name;
        const g = (gains.current[id] ??= { name, earned: 0, got: 0 });
        g.earned += xp[id];
        g.got += got;
        lines.push(`${name} +${got} XP${got < xp[id] ? ' (off-table limit)' : ''}`);
      }
    });
    if (lines.length && !quiet) toast(`Training: ${lines.join(', ')}.`);
  }, [force.id, c, updateForce]);

  /** Pay the end of the run once: the last XP, the best score, feats. `shown` if a result page lists it all; else a toast does. */
  const finish = useCallback((run: TrainingRun, shown = false) => {
    if (done.current || run.wave === 0) return;
    done.current = true;
    // The GM's review: every finished run, Auto ones too (marked), before anything banks.
    postLog((b) => trainingLog(run, force, b));
    if (run.auto) {
      if (!shown) toast(`${run.cleared} wave${run.cleared === 1 ? '' : 's'} cleared. Auto was used: nothing banked.`);
      return;
    }
    bankXp(run, shown);
    const lead = mvp(run);
    let feats: string[] = [];
    let shared: string[] = [];
    let honours: string[] = [];
    let drill: string[] = [];
    let finale: string[] = [];
    let miles: string[] = [];
    let late: string | undefined;
    let wins: string[] = [];
    update((d) => {
      const f = d.forces.find((x) => x.id === force.id);
      if (!f) return;
      // The Drill counts first: an old force's start from its units' records, before this run joins them.
      const before = bankDrill(f, run);
      // Before the best moves: a new best is a highlight. Tales carry the campaign round, for the chronicle.
      const round = f.nexus?.factionId && c ? c.round ?? 1 : undefined;
      honours = bankHonours(f, run, localDate(), uid, round);
      Object.assign(f, bestAfter(f, run));
      // Quirks, the bestiary and a slain nemesis go to the Sortie side with the XP.
      shared = bankShared(f, run);
      // The Victory, Endless depth and the Final it opens, before the Drill's news (Win at N goals read it).
      if (!run.siege) finale = bankFinale(f, run, localDate());
      // Feats after the ladder: opening a Final or winning every one counts this run.
      // Unique feats count across the faction in a campaign; the repeatable ones once a week.
      const facts = featFacts(f, run);
      const ids = [...trainingFeats(run.cleared, lordsSlain(run), facts), ...trainingRepeats(run.cleared, lordsSlain(run), facts)];
      feats = awardFeats(f, ids, run.crafted, localDate(), uid, featFaction(f, d.forces, !!c), offTableKey(c, localDate()));
      drill = [...finale, ...drillNews(f, run, before)];
      // A damage-check siege's milestones, paid once a week in each mode.
      miles = payMilestones(f, run, localDate(), uid);
      f.updatedAt = nowIso();
    });
    const dmg = siegeDmg(run);
    const checks = checkDmg(run);
    if (run.siege) drill = [`Weekly Siege ${run.siege}${run.mode ? ` (${modeName(run.mode)})` : ''}: ${checks.length ? `damage checks ${checks.map((n) => n.toLocaleString()).join(' / ')}` : dmg !== undefined ? `${dmg.toLocaleString()} damage to the colossus` : `wave ${siegeScore(run)}`}`, ...miles, ...drill];
    if (c && run.siege) {
      let posted: { campaign: Campaign; f: Force } | undefined;
      update((s) => {
        const cc = s.campaign;
        const f = s.forces.find((x) => x.id === force.id);
        if (!cc || !f) return;
        posted = { campaign: cc, f };
        if (weekSettled(cc, run.siege!)) late = `Week ${run.siege!.split('W')[1]} has closed: this score did not count on its board. What the run earned is still yours.`;
        cc.siegeBoard = postSiege(cc, f, run, localDate());
        wins = settleSieges(cc, weekKey(localDate()), localDate()).map((w) => siegeWinLine(cc, w));
        drill.push(...wins);
        cc.updatedAt = nowIso();
      });
      // The force's par for this week's "vs par" board, worked out in the background if its units have none yet.
      const p = posted as { campaign: Campaign; f: Force } | undefined;
      if (p && hasChecks(run.siege)) startPar({ campaign: p.campaign }, p.f, run.siege, update);
    }
    const got = Object.values(gains.current).filter((g) => g.earned > 0);
    // `drill` opens with the Final ladder's lines, listed on their own.
    const notes = [...honours, ...drill.filter((l) => !finale.includes(l))];
    onBanked?.({ xp: got.map((g) => ({ ...g })), finale: [...finale], feats: [...feats], notes, late });
    if (shown) return;
    // No result page to say it, so a late siege score is said on its own.
    if (late) toast(late, 'error');
    const led = lead && lead.kills > 0 ? `${lead.name} led the defence with ${lead.kills} kill${lead.kills === 1 ? '' : 's'}. ` : '';
    const xp = got.length ? `XP banked: ${got.map((g) => `${g.name} +${g.got}`).join(', ')}.` : 'No XP this time.';
    toast(`${led}${run.cleared} wave${run.cleared === 1 ? '' : 's'} cleared. ${xp}${feats.length ? ` ${feats.join('. ')}.` : ''}${honours.length ? ` ${honours.join('. ')}.` : ''}${shared.length ? ` ${shared.join('. ')}.` : ''}${drill.length ? ` ${drill.join('. ')}.` : ''}`);
  }, [force, c, update, updateForce, bankXp, onBanked, postLog]);

  /** A new run: forget the last one's tally. */
  const reset = useCallback(() => {
    gains.current = {};
    done.current = false;
  }, []);

  return { bankXp, finish, reset };
}
