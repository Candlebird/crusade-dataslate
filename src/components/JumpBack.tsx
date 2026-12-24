import { href } from '../route';
import { GAME_NAMES } from './gameNames';
import { Icon } from './Icon';
import type { JumpBack } from './playLast';

/** The one-tap way back into a game: its name, the force, and what is saved. */
export function JumpBackLink({ jump, primary, onOpen }: { jump: JumpBack; primary?: boolean; onOpen?: () => void }) {
  const label = `${jump.saved ? 'Resume' : 'Play'} ${GAME_NAMES[jump.mode]}${jump.saved ? '' : ' again'}`;
  return (
    <a className={`btn jump-back${primary ? ' primary' : ''}`} href={href.play(jump.forceId, jump.mode)}
      onClick={onOpen && ((e) => { e.preventDefault(); onOpen(); })}>
      <Icon name="l:chevron-right" />
      <span><b>{label}</b><small>{jump.force.name}{jump.saved && jump.saved !== 'Saved run' ? ` · ${jump.saved}` : ''}</small></span>
    </a>
  );
}
