import { DISTANCES, active, distOf, hpOf, onField, type SortieIntentKind, type SortieRun, type SortieSquad } from '../../rules/sortie';
import { foresee } from '../../rules/sortieReport';
import { Icon, type IconName } from '../Icon';
import { Token, statusesOf } from './bits';
import { Exchange } from './Exchange';
import { Face } from './Face';

const INTENT_ICON: Record<SortieIntentKind, IconName> = {
  melee: 'g:crossed-swords', shoot: 'g:high-shot', charge: 'g:charging-bull', ability: 'g:diamonds', advance: 'l:arrow-left', shaken: 'g:knocked-out-stars', waiting: 'l:pause',
};

/** About so many wounds. Under a half it says so rather than promise none. */
export const wounds = (n: number) => (n < 0.5 ? 'under 1 wound' : `about ${Math.round(n)} wound${Math.round(n) === 1 ? '' : 's'}`);

/** The Echo squads by distance. While an order wants a target, each one it reaches says what the order would do to it. */
export function EchoSide({ run, aiming, targets, guess, onTarget }: {
  run: SortieRun;
  aiming: boolean;
  targets: string[];
  guess: (e: SortieSquad) => number | null;
  onTarget: (e: SortieSquad) => void;
}) {
  const c = run.combat!;
  const field = onField(c);
  const waiting = c.enemies.filter((e) => e.arrives && active(e).length);
  return (
    <div className="sortie-ranks">
      {[1, 2, 3].map((d) => {
        const here = field.filter((e) => distOf(e) === d);
        return (
          <div key={d} className={`sortie-band d${d}${here.length ? '' : ' vacant'}`}>
            <div className="sortie-band-head">{DISTANCES[d]}</div>
            {!here.length && <div className="muted small sortie-band-none">No one</div>}
            {here.map((e) => <Echo key={e.key} run={run} e={e} aiming={aiming} can={targets.includes(e.key)} guess={guess} onTarget={onTarget} />)}
          </div>
        );
      })}
      {waiting.map((e) => (
        <div key={e.key} className="sortie-echo out small">
          <Face s={e} size={24} />
          <span className="muted">{e.key === c.lord ? `${e.name} is on its way: it joins the fight in round ${e.arrives}, or the round after its escorts all fall.` : `${e.name} lurks in ambush (round ${e.arrives}).`}</span>
        </div>
      ))}
      <Exchange c={c} />
    </div>
  );
}

function Echo({ run, e, aiming, can, guess, onTarget }: { run: SortieRun; e: SortieSquad; aiming: boolean; can: boolean; guess: (e: SortieSquad) => number | null; onTarget: (e: SortieSquad) => void }) {
  const c = run.combat!;
  const statuses = statusesOf(e, c.round);
  const dmg = can ? guess(e) : null;
  const left = hpOf(e) + e.shield;
  return (
    <button
      data-sq={e.key}
      className={`sortie-echo ${e.key === c.lord ? 'boss' : c.kind}${can ? ' target' : ''}${aiming && !can ? ' out' : ''}`}
      disabled={!aiming}
      onClick={() => onTarget(e)}
    >
      <Face s={e} size={30} />
      <span className="sortie-echo-body">
        <span className="small"><b>{e.name}</b>{e.hero ? ' (Hero)' : ''} <span className="muted">Q{e.quality}+ D{e.defense}+</span></span>
        {e.raider && <span className="small sortie-raider">Marauder · {e.raider}</span>}
        <span className="sortie-models">{e.models.map((m, i) => <Token key={i} face={null} m={m} />)}</span>
        {(statuses.length > 0 || e.shield > 0) && (
          <span className="small">
            {e.shield > 0 && <span className="sortie-chip status">shield {e.shield}</span>}
            {statuses.map((x) => <span key={x} className="sortie-chip status">{x}</span>)}
          </span>
        )}
        {can && dmg !== null ? (
          <span className="small sortie-guess">Would do {wounds(dmg)} of {left}</span>
        ) : <Intent run={run} e={e} />}
      </span>
    </button>
  );
}

/** What the squad does on its turn this round, or that it has had it. */
function Intent({ run, e }: { run: SortieRun; e: SortieSquad }) {
  const c = run.combat!;
  if (c.over) return null;
  if (!c.queue.some((t) => t.key === e.key)) return <span className="small sortie-intent done"><Icon name="l:check" /> Has acted</span>;
  const f = foresee(run, e);
  return (
    <span className={`small sortie-intent${f.dmg === undefined ? ' mild' : ''}`}>
      <Icon name={INTENT_ICON[f.kind]} /> <span>{f.text}{f.dmg !== undefined && <span className="sortie-intent-n">: {wounds(f.dmg)}</span>}</span>
    </span>
  );
}
