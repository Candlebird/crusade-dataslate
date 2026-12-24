import type { CSSProperties, ReactNode } from 'react';
import { useStore } from '../model/store';
import type { Force } from '../model/types';
import { newForce } from '../model/factory';
import { forceTotals, pendingLevels } from '../rules/engine';
import { factionColor } from '../rules/nexus';
import { go, href } from '../route';
import { Dropzone } from './ui';
import { useImporter } from './importer';
import { useCloud } from '../cloud/CloudSync';
import { EmblemBadge } from './Emblem';
import { forceEmblem } from '../model/emblem';
import { Icon } from './Icon';
import { firstSteps, type FirstSteps } from '../model/firstSteps';

/** Makes an empty force of this player's and opens it. */
export function useCreateForce() {
  const { update } = useStore();
  const { email } = useCloud();
  return () => {
    const f = newForce();
    if (email) f.owner = email;
    update((d) => void d.forces.push(f));
    go(href.force(f.id));
  };
}

export default function ForceList() {
  const { state, update } = useStore();
  const importFiles = useImporter();
  const cloud = useCloud();
  const local = cloud.email ? state.forces.filter((f) => !f.owner) : [];
  const claim = (ids: string[]) =>
    update((d) => d.forces.forEach((f) => ids.includes(f.id) && (f.owner = cloud.email ?? undefined)));

  // Signed in, the player's own forces (and ones only on this device) come first; other players' follow, view only.
  const isTheirs = (f: Force) => !!cloud.email && !!f.owner && f.owner !== cloud.email;
  const mine = state.forces.filter((f) => !isTheirs(f));
  const theirs = state.forces.filter(isTheirs);
  const steps = firstSteps(state.books.length, mine);
  const create = useCreateForce();
  // The first steps offer a new force themselves: one button for it is enough.
  const offered = steps.next === 'force';

  return (
    <>
      <div className="page-head">
        <h1>Forces</h1>
        {!offered && (
          <div className="row">
            <button className={!steps.next && local.length < 2 ? 'primary' : ''} onClick={create}>+ New force</button>
            {/* The import box is at the foot of a long page: bring it up and open its file picker. */}
            <button onClick={() => {
              const box = document.getElementById('force-import');
              box?.scrollIntoView({ block: 'center' });
              box?.querySelector<HTMLInputElement>('input[type="file"]')?.click();
            }}>Import…</button>
          </div>
        )}
      </div>

      {steps.next && <FirstStepsPanel steps={steps} create={create} />}

      {theirs.length > 0 && mine.length > 0 && <h2 className="force-group">Your forces</h2>}
      {mine.length > 0 && <div className="grid grid-cards">{mine.map((f) => <ForceCard key={f.id} f={f} />)}</div>}

      {local.length > 0 && (
        <div className="panel notice">
          <div className="panel-title">
            <h3>{local.length === 1 ? '1 force is' : `${local.length} forces are`} only on this device</h3>
            {local.length > 1 && <button className="primary" onClick={() => claim(local.map((f) => f.id))}>Upload all as mine</button>}
          </div>
          <p className="muted small">Upload your own forces so other players can see them. Don't upload copies of other players' forces.</p>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {local.map((f) => (
              <button key={f.id} onClick={() => claim([f.id])}>Upload “{f.name}” as mine</button>
            ))}
          </div>
        </div>
      )}

      {theirs.length > 0 && (
        <>
          <h2 className="force-group">Other players' forces <span className="muted small">view only</span></h2>
          <div className="grid grid-cards">{theirs.map((f) => <ForceCard key={f.id} f={f} owner={cloud.nameOf(f.owner)} />)}</div>
        </>
      )}

      <div className="panel" id="force-import" style={{ marginTop: '1.5rem' }}>
        <div className="panel-title"><h3>Import</h3></div>
        <Dropzone accept=".json,application/json" onFiles={importFiles}>
          Drop a <b>.force.json</b>, a <b>backup</b>, an <b>Army Forge list</b> (builds a full force) or an <b>Army Forge book</b> JSON here, or click to choose.
        </Dropzone>
      </div>
    </>
  );
}

