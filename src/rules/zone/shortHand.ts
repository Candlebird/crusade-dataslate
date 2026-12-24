import { alive, type ZProfile } from './profile';
import { ZONE } from './zoneData';

/** The share of its points an AI garrison starts short of on a mission. */
export const garrisonShare = (missionId: string) => ZONE.missions[missionId]?.short ?? ZONE.garrisonShort;

/**
 * Trims an army by a share of its points, spread over its units: whole models from squads first (never a unit's last
 * two, nor a hero), and wounds off the rest when there are too few. How a garrison is kept near even with the armies it
 * meets (ZONE.garrisonShort). Changes the units' profiles; returns what is missing.
 */
export function shortHand(units: { p: ZProfile; points: number; short?: number }[], share: number): { models: number; wounds: number } {
  const out = { models: 0, wounds: 0 };
  let left = units.reduce((s, u) => s + u.points, 0) * share;
  const start = units.map((u) => alive(u.p).length);
  const wounds = (u: { p: ZProfile }) => alive(u.p).reduce((s, m) => s + u.p.kits[m.kit].tough - m.hurt, 0);
  const full = units.map(wounds);
  for (;;) {
    // The squad that has lost the least of itself so far, among those a model of which still fits.
    const squad = units.map((u, i) => ({ u, i, worth: u.points / Math.max(1, start[i]), n: alive(u.p).length }))
      .filter((x) => x.n > 2 && x.worth <= left + x.worth / 2)
      .sort((x, y) => y.n / start[y.i] - x.n / start[x.i] || y.n - x.n)[0];
    if (!squad) break;
    const plain = alive(squad.u.p).filter((m) => !squad.u.p.kits[m.kit].hero).sort((x, y) => x.rank - y.rank)[0];
    if (!plain) break;
    squad.u.p = { ...squad.u.p, models: squad.u.p.models.filter((m) => m !== plain) };
    left -= squad.worth;
    out.models++;
  }
  for (;;) {
    const big = units.map((u, i) => ({ u, i, worth: u.points / Math.max(1, full[i]), n: wounds(u) }))
      .filter((x) => alive(x.u.p).length <= 2 && x.n > full[x.i] / 2 + 1 && x.worth <= left + x.worth / 2)
      .sort((x, y) => y.n / full[y.i] - x.n / full[x.i] || y.n - x.n)[0];
    if (!big) break;
    const hurt = alive(big.u.p).filter((m) => big.u.p.kits[m.kit].tough - m.hurt > 1).sort((x, y) => x.rank - y.rank || y.hurt - x.hurt)[0];
    if (!hurt) break;
    big.u.p = { ...big.u.p, models: big.u.p.models.map((m) => (m === hurt ? { ...m, hurt: m.hurt + 1 } : m)) };
    big.u.short = (big.u.short ?? 0) + 1;
    left -= big.worth;
    out.wounds++;
  }
  return out;
}
