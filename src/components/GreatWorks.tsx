// Great Works (rules/greatWorks.ts): raising them a stage a round, using them, and what everyone sees of them on the map.
import { useState } from 'react';
import { useCloud } from '../cloud/CloudSync';
import { localDate } from '../model/date';
import { nowIso, uid } from '../model/factory';
import { canWriteForce } from '../model/owner';
import { useStore } from '../model/store';
import type { AppState, Campaign, Force, Sector } from '../model/types';
import { href } from '../route';
import { allWorks, factionIn, starRoad, usesNow, workAt, worksOf, type RaisedWork } from '../rules/greatWorks';
import {
  beginBlock, beginWork, callToMuster, musterBlock, payStage, paymentBack, shipBuilding, shipsTo, stageBlock, takeBackStage, takeBackUse, useBackBlock, workFunds, workSites,
} from '../rules/greatWorkDeeds';
import { isPlaced, toPixel, type Hex } from '../rules/hexmap';
import { factionColor, factionName } from '../rules/nexus';
import { GREAT_WORKS, type GreatWork } from '../rules/nexusData';
import { buildingById } from '../rules/production';
import { Act, NotNow } from './HexAct';
import { GLYPHS, Glyph, Icon, SvgIcon } from './Icon';
import { toast, umbraShards } from './ui';

/** Changes the campaign (and the force that pays), and says how it went. */
function useDeed() {
  const { update } = useStore();
  return (deed: (c: Campaign, s: AppState) => boolean, done: string, payerId?: string) => {
    let ok = false;
    update((s) => {
      if (!s.campaign) return;
      ok = deed(s.campaign, s);
      if (!ok) return;
      s.campaign.updatedAt = nowIso();
      const payer = s.forces.find((f) => f.id === payerId);
      if (payer) payer.updatedAt = nowIso();
    });
    toast(ok ? done : 'That can\'t be done any more.', ok ? undefined : 'error');
  };
}

const richest = (forces: Force[]) => [...forces].sort((a, b) => b.umbraShards - a.umbraShards)[0] as Force | undefined;

function Price({ def }: { def: GreatWork }) {
  const { materials, supply, shards } = def.cost;
  return <>{materials} Materials{supply > 0 && <>, {supply} banked Supply</>}, {umbraShards(shards)}</>;
}

/** Whose Umbra Shards pay, when you run more than one force. */
function PayerPick({ forces, payer, onPick }: { forces: Force[]; payer?: Force; onPick: (id: string) => void }) {
  if (forces.length < 2) return null;
  return (
    <label className="field">Umbra Shards from
      <select value={payer?.id ?? ''} onChange={(e) => onPick(e.target.value)}>
        {forces.map((f) => <option key={f.id} value={f.id}>{f.name} ({umbraShards(f.umbraShards)})</option>)}
      </select>
    </label>
  );
}

/** Its stages as pips, and in words. */
function Stages({ w }: { w: RaisedWork }) {
  const words = w.status === 'lost' ? 'lost with its sector' : w.status === 'stands' ? 'standing' : w.ready ? 'opens when the round ends' : `stage ${w.paid} of ${w.def.stages} paid`;
  return (
    <span className={`work-stages is-${w.status}`}>
      <span className="work-pips" aria-hidden="true">{Array.from({ length: w.def.stages }, (_, i) => <i key={i} className={i < w.paid ? 'on' : ''} />)}</span>
      {words}
    </span>
  );
}

/** The next stage of a Work under way: pay it, or take back this round's payment. */
function StageButtons({ c, me, w, forces }: { c: Campaign; me: string; w: RaisedWork; forces: Force[] }) {
  const deed = useDeed();
  const [payerId, setPayer] = useState('');
  const payer = forces.find((f) => f.id === payerId) ?? richest(forces);
  const back = paymentBack(c, me, w.def.id, forces);
  const block = stageBlock(c, me, w.def.id, payer);
  return (
    <>
      {back ? <p className="muted">This round's stage is paid{w.ready ? ', the last one' : ''}.</p> : !w.ready && w.status === 'raising' && (
        <>
          <p>Next stage: <Price def={w.def} />.{block && <span className="muted"> {block}.</span>}</p>
          {!block && <PayerPick forces={forces} payer={payer} onPick={setPayer} />}
        </>
      )}
      <div className="row wrap">
        {!back && !block && (
          <button className="primary" onClick={() => deed((x, s) => payStage(x, me, w.def.id, s.forces.find((f) => f.id === payer!.id)!, localDate(), uid),
            `${w.def.name}: stage ${w.paid + 1} of ${w.def.stages} paid.`, payer!.id)}><Icon name="g:crane" /> Pay this stage</button>
        )}
        {back && (
          <button onClick={() => deed((x, s) => takeBackStage(x, me, w.def.id, s.forces.filter((f) => forces.some((o) => o.id === f.id)), localDate(), uid),
            'Taken back: everything paid this round is returned.', back.payment.forceId)}><Icon name="l:rotate-ccw" /> Take this stage back</button>
        )}
      </div>
    </>
  );
}

