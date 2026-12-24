import { DISTANCES, active, distOf, hpOf, onField, standing, type SortieIntentKind, type SortieRun, type SortieSquad } from '../../rules/sortie';
import { foresee, lastTurn } from '../../rules/sortieReport';
import { Icon, type IconName } from '../Icon';
import { Exchange } from './Exchange';
import { Face } from './Face';
import { Marks, Troop } from './Troop';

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
  // The squads the latest turn finished stay a moment as a line where they stood, so it is seen who went.
  const gone = new Map((lastTurn(run)?.fx ?? []).filter((f) => f.gone || f.routed).map((f) => [f.to, f.gone ? 'destroyed' : 'broke and fled']));
  return (
    <div className="sortie-ranks">
      {[1, 2, 3].map((d) => {
        const here = field.filter((e) => distOf(e) === d);
        const left = c.enemies.filter((e) => gone.has(e.key) && !standing(e) && distOf(e) === d);
        return (
          <div key={d} className={`sortie-band d${d}${here.length || left.length ? '' : ' vacant'}`}>
            <div className="sortie-band-head">{DISTANCES[d]}</div>
            {!here.length && !left.length && <div className="muted small sortie-band-none">No one</div>}
            {here.map((e) => <Echo key={e.key} run={run} e={e} aiming={aiming} can={targets.includes(e.key)} guess={guess} onTarget={onTarget} />)}
            {left.map((e) => (
              <div key={e.key} data-sq={e.key} className="sortie-gone"><Icon name={gone.get(e.key) === 'destroyed' ? 'g:death-skull' : 'g:run'} /> {e.name} {gone.get(e.key)}</div>
            ))}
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
  const dmg = can ? guess(e) : null;
  const left = hpOf(e) + e.shield;
  return (
    <button
      data-sq={e.key}
      className={`sortie-echo ${e.key === c.lord ? 'boss' : c.kind}${can ? ' target' : ''}${aiming && !can ? ' out' : ''}`}
      disabled={!aiming}
      onClick={() => onTarget(e)}
    >
      <span className="sortie-piece"><Face s={e} size={38} /></span>
      <span className="sortie-piece-body">
        <span className="sortie-piece-name"><b>{e.name}</b>{e.hero ? ' (Hero)' : ''} <span className="muted">Q{e.quality}+ D{e.defense}+</span></span>
        {e.raider && <span className="small sortie-raider">Marauder · {e.raider}</span>}
        <Troop s={e} />
        <Marks s={e} round={c.round} />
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
