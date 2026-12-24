// What you can do on the picked hex: orders, buildings and jobs for a unit, each with its cost, confirmed where it stands.
import { useMemo, useState, type ReactNode } from 'react';
import { useCloud } from '../cloud/CloudSync';
import { localDate } from '../model/date';
import { nowIso, uid } from '../model/factory';
import { canWriteForce } from '../model/owner';
import { useStore } from '../model/store';
import type { Campaign, Force, Sector } from '../model/types';
import { unitName } from '../rules/battle';
import { aiDefended, ratingFor } from '../rules/difficulty';
import { GARRISON, RECON } from '../rules/downtimeData';
import { TASK_LABEL, buildingFunds, buildsHere, guarded, ordersHere, tasksHere, type Blocked, type HexTaskOption } from '../rules/hexActions';
import { factionName } from '../rules/nexus';
import { PRODUCTION, type Building } from '../rules/nexusData';
import { build, buildCost, freeSlots, isStation, produces } from '../rules/production';
import { activeProject, freeUnits, garrison, projectById, projectRewardText, scout, workProject } from '../rules/tasks';
import { Glyph, Icon, type IconName } from './Icon';
import { OrderMarks, OrderMeans, type MyOrders } from './sealedOrders';
import { toast, umbraShards } from './ui';
import { useSetTask } from './unitTask';

/** One thing to do: its name and cost, and, once tapped, what it means and the button that does it. */
function Act({ id, open, onOpen, icon, tone, label, detail, cost, children }: {
  id: string; open: string; onOpen: (id: string) => void; icon: ReactNode; tone?: 'move' | 'attack' | 'on'; label: ReactNode; detail?: ReactNode; cost?: ReactNode; children: ReactNode;
}) {
  const on = open === id;
  return (
    <li className={`hex-act${tone ? ` is-${tone}` : ''}${on ? ' open' : ''}`}>
      <button className="hex-act-head" aria-expanded={on} onClick={() => onOpen(on ? '' : id)}>
        <span className="hex-act-icon">{icon}</span>
        <span className="grow"><b>{label}</b>{detail && <span className="muted small">{detail}</span>}</span>
        {cost && <span className="hex-act-cost">{cost}</span>}
        <Icon name={on ? 'l:chevron-down' : 'l:chevron-right'} />
      </button>
      {on && <div className="hex-act-body small">{children}</div>}
    </li>
  );
}

/** What can't be done now, folded away with the reasons. */
function NotNow({ items, label }: { items: Blocked[]; label: string }) {
  if (!items.length) return null;
  return (
    <details className="hex-not small">
      <summary>{label}</summary>
      <ul>{items.map((x) => <li key={x.label}><b>{x.label}</b> <span className="muted">{x.why}</span></li>)}</ul>
    </details>
  );
}

const priceOf = (b: Building, s: Sector, c: Campaign) => (
  <>{buildCost(b, s, c)} Materials{b.shards > 0 && <><br />{umbraShards(b.shards)}</>}</>
);

/** The buildings this sector can start. `forces`: whose Umbra Shards may pay (your own; the GM's map: the holder's). */
export function BuildList({ c, s, forces }: { c: Campaign; s: Sector; forces: Force[] }) {
  const { update } = useStore();
  const [open, setOpen] = useState('');
  const [payerId, setPayer] = useState('');
  const payer = forces.find((f) => f.id === payerId) ?? [...forces].sort((x, y) => y.umbraShards - x.umbraShards)[0];
  const { can, cannot, toResearch } = buildsHere(c, s, payer);
  if (!can.length && !cannot.length && !toResearch) return null;
  const start = (b: Building) => {
    let done = false;
    update((d) => {
      const x = d.campaign?.sectors.find((y) => y.id === s.id);
      if (!x || !d.campaign) return;
      const from = d.forces.find((f) => f.id === payer?.id);
      done = build(d.campaign, x, b.id, from, localDate(), uid);
      if (!done) return;
      if (b.shards && from) from.updatedAt = nowIso();
      d.campaign.updatedAt = nowIso();
    });
    setOpen('');
    toast(done ? `${b.name} started at ${s.name}. Done when the round ends.` : `The ${b.name} can't be started any more.`, done ? undefined : 'error');
  };
  const free = freeSlots(s, c);
  return (
    <div className="hex-group">
      <h4>Build <span className="muted">{buildingFunds(c, s)} Materials {isStation(s) ? 'across your sectors' : 'here'} · {free} free slot{free === 1 ? '' : 's'}</span></h4>
      <ul className="hex-acts">
        {can.map((b) => (
          <Act key={b.id} id={b.id} open={open} onOpen={setOpen} icon={<Glyph g={b.icon} />} label={b.name} cost={priceOf(b, s, c)}>
            <p>{b.desc}{b.rule === 'table' && ' The app doesn\'t apply this one: remember it at the table.'}</p>
            <p className="muted">Done when the round ends.{isStation(s) && ` ${PRODUCTION.station.extra} Materials of the price are for building out here.`}</p>
            {b.shards > 0 && forces.length > 1 && (
              <label className="field">Umbra Shards from
                <select value={payer?.id ?? ''} onChange={(e) => setPayer(e.target.value)}>
                  {forces.map((f) => <option key={f.id} value={f.id}>{f.name} ({umbraShards(f.umbraShards)})</option>)}
                </select>
              </label>
            )}
            <button className="primary" onClick={() => start(b)}><Icon name="g:crane" /> Build the {b.name}</button>
          </Act>
        ))}
      </ul>
      {!can.length && cannot.length > 0 && <p className="small muted">Nothing you can afford here yet.</p>}
      <NotNow label={`${cannot.length} more you know but can't start`} items={cannot} />
      {toResearch > 0 && <p className="small muted">{toResearch} more to research in the tech tree.</p>}
    </div>
  );
}

