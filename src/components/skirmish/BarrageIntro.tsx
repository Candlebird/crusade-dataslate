import { DEPLOY, DUEL_CLAIM_DAYS, SKIRMISH } from '../../rules/skirmish/data';
import { GameIntro } from '../GameIntro';

/** What Barrage is and how it's played, for its lobby and its Rules button. */
export function BarrageIntro({ open }: { open?: boolean }) {
  return (
    <GameIntro
      open={open}
      what={<>A turn-based artillery duel, {SKIRMISH.points} pts a side, on ground you can blow apart. The last side with a unit standing wins.</>}
      how={[
        <><b>Deploying.</b> First both sides deploy in their own zone. Ambushers then go anywhere outside the enemy zone, at least {DEPLOY.gap}" from every enemy, and Scouts move up to {DEPLOY.scout}". Immobile units deploy like Ambushers but never move.</>,
        <><b>Rounds.</b> The sides take turns, and each unit acts once a round. A side with no unit left to act waits until the other side has used all of its units.</>,
        <><b>A turn.</b> One of your units walks, flies, or leaps (aimed like a shot), then every ranged weapon fires on its own aim. Melee weapons strike whatever enemy it lands on or walks into.</>,
        <><b>Losses.</b> All its models fight, and it loses models as it takes wounds.</>,
        <><b>The field.</b> Wind pushes every shot except Indirect ones. Long falls hurt, the water drowns, and from turn {SKIRMISH.sudden.turn} the water rises.</>,
        <><b>Waiting.</b> After {DUEL_CLAIM_DAYS} days without a move from the other player, you may claim the win or call a draw.</>,
      ]}
    />
  );
}
