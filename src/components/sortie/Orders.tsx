import { SORTIE } from '../../rules/downtimeData';
import { active, bossOf, omensRead, reachText, skillProblem, type SortieRun, type SortieSkill, type SortieSkillKind, type SortieSquad } from '../../rules/sortie';
import { SORTIE_BOSSES, type SortieSignature } from '../../rules/sortieStory';
import { Icon, type IconName } from '../Icon';
import { toast } from '../ui';

const SKILL_ICON: Record<SortieSkillKind, IconName> = {
  atwill: 'g:archery-target', weapon: 'g:high-shot', charge: 'g:charging-bull', regroup: 'g:medical-pack', heal: 'g:crowned-heart',
  shield: 'g:shield', barrage: 'g:missile-swarm', field: 'g:static-waves', outflank: 'l:arrow-left-right', stand: 'g:roman-shield',
};
const ATTACKS: SortieSkillKind[] = ['weapon', 'atwill', 'charge'];

/** The bar under the fight: start the round, give an order, brace for a signature, or go on when it is over. */
export function Orders({ run, me, skills, chosen, targets, setSkill, onUse, onAuto, onStart, onBrace, onLeave }: {
  run: SortieRun;
  me?: SortieSquad;
  skills: SortieSkill[];
  chosen?: SortieSkill;
  targets: string[];
  setSkill: (s: string | null) => void;
  onUse: (id: string, target?: string) => void;
  onAuto: () => void;
  onStart: () => void;
  onBrace: (id: SortieSignature) => void;
  onLeave: () => void;
}) {
  const c = run.combat!;
  if (c.over) {
    return (
      <div className="sortie-orders">
        <div className="row sortie-go"><span className="grow" /><button className="primary" onClick={onLeave}>Continue</button></div>
      </div>
    );
  }
  if (c.need === 'brace' && c.brace) return <div className="sortie-orders"><Brace run={run} onBrace={onBrace} /></div>;
  if (c.need === 'start') {
    return (
      <div className="sortie-orders">
        <div className="row sortie-go">
          <span className="grow small">Each unit takes its order when its turn comes.</span>
          <button className="primary" onClick={onStart}>Start round {c.round}</button>
        </div>
      </div>
    );
  }
  // The pause after a turn: the bar keeps its place, so nothing jumps.
  if (c.need === 'next') return <div className="sortie-orders waiting" />;

  // Auto only helps a squad whose models carry different weapons; elsewhere it's for testing.
  const mixed = !!me && new Set(active(me).map((m) => m.guns.map((g) => g.name).sort().join('|'))).size > 1;
  const pick = (sk: SortieSkill) => {
    if (sk.wait || sk.blocked) return;
    if (sk.reach) return setSkill(chosen?.id === sk.id ? null : sk.id);
    const p = skillProblem(run, sk.id);
    if (p) return toast(p, 'error');
    onUse(sk.id);
  };
  const lists = [['Attacks', skills.filter((sk) => ATTACKS.includes(sk.kind))], ['Abilities', skills.filter((sk) => !ATTACKS.includes(sk.kind))]] as const;
  return (
    <div className="sortie-orders">
      <div className="row small sortie-ask">
        <span className="grow">{chosen
          ? <b>{targets.length ? `${chosen.name}: pick a target at ${reachText(chosen.reach)}.` : `${chosen.name}: no Echo at ${reachText(chosen.reach)}.`}</b>
          : `Order ${me?.name ?? 'the unit'}:`}</span>
        {(import.meta.env.DEV || mixed) && <button onClick={onAuto} data-tip="Let the unit choose this one">Auto pick</button>}
      </div>
      {lists.map(([head, list]) => list.length > 0 && (
        <div key={head} className="sortie-skillset">
          <div className="sortie-skillset-head">{head}</div>
          <div className="sortie-skills">
            {list.map((sk) => (
              <button
                key={sk.id}
                className={`sortie-skill ${sk.kind}${sk.melee ? ' melee' : ''}${chosen?.id === sk.id ? ' chosen' : ''}`}
                disabled={sk.wait > 0 || !!sk.blocked}
                onClick={() => pick(sk)}
                data-tip={sk.blocked ? `${sk.blocked} ${sk.text}` : sk.text}
                // Tapping one that takes a target prints its text below, so no tooltip over "Pick a target".
                data-tip-touch={sk.reach && !sk.wait && !sk.blocked ? 'off' : undefined}
                aria-description={sk.text}
              >
                <Icon name={sk.kind === 'weapon' && sk.melee ? 'g:crossed-swords' : SKILL_ICON[sk.kind]} />
                <b>{sk.name}</b>
                <span className="muted">{sk.blocked ? sk.blocked : sk.wait ? `ready in ${sk.wait}` : sk.free ? 'free action' : sk.reach ? reachText(sk.reach) : sk.kind === 'atwill' ? 'nearest squad in reach' : ''}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      {chosen && <p className="small muted sortie-chosen-text">{chosen.text}</p>}
    </div>
  );
}

/** Before a lord's fight: the signatures the party may brace for. */
function Brace({ run, onBrace }: { run: SortieRun; onBrace: (id: SortieSignature) => void }) {
  return (
    <div style={{ marginTop: 8 }}>
      <div className="small">
        <b>What will you brace for?</b> Omens read: {omensRead(run)}/{SORTIE.omens.need}. Bracing for one of {bossOf(run).name}’s signatures makes it {Math.round(SORTIE.omens.brace * 100)}% weaker
        all fight; a wrong guess costs nothing. Think back on what the omens said.
      </div>
      <div className="sortie-skills" style={{ marginTop: 6 }}>
        {run.combat!.brace!.options.map((id) => {
          const sig = SORTIE_BOSSES.find((b) => b.sig.id === id)!.sig;
          return (
            <button key={id} className="sortie-skill" onClick={() => onBrace(id)} data-tip={sig.text}>
              <b>{sig.name}</b>
              <span className="muted">{sig.text}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
