import { useMemo } from 'react';
import type { Force, Unit } from '../../model/types';
import { unusedInGames } from '../../rules/skirmish/army';

/** One line under a unit in a game's picker: which of its traits and relics the game doesn't use, on a tap. */
export function UnusedNote({ unit, force, wave = false }: { unit: Unit; force: Force; wave?: boolean }) {
  const names = useMemo(() => unusedInGames(unit, force, wave), [unit, force, wave]);
  if (!names.length) return null;
  return (
    <details className="sk-unused small muted">
      <summary>{names.length === 1 ? '1 trait or relic does' : `${names.length} traits or relics do`} nothing here</summary>
      {names.join(', ')}
    </details>
  );
}
