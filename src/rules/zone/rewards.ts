// What a zone battle earns against a table game. Kept apart so the reward code can read it without the battle engine.

/** How a zone battle is played: you command your side, or the AI plays both. */
export type ZoneMode = 'command' | 'quick';

/** On level victory points, shares of the army lost this close together are a draw. */
export const ZONE_DRAW_MARGIN = 0.05;

/** XP and rewards against a table game. */
export const ZONE_REWARDS: Record<ZoneMode, { xp: number; rolls: boolean }> = {
  // Command was 0.75: with rounds about twice a week, zone battles levelled units far too fast.
  command: { xp: 0.5, rolls: true },
  quick: { xp: 0.4, rolls: false },
};
