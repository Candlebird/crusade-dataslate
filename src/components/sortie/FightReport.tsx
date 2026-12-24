import type { SortieRun } from '../../rules/sortie';
import { fightReport, type ReportIcon } from '../../rules/sortieReport';
import { Icon, type IconName } from '../Icon';

const ICON: Record<ReportIcon, IconName> = {
  hit: 'g:spiky-explosion', most: 'g:broadsword', hurt: 'g:blood', lost: 'g:death-skull', fled: 'g:run', safe: 'g:shield', left: 'g:crowned-skull',
};

/** After a fight: how it ended, and the few things that decided it. */
export function FightReport({ run }: { run: SortieRun }) {
  const r = fightReport(run);
  if (!r) return null;
  return (
    <section className={`sortie-report ${r.won ? 'won' : 'lost'}`} aria-label="How the fight went">
      <div className="sortie-report-head">
        <Icon name={r.won ? 'g:trumpet-flag' : 'g:death-skull'} />
        <span><b>{r.title}</b><span>{r.how}</span></span>
      </div>
      <ul>
        {r.lines.map((l, i) => (
          <li key={i} className={l.tone}>
            <Icon name={ICON[l.icon]} />
            <span><b>{l.head}</b> {l.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
