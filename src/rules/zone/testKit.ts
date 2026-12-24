import { readFileSync } from 'node:fs';
import { normalizeBook } from '../../armyforge/book';
import type { MissionDef } from '../missions';
import { STANDARD_MISSION } from '../missions';
import type { Hook } from '../oprRules';
import { createBattle } from './engine';
import type { ZProfile } from './profile';
import type { SideIx, ZBattle, ZUnit } from './state';

// Small battles for the zone tests: a bare board and units made to order, so a test says exactly what stands where.

const load = (f: string) => normalizeBook(JSON.parse(readFileSync(f, 'utf8')));
export const books = { echoes: () => load('armies/void-echoes.gf.json'), dothea: () => load('src/data/spears-of-dothea.raw.json') };

export interface Mock {
  side: SideIx;
  sq?: number;
  models?: number;
  tough?: number;
  quality?: number;
  defense?: number;
  /** Its gun's range in inches (none: melee only), attacks and AP. */
  range?: number;
  attacks?: number;
  ap?: number;
  points?: number;
  ai?: ZUnit['ai'];
  hero?: boolean;
  hooks?: Hook[];
}

export function mockProfile(id: string, m: Mock): ZProfile {
  const gun = (range: number) => ({ name: range ? 'Rifle' : 'Blade', range, attacks: m.attacks ?? 1, hooks: m.ap ? [{ k: 'ap', n: m.ap } as Hook] : [], label: '' });
  const guns = [gun(0), ...(m.range ? [gun(m.range)] : [])];
  return {
    kits: [{ src: id, name: id, quality: m.quality ?? 4, defense: m.defense ?? 4, tough: m.tough ?? 1, hero: !!m.hero, hooks: m.hooks ?? [], points: m.points ?? 100 }],
    models: Array.from({ length: m.models ?? 1 }, () => ({ kit: 0, hurt: 0, guns: guns.map((_, i) => i), rank: 0 })),
    guns, shared: [], notes: [],
  };
}

/** A battle with these units on open ground (4×4 zones); in round 1 with side 0 to act, unless it's to be deployed. */
export function mockBattle(units: Record<string, Mock>, o: { mission?: MissionDef; deploy?: boolean; markers?: number[]; seed?: number } = {}): ZBattle {
  const b = createBattle({
    id: 'mock', mission: o.mission ?? STANDARD_MISSION, points: 1000, seed: o.seed ?? 1, teams: ['A', 'B'], smart: [true, true],
    members: [{ id: 's0', name: 'You', side: 0, ai: false, team: 'A' }, { id: 's1', name: 'Echoes', side: 1, ai: true, team: 'B' }],
    units: Object.entries(units).map(([id, m]) => ({ id, side: m.side, owner: `s${m.side}`, name: id, p: mockProfile(id, m), points: m.points ?? 100, ai: m.ai ?? (m.range ? 'shooting' : 'melee'), spells: [] })),
  });
  b.board.terrain = b.board.terrain.map(() => null);
  if (o.markers) {
    b.board.objectives = o.markers.map((sq) => ({ sq }));
    b.control = o.markers.map(() => '');
    b.carried = o.markers.map(() => null);
    b.gone = o.markers.map(() => false);
  }
  for (const u of b.units) u.sq = units[u.id].sq ?? -1;
  if (!o.deploy) b.phase = 'battle';
  return b;
}