const TASK_ICON: Record<HexTaskOption['kind'], IconName> = { recon: 'l:eye', garrison: 'g:shield', project: 'g:trench-spade' };

/** Sending one unit to do a job here. */
function TaskBody({ c, s, t, forces, onDone }: { c: Campaign; s: Sector; t: HexTaskOption; forces: Force[]; onDone: () => void }) {
  const setTask = useSetTask();
  const free = forces.flatMap((f) => freeUnits(f, c).map((u) => ({ f, u })));
  const [picked, setPicked] = useState(free[0]?.u.id ?? '');
  const unit = free.find((x) => x.u.id === picked) ?? free[0];
  const on = activeProject(s);
  const [projectId, setProject] = useState(t.projects?.[0]?.id ?? '');
  const def = projectById(on?.id ?? projectId);
  if (!unit) return null;
  const go = () => {
    const done = setTask(unit.f.id, (f, cc, date) => (t.kind === 'recon' ? scout(cc, f, unit.u.id, s.id, date, uid)
      : t.kind === 'garrison' ? garrison(cc, f, unit.u.id, s.id, date, uid)
      : workProject(cc, f, unit.u.id, s.id, def!.id, date, uid)));
    if (done === undefined) return;
    toast(done);
    onDone();
  };
  const points = guarded(c, s) + unit.u.points;
  return (
    <>
      {t.kind === 'recon' && <p>Shows this sector and those round it until round {(c.round ?? 1) + RECON.rounds - 1} ends.</p>}
      {t.kind === 'garrison' && <p>Up to {Math.floor(points / GARRISON.holdShare)} Supply of Marauders would be thrown back this round, with {points} pts on guard.</p>}
      {t.kind === 'project' && def && (
        <>
          {on ? <p><b>{def.name}</b> is under way: {on.progress} of {def.goal}.</p> : (
            <label className="field">Project
              <select value={def.id} onChange={(e) => setProject(e.target.value)}>
                {t.projects!.map((p) => <option key={p.id} value={p.id}>{p.name}: {projectRewardText(p)}</option>)}
              </select>
            </label>
          )}
          <p className="muted">{def.desc} The unit adds a D3 toward its goal of {def.goal}.</p>
        </>
      )}
      <label className="field">Unit
        <select value={unit.u.id} onChange={(e) => setPicked(e.target.value)}>
          {forces.map((f) => {
            const units = free.filter((x) => x.f.id === f.id);
            return units.length > 0 && (
              <optgroup key={f.id} label={f.name}>
                {units.map(({ u }) => <option key={u.id} value={u.id}>{unitName(u)} ({u.points} pts)</option>)}
              </optgroup>
            );
          })}
        </select>
      </label>
      <p className="warn-text">Busy all round, and Battle-Worn (-1 Quality and -1 Defense) in a table or quick battle.</p>
      <button className="primary" onClick={go}><Icon name={TASK_ICON[t.kind]} /> {t.kind === 'recon' ? 'Send it to scout' : t.kind === 'garrison' ? 'Post it on guard' : 'Send it to work'}</button>
    </>
  );
}

