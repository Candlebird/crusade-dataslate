import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../model/store';
import { uid } from '../model/factory';
import type { Force, Unit } from '../model/types';
import { NEXUS_TRAITS, RELICS, type RelicTier } from '../rules/data';
import { carryProblem } from '../rules/relicVault';
import { forceTotals, relicCost as relicRp, relicHolders, relicTaken, xpShown } from '../rules/engine';
import { unitName } from '../rules/battle';
import { COMBAT_MANIPULATIONS, EXPANSION_US, MANIPULATION_PREFIX, NEXUS_RELIC_US, NEXUS_ROUNDS, SECTOR_TYPES, UMBRA_SHOP, homeOf, ownedSectors, type UmbraBuy } from '../rules/nexus';
import type { SectorType } from '../model/types';
import { isReinforced } from '../rules/production';
import { attackTargets } from '../rules/orders';
import { expansionCost, isRunaway } from '../rules/runaway';
import { RelicOption, UsAbbr, toast, umbraShards } from './ui';
import { localDate } from '../model/date';
import { Icon } from './Icon';

const TIERS: RelicTier[] = ['Common', 'Rare', 'Legendary'];
const NEEDS_UNIT = new Set<UmbraBuy>(['knowledge', 'revive', 'relic', 'evolution']);

/** What the list and the form both need: the force's shards and what each item costs. */
function useUmbra(force: Force) {
  const { state, update } = useStore();
  const c = state.campaign;
  const fid = force.nexus?.factionId;
  const us = force.umbraShards;
  const rp = forceTotals(force, state.settings).rp;
  // A Relic Collector home world makes Nexus relics cheaper.
  const collector = !!c && !!fid && homeOf(c, fid)?.benefit === 'relicCollector';
  const relicUs = (t: RelicTier) => Math.max(0, NEXUS_RELIC_US[t] - (collector ? NEXUS_ROUNDS.relicCollectorDiscount : 0));
  /** A relic's price is its tier's, a Forced Expansion's its sector's; with neither picked, the cheapest. */
  const costOf = (x: (typeof UMBRA_SHOP)[number], tier: RelicTier = 'Common', sector?: SectorType) =>
    x.key === 'relic' ? relicUs(tier) : x.key === 'expansion' ? expansionCost(c, fid, sector ?? 'empty') ?? x.cost : x.cost;
  return { state, update, c, fid, us, rp, collector, relicUs, costOf };
}

/** The Umbra Shard items, as rows of the Spend window. */
export function UmbraList({ force, onPick }: { force: Force; onPick: (k: UmbraBuy) => void }) {
  const { us, collector, costOf } = useUmbra(force);
  return (
    <>
      {UMBRA_SHOP.map((x) => (
        <button type="button" key={x.key} data-buy={x.key} className={`shop-item${costOf(x) > us ? ' disabled' : ''}`} onClick={() => onPick(x.key)}>
          <span className="cost" data-tip={x.key === 'relic' && collector ? 'Relic Collector discount' : undefined}>{costOf(x)}{x.key === 'relic' || x.key === 'expansion' ? '+' : ''} <UsAbbr /></span>
          <span className="grow"><b>{x.name}</b><span className="muted small">{x.desc}</span></span>
        </button>
      ))}
    </>
  );
}

