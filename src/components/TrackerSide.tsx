import { useEffect, useRef, useState } from 'react';
import { useStore } from '../model/store';
import { uid } from '../model/factory';
import type { Unit, Weapon } from '../model/types';
import { href } from '../route';
import { AGENDAS, MAX_AGENDAS } from '../rules/data';
import { AI_TREES } from '../rules/aiTrees';
import { echoesBook } from '../rules/echoForce';
import { xpShown } from '../rules/engine';
import { COMBAT_MANIPULATIONS, MANIPULATION_PREFIX } from '../rules/nexus';
import { ECHOES, STRATEGIC_ASSETS } from '../rules/nexusData';
import {
  TEAMS, addExtras, assetTicked, assetUses, echoArmy, enemyPoints, jammed, loadForce, membersOf, removeSide, setTeam, sidePoints,
  type TeamKey, type TrackedBattle, type TrackerSide, type TrackerUnit,
} from '../rules/tracker';
import AiActivation from './AiActivation';
import { Icon } from './Icon';
import { WornTag } from './Tags';
import { Stepper, TextField, confirmAction, toast } from './ui';

export type SetBattle = (fn: (d: TrackedBattle) => void) => void;

const ANY = `${MANIPULATION_PREFIX}: any (`;
const signed = (n: number) => `${n > 0 ? '+' : ''}${n}`;

const weaponText = (w: Weapon) =>
  `${w.count > 1 ? `${w.count}× ` : ''}${w.name} (${[w.range ? `${w.range}"` : 'melee', `A${w.attacks}`, ...w.rules].join(', ')})`;

