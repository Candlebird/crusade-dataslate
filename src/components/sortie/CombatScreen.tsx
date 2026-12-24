import { useRef } from 'react';
import { SORTIE } from '../../rules/downtimeData';
import { actingSquad, bossOf, fightTitle, meterOf, skillProblem, skillTargets, skillsOf, type SortieRun, type SortieSquad } from '../../rules/sortie';
import { outlook } from '../../rules/sortieReport';
import type { SortieSignature } from '../../rules/sortieStory';
import { toast } from '../ui';
import { Meter } from './bits';
import { Blows } from './Blows';
import { EchoSide } from './EchoSide';
import { FightReport } from './FightReport';
import { Orders } from './Orders';
import { PartySide } from './PartySide';
import { TurnBanner, TurnOrder } from './TurnBanner';
import './fight.css';
import './board.css';

/** The fight: whose turn it is, the party's line on the left, the Echo squads by distance on the right, the orders below. */
export function CombatScreen({ run, skill, setSkill, onUse, onAuto, onStart, onBrace, onLeave }: {
  run: SortieRun;
  skill: string | null;
  setSkill: (s: string | null) => void;
  onUse: (id: string, target?: string) => void;
  onAuto: () => void;
  onStart: () => void;
  onBrace: (id: SortieSignature) => void;
  onLeave: () => void;
}) {
  const c = run.combat!;
  const fieldRef = useRef<HTMLDivElement>(null);
  const me = actingSquad(run);
  const skills = skillsOf(run);
  const chosen = skills.find((s) => s.id === skill);
  const targets = chosen ? skillTargets(run, chosen) : [];
  const target = (e: SortieSquad) => {
    if (!chosen) return;
    const p = skillProblem(run, chosen.id, e.key);
    if (p) return toast(p, 'error');
    onUse(chosen.id, e.key);
  };
  return (
    <div className={`sortie-panel sortie-fight ${c.kind}`}>
      <div className="row sortie-fight-head" style={{ gap: 8 }}>
        <h3 className="grow" style={{ margin: 0 }}>
          {c.kind === 'boss' ? bossOf(run).name : fightTitle[c.kind]}
          {c.affix && <span className="sortie-affix" data-tip={SORTIE.affixes[c.affix].text}> · {SORTIE.affixes[c.affix].name}</span>}
        </h3>
        <span className="muted small">Round {c.round} · {c.kills} kill{c.kills === 1 ? '' : 's'}</span>
      </div>
      {c.affix && <div className="small sortie-affix-line"><span className="sortie-chip affix">{SORTIE.affixes[c.affix].name}</span> {SORTIE.affixes[c.affix].text}</div>}
      {c.over ? <FightReport run={run} /> : c.need !== 'brace' && <TurnBanner run={run} />}
      {!c.over && c.queue.length > 0 && <TurnOrder run={run} />}
      {!c.over && c.need !== 'brace' && c.tells?.map((t) => (
        <div key={t.sig} className="small sortie-tell"><b>Next round:</b> {t.text} <span className="muted">{t.answer}</span></div>
      ))}
      <div className="sortie-field" ref={fieldRef}>
        <Blows fx={c.fx} field={fieldRef} />
        <PartySide run={run} me={me} />
        <EchoSide run={run} aiming={!!chosen} targets={targets} guess={(e) => (me && chosen ? outlook(run, me, chosen, e.key) : null)} onTarget={target} />
      </div>
      <Orders
        run={run} me={me} skills={skills} chosen={chosen} targets={targets} setSkill={setSkill}
        onUse={onUse} onAuto={onAuto} onStart={onStart} onBrace={onBrace} onLeave={onLeave}
      />
      <Meter rows={meterOf(run, true)} title="Damage this fight" />
      <div className="sortie-log small">
        {[...c.log].reverse().slice(0, 14).map((l, i) => <div key={i} className={`tone-${l.tone}`}>{l.text}</div>)}
      </div>
    </div>
  );
}