/** The first-run checklist: import a book, make a force, add units. It goes away once a force of yours has units. */
export function FirstStepsPanel({ steps, create }: { steps: FirstSteps; create: () => void }) {
  // The import box is on the Forces page; from Home, go there first.
  const toImport = () => {
    const show = () => document.getElementById('force-import')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (document.getElementById('force-import')) return show();
    go(href.forces());
    setTimeout(show, 100);
  };
  const row = (key: 'book' | 'force' | 'units', n: number, title: string, body: ReactNode, action: ReactNode) => {
    const done = steps[key];
    const now = steps.next === key;
    return (
      <div className={`first-step${done ? ' done' : ''}${now ? ' now' : ''}`}>
        <div className="guide-num">{done ? <Icon name="l:check" /> : n}</div>
        <div className="grow">
          <h3>{title}</h3>
          {!done && <p className="muted small">{body}</p>}
        </div>
        {!done && <div className="first-step-act">{action}</div>}
      </div>
    );
  };
  return (
    <div className="panel first-steps">
      <div className="panel-title"><h3>Your first force in three steps</h3></div>
      {row('book', 1, 'Import your army book',
        <>Copy your army's link from Army Forge and paste it on Army Books. One import covers the whole group, so it may already be there.</>,
        <a className={`btn${steps.next === 'book' ? ' primary' : ''}`} href={href.books()}>Army Books</a>)}
      {row('force', 2, 'Create your force',
        <>Start an empty force, or drop a list exported from Army Forge in <b>Import</b> on the Forces page to build the force with all its units in one go.</>,
        <span className="row">
          <button className={steps.next === 'force' ? 'primary' : ''} onClick={create}>+ New force</button>
          <button onClick={toImport}>Import a list</button>
        </span>)}
      {row('units', 3, 'Add units',
        <>On the force page press <b>+ Add unit</b> and pick datasheets from your army book.</>,
        steps.empty ? <a className={`btn${steps.next === 'units' ? ' primary' : ''}`} href={href.force(steps.empty.id)}>Open {steps.empty.name}</a> : null)}
      <p className="muted small" style={{ marginBottom: 0 }}>
        More help in the <a href={href.guide()}>getting started guide</a>.
      </p>
    </div>
  );
}

export function ForceCard({ f, owner }: { f: Force; owner?: string }) {
  const { state } = useStore();
  const t = forceTotals(f, state.settings);
  const levelling = f.units.filter((u) => pendingLevels(u) > 0).length;
  const color = state.campaign && factionColor(state.campaign, f.nexus?.factionId);
  const over = t.pointsUsed - t.supplyLimit;
  return (
    <a className="card force-card" href={href.force(f.id)} style={{ '--fc': color } as CSSProperties}>
      {f.image && <img src={f.image} alt="" style={{ width: '100%', height: 110, objectFit: 'cover', marginBottom: 8 }} />}
      <h3 className="with-emblem"><EmblemBadge emblem={forceEmblem(f)} size={28} />{f.name}</h3>
      {owner && <div className="tag">{owner}'s force</div>}
      {levelling > 0 && !owner && (
        <div className="tag next"><Icon name="g:upgrade" /> {levelling} unit{levelling > 1 ? 's' : ''} to level up</div>
      )}
      <div className="sub">
        {f.faction || 'Unknown faction'}
        {f.player && <> · {f.player}</>}
      </div>
      <div className="stats">
        <div className={`stat${over > 0 ? ' over' : ''}`} data-tip={over > 0 ? `${over} pts over the Supply limit` : undefined}>
          <b>{t.pointsUsed}</b>
          <span>/ {t.supplyLimit} pts{over > 0 && ', over'}</span>
        </div>
        <div className="stat"><b>{t.activeUnits}</b><span>Units</span></div>
        <div className="stat"><b>{t.rp}</b><span>RP</span></div>
        <div className="stat"><b>{t.bp}</b><span>BP</span></div>
        <div className="stat"><b>{f.wins}/{f.battles}</b><span>W / Battles</span></div>
      </div>
    </a>
  );
}
