import { useState } from 'react';
import { href } from '../route';
import { NEXUS_TEXT } from '../rules/rulesText';
import { Modal } from './ui';

const GAMES = {
  expedition: ['Expedition', NEXUS_TEXT.expedition],
  patrol: ['Solo patrol', NEXUS_TEXT.patrol],
  training: ['Training', NEXUS_TEXT.training],
  siege: ['Weekly Siege, Hard and Insane', NEXUS_TEXT.siege],
  feats: ['Feats', NEXUS_TEXT.feats],
  warpath: ['Warpath', NEXUS_TEXT.warpath],
  sortie: ['Sortie', NEXUS_TEXT.sortie],
  duels: ['Nexus Duels', NEXUS_TEXT.duels],
} as const;

export type Game = keyof typeof GAMES;

/** A "Rules" button for a game screen: that game's own rules in a window, so nobody has to leave the game to read them. */
export function GameRules({ game }: { game: Game }) {
  const [open, setOpen] = useState(false);
  const [name, lines] = GAMES[game];
  return (
    <>
      <button type="button" className="ghost tap" onClick={() => setOpen(true)}>Rules</button>
      {open && (
        <Modal title={`${name}: rules`} onClose={() => setOpen(false)}>
          {lines.map((l, i) => <p key={i}>{l}</p>)}
          <p className="muted small">The rest is on the <a href={href.rules('nexus')}>Nexus Wars rules</a> page.</p>
        </Modal>
      )}
    </>
  );
}