/** Everything your side can do on this hex now. Nothing here shows the others' orders, or what the fog hides. */
export default function HexActions({ c, s, sight, viewer, orders, onOrder }: {
  c: Campaign; s: Sector; sight: 'visible' | 'remembered' | 'hidden'; viewer: string; orders?: MyOrders; onOrder: (f: Force, pick: string) => void;
}) {
  const { state } = useStore();
  const { email } = useCloud();
  const [open, setOpen] = useState('');
  // An order being looked at, with the marks picked for it (raid, fight apart, ally).
  const [draft, setDraft] = useState('');
  const own = useMemo(() => state.forces.filter((f) => f.nexus?.factionId === viewer && canWriteForce(f, email)), [state.forces, viewer, email]);
  const giving = !!orders?.open;
  const { can, cannot } = giving ? ordersHere(c, orders!.mine.filter((f) => f.nexus?.factionId === viewer), s, orders!.pickFor, orders!.label) : { can: [], cannot: [] };
  const tasks = tasksHere(c, s, viewer, own);
  const mayBuild = sight === 'visible' && s.owner === viewer && (produces(s) || isStation(s)) && own.length > 0;
  const rating = sight === 'visible' && aiDefended(s) ? ratingFor(s, viewer, c) : undefined;
  const toggle = (id: string, pick = '') => {
    setOpen(id);
    setDraft(pick);
  };
  if (!own.length) return null;
  const nothing = !can.length && !tasks.can.length && !mayBuild;
  return (
    <section className="hex-actions" aria-label="What you can do here">
      {(can.length > 0 || cannot.length > 0) && (
        <div className="hex-group">
          <h4>Orders <span className="muted">secret until you lock in</span></h4>
          <ul className="hex-acts">
            {can.map((o) => {
              const id = `${o.kind}:${o.force.id}`;
              const name = orders!.label(o.force);
              return (
                <Act key={id} id={id} open={open} onOpen={(x) => toggle(x, o.pick)} tone={o.ordered ? 'on' : o.kind === 'hold' ? undefined : o.kind}
                  icon={<Icon name={o.kind === 'hold' ? 'g:shield' : o.kind === 'move' ? 'l:arrow-right' : 'g:crossed-swords'} />}
                  label={o.kind === 'hold' ? `${name} holds here` : o.kind === 'move' ? `Move ${name} here` : `Attack with ${name}`}
                  detail={o.kind === 'attack' ? rating !== undefined ? `Garrison: ${rating} Supply` : sight === 'visible' && s.owner ? `Held by ${factionName(c, s.owner)}` : undefined : undefined}
                  cost={o.ordered ? <><Icon name="l:check" /> Ordered</> : '1 order'}>
                  <p><OrderMeans c={c} f={o.force} pick={draft || o.pick} /></p>
                  {o.kind === 'attack' && <OrderMarks c={c} f={o.force} pick={draft || o.pick} onPick={setDraft} />}
                  <div className="row">
                    {(!o.ordered || (draft && draft !== o.pick)) && <button className="primary" onClick={() => { onOrder(o.force, draft || o.pick); setOpen(''); }}><Icon name="l:check" /> Give this order</button>}
                    {o.ordered && <button onClick={() => { onOrder(o.force, ''); setOpen(''); }}><Icon name="l:x" /> Clear it</button>}
                  </div>
                </Act>
              );
            })}
          </ul>
          <NotNow label={`${cannot.length} detachment${cannot.length === 1 ? '' : 's'} can't come here`} items={cannot} />
        </div>
      )}
      {mayBuild && <BuildList c={c} s={s} forces={own} />}
      {(tasks.can.length > 0 || tasks.cannot.length > 0) && (
        <div className="hex-group">
          <h4>Send a unit</h4>
          <ul className="hex-acts">
            {tasks.can.map((t) => (
              <Act key={t.kind} id={t.kind} open={open} onOpen={toggle} icon={<Icon name={TASK_ICON[t.kind]} />} label={TASK_LABEL[t.kind]}
                detail={t.kind === 'recon' ? `${t.sees} sector${t.sees === 1 ? '' : 's'} come into sight` : t.kind === 'garrison' ? guarded(c, s) ? `${guarded(c, s)} pts on guard now` : 'Against Marauders' : activeProject(s) ? `${projectById(activeProject(s)!.id)?.name}: ${activeProject(s)!.progress} of ${projectById(activeProject(s)!.id)?.goal}` : 'Works that pay off over a few rounds'}
                cost="1 unit, all round">
                <TaskBody c={c} s={s} t={t} forces={own} onDone={() => setOpen('')} />
              </Act>
            ))}
          </ul>
          <NotNow label="Not now" items={tasks.cannot} />
        </div>
      )}
      {orders?.locked && orders.mine.length > 0 && <p className="small muted"><Icon name="l:lock" /> Your orders are locked in.</p>}
      {nothing && <p className="small muted">Nothing for you to do here right now.</p>}
    </section>
  );
}
