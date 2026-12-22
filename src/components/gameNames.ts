import type { PlayMode } from '../route';

/** What each game mode is called wherever players read it. */
export const GAME_NAMES: Record<PlayMode, string> = {
  training: 'Training',
  sortie: 'Sortie',
  warpath: 'Warpath',
  patrol: 'Solo patrol',
  expedition: 'Expedition',
  skirmish: 'Barrage',
  bastion: 'Bastion',
  muster: 'Castle War',
};
