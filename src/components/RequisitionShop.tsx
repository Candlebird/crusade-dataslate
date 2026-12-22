import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../model/store';
import { uid } from '../model/factory';
import type { Force, Unit } from '../model/types';
import { RELICS, REQUISITIONS, SUPPLY_BUY, type Requisition } from '../rules/data';
import { applyScar, forceTotals, hasRule, relicHolders, relicTaken, rollDice, rollDie, rollScarEntry, xpShown } from '../rules/engine';
import { ELITE_XP, NEEDS_UNIT, RELIC_TIER, RISEN_TOUGH, requisitionProblem, requisitionReason } from '../rules/requisition';
import { unitName } from '../rules/battle';
import { isRunaway, supplyBuysThisRound, supplyGain, supplyRpCost } from '../rules/runaway';
import { capped, roomFor } from '../rules/fieldCap';
import { currentRound } from '../rules/nexus';
import { RelicOption, toast } from './ui';
import { localDate } from '../model/date';
import { Icon } from './Icon';

/** What the list and the form both need: prices, free relics and how much Supply the next buy gives. */
function useRequisition(force: Force) {
  const { state, updateForce } = useStore();
  const s = state.settings;
  const rp = forceTotals(force, s).rp;
  // A relic forged by a finished Project is free: it uses up one credit of its tier instead of RP.
  const forged = force.nexus?.forged ?? [];
  const credits = (t: string | undefined) => forged.filter((x) => x === t).length;
  // A faction far ahead pays more RP for Supply (rules/runaway.ts).
  const priceOf = (r: Requisition) => (r.name === 'Increase Supply' ? supplyRpCost(state.campaign, force.nexus?.factionId, r.cost) : r.cost);
  const dearer = isRunaway(state.campaign, force.nexus?.factionId);
  // Increase Supply gives less for each buy the faction has already made this round (rules/data.ts SUPPLY_BUY).
  const supplyBuys = supplyBuysThisRound(state.campaign, state.forces, force);
  const nextSupply = supplyGain(s.supplyPerRp, supplyBuys);
  // Past the Supply limit, Increase Supply still buys Supply, but what's over goes to the faction bank.
  const room = capped(state.campaign, force) ? roomFor(state.campaign, force) : Infinity;
  const capNote = room >= nextSupply ? '' : room <= 0
    ? ' At the Supply limit: all of it goes to the faction bank.'
    : ` Only ${room} fits under the Supply limit; the rest goes to the faction bank.`;
  const describe = (r: Requisition) => (r.name === 'Increase Supply'
    ? `+${nextSupply} Supply limit${supplyBuys ? ` (buy ${supplyBuys + 1} this round; each gives ${SUPPLY_BUY.step} less, at least ${SUPPLY_BUY.min})` : ''}.${dearer ? ' Your faction is far ahead, so it costs more.' : ''}${capNote}`
    : r.desc);
  return { state, updateForce, rp, credits, priceOf, nextSupply, describe };
}

/** The requisitions, as rows of the Spend window. */
export function RequisitionList({ force, onPick }: { force: Force; onPick: (r: Requisition) => void }) {
  const { rp, credits, priceOf, describe } = useRequisition(force);
  return (
    <>
      {REQUISITIONS.map((r) => (
        <button type="button" key={r.name} data-buy={r.name} className={`shop-item${priceOf(r) > rp && !credits(RELIC_TIER[r.name]) ? ' disabled' : ''}`} onClick={() => onPick(r)}>
          <span className="cost">{credits(RELIC_TIER[r.name]) ? `${credits(RELIC_TIER[r.name])} forged` : `${priceOf(r)} RP`}</span>
          <span className="grow">
            <b>{r.name}</b>
            <span className="muted small">{describe(r)}</span>
          </span>
        </button>
      ))}
    </>
  );
}