/** One Umbra Shard item: what you get, who gets it, and Buy. Shown inside the Spend window, whose footer is `foot`. */
export default function UmbraForm({ force, buyKey: sel, onBack, foot }: { force: Force; buyKey: UmbraBuy; onBack: () => void; foot: HTMLElement | null }) {
  const { state, update, c, fid, us, rp, relicUs, costOf } = useUmbra(force);
  const [unitId, setUnitId] = useState('');
  const [choice, setChoice] = useState('');
  const [tier, setTier] = useState<RelicTier>('Common');
  const [result, setResult] = useState<string | null>(null);

  const item = UMBRA_SHOP.find((x) => x.key === sel)!;
  const cost = costOf(item, tier, c?.sectors.find((s) => s.id === choice)?.type);
  const held = relicHolders(state.forces, state.campaign);
  const units = force.units.filter((u) => (sel === 'revive' ? u.status === 'comatose' : u.status !== 'removed'));
  const unit = units.find((u) => u.id === unitId);
  const rpCost = sel === 'relic' ? relicRp(tier) : 0;

  // Forced Expansion only reaches unheld sectors the faction could attack (next to its own, or in a Warp Gate's reach),
  // of a type it has a price for, and never one with a guardian.
  const expansionFront = new Set(c && fid && sel === 'expansion' ? attackTargets(c, fid).map((s) => s.id) : []);
  const sectorChoices =
    !c || !fid ? [] : sel === 'reinforce' ? ownedSectors(c, fid).filter((s) => !isReinforced(s))
      : sel === 'expansion' ? c.sectors.filter((s) => !s.owner && !s.guardian && EXPANSION_US[s.type] !== undefined && expansionFront.has(s.id)) : [];

  const problem = (): string | null => {
    if (cost > us) return `Needs ${cost} Umbra Shards (you have ${us}).`;
    if (rpCost > rp) return `Also needs ${rpCost} RP for the relic (you have ${rp}).`;
    if (item.key === 'revive' && !units.length) return 'No unit is comatose.';
    if (NEEDS_UNIT.has(item.key) && !unit) return 'Choose a unit.';
    if ((item.key === 'manipulation' || item.key === 'relic' || item.key === 'evolution') && !choice) return 'Make a choice.';
    // Another player may have taken the relic since it was picked.
    const taken = item.key === 'relic' ? relicTaken(held, choice) : undefined;
    if (taken) return `${choice} is taken. ${taken}.`;
    const noRoom = item.key === 'relic' && unit ? carryProblem(unit, { tier }) : undefined;
    if (noRoom) return noRoom;
    if (item.key === 'expansion' && c && fid && !sectorChoices.length) return 'No unguarded, unheld sector borders your territory or lies in a Warp Gate’s reach.';
    if ((item.key === 'reinforce' || item.key === 'expansion') && !choice) return c && fid ? 'Choose a sector.' : 'Link this force to a campaign faction first.';
    // The sector may have been taken, reinforced or deleted since it was picked.
    if ((item.key === 'reinforce' || item.key === 'expansion') && !sectorChoices.some((s) => s.id === choice)) return "That sector isn't available now. Choose another.";
    return null;
  };
  const why = problem();

  const buy = () => {
    if (why) return;
    const today = localDate();
    let label = `Umbra: ${item.name}`;
    let rpDelta = 0;
    let outcome = `${item.name} purchased.`;
    let mutate: ((f: Force, u: Unit | undefined) => void) | null = null;
    let sectorFn: ((d: NonNullable<typeof c>) => void) | null = null;
    const sector = c?.sectors.find((s) => s.id === choice);

    switch (item.key) {
      case 'rp':
        rpDelta = 1;
        outcome = '+1 RP.';
        break;
      case 'knowledge':
        label += ` — ${unitName(unit!)}: +3 XP`;
        mutate = (_f, u) => void (u!.xp += 3);
        outcome = `${unitName(unit!)} gains 3 XP.`;
        break;
      case 'revive':
        label += ` — ${unitName(unit!)}`;
        mutate = (_f, u) => void (u!.status = 'active');
        outcome = `${unitName(unit!)} wakes up and can fight in your next game.`;
        break;
      case 'manipulation':
        label += `: ${choice}`;
        mutate = (f) => void f.nexus?.pending.push(`${MANIPULATION_PREFIX}: ${choice}`);
        outcome = `${choice} is ready for your next match.`;
        break;
      case 'strike':
        mutate = (f) => void f.nexus?.pending.push('Organized Strike (+200 Supply limit when attacking)');
        outcome = 'Organized Strike ready: +200 Supply limit for 1 sector attack. Clear it from Pending once used.';
        break;
      case 'reinforce':
        label += `: ${sector?.name}`;
        sectorFn = (d) => {
          const s = d.sectors.find((x) => x.id === choice);
          if (s) s.reinforced = true;
        };
        outcome = `${sector?.name} is reinforced.`;
        break;
      case 'expansion':
        label += `: ${sector?.name}`;
        sectorFn = (d) => {
          const s = d.sectors.find((x) => x.id === choice);
          if (s) s.owner = fid;
        };
        outcome = `You take ${sector?.name}.`;
        break;
      case 'relic': {
        const def = RELICS.find((r) => r.name === choice);
        rpDelta = -rpCost;
        label += ` — ${unitName(unit!)}: ${choice}`;
        mutate = (_f, u) => void u!.relics.push({ id: uid(), name: choice, tier, profile: def?.profile, note: def?.note });
        outcome = `${unitName(unit!)} gains ${choice}.`;
        break;
      }
      case 'evolution':
        label += ` — ${unitName(unit!)}: ${choice}`;
        mutate = (_f, u) => void u!.upgrades.push({ id: uid(), name: choice, unique: true, nexus: true, free: true });
        outcome = `${unitName(unit!)} evolves: ${choice}.`;
        break;
    }

    let gone = false;
    update((d) => {
      const f = d.forces.find((x) => x.id === force.id);
      if (!f) return;
      // Checked once more against what is there at the moment of buying.
      if (item.key === 'relic' && relicTaken(relicHolders(d.forces, d.campaign), choice)) {
        gone = true;
        return;
      }
      f.umbraShards -= cost;
      f.ledger.push({ id: uid(), date: today, label, rp: rpDelta, supply: 0, us: -cost });
      mutate?.(f, f.units.find((u) => u.id === unitId));
      f.updatedAt = new Date().toISOString();
      if (sectorFn && d.campaign) sectorFn(d.campaign);
    });
    if (gone) return toast(`${choice} was just taken. Nothing was spent.`);
    setResult(outcome);
    // A clean form, so what is wrong with buying the same thing again doesn't read as this buy failing.
    setUnitId('');
    setChoice('');
    toast(outcome);
  };

  const who = NEEDS_UNIT.has(item.key) ? (unit ? `${unitName(unit)}.` : 'Choose a unit below.')
    : item.key === 'reinforce' || item.key === 'expansion' ? 'Your faction, on the war map.'
    : `${force.name}.`;

  return (
    <>
      <div className="fields" onChange={() => setResult(null)}>
        <dl className="spend-get span-all">
          <dt>You get</dt><dd>{item.desc}</dd>
          <dt>Who gets it</dt><dd>{who}</dd>
          <dt>You pay</dt><dd>{umbraShards(cost)} of your {us}{rpCost ? `, and ${rpCost} of your ${rp} RP` : ''}.</dd>
        </dl>
        {item.key === 'expansion' && isRunaway(c, fid) && (
          <p className="span-all small" style={{ margin: 0, color: 'var(--warn)' }}>Your faction is far ahead: Forced Expansion costs {NEXUS_ROUNDS.runaway.expansion}× as much.</p>
        )}
        {NEEDS_UNIT.has(item.key) && (
          <label className="field span-all">
            Unit
            <select value={unitId} onChange={(e) => { setUnitId(e.target.value); if (item.key === 'evolution') setChoice(''); }}>
              <option value="">choose…</option>
              {units.map((u) => { const no = item.key === 'relic' ? carryProblem(u, { tier }) : undefined; return <option key={u.id} value={u.id} disabled={!!no}>{unitName(u)} ({xpShown(u.xp)} XP){no ? `: ${no}` : ''}</option>; })}
            </select>
          </label>
        )}
        {item.key === 'manipulation' && (
          <label className="field span-all">
            Manipulation
            <select value={choice} onChange={(e) => setChoice(e.target.value)}>
              <option value="">choose…</option>
              {COMBAT_MANIPULATIONS.map((m) => <option key={m.name} value={m.name} title={m.desc}>{m.name} — {m.desc}</option>)}
            </select>
          </label>
        )}
        {item.key === 'relic' && (
          <>
            <label className="field">
              Tier
              <select value={tier} onChange={(e) => { setTier(e.target.value as RelicTier); setChoice(''); }}>
                {TIERS.map((t) => <option key={t} value={t}>{t} ({umbraShards(relicUs(t))} + {relicRp(t)} RP)</option>)}
              </select>
            </label>
            <label className="field">
              Nexus relic
              <select value={choice} onChange={(e) => setChoice(e.target.value)}>
                <option value="">choose…</option>
                {RELICS.filter((r) => r.nexus && r.tier === tier).map((r) => <RelicOption key={r.name} name={r.name} taken={relicTaken(held, r.name)} />)}
              </select>
            </label>
          </>
        )}
        {item.key === 'evolution' && unit && (
          <label className="field span-all">
            {unit.category} Nexus trait
            <select value={choice} onChange={(e) => setChoice(e.target.value)}>
              <option value="">choose…</option>
              {(NEXUS_TRAITS[unit.category] ?? []).map((t) => t.name).filter((n) => !unit.upgrades.some((x) => x.name === n)).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        )}
        {(item.key === 'reinforce' || item.key === 'expansion') && (
          <label className="field span-all">
            Sector
            <select value={choice} onChange={(e) => setChoice(e.target.value)} disabled={!c || !fid}>
              <option value="">choose…</option>
              {sectorChoices.map((s) => <option key={s.id} value={s.id}>{s.name}{item.key === 'expansion' ? ` (${SECTOR_TYPES[s.type].label}, ${umbraShards(expansionCost(c, fid, s.type)!)})` : ''}</option>)}
            </select>
          </label>
        )}
        {result && <div className="span-all panel" style={{ margin: 0 }} role="status"><Icon name="l:check" /> {result}</div>}
      </div>
      {foot && createPortal(<><span className="muted small grow">{result ? '' : why}</span><button onClick={onBack}>Back</button><button className="primary" disabled={!!why} onClick={buy}>Buy ({umbraShards(cost)}{rpCost ? ` + ${rpCost} RP` : ''})</button></>, foot)}
    </>
  );
}
