import { SORTIE, SORTIE_SPECS } from '../../rules/downtimeData';
import { SLOTS, lastStanding, nextSlots, type SortieRun, type SortieSquad } from '../../rules/sortie';
import { Portrait } from '../Emblem';
import { Icon } from '../Icon';
import { Stress } from './bits';
import { Marks, Troop } from './Troop';

/** The party's line, Front to Back, and the units out of the fight. */
export function PartySide({ run, me }: { run: SortieRun; me?: SortieSquad }) {
  const c = run.combat!;
  const out = c.party.filter((p) => p.slot === undefined);
  return (
    <div className="sortie-party">
      {SLOTS.map((name, i) => {
        const p = c.party.find((x) => x.slot === i);
        const next = p && nextSlots(c)[p.key];
        return (
          <div key={name} data-sq={p?.key} className={`sortie-slot${p && p === me ? ' acting' : ''}${p ? '' : ' vacant'}`}>
            <div className="sortie-slot-head">
              <b>{name}</b><span className="muted">{i ? `+${i} distance` : 'melee'}</span>
              {p && next !== undefined && next !== i && !c.over && <span className="sortie-next" data-tip="Where it stands next round">next: {SLOTS[next]}</span>}
              {p && c.orders[p.key] && <span className="sortie-ordered" data-tip="Has acted this round"><Icon name="l:check" /></span>}
            </div>
            {p ? <Slot run={run} p={p} /> : <div className="muted small sortie-band-none">Empty</div>}
          </div>
        );
      })}
      {out.map((p) => (
        <div key={p.key} data-sq={p.key} className="small muted sortie-out">
          <Portrait unit={p.unit} size={20} /> {p.name} {p.models.some((m) => m.hp > 0) ? 'fled the fight.' : p.models.length > 1 ? 'were wiped out.' : 'has fallen.'}
        </div>
      ))}
      <div className="muted small sortie-line-note">Each round: Middle to Front, Front to Back, Back to Middle.</div>
    </div>
  );
}

function Slot({ run, p }: { run: SortieRun; p: SortieSquad }) {
  const c = run.combat!;
  const mem = p.member !== undefined ? run.party[p.member] : undefined;
  return (
    <>
      <span className="sortie-piece"><Portrait unit={p.unit} size={38} /></span>
      <div className="sortie-piece-body">
        <span className="sortie-piece-name"><b>{p.name}</b> <span className="muted">Q{p.quality}+ D{p.defense}+</span></span>
        <Troop s={p} />
        <Marks s={p} round={c.round} />
        {!!mem?.stress && <span className="sortie-nerves">Stress <Stress v={mem.stress} /></span>}
        {lastStanding(c, p) && <span className="sortie-stand">last stand: +1 to hit, more attacks, no morale</span>}
        {p.crack?.round === c.round && <span className="sortie-cracked">{p.crack.kind === 'refuse' ? 'cracked: won’t take orders' : 'cracked: fights wild, -1 to hit'}</span>}
        {((p.spec && SORTIE_SPECS[p.spec]) || !!mem?.scars?.length) && (
          <span className="sortie-piece-tags">
            {p.spec && SORTIE_SPECS[p.spec] && <span className="sortie-chip spec" data-tip={SORTIE_SPECS[p.spec].text}>{SORTIE_SPECS[p.spec].name}</span>}
            {mem?.scars?.map((id) => <span key={id} className="sortie-scar" data-tip={SORTIE.scars[id].text}>{SORTIE.scars[id].name}</span>)}
          </span>
        )}
      </div>
    </>
  );
}