/** One side at the table: its units (tap one for its stats and buttons), then its agendas and Nexus effects. */
export function SidePlay({ id, b, set }: { id: string; b: TrackedBattle; set: SetBattle }) {
  const { state } = useStore();
  const side = b.sides.find((x) => x.id === id)!;
  const setSide = (fn: (s: TrackerSide) => void) => set((d) => { const s = d.sides.find((x) => x.id === id); if (s) fn(s); });
  const setUnit = (unitId: string, fn: (u: TrackerUnit) => void) => setSide((s) => { const u = s.units.find((x) => x.id === unitId); if (u) fn(u); });
  const [open, setOpen] = useState<string>();
  const [aiUnit, setAiUnit] = useState<string | null>(null);
  const [adding, setAdding] = useState('');
  const force = state.forces.find((f) => f.id === side.forceId);
  const statsOf = (u: TrackerUnit) => (force?.units ?? side.roster)?.find((x) => x.id === u.unitId);
  const alive = side.units.filter((u) => !u.destroyed).length;
  const pickAi = (unitId: string | null) => { setAiUnit(unitId); if (unitId) setOpen(unitId); };
  const addUnit = () => {
    const name = adding.trim();
    if (!name) return;
    setAdding('');
    setSide((s) => void s.units.push({ id: uid(), name, maxWounds: 1, wounds: 1, shaken: false, activated: false, destroyed: false, xp: 0 }));
  };

  return (
    <section className={`panel side-panel team-${side.team}`}>
      <div className="track-side-head">
        <h2>{side.name}</h2>
        <span className="small muted">{sidePoints(side) ? `${sidePoints(side)} pts · ` : ''}{alive} of {side.units.length} units left</span>
      </div>
      {side.ai && side.units.length > 0 && !aiUnit && <AiActivation side={side} unitId={null} onPick={pickAi} setUnit={setUnit} />}
      {side.units.length === 0 && (
        <p className="muted small">{side.ai ? `No units yet. Make its ${ECHOES.name} army` : 'No units yet. Pick a force'} under More, then Sides and setup, or add units by name here.</p>
      )}
      <div className="track-units">
        {side.units.map((u) => (
          <UnitCard key={u.id} u={u} stats={statsOf(u)} ai={side.ai} open={open === u.id} onOpen={() => setOpen(open === u.id ? undefined : u.id)}
            edit={(fn) => setUnit(u.id, fn)} onDecide={aiUnit === u.id ? undefined : () => setAiUnit(u.id)}>
            {aiUnit === u.id && <AiActivation key={u.id} side={side} unitId={u.id} onPick={pickAi} setUnit={setUnit} />}
          </UnitCard>
        ))}
      </div>
      {!!side.away?.length && <p className="muted small">Staying home, comatose: {side.away.join(', ')}.</p>}
      <div className="row track-add">
        <input className="grow" value={adding} aria-label="Add a unit by name" placeholder="+ Add a unit by name" onChange={(e) => setAdding(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addUnit()} onBlur={addUnit} />
        {side.units.some((u) => u.activated) && <button className="ghost small" onClick={() => setSide((s) => s.units.forEach((u) => (u.activated = false)))}>Clear activations</button>}
      </div>
      <Agendas side={side} setSide={setSide} />
      <NexusEffects b={b} side={side} setSide={setSide} />
    </section>
  );
}

function UnitCard({ u, stats, ai, open, onOpen, edit, onDecide, children }: {
  u: TrackerUnit; stats?: Unit; ai?: boolean; open: boolean; onOpen: () => void; edit: (fn: (u: TrackerUnit) => void) => void; onDecide?: () => void; children?: React.ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  // A unit the AI picked at random may be far down the list.
  const deciding = !!children;
  useEffect(() => { if (deciding) box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [deciding]);
  const wound = (n: number) => edit((x) => {
    // A unit added by name has no known toughness, so counting up raises its maximum.
    if (!x.unitId) x.maxWounds = Math.max(x.maxWounds, n);
    x.wounds = Math.max(0, Math.min(x.maxWounds, n));
    x.destroyed = x.wounds === 0;
  });
  const toggle = (key: 'activated' | 'shaken', label: string) => <button aria-pressed={u[key]} className={u[key] ? 'on' : ''} onClick={() => edit((x) => void (x[key] = !x[key]))}>{label}</button>;
  const xp = xpShown(u.xp ?? 0);
  const setXp = (n: number) => edit((x) => void (x.xp = n + (x.xp ?? 0) - xpShown(x.xp ?? 0)));
  const state = u.destroyed ? 'destroyed' : [u.shaken && 'shaken', u.activated ? 'activated' : 'not activated'].filter(Boolean).join(', ');
  return (
    <div ref={box} className={`track-unit${open ? ' open' : ''}${u.destroyed ? ' dead' : u.activated ? ' done' : ''}`}>
      <button className="track-unit-row" aria-expanded={open} onClick={onOpen}>
        <span className="grow">
          <b>{u.name}</b>{u.worn && <> <WornTag /></>}{u.ambush && <> <span className="tag">Ambush</span></>}
          <span className="small muted">{stats ? `Q${stats.quality}+ · D${stats.defense}+ · ` : ''}{state}</span>
        </span>
        <span className="track-wounds">{u.wounds} / {u.maxWounds}</span>
        <Icon name={open ? 'l:chevron-down' : 'l:chevron-right'} />
      </button>
      {open && (
        <div className="track-unit-body">
          {stats && (
            <>
              <dl className="track-stats">
                <div><dt>Quality</dt><dd>{stats.quality}+</dd></div>
                <div><dt>Defense</dt><dd>{stats.defense}+</dd></div>
                <div><dt>Tough</dt><dd>{stats.tough || 1}</dd></div>
                <div><dt>Models</dt><dd>{stats.size}</dd></div>
              </dl>
              {stats.weapons.length > 0 && <p className="small">{stats.weapons.map(weaponText).join('; ')}</p>}
              {stats.rules.length > 0 && <p className="small muted">{stats.rules.join(', ')}</p>}
            </>
          )}
          {children}
          {ai && !u.destroyed && onDecide && <button onClick={onDecide}>Decide its move <span className="muted small">({AI_TREES[u.aiStyle ?? 'hybrid'].label})</span></button>}
          <div className="track-line">
            <span className="grow">Wounds left <b>{u.wounds}</b></span>
            {u.maxWounds > 3 && <button disabled={!u.wounds} aria-label="Take 3 wounds" onClick={() => wound(u.wounds - 3)}>−3</button>}
            <button disabled={!u.wounds} aria-label="Take 1 wound" onClick={() => wound(u.wounds - 1)}>−1</button>
            <button disabled={!!u.unitId && u.wounds >= u.maxWounds} aria-label="Give 1 wound back" onClick={() => wound(u.wounds + 1)}>+1</button>
          </div>
          <div className="track-toggles">
            {toggle('activated', 'Activated')}
            {toggle('shaken', 'Shaken')}
            <button aria-pressed={u.destroyed} className={u.destroyed ? 'on' : ''} onClick={() => edit((x) => { x.destroyed = !x.destroyed; if (!x.destroyed && x.wounds === 0) x.wounds = x.maxWounds; })}>Destroyed</button>
          </div>
          <div className="track-line">
            <span className="grow">Battle XP <b>{xp}</b><span className="small muted">1 per wound of each model it destroys (½ in units of 10+ models with 1 wound each)</span></span>
            <button disabled={xp <= 0} aria-label="One XP less" onClick={() => setXp(xp - 1)}>−1</button>
            <button aria-label="One XP more" onClick={() => setXp(xp + 1)}>+1</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Agendas({ side, setSide }: { side: TrackerSide; setSide: (fn: (s: TrackerSide) => void) => void }) {
  const taken = new Set(side.agendas.map((a) => a.name));
  return (
    <details className="track-more" open={!side.ai && side.agendas.length > 0}>
      <summary>Agendas <span className="muted small">{side.agendas.length} of {MAX_AGENDAS}</span></summary>
      {side.agendas.map((a, i) => (
        <div key={a.name} className="tally">
          <label className="row grow">
            <input type="checkbox" checked={a.done} onChange={(e) => setSide((s) => void (s.agendas[i].done = e.target.checked))} />
            <span className="grow">
              <b>{a.name}</b>
              <span className="muted small track-desc">{AGENDAS.find((x) => x.name === a.name)?.desc}</span>
            </span>
          </label>
          <Stepper value={a.count} min={0} onChange={(n) => setSide((s) => void (s.agendas[i].count = n))} />
          <button className="ghost icon" aria-label={`Remove ${a.name}`} onClick={() => setSide((s) => void s.agendas.splice(i, 1))}><Icon name="l:x" /></button>
        </div>
      ))}
      {side.agendas.length < MAX_AGENDAS && (
        <select value="" aria-label="Add an agenda" onChange={(e) => e.target.value && setSide((s) => void s.agendas.push({ name: e.target.value, count: 0, done: false }))}>
          <option value="">+ Add an agenda…</option>
          {AGENDAS.filter((a) => !taken.has(a.name)).map((a) => <option key={a.name} value={a.name}>{a.name}</option>)}
        </select>
      )}
    </details>
  );
}

/** Combat Manipulations and Strategic Assets, each with a tick box for when it is used at the table. */
function NexusEffects({ b, side, setSide }: { b: TrackedBattle; side: TrackerSide; setSide: (fn: (s: TrackerSide) => void) => void }) {
  const { state } = useStore();
  // Covert support is already in the list as a manipulation to pick.
  const assets = (side.assets ?? []).filter((a) => a.key !== 'manipulation');
  if (!state.campaign && !side.manipulations.length) return null;
  const blocked = jammed(b, side, state.campaign);
  const left = side.manipulations.filter((m) => !m.used).length + assets.reduce((n, a) => n + assetUses(a.key) - assetTicked(a), 0);
  const all = side.manipulations.length + assets.length;
  return (
    <details className="track-more" open={all > 0}>
      <summary>Nexus effects <span className="muted small">{all ? `${left} left to use` : 'none'}</span></summary>
      {blocked && <p className="small warn-text">A Signal Jammer covers this sector, so the attacker can't use Combat Manipulations here.</p>}
      {side.manipulations.map((m, i) => m.text.startsWith(ANY) ? (
        <div key={i} className="tally">
          <select className="grow" value="" disabled={blocked} aria-label="Pick your free Combat Manipulation"
            onChange={(e) => e.target.value && setSide((s) => void Object.assign(s.manipulations[i], { text: `${MANIPULATION_PREFIX}: ${e.target.value} (${m.text.slice(ANY.length)}`, was: m.text }))}>
            <option value="">Pick a free Combat Manipulation ({m.text.slice(ANY.length)}…</option>
            {COMBAT_MANIPULATIONS.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
          </select>
        </div>
      ) : (
        <div key={i} className="tally">
          <label className={`row grow${m.used ? ' muted' : ''}`}>
            <input type="checkbox" checked={m.used} disabled={blocked && !m.used} onChange={(e) => setSide((s) => void (s.manipulations[i].used = e.target.checked))} />
            <span className="grow">
              {m.text}{m.used && ' · used'}
              <span className="muted small track-desc">{COMBAT_MANIPULATIONS.find((c) => m.text.includes(c.name))?.desc}</span>
            </span>
          </label>
          <button className="ghost icon" aria-label={`Remove ${m.text}`} onClick={() => setSide((s) => void s.manipulations.splice(i, 1))}><Icon name="l:x" /></button>
        </div>
      ))}
      {assets.map((a) => {
        const def = STRATEGIC_ASSETS.find((x) => x.key === a.key);
        const uses = assetUses(a.key);
        if (uses > 1) {
          const done = assetTicked(a);
          const roll = (n: number) => setSide((s) => { const x = s.assets?.find((y) => y.id === a.id); if (x) Object.assign(x, { rolled: n, used: n >= uses }); });
          return (
            <div key={a.id} className="tally" style={{ flexWrap: 'wrap' }}>
              <span className={`grow${a.used ? ' muted' : ''}`}><b>{def?.name}</b>{a.used && ' · used'}<span className="muted small track-desc">{def?.desc}</span></span>
              {Array.from({ length: uses }, (_, i) => (
                <label key={i} className="row"><input type="checkbox" checked={i < done} onChange={(e) => roll(done + (e.target.checked ? 1 : -1))} /> Re-roll {i + 1}</label>
              ))}
            </div>
          );
        }
        const tick = (used: boolean) => setSide((s) => { const x = s.assets?.find((y) => y.id === a.id); if (x) x.used = used; });
        return a.key === 'reserve' && !a.used ? (
          <div key={a.id} className="tally">
            <span className="grow"><b>{def?.name}</b><span className="muted small track-desc">{def?.desc}</span></span>
            <select value="" aria-label="Unit that gains Ambush" onChange={(e) => e.target.value && setSide((s) => {
              const u = s.units.find((x) => x.id === e.target.value);
              const x = s.assets?.find((y) => y.id === a.id);
              if (u && x) { u.ambush = true; x.used = true; }
            })}>
              <option value="">Pick a unit…</option>
              {side.units.filter((u) => !u.ambush).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </div>
        ) : (
          <div key={a.id} className="tally">
            <label className={`row grow${a.used ? ' muted' : ''}`}>
              <input type="checkbox" checked={a.used} onChange={(e) => {
                if (a.key === 'reserve') setSide((s) => s.units.forEach((u) => delete u.ambush));
                tick(e.target.checked);
              }} />
              <span className="grow"><b>{def?.name ?? a.key}</b>{a.used && ' · used'}<span className="muted small track-desc">{def?.desc}</span></span>
            </label>
          </div>
        );
      })}
      {side.manipulations.length > 0 && <p className="muted small">At the table, tick each one when you use it: used or not, they last for this battle only. A zone battle plays the ones it can and keeps the rest for a later battle. It leaves out any you have ticked.</p>}
      <select value="" aria-label="Add a Combat Manipulation" onChange={(e) => e.target.value && setSide((s) => void s.manipulations.push({ text: `${MANIPULATION_PREFIX}: ${e.target.value}`, used: false, extra: true }))}>
        <option value="">+ Add a Combat Manipulation…</option>
        {COMBAT_MANIPULATIONS.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
      </select>
    </details>
  );
}

/** Who plays a side and with what: under More, since it is set before the battle and rarely changes. */
export function SideSettings({ id, b, set }: { id: string; b: TrackedBattle; set: SetBattle }) {
  const { state } = useStore();
  const side = b.sides.find((x) => x.id === id)!;
  const forces = state.forces;
  const setSide = (fn: (s: TrackerSide) => void) => set((d) => { const s = d.sides.find((x) => x.id === id); if (s) fn(s); });
  const force = forces.find((f) => f.id === side.forceId);
  const takenForces = new Set(b.sides.filter((x) => x.id !== id).map((x) => x.forceId));
  const book = echoesBook(state.books);
  // Follows the armies loaded until someone sets their own size.
  const suggested = enemyPoints(b, side, state.campaign, forces);
  const [own, setOwn] = useState<number>();
  const target = own ?? suggested;
  const generate = () => {
    if (!book) return;
    if (side.units.length && !confirmAction(`Replace ${side.name}'s ${side.units.length} units with a new ${ECHOES.name} army?`)) return;
    const next = structuredClone(b);
    const mine = next.sides.find((x) => x.id === id)!;
    echoArmy(next, mine, state.campaign, book, target);
    setSide((s) => void Object.assign(s, mine));
    toast(`${mine.name}: ${mine.units.length} units, ${sidePoints(mine)} pts.`);
  };
  const pickForce = (forceId: string, listId: string) => {
    const f = forces.find((x) => x.id === forceId);
    set((d) => {
      const s = d.sides.find((x) => x.id === id);
      if (!s) return;
      if (f) loadForce(s, f, f.lists?.find((l) => l.id === listId), state.settings, state.campaign);
      else Object.assign(s, { forceId: undefined, listId: undefined, units: [], roster: undefined, bp: 0, manipulations: [], away: undefined, assets: undefined });
      addExtras(d, state.campaign, forces);
    });
  };
  const mates = (t: TeamKey) => membersOf(b, t).filter((x) => x.id !== id).map((x) => x.name).join(' & ');

  return (
    <section className={`side-panel team-${side.team} track-settings`}>
      <div className="row">
        <h3 className="grow"><TextField value={side.name} onCommit={(v) => setSide((s) => void (s.name = v || (s.ai ? 'AI' : 'Player')))} /></h3>
        {side.units.length > 0 && <span className="small muted">{side.units.length} units{side.vpAdjust ? ` · ${signed(side.vpAdjust)} VP` : ''}</span>}
        {b.sides.length > 2 && (
          <button className="ghost icon" aria-label={`Remove ${side.name}`} onClick={() => confirmAction(`Remove ${side.name} from this battle?`) && set((d) => removeSide(d, id))}><Icon name="l:x" /></button>
        )}
      </div>
      <div className="fields">
        <label className="field">
          <span>Force</span>
          <select value={side.forceId ?? ''} onChange={(e) => {
            if (side.units.length && !confirmAction(`Change ${side.name}'s force? Its wounds and XP in this battle start again.`)) return;
            pickForce(e.target.value, '');
          }}>
            <option value="">None</option>
            {forces.map((f) => <option key={f.id} value={f.id} disabled={takenForces.has(f.id)}>{f.name}</option>)}
          </select>
        </label>
        {force && (force.lists ?? []).length > 0 && (
          <label className="field">
            <span>Army list</span>
            <select value={side.listId ?? ''} onChange={(e) => confirmAction(`Load another list? ${side.name}'s wounds and XP in this battle start again.`) && pickForce(force.id, e.target.value)}>
              <option value="">Every active unit</option>
              {force.lists!.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
        )}
        <label className="field">
          <span>Team</span>
          <select value={side.team} onChange={(e) => set((d) => setTeam(d, id, e.target.value as TeamKey))}>
            {TEAMS.map((t) => <option key={t} value={t}>Team {t}{mates(t) && ` (with ${mates(t)})`}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Played by</span>
          <span className="row"><input type="checkbox" checked={!!side.ai} onChange={(e) => setSide((s) => void (s.ai = e.target.checked || undefined))} /> The AI</span>
        </label>
      </div>
      {side.ai && (book ? (
        <div className="row">
          <Stepper value={target} step={50} min={50} onChange={setOwn} />
          <span className="small muted">pts</span>
          <button onClick={generate}><Icon name="g:perspective-dice-six-faces-six" /> Make an {ECHOES.name} army</button>
          {own !== undefined && own !== suggested && <button className="ghost small" onClick={() => setOwn(undefined)}>Match {suggested} pts</button>}
          {!!side.roster?.length && <a className="btn" href={href.sideSheet(side.id)}><Icon name="l:file-text" /> Army sheet</a>}
        </div>
      ) : <p className="muted small">Import the {ECHOES.name} army book on the <a href={href.books()}>Army Books page</a> to make an army for it.</p>)}
    </section>
  );
}