/** Begin a Work: where it goes, who pays, what it does. */
function BeginBody({ c, me, def, forces, site, onDone }: { c: Campaign; me: string; def: GreatWork; forces: Force[]; site?: Sector; onDone: () => void }) {
  const deed = useDeed();
  const sites = workSites(c, me);
  const [at, setAt] = useState(site?.id ?? sites[0]?.id ?? '');
  const [payerId, setPayer] = useState('');
  const payer = forces.find((f) => f.id === payerId) ?? richest(forces);
  return (
    <>
      <p className="muted">{def.stages} stages, one a round, each <Price def={def} />. Everyone sees it on the map. It works only while you hold its sector.</p>
      {!site && (
        <label className="field">Raise it at
          <select value={at} onChange={(e) => setAt(e.target.value)}>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        </label>
      )}
      <PayerPick forces={forces} payer={payer} onPick={setPayer} />
      <button className="primary" onClick={() => {
        deed((x, s) => beginWork(x, me, def.id, at, s.forces.find((f) => f.id === payer!.id)!, localDate(), uid), `The ${def.name} is begun: stage 1 of ${def.stages} paid.`, payer!.id);
        onDone();
      }}><Icon name="g:crane" /> Begin the {def.name}</button>
    </>
  );
}

/** The Works a faction could begin (at this sector), and the rest with why not. */
function BeginList({ c, me, forces, site }: { c: Campaign; me: string; forces: Force[]; site?: Sector }) {
  const [open, setOpen] = useState('');
  const payer = richest(forces);
  const options = GREAT_WORKS.filter((d) => !worksOf(c, me).some((w) => w.def.id === d.id && w.status !== 'lost'))
    .map((def) => ({ def, why: beginBlock(c, me, def.id, payer, site?.id) }));
  const can = options.filter((o) => !o.why);
  return (
    <>
      {can.length > 0 && (
        <ul className="hex-acts">
          {can.map(({ def }) => (
            <Act key={def.id} id={def.id} open={open} onOpen={setOpen} icon={<Glyph g={def.icon} />} label={def.name} detail={def.desc} cost={`${def.stages} stages`}>
              <BeginBody c={c} me={me} def={def} forces={forces} site={site} onDone={() => setOpen('')} />
            </Act>
          ))}
        </ul>
      )}
      <NotNow label={`${options.length - can.length} Great Work${options.length - can.length === 1 ? '' : 's'} you can't begin now`} items={options.flatMap((o) => (o.why ? [{ label: o.def.name, why: `${o.def.desc} ${o.why}.` }] : []))} />
    </>
  );
}

/** Uses made this round, each with a way back while there is one. A called detachment goes back from the map, where it shows whether orders are locked in. */
function UsesNow({ c, me, forces, only }: { c: Campaign; me: string; forces: Force[]; only?: string }) {
  const deed = useDeed();
  const { state } = useStore();
  const at = (id?: string) => c.sectors.find((s) => s.id === id)?.name ?? 'home';
  return usesNow(c, me).filter((u) => !only || u.work === only).map((u) => {
    const what = u.work === 'craneFleet' ? `The ${buildingById(u.building ?? '')?.name ?? 'building'} went from ${at(u.from)} to ${at(u.to)}.`
      : `${state.forces.find((f) => f.id === u.forceId)?.name ?? 'A detachment'} was called from ${at(u.from)}.`;
    return (
      <div key={u.id} className="row small">
        <span className="grow">{what}</span>
        {!useBackBlock(c, me, u.id, forces) && <button onClick={() => deed((x, s) => takeBackUse(x, me, u.id, s.forces.filter((f) => forces.some((o) => o.id === f.id))), 'Taken back.')}><Icon name="l:rotate-ccw" /> Take back</button>}
      </div>
    );
  });
}

