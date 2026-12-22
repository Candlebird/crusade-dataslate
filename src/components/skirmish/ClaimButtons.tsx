import { claimDoc, type SkirmishDoc } from '../../rules/skirmish/cloud';
import { confirmAction, toast } from '../ui';
import { firebase } from './useSkirmishes';

/** Ends a duel the other player has left hanging (see canClaim), after asking. */
export async function claimGame(d: SkirmishDoc, me: string, as: 'win' | 'draw') {
  const them = d.names[d.a === me ? 'b' : 'a'];
  if (!confirmAction(as === 'win' ? `Claim the win against ${them}? The game ends.` : `Call the game with ${them} a draw? The game ends.`)) return;
  try {
    const fb = await firebase();
    await fb.updateSkirmish(d.id, d.turns, (cur) => claimDoc(cur, me, as));
    toast(as === 'win' ? 'You claimed the win.' : 'The game is a draw.');
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    toast(/permission/i.test(why) ? "The server didn't allow it: the security rules need updating." : why, 'error');
  }
}

export function ClaimButtons({ game, me }: { game: SkirmishDoc; me: string }) {
  return (
    <>
      <button type="button" onClick={() => claimGame(game, me, 'win')}>Claim the win</button>
      <button type="button" onClick={() => claimGame(game, me, 'draw')}>Call it a draw</button>
    </>
  );
}
