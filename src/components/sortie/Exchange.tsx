import { squadByKey, type SortieCombat, type SortieFx } from '../../rules/sortie';
import { blowText } from '../../rules/sortieReport';
import { Icon } from '../Icon';
import { Face } from './Face';

const ROWS = 6;

/** The last few blows, newest first: who struck whom, with what, and what it cost. */
export function Exchange({ c }: { c: SortieCombat }) {
  const rows = [...(c.fx ?? [])].reverse().slice(0, ROWS);
  if (!rows.length) return null;
  return (
    <div className="sortie-exchange">
      <div className="sortie-band-head">Last blows</div>
      {rows.map((f) => <Row key={f.n} c={c} f={f} />)}
    </div>
  );
}

function Row({ c, f }: { c: SortieCombat; f: SortieFx }) {
  const from = squadByKey(c, f.from);
  const to = squadByKey(c, f.to);
  if (!from || !to) return null;
  const good = f.mended ? !to.echo : !!to.echo;
  return (
    <div className={`sortie-blow ${good ? 'good' : 'bad'}`} aria-label={blowText(c, f)}>
      {f.sure ? <Icon name="g:blood" /> : <Face s={from} size={20} />}
      <Icon name={f.mended ? 'g:medical-pack' : f.sure ? 'l:arrow-right' : f.melee ? 'g:crossed-swords' : 'g:high-shot'} />
      <Face s={to} size={20} />
      <span className="sortie-blow-who">{f.sure ? f.why : from.name} <span className="muted">on</span> {f.from === f.to && !f.sure ? 'itself' : to.name}</span>
      <b className="sortie-blow-n">{f.mended ? `+${f.mended}` : f.dmg ? `-${f.dmg}` : f.hits ? 'saved' : 'miss'}</b>
      {!!f.down && <span className="sortie-blow-down"><Icon name="g:death-skull" />{f.down}</span>}
      {f.routed ? <span className="sortie-blow-tag">fled</span> : f.shaken ? <span className="sortie-blow-tag">shaken</span> : null}
    </div>
  );
}
