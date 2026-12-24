import { SORTIE, SORTIE_SPECS } from '../../rules/downtimeData';
import { SLOTS, lastStanding, nextSlots, type SortieRun, type SortieSquad } from '../../rules/sortie';
import { Portrait } from '../Emblem';
import { Icon } from '../Icon';
import { Stress, Token, statusesOf } from './bits';

/** The party's line, Front to Back, and the units out of the fight. */
export function PartySide({ run, me }: { run: SortieRun; me?: SortieSquad }) {
  const c = run.combat!;
  const out = c.party.filter((p) => p.slot === undefined);
  return (
    <div className="sortie-party">
      {SLOTS.map((name, i) => {
        const p = c.party.find((x) => x.slot === i);
        return (
          <div key={name} data-sq={p?.key} className={`sortie-slot${p && p === me ? ' acting' : ''}${p ? '' : ' vacant'}`}>
            <div className="sortie-band-head">{name}{i ? <span className="muted"> · +{i} distance</span> : <span className="muted"> · melee</span>}</div>
            {p ? <Slot run={run} p={p} at={i} /> : <div className="muted small sortie-band-none">Empty</div>}
          </div>
        );
      })}
      {out.map((p) => (
        <div key={p.key} className="small muted sortie-out">
          <Portrait unit={p.unit} size={20} /> {p.name} {p.models.some((m) => m.hp > 0) ? 'fled the fight.' : p.models.length > 1 ? 'were wiped out.' : 'has fallen.'}
        </div>
      ))}
      <div className="muted small">Each round: Middle to Front, Front to Back, Back to Middle.</div>
    </div>
  );
}

function Slot({ run, p, at }: { run: SortieRun; p: SortieSquad; at: number }) {
  const c = run.combat!;
  const next = nextSlots(c)[p.key];
  const mem = p.member !== undefined ? run.party[p.member] : undefined;
  const statuses = statusesOf(p, c.round);
  return (
    <>
      <div className="row small" style={{ gap: 6 }}>
        <Portrait unit={p.unit} size={26} />
        <span className="grow"><b>{p.name}</b> <span className="muted">Q{p.quality}+ D{p.defense}+</span>{p.shield > 0 && <span className="sortie-status"> · shield {p.shield}</span>}</span>
        {c.orders[p.key] && <span className="sortie-ordered" data-tip="Has acted this round"><Icon name="l:check" /></span>}
      </div>
      <div className="sortie-models">
        {p.models.map((m, j) => <Token key={j} face={null} m={m} />)}
      </div>
      {mem && (
        <div className="row small" style={{ gap: 6 }}>
          <Stress v={mem.stress} />
          {lastStanding(c, p) && <span className="sortie-stand">last stand: +1 to hit, more attacks, no morale</span>}
          {mem.scars?.map((id) => <span key={id} className="sortie-scar" data-tip={SORTIE.scars[id].text}>{SORTIE.scars[id].name}</span>)}
          {p.crack?.round === c.round && <span className="sortie-cracked">{p.crack.kind === 'refuse' ? 'cracked: won’t take orders' : 'cracked: fights wild, -1 to hit'}</span>}
        </div>
      )}
      {statuses.length > 0 && <div className="small">{statuses.map((x) => <span key={x} className="sortie-chip status">{x}</span>)}</div>}
      <div className="small sortie-meter-row">
        {p.spec && SORTIE_SPECS[p.spec] && <span className="sortie-chip spec">{SORTIE_SPECS[p.spec].name}</span>}
        <span className="sortie-chip meter">dealt {c.meter?.[p.key]?.dealt ?? 0} · taken {c.meter?.[p.key]?.taken ?? 0}</span>
      </div>
      {next !== undefined && next !== at && <div className="small muted sortie-next">next round: {SLOTS[next]}</div>}
    </>
  );
}
