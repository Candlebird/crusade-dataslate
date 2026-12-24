import { useState, type CSSProperties } from 'react';
import { useStore } from '../model/store';
import { useCloud } from '../cloud/CloudSync';
import { nowIso, uid } from '../model/factory';
import { localDate } from '../model/date';
import { href } from '../route';
import type { Campaign, Force } from '../model/types';
import { forceTotals, levelForXp } from '../rules/engine';
import { SECTOR_TYPES, benefitOf, currentRound, ownedSectors } from '../rules/nexus';
import { cycled } from '../rules/cycle';
import { factionClaimedRound, factionForces } from '../rules/detachments';
import { isReinforced, produce, produceCost, produceDiscount, productionSites } from '../rules/production';
import { hireBlock, hireHero, offerEnds, openOffers } from '../rules/heroes';
import { claimableRounds } from '../rules/rounds';
import AddUnitModal from './AddUnitModal';
import RoundIncome, { ClaimAll } from './RoundIncome';
import { DetachmentsBox } from './Detachments';
import { WorksBox } from './GreatWorks';
import { isTheirs } from './editMode';
import { Icon } from './Icon';
import { Panel, confirmAction, toast, umbraShards } from './ui';

/**
 * Everything a player's faction (me) runs from the War page: round income, the bank and detachments, production,
 * heroes for hire and the sectors it holds. With several detachments, one is picked to receive units and income.
 */
