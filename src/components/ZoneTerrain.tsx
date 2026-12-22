import type { Terrain } from '../rules/zone/board';
import { zoneMissionText } from '../rules/missions';
import type { ZBattle } from '../rules/zone/state';
import { Icon, type IconName } from './Icon';

// What lies on the zone battle's board: a faded picture for each piece of terrain on a tint for its rules, a ring for
// each objective in its holder's colour, and the key that explains them.

/** A picture for each name the boards use; any other takes one from its rules. */
const PICTURE: Record<string, IconName> = {
  Barricades: 'g:stone-pile', Bastion: 'g:checked-shield', 'Brood tunnels': 'g:vortex', Building: 'g:white-tower', Bunker: 'g:bunker',
  'Chitin spire': 'g:evil-tower', 'Collapsed vault': 'g:ancient-ruins', 'Coolant spill': 'g:biohazard', Craters: 'g:trench-spade', Crates: 'g:wooden-crate',
  'Crystal spires': 'g:crystal-cluster', 'Dust drifts': 'g:tornado', Gantries: 'g:crane', 'Hab block': 'g:white-tower', 'Hive growth': 'g:berry-bush',
  'Hull spar': 'g:evil-tower', 'Lab block': 'g:white-tower', Mesa: 'g:rock', Minefield: 'g:hazard-sign', 'Reading halls': 'g:bookshelf', Rocks: 'g:rock',
  Rubble: 'g:stone-pile', Ruins: 'g:ancient-ruins', 'Shard field': 'g:crystal-growth', 'Spawning pool': 'g:swamp', Stacks: 'g:bookshelf',
  Trenches: 'g:trench-spade', 'Twisted ground': 'g:vortex', 'Void rift': 'g:vortex', Wards: 'g:energy-shield', 'Warp storm': 'g:tornado', Woods: 'g:berry-bush',
  Wreckage: 'g:gears',
};

type Kind = 'cover' | 'difficult' | 'dangerous' | 'blocking';
const RULE: Record<Kind, { name: string; text: string }> = {
  cover: { name: 'Cover', text: 'harder to hurt by shooting' },
  difficult: { name: 'Difficult', text: 'a move ends there' },
  dangerous: { name: 'Dangerous', text: 'stopping there can cost wounds' },
  blocking: { name: 'Blocking', text: 'no way through, and no line of sight' },
};
const KINDS = Object.keys(RULE) as Kind[];
const kindsOf = (t: Terrain): Kind[] => (t.blocking ? ['blocking'] : KINDS.filter((k) => t[k]));

const picture = (t: Terrain): IconName => PICTURE[t.name] ?? (t.blocking ? 'g:white-tower' : t.dangerous ? 'g:hazard-sign' : t.difficult ? 'g:stone-pile' : 'g:ancient-ruins');

/** The square's class: one rule tints it all, two or more share it in slanted parts. */
export const terrainClass = (t: Terrain) => {
  const k = kindsOf(t);
  return k.length > 1 ? `mix ${k.join('-')}` : k[0] ?? '';
};

/** "Woods: cover (harder to hurt by shooting), difficult (a move ends there)". */
export const terrainTip = (t: Terrain) => `${t.name}: ${kindsOf(t).map((k) => `${RULE[k].name.toLowerCase()} (${RULE[k].text})`).join(', ')}`;

export const TerrainPicture = ({ t }: { t: Terrain }) => <span className="zb-pic"><Icon name={picture(t)} /></span>;

/** `held`: whose colour it takes; '' when nobody holds it, 'x' when both sides are on it. */
export type Held = 'mine' | 'foe' | 'x' | '';
export const ObjectiveRing = ({ held }: { held: Held }) => <span className={`zb-ring ${held}`.trim()} />;

/** What the colours and rings mean, only for what is on this board. `names` are the gold side and the red one. */
export function ZoneKey({ z, names }: { z: ZBattle; names: [string, string] }) {
  const on = new Set(Object.values(z.board.terrain).flatMap((t) => (t ? kindsOf(t) : [])));
  const rings: [Held, string][] = [['', 'nobody'], ['mine', names[0]], ['foe', names[1]], ['x', 'contested']];
  return (
    <div className="zb-legend small">
      {z.gone.length > 0 && z.gone.some((g) => !g) && (
        <span className="zb-legend-row">
          <b>Marker held by</b>
          {rings.map(([h, text]) => <span key={text + h}><i className="zb-swatch"><ObjectiveRing held={h} /></i>{text}</span>)}
        </span>
      )}
      {on.size > 0 && (
        <span className="zb-legend-row">
          {KINDS.filter((k) => on.has(k)).map((k) => <span key={k}><i className={`zb-swatch zb-sq ${k}`} /><span><b>{RULE[k].name}</b>: {RULE[k].text}</span></span>)}
        </span>
      )}
    </div>
  );
}

/** The mission and how it is won here, ties included. */
export function ZoneMission({ z }: { z: ZBattle }) {
  const { win, tie } = zoneMissionText(z.mission);
  return <p className="zb-mission small"><b>{z.mission.name}.</b> {win ?? z.mission.summary} {tie}</p>;
}
