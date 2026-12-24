import type { Campaign, Force } from '../model/types';
import { assetsOf, roundStartDate } from '../rules/rounds';
import { cycled } from '../rules/cycle';
import { factionClaimedRound } from '../rules/detachments';
import { currentRound } from '../rules/nexus';
import { pendingLevels } from '../rules/engine';
import { href } from '../route';
import type { RoundTodo } from '../rules/roundStatus';

/** Level-ups as jobs: one line a force, or one line in all when more forces than that have some. */
export function levelJobs(forces: Force[]): RoundTodo[] {
  const up = forces.map((f) => ({ f, units: f.units.filter((u) => pendingLevels(u) > 0) })).filter((x) => x.units.length);
  if (up.length > 2) {
    const n = up.reduce((sum, x) => sum + x.units.length, 0);
    return [{ key: 'level:all', icon: '⬆', href: href.forces(), text: `Level up ${n} units across ${up.length} forces.` }];
  }
  return up.map(({ f, units }) => ({
    key: `level:${f.id}`, icon: '⬆', href: units.length === 1 ? href.unit(f.id, units[0].id) : href.force(f.id),
    text: units.length === 1 ? `Level up ${units[0].name || units[0].unitType}.` : `Level up ${units.length} units in ${f.name}.`,
  }));
}

/**
 * The finished jobs "This week" ticks: only what the saved data shows was done this round. Level-ups are left out,
 * as an upgrade keeps no date or round.
 */
export function weekTicks(c: Campaign, forces: Force[], me: string, email: string | null | undefined): string[] {
  const out: string[] = [];
  const round = currentRound(c);
  // Claiming the last ended round can only have happened since it ended.
  const ended = c.rounds?.[c.rounds.length - 1]?.round;
  if (ended !== undefined && (factionClaimedRound(forces.map((f) => cycled(c, f)), me) ?? 0) >= ended) out.push('Round income claimed.');
  const assets = assetsOf(c, me);
  if (assets.spent.length && !assets.left) out.push('Your Strategic Assets are spent.');
  const start = roundStartDate(c);
  if (c.journals?.some((j) => j.factionId === me && j.picked != null && (j.round === round || (!!j.pickedOn && !!start && j.pickedOn > start))))
    out.push('Your journal choice is made.');
  // Only a force's latest report keeps the round it was collected in, so an earlier one this round goes unticked.
  for (const f of forces) {
    if (email ? f.owner !== email : !!f.owner) continue;
    const r = f.battleLog?.[f.battleLog.length - 1];
    if (r?.battleId && r.undo?.round === round) out.push(`Battle rewards collected: ${f.name} vs ${r.opponent}.`);
  }
  return out;
}