export default function FactionPanel({ c, me }: { c: Campaign; me: string }) {
  const { state } = useStore();
  const cloud = useCloud();
  const [picked, setPicked] = useState('');
  const [claiming, setClaiming] = useState(false);
  const faction = c.factions.find((x) => x.id === me);
  const all = factionForces(state.forces, me);
  const own = all.filter((x) => !isTheirs(x, cloud.email));
  const f = own.find((x) => x.id === picked) ?? own[0] ?? all[0];
  if (!faction) return null;
  const title = <><span className="swatch" style={{ background: faction.color, marginRight: 8 }} />{faction.name}</>;
  const sectors = ownedSectors(c, me);
  const held = (
    <div className="span-all small">
      <div className="muted">Controlled sectors</div>
      {!sectors.length && <span className="muted">None yet.</span>}
      {sectors.map((s) => (
        <div key={s.id} data-tip={benefitOf(s)?.desc ?? SECTOR_TYPES[s.type].desc}>
          <a href={href.campaign('map', s.id)}>{s.name}</a> <span className="muted">{benefitOf(s)?.name ?? SECTOR_TYPES[s.type].label}{isReinforced(s) ? ' · reinforced' : ''}{s.buildings?.length ? ` · ${s.buildings.length} building${s.buildings.length === 1 ? '' : 's'}` : ''}</span>
        </div>
      ))}
    </div>
  );
  const mine = own.length > 0;
  const toClaim = f?.nexus ? claimableRounds(c, f.nexus, state.forces) : [];
  const claimedThrough = factionClaimedRound(state.forces.map((x) => cycled(c, x)), me);
  return (
    <Panel domId="war-faction" id="campaign.faction" title={title} className="nexus-box" style={{ '--fc': faction.color } as CSSProperties}>
      <div className="fields">
        {!f && <p className="span-all small muted" style={{ margin: 0 }}>No force is linked to this faction yet.</p>}
        {own.length > 1 && (
          <label className="field span-all" data-tip="Income, new units and hired heroes go to this force">
            Acting for
            <select value={f.id} onChange={(e) => setPicked(e.target.value)}>
              {own.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
        )}
        {f && (
          <div className="span-all row wrap">
            <span className="grow small" style={{ minWidth: '12em' }}>
              {toClaim.length
                ? <><b>Round income</b> ready for {toClaim.length === 1 ? `round ${toClaim[0].round}` : `${toClaim.length} rounds`}.</>
                : <span className="muted">Income claimed{claimedThrough ? ` through round ${claimedThrough}` : ''}. More arrives when the round ends.</span>}
            </span>
            {mine && toClaim.length > 0 && <>
              <ClaimAll force={f} c={c} onPick={() => setClaiming(true)} />
              <button onClick={() => setClaiming(true)}>Choose…</button>
            </>}
          </div>
        )}
        {claiming && f && <RoundIncome force={f} c={c} onClose={() => setClaiming(false)} />}
        {f && <DetachmentsBox key={f.id} f={f} c={c} />}
        {mine && <ProductionBox f={f} c={c} />}
        {mine && <HeroOffers f={f} c={c} />}
        <WorksBox c={c} me={me} />
        {held}
      </div>
    </Panel>
  );
}

function ProductionBox({ f, c }: { f: Force; c: Campaign }) {
  const { state, update } = useStore();
  const sites = productionSites(c, f.nexus!.factionId);
  const [siteId, setSite] = useState('');
  const [adding, setAdding] = useState(false);
  const site = sites.find((x) => x.id === siteId) ?? sites[0];
  if (!sites.length) return null;
  const t = forceTotals(f, state.settings);
  const room = Math.max(0, t.supplyLimit - t.pointsUsed);
  const bank = site?.bank ?? 0;
  // A Foundry here makes every point cheaper: the bank stretches further (a Vehicle Bay's discount is checked on produce).
  const budget = Math.min(room, site ? Math.floor(bank / (1 - produceDiscount(site, { tough: 0 }))) : 0);
  return (
    <div className="span-all small">
      <div className="muted" data-tip="Each planet banks Materials every round. Spend them to raise units there. Barracks and a Logistics Hub raise what it banks; Training Grounds give new units XP.">Production</div>
      <div className="row">
        <select value={site.id} onChange={(e) => setSite(e.target.value)} aria-label="Where to produce" style={{ minWidth: 0, flex: 1 }}>
          {sites.map((x) => <option key={x.id} value={x.id}>{x.name}: {x.bank ?? 0} Materials banked</option>)}
        </select>
        <button disabled={budget <= 0} onClick={() => setAdding(true)}
          data-tip={bank <= 0 ? 'Nothing banked yet. More arrives when the round ends.' : room <= 0 ? 'No room under your Supply limit' : `Up to ${budget} pts`}>
          Produce units…
        </button>
      </div>
      <div className="muted">Up to {budget} pts: {bank} Materials banked at {site.name}, {room} Supply free.</div>
      {adding && (
        <AddUnitModal
          budget={budget}
          limit={budget < room ? `is all the Materials banked at ${site.name} will pay for` : 'free under your Supply limit'}
          onClose={() => setAdding(false)}
          onAdd={(newUnits) => {
            let ok = false;
            update((d) => {
              const x = d.campaign?.sectors.find((y) => y.id === site.id);
              const force = d.forces.find((y) => y.id === f.id);
              if (!x || !force || !produce(x, newUnits, force, d.campaign)) return;
              force.units.push(...newUnits);
              d.campaign!.updatedAt = nowIso();
              ok = true;
            });
            setAdding(false);
            const cost = produceCost(site, newUnits);
            toast(ok ? `Produced ${newUnits.length} unit(s) at ${site.name} for ${cost} Materials.` : `Costs ${cost} Materials; ${site.name} has only ${bank}.`);
          }}
        />
      )}
    </div>
  );
}

/** Wandering heroes offering to join the faction for Umbra Shards (Nexus Wars). */
function HeroOffers({ f, c }: { f: Force; c: Campaign }) {
  const { update } = useStore();
  const offers = openOffers(c, f.nexus!.factionId);
  if (!offers.length) return null;
  return (
    <div className="span-all small">
      <div className="muted">Heroes for hire</div>
      {offers.map((o) => {
        const block = hireBlock(c, o, f);
        const relic = o.unit.relics[0];
        return (
          <div key={o.id} className="row" data-tip={o.unit.rules.join(', ')}>
            <span className="grow">
              <Icon name="g:round-star" /> <b>{o.unit.unitType}</b> <span className="muted">Level {levelForXp(o.unit.xp)}, {o.unit.points} pts{relic ? <>, carrying <b>{relic.name}</b> ({relic.tier})</> : ''}. {umbraShards(o.fee)}; {offerEnds(o) > currentRound(c) ? 'offer ends after next round' : 'offer ends when this round ends'}.</span>
            </span>
            <button disabled={!!block} data-tip={block ?? `Hire for ${o.fee} Umbra Shards. They join ${f.name} for good.`} onClick={() => {
              if (!confirmAction(`Hire ${o.unit.unitType} into ${f.name} for ${o.fee} Umbra Shards?`)) return;
              let hired = false;
              update((d) => {
                const force = d.forces.find((y) => y.id === f.id);
                if (d.campaign && force && hireHero(d.campaign, o.id, force, localDate(), uid)) {
                  d.campaign.updatedAt = nowIso();
                  hired = true;
                }
              });
              toast(hired ? `${o.unit.unitType} joins ${f.name}.` : "Couldn't hire the hero.");
            }}>Hire</button>
          </div>
        );
      })}
    </div>
  );
}