/** One requisition: what you get, who gets it, and Buy. Shown inside the Spend window, whose footer is `foot`. */
export default function RequisitionForm({ force, req: sel, onBack, foot }: { force: Force; req: Requisition; onBack: () => void; foot: HTMLElement | null }) {
  const { state, updateForce, rp, credits, priceOf, nextSupply, describe } = useRequisition(force);
  const [unitId, setUnitId] = useState('');
  const [choice, setChoice] = useState('');
  const [note, setNote] = useState('');
  const [result, setResult] = useState<string | null>(null);

  const held = relicHolders(state.forces, state.campaign);
  const units = force.units.filter((u) => u.status !== 'removed');
  const unit = units.find((u) => u.id === unitId);
  const tier = RELIC_TIER[sel.name];
  const free = !!tier && credits(tier) > 0;
  const cost = free ? 0 : priceOf(sel);
  const reasonFor = (u: Unit) => requisitionReason(sel.name, u);
  const why = requisitionProblem({ ...sel, cost }, rp, unit, choice, held);
  // Heroic Rise is written for Tough(1) infantry; other choices are the players' call.
  const warning = unit && sel.name === 'Heroic Rise' && (unit.category !== 'Infantry' || unit.tough > 1) ? 'Heroic Rise is for Tough(1) infantry.' : null;
  const forUnit = NEEDS_UNIT.has(sel.name);
  const who = sel.name === 'Increase Supply' ? `${force.name}.` : unit ? `${unitName(unit)}.` : forUnit ? 'Choose a unit below.' : `${force.name} (name a unit if it is for one).`;

  const buy = () => {
    if (why) return;
    const today = localDate();
    let label = sel.name + (unit ? ` — ${unitName(unit)}` : '') + (note ? ` (${note})` : '');
    let supply = 0;
    let outcome = `${sel.name} purchased.`;
    let mutate: ((u: Unit) => void) | null = null;

    switch (sel.name) {
      case 'Increase Supply':
        supply = nextSupply;
        outcome = `Supply limit +${supply}.`;
        break;
      case 'Remove a Scar': {
        const scar = unit!.scars.find((x) => x.id === choice);
        label = `Remove a Scar — ${unitName(unit!)}: ${scar?.name}`;
        mutate = (u) => void (u.scars = u.scars.filter((x) => x.id !== choice));
        outcome = `${scar?.name} removed from ${unitName(unit!)}.`;
        break;
      }
      case 'Off Duty Training': {
        const dice = rollDice(6, 3);
        const base = dice.reduce((a, b) => a + b, 0);
        const d6 = rollDie();
        const scar = d6 === 1 ? rollScarEntry(unit!.scars) : null;
        const bonus = d6 === 6 ? 3 : d6 === 1 ? 0 : 1;
        mutate = (u) => {
          u.xp += base + bonus;
          if (scar) applyScar(u, { id: uid(), name: scar.name, desc: scar.desc });
        };
        outcome = `6D3 = ${dice.join('+')} = ${base} XP; D6 = ${d6}: ${scar ? `battle scar — ${scar.name}` : `+${bonus} XP`}. ${unitName(unit!)} gains ${base + bonus} XP.`;
        label += `: +${base + bonus} XP${scar ? `, ${scar.name}` : ''}`;
        break;
      }
      case 'Elite Reinforcements':
        mutate = (u) => void (u.xp = Math.max(u.xp, ELITE_XP));
        outcome = `${unitName(unit!)} starts at ${xpShown(Math.max(unit!.xp, ELITE_XP))} XP.`;
        break;
      case 'Heroic Rise':
        mutate = (u) => {
          u.heroicRise = true;
          u.bpAdjust += 1;
          u.tough = RISEN_TOUGH;
          u.rules = [...u.rules.filter((r) => !hasRule([r], 'Tough')), 'Tough(3)'];
        };
        outcome = `${unitName(unit!)} rises: Tough(3), a relic slot, +1 BP.`;
        break;
      default:
        if (tier) {
          const def = RELICS.find((r) => r.name === choice);
          mutate = (u) => void u.relics.push({ id: uid(), name: choice, tier, profile: def?.profile, note: def?.note });
          label = `${sel.name} — ${unitName(unit!)}: ${choice}`;
          outcome = `${unitName(unit!)} gains ${choice}.`;
        }
    }

    updateForce(force.id, (d) => {
      d.ledger.push({ id: uid(), date: today, label: free ? `${label} (forged: free)` : label, rp: -cost, supply, ...(supply && state.campaign ? { round: currentRound(state.campaign) } : {}) });
      if (free && d.nexus?.forged) d.nexus.forged.splice(d.nexus.forged.findIndex((x) => x === tier), 1);
      const u = d.units.find((x) => x.id === unitId);
      if (u && mutate) mutate(u);
    });
    setResult(outcome);
    // A clean form, so what is wrong with buying the same thing again doesn't read as this buy failing.
    setUnitId('');
    setChoice('');
    setNote('');
    toast(outcome);
  };

  return (
    <>
      <div className="fields">
        <dl className="spend-get span-all">
          <dt>You get</dt><dd>{describe(sel)}</dd>
          <dt>Who gets it</dt><dd>{who}</dd>
          <dt>You pay</dt><dd>{free ? 'Nothing: a forged relic.' : `${cost} of your ${rp} RP.`}</dd>
        </dl>
        {!forUnit && sel.name !== 'Increase Supply' && <p className="span-all muted small" style={{ margin: 0 }}>Recorded in the ledger. Make the change on the unit sheet yourself.</p>}
        {sel.name !== 'Increase Supply' && (
            <label className="field span-all">
              Unit{NEEDS_UNIT.has(sel.name) ? '' : ' (optional)'}
              <select value={unitId} onChange={(e) => { setUnitId(e.target.value); setChoice(''); setResult(null); }}>
                <option value="">choose…</option>
                {units.map((u) => { const no = reasonFor(u); return <option key={u.id} value={u.id} disabled={!!no}>{unitName(u)} ({xpShown(u.xp)} XP){no ? `: ${no}` : ''}</option>; })}
              </select>
            </label>
          )}
          {sel.name === 'Remove a Scar' && unit && (
            <label className="field span-all">
              Scar
              <select value={choice} onChange={(e) => setChoice(e.target.value)}>
                <option value="">choose…</option>
                {unit.scars.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </label>
          )}
          {tier && (
            <label className="field span-all">
              {tier} relic
              <select value={choice} onChange={(e) => setChoice(e.target.value)}>
                <option value="">choose…</option>
                {RELICS.filter((r) => r.tier === tier && !r.nexus && !r.sortie && !r.training).map((r) => <RelicOption key={r.name} name={r.name} taken={relicTaken(held, r.name)} />)}
              </select>
            </label>
          )}
          {!NEEDS_UNIT.has(sel.name) && sel.name !== 'Increase Supply' && (
            <label className="field span-all">Note<input value={note} placeholder="What changed" onChange={(e) => setNote(e.target.value)} /></label>
          )}
          {result && <div className="span-all panel" style={{ margin: 0 }} role="status"><Icon name="l:check" /> {result}</div>}
      </div>
      {foot && createPortal(<><span className="muted small grow">{result ? '' : why ?? warning}</span><button onClick={onBack}>Back</button><button className="primary" disabled={!!why} onClick={buy}>{free ? 'Pick your free relic' : `Buy (${cost} RP)`}</button></>, foot)}
    </>
  );
}
