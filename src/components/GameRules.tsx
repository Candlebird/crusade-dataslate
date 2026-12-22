import { useState, type ReactNode } from 'react';
import { href } from '../route';
import { CRUSADE_TEXT, NEXUS_TEXT } from '../rules/rulesText';
import { Modal } from './ui';

export const GAMES = {
  expedition: ['Expedition', NEXUS_TEXT.expedition],
  patrol: ['Solo patrol', NEXUS_TEXT.patrol],
  training: ['Training', NEXUS_TEXT.training],
  siege: ['Weekly Siege, Hard and Insane', NEXUS_TEXT.siege],
  feats: ['Feats', NEXUS_TEXT.feats],
  warpath: ['Warpath', NEXUS_TEXT.warpath],
  sortie: ['Sortie', NEXUS_TEXT.sortie],
  duels: ['Nexus Duels', NEXUS_TEXT.duels],
  zone: ['Zone battle', NEXUS_TEXT.difficulty.filter((l) => l.startsWith('Zone battle'))],
  tracker: ['Battle tracker', [...CRUSADE_TEXT.experience, ...CRUSADE_TEXT.deaths]],
} as const;

export type Game = keyof typeof GAMES;

/** A "Rules" button for a game screen: that game's own rules in a window, so nobody has to leave the game to read them. */
export function GameRules({ game }: { game: Game }) {
  const [name, lines] = GAMES[game];
  return (
    <RulesButton name={name}>
      {lines.map((l, i) => <p key={i}>{l}</p>)}
      <p className="muted small">The rest is on the <a href={href.rules(game === 'tracker' ? undefined : 'nexus')}>rules</a> page.</p>
    </RulesButton>
  );
}

/** The button and window itself, for a game whose rules are not lines of campaign text. */
export function RulesButton({ name, className = 'ghost tap', children }: { name: string; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>Rules</button>
      {open && <Modal title={`${name}: rules`} onClose={() => setOpen(false)}>{children}</Modal>}
    </>
  );
}
