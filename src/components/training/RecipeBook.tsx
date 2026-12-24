import type { EmblemLayer, Unit } from '../../model/types';
import { SHARD_TYPES } from '../../rules/downtimeData';
import { gradeName, pinCost, pinProblem, pinRecipe, unitTower, type Recipe, type TrainingRun } from '../../rules/training';
import type { Combine } from '../../rules/training/combine';
import { PinButton } from './GoalStrip';
import { rolesFor, SIGNATURES } from '../../rules/training/specs';
import { ROLES } from '../../rules/warpath/data';
import { describe } from '../../rules/abilities';
import { EmblemBadge } from '../Emblem';
import { Icon } from '../Icon';
import { act } from './act';
import { CombineButtons, type CombineActs } from './CombineList';
import { DefaultsBook } from './DefaultsBook';
import { gunLine } from './PieceInfo';
import { countable, kept, recipeProgress, slotNote } from './recipeView';
import { RecordBadges } from './RecordBadges';
import { ShardBadge } from './ShardBadge';

export interface RecipeBookProps extends CombineActs {
  run: TrainingRun;
  /** The force's units (a craft needs the datasheet). */
  units: Unit[];
  /** Portraits by unit id (model/emblem unitPortrait). */
  portraits: Record<string, EmblemLayer[]>;
  /** The run changed (a pin). */
  onChange: () => void;
}

/** Every unit's recipe: the Shards it takes, which are on the map already, and a Craft button on the ready ones; then
 *  the default towers (DefaultsBook). */
export function RecipeBook({ run, units, portraits, onChange, ...acts }: RecipeBookProps) {
  const ready = new Map(acts.combos.flatMap((c) => (c.unitId ? [[c.unitId, c] as const] : [])));
  const shards = countable(run);
  const open = run.recipes.filter((r) => !run.crafted.includes(r.unitId));
  // The pinned one first, ready ones, then the closest (fewest Shards to go).
  const toGo = (r: Recipe) => r.slots.length - recipeProgress(r, shards).filter(kept).length;
  const pinned = (r: Recipe) => Number(run.goal === `unit:${r.unitId}`);
  const sorted = [...open].sort((a, b) => pinned(b) - pinned(a) || Number(ready.has(b.unitId)) - Number(ready.has(a.unitId)) || toGo(a) - toGo(b));
  const done = run.recipes.filter((r) => run.crafted.includes(r.unitId));
  return (
    <div className="training-recipes small">
      <div className="training-panel-title">
        <b>Recipes</b> <span className="muted">· {run.crafted.length}/{run.recipes.length} crafted</span>
      </div>
      <div className="muted">Bright Shards are on the map. The grade must match exactly. Tap a star to pin the one you want.</div>
      {sorted.map((r) => (
        <RecipeRow
          key={r.unitId}
          run={run}
          recipe={r}
          portrait={portraits[r.unitId]}
          progress={recipeProgress(r, shards)}
          c={ready.get(r.unitId)}
          onChange={onChange}
          unit={units.find((u) => u.id === r.unitId)}
          {...acts}
        />
      ))}
      {done.length > 0 && (
        <div className="muted training-recipes-done">
          <Icon name="g:check-mark" /> Crafted: {done.map((r) => r.name).join(', ')}
        </div>
      )}
      <DefaultsBook run={run} onChange={onChange} {...acts} />
    </div>
  );
}

function RecipeRow({ run, recipe, portrait, progress, c, onChange, unit, ...acts }: {
  run: TrainingRun;
  recipe: Recipe;
  portrait?: EmblemLayer[];
  progress: ReturnType<typeof recipeProgress>;
  /** Its combine, when it is ready. */
  c?: Combine;
  onChange: () => void;
  /** The unit (its datasheet, and its record's badges); a craft needs it. */
  unit?: Unit;
} & CombineActs) {
  const met = progress.filter(kept).length;
  const missing = recipe.slots.filter((_, i) => !kept(progress[i]));
  return (
    <div className={`training-recipe${c ? ' ready' : ''}${acts.crafting?.c.unitId === recipe.unitId ? ' active' : ''}`}>
      <PinButton run={run} goalKey={`unit:${recipe.unitId}`} name={recipe.name} onChange={onChange} />
      {portrait ? <EmblemBadge emblem={portrait} size={24} /> : <span className="swatch" />}
      <span className="training-recipe-body">
        <span className="training-recipe-name">{recipe.name} <span className="muted">· {recipe.points} pts · {met}/{recipe.slots.length}</span>{c ? <span className="training-recipe-go"> · ready</span> : missing.length === 1 ? <span className="training-recipe-go"> · 1 to go</span> : null}</span>
        <span className="training-recipe-slots">
          {recipe.slots.map((s, i) => (
            <span key={i} data-tip={`${gradeName(s.grade)} ${SHARD_TYPES[s.type].name}${slotNote(progress[i])}`}>
              <ShardBadge type={s.type} grade={s.grade} size={18} faded={!progress[i]} fresh={!!progress[i]?.draft} glow={!!c && kept(progress[i])} />
            </span>
          ))}
        </span>
        {!c && missing.length <= 2 && (
          <span className="training-recipe-need muted">Needs {missing.map((s) => `${gradeName(s.grade)} ${SHARD_TYPES[s.type].name}`).join(' and ')}</span>
        )}
        {unit && <RecordBadges unit={unit} />}
        {unit && <UnitPreview unit={unit} />}
      </span>
      {!c && (run.pin === recipe.unitId
        ? <span className="tag next" data-tip="The next draft holds one of its missing Shards">Sure Shard</span>
        : (
          <button
            disabled={!!pinProblem(run, recipe.unitId)}
            data-tip={pinProblem(run, recipe.unitId) ?? `${pinCost(run)} credits: the next draft holds one of the Shards it still needs (one draft).`}
            onClick={() => act(() => pinRecipe(run, recipe.unitId), onChange)}
          >
            Sure Shard · {pinCost(run)}
          </button>
        ))}
      {c && <CombineButtons c={c} {...acts} />}
    </div>
  );
}

/** What the unit does as a tower, folded under its recipe: Quality, Tough, each weapon (at level 0) and its skills. */
function UnitPreview({ unit }: { unit: Unit }) {
  const t = unitTower(unit, -1, { x: 0, y: 0 }, 0);
  return (
    <details className="training-recipe-what">
      <summary className="muted">What it does</summary>
      <div className="muted">{rolesFor(unit).map((r) => `${ROLES[r].name}: ${SIGNATURES[r].name}`).join(' or ')}</div>
      <div className="muted">Quality {t.quality}+ · Tough {t.tough}{t.scout ? ' · Scout (moves once a build phase)' : ''}{t.ambush ? ' · Ambush (swaps once a build phase)' : ''} · levels up to {t.cap}</div>
      {t.guns.map((g, i) => <div key={i}>{gunLine(t, g)}</div>)}
      {t.skills.map((k, i) => <div key={`k${i}`} className="muted">{k.gun ? `${k.gun} · ` : ''}{k.source}: {describe(k.effect)}</div>)}
    </details>
  );
}
