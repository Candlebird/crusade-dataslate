import { useState } from 'react';
import { createPortal } from 'react-dom';
import { localDate } from '../model/date';
import { nowIso, uid } from '../model/factory';
import { useStore } from '../model/store';
import type { Force, Unit } from '../model/types';
import { unitName } from '../rules/battle';
import { battlePoints } from '../rules/engine';
import { REFIT_COST, REFITS } from '../rules/nexusData';
import { buyRefit, refitBackBlock, refitBlock, refitCostBlock, refitOf, refitsFor, takeBackRefit } from '../rules/refits';
import { NotNow } from './HexAct';
import { Icon } from './Icon';
import { UsAbbr, toast, umbraShards } from './ui';

export const REFIT_NAME = 'Refit a unit';

/** The refits' row in the Spend window. */
export function RefitRow({ force, onPick }: { force: Force; onPick: () => void }) {
  const { state } = useStore();
  return (
    <button type="button" data-buy="refit" className={`shop-item${refitCostBlock(force, state.settings) ? ' disabled' : ''}`} onClick={onPick}>
      <span className="cost">{REFIT_COST.us} <UsAbbr /> + {REFIT_COST.rp} RP</span>
      <span className="grow"><b>{REFIT_NAME}</b><span className="muted small">A new way to use a favourite unit, with something given up for it: {REFITS.length} to choose from. One to a unit.</span></span>
    </button>
  );
}

/** Pick a unit, then its refit, each with its rule. Shown inside the Spend window, whose footer is `foot`. */
export default function RefitForm({ force, onBack, foot }: { force: Force; onBack: () => void; foot: HTMLElement | null }) {
  const { state, update } = useStore();
  const c = state.campaign;
  const [unitId, setUnitId] = useState('');
  const [name, setName] = useState('');
  const units = force.units.filter((u) => u.status !== 'removed');
  const unit = units.find((u) => u.id === unitId);
  const options = unit ? refitsFor(unit).map((r) => ({ r, why: refitBlock(unit, r) })) : [];
  const picked = options.find((o) => !o.why && o.r.name === name)?.r;
  const why = !c || !force.nexus ? 'Link this force to a campaign faction first.' : refitCostBlock(force, state.settings) ?? (!unit ? 'Choose a unit.' : refitBlock(unit) ?? (picked ? undefined : 'Choose a refit.'));
  const fresh = units.filter((u) => refitOf(u) && !refitBackBlock(force, c, u));
  const change = (fn: (f: Force) => boolean, done: string) => {
    let ok = false;
    update((s) => {
      const f = s.forces.find((x) => x.id === force.id);
      if (!f || !s.campaign) return;
      ok = fn(f);
      if (ok) f.updatedAt = nowIso();
    });
    toast(ok ? done : "That can't be done any more.", ok ? undefined : 'error');
  };
  const buy = () => {
    if (why || !unit || !picked) return;
    change((f) => buyRefit(f, c!, unit.id, picked.name, state.settings, localDate(), unitName(unit), uid), `${unitName(unit)}: ${picked.name}.`);
    setUnitId('');
    setName('');
  };
  const bp = (u: Unit) => battlePoints(u, state.settings);
  return (
    <>
      <div className="fields">
        <p className="span-all small muted" style={{ margin: 0 }}>
          A refit changes how a unit is used, and its battle points go up by {state.settings.bp.normal}, as for any trait. It takes no level, but counts as one of the unit's normal traits. You pay {umbraShards(REFIT_COST.us)} and {REFIT_COST.rp} RP.
        </p>
        <label className="field span-all">
          Unit
          <select value={unitId} onChange={(e) => { setUnitId(e.target.value); setName(''); }}>
            <option value="">choose…</option>
            {units.map((u) => { const no = refitBlock(u); return <option key={u.id} value={u.id} disabled={!!no}>{unitName(u)}{no ? `: ${no}` : ` (${bp(u)} BP)`}</option>; })}
          </select>
        </label>
        {unit && (
          <div className="span-all refit-list" role="radiogroup" aria-label="Refit">
            {options.filter((o) => !o.why).map(({ r }) => (
              <label key={r.name} className={`refit${name === r.name ? ' on' : ''}`}>
                <input type="radio" name="refit" checked={name === r.name} onChange={() => setName(r.name)} />
                <span><b>{r.name}</b><span className="muted small">{r.desc}</span></span>
              </label>
            ))}
            <NotNow label="Not for this unit" items={options.flatMap((o) => (o.why ? [{ label: o.r.name, why: `${o.why}.` }] : []))} />
          </div>
        )}
        {unit && picked && <p className="span-all small" style={{ margin: 0 }}>{unitName(unit)} goes from {bp(unit)} to <b>{bp(unit) + state.settings.bp.normal} battle points</b>.</p>}
        {fresh.map((u) => (
          <div key={u.id} className="span-all row small">
            <span className="grow">{unitName(u)} got <b>{refitOf(u)!.name}</b> this round.</span>
            <button onClick={() => change((f) => takeBackRefit(f, c!, u.id, localDate(), unitName(u), uid), 'Taken back: your RP and Umbra Shards are returned.')}><Icon name="l:rotate-ccw" /> Take it back</button>
          </div>
        ))}
      </div>
      {foot && createPortal(<><span className="muted small grow">{why}</span><button onClick={onBack}>Back</button><button className="primary" disabled={!!why} onClick={buy}>Refit ({umbraShards(REFIT_COST.us)} + {REFIT_COST.rp} RP)</button></>, foot)}
    </>
  );
}