/** The Great Works block of the faction panel: yours, what you could begin, and what the others are raising. */
export function WorksBox({ c, me }: { c: Campaign; me: string }) {
  const { state } = useStore();
  const { email } = useCloud();
  const own = state.forces.filter((f) => f.nexus?.factionId === me && canWriteForce(f, email));
  const works = worksOf(c, me);
  const others = allWorks(c).filter((w) => w.factionId !== me && w.status !== 'lost');
  const have = workFunds(c, me);
  return (
    <div className="span-all small" id="great-works">
      <div className="muted">Great Works</div>
      <p className="muted works-have">Big builds, paid a stage a round. Your faction has {have.materials} Materials and {have.supply} Supply banked{own.length > 0 && <>, and you {umbraShards(richest(own)!.umbraShards)}</>}.</p>
      {works.map((w) => (
        <div key={w.def.id} className="work-card">
          <div className="row wrap">
            <Glyph g={w.def.icon} /> <b>{w.def.name}</b> {w.site && <a href={href.campaign('map', w.site.id)}>{w.site.name}</a>}
            <Stages w={w} />
          </div>
          <p className="muted">{w.def.desc}{w.status === 'lost' && ' Take the sector back and it works as before, or begin it again elsewhere.'}</p>
          {own.length > 0 && <StageButtons c={c} me={me} w={w} forces={own} />}
          {own.length > 0 && w.status === 'stands' && w.def.id === 'musterField' && <p>Use it from <a href={href.campaign('map', w.site!.id)}>its sector on the map</a>.</p>}
          {own.length > 0 && w.status === 'stands' && w.def.id === 'craneFleet' && <p>Use it on the map: open the sector the building should go to.</p>}
          <UsesNow c={c} me={me} forces={w.def.id === 'musterField' ? [] : own} only={w.def.id} />
        </div>
      ))}
      {own.length > 0 && works.filter((w) => w.status !== 'lost').length < GREAT_WORKS.length && <BeginList c={c} me={me} forces={own} />}
      {others.length > 0 && (
        <ul className="work-others">
          {others.map((w) => (
            <li key={w.factionId + w.def.id}><Glyph g={w.def.icon} /> <b>{w.def.name}</b> of {factionName(c, w.factionId)}, <a href={href.campaign('map', w.site!.id)}>{w.site!.name}</a> <Stages w={w} /></li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The Great Work at a sector, for anyone who opens it: seen through the fog too. */
export function WorkNote({ c, s }: { c: Campaign; s: Sector }) {
  const w = workAt(c, s.id);
  if (!w) return null;
  return (
    <div className="work-note small">
      <Glyph g={w.def.icon} />
      <span><b>{w.def.name}</b>, a Great Work of {factionName(c, w.factionId)} <Stages w={w} /><br /><span className="muted">{w.def.desc}</span></span>
    </div>
  );
}

/**
 * What your side can do about Great Works on a hex: pay for the one here, begin one, call a detachment to the Muster Field,
 * ship a building in. `ordering`: detachments may still be moved (orders aren't locked in).
 */
export function WorkActions({ c, s, me, forces, ordering }: { c: Campaign; s: Sector; me: string; forces: Force[]; ordering: boolean }) {
  const deed = useDeed();
  const [open, setOpen] = useState('');
  const [forceId, setForce] = useState('');
  const [load, setLoad] = useState('');
  if (s.owner !== me) return null;
  const here = workAt(c, s.id);
  const muster = here?.def.id === 'musterField' && here.status === 'stands';
  const calls = muster ? forces.map((f) => ({ f, why: ordering ? musterBlock(c, f) : 'Orders are locked in' })) : [];
  const ready = calls.filter((x) => !x.why).map((x) => x.f);
  const called = ready.find((f) => f.id === forceId) ?? ready[0];
  const ships = shipsTo(c, me, s.id);
  const ship = ships.find((x) => `${x.from.id}/${x.building.id}` === load) ?? ships[0];
  const mayBegin = !here && workSites(c, me).some((x) => x.id === s.id) && GREAT_WORKS.some((d) => !beginBlock(c, me, d.id, richest(forces), s.id));
  const usedHere = usesNow(c, me).filter((u) => (u.work === 'craneFleet' ? u.to === s.id : muster && u.work === 'musterField' && ordering));
  const mine = here?.status === 'raising';
  if (!mine && !calls.length && !ships.length && !mayBegin && !usedHere.length) return null;
  return (
    <div className="hex-group">
      <h4>Great Works <span className="muted">{workFunds(c, me).materials} Materials and {Math.max(0, factionIn(c, me)?.bank ?? 0)} Supply banked</span></h4>
      {mine && <StageButtons c={c} me={me} w={here} forces={forces} />}
      {(called || ship) && (
        <ul className="hex-acts">
          {called && (
            <Act id="muster" open={open} onOpen={setOpen} icon={<Glyph g={here!.def.icon} />} tone="move" label="Call a detachment here" detail="It moves at once and still gets its order" cost="Once a round">
              <label className="field">Detachment
                <select value={called.id} onChange={(e) => setForce(e.target.value)}>{ready.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
              </label>
              <p className="muted">If it has an order already, check it: it now starts from here.</p>
              <button className="primary" onClick={() => { deed((x, st) => callToMuster(x, st.forces.find((f) => f.id === called.id)!, uid), `${called.name} stands at ${s.name}.`); setOpen(''); }}><Icon name="l:arrow-right" /> Call it here</button>
            </Act>
          )}
          {ship && (
            <Act id="ship" open={open} onOpen={setOpen} icon={<Glyph g="⚒" />} label="Ship a building here" detail="With your Crane Fleet" cost="Once a round">
              <label className="field">Building
                <select value={`${ship.from.id}/${ship.building.id}`} onChange={(e) => setLoad(e.target.value)}>
                  {ships.map((x) => <option key={`${x.from.id}/${x.building.id}`} value={`${x.from.id}/${x.building.id}`}>{x.building.name}, from {x.from.name}</option>)}
                </select>
              </label>
              <p>{ship.building.desc}</p>
              <button className="primary" onClick={() => { deed((x) => shipBuilding(x, me, ship.from.id, s.id, ship.building.id, uid), `The ${ship.building.name} now stands at ${s.name}.`); setOpen(''); }}><Icon name="g:truck" /> Ship it here</button>
            </Act>
          )}
        </ul>
      )}
      {!called && calls.length > 0 && !usedHere.length && <NotNow label="Nobody can be called here now" items={calls.map((x) => ({ label: x.f.name, why: x.why! }))} />}
      {usedHere.length > 0 && <UsesNow c={c} me={me} forces={forces} only={usedHere[0].work} />}
      {mayBegin && (
        <details className="hex-not small">
          <summary>Raise a Great Work here</summary>
          <BeginList c={c} me={me} forces={forces} site={s} />
        </details>
      )}
    </div>
  );
}

/** Everyone's Great Works on the map, fog or not, with your own Star Road drawn between its two ends. */
export function WorkMarks({ c, viewAs, size }: { c: Campaign; viewAs: string; size: number }) {
  const road = viewAs ? starRoad(c, viewAs) : undefined;
  const ends = road?.every(isPlaced) ? road.map((s) => toPixel(s as Hex, size)) : undefined;
  return (
    <>
      {ends && <line className="star-road" x1={ends[0].x} y1={ends[0].y} x2={ends[1].x} y2={ends[1].y} />}
      {allWorks(c).map((w) => {
        if (w.status === 'lost' || !w.site || !isPlaced(w.site)) return null;
        const p = toPixel(w.site as Hex, size);
        return (
          <g key={w.factionId + w.def.id} data-q={w.site.q} data-r={w.site.r} className={`hex-work${w.status === 'stands' ? ' stands' : ''}`} transform={`translate(${p.x}, ${p.y - 30})`}
            data-tip={`${w.def.name}, a Great Work of ${factionName(c, w.factionId)}${w.status === 'stands' ? '' : `: stage ${w.paid} of ${w.def.stages}`}`}>
            <circle r={7.5} stroke={factionColor(c, w.factionId) ?? '#888'} />
            <SvgIcon name={GLYPHS[w.def.icon]} x={0} y={0} size={9} />
          </g>
        );
      })}
    </>
  );
}
