import type { SortieSquad } from '../../rules/sortie';
import { echoPortrait } from '../../model/emblem';
import { EmblemBadge, Portrait } from '../Emblem';

/** A squad's face. Marauders wear their own emblems: one out of another force is known on sight. */
export function Face({ s, size }: { s: SortieSquad; size: number }) {
  return s.echo && !s.raider ? <EmblemBadge emblem={echoPortrait(s.name)} size={size} title={s.name} /> : <Portrait unit={s.unit} size={size} />;
}
