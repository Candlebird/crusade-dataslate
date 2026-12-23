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
        <><b>A turn.</b> One of your units moves, then its melee weapons strike whatever enemy it's touching, then each ranged weapon fires on its own aim. It can do all three in one turn, even at the same enemy.</>,
        <><b>Moving.</b> Walk or fly up to {SKIRMISH.moveMul}× the unit's Move, or leap up to {SKIRMISH.leap.mul}× on the flat, aimed like a shot. A walker digs through rock at {SKIRMISH.dig}× the cost.</>,
        <><b>Immobile units.</b> One with no enemy in its reach sits the round out, so it never costs you a turn. A side with no other units lets the enemy go first.</>,
        <><b>Losses.</b> All its models fight, and it loses models as it takes wounds.</>,
        <><b>The field.</b> Wind pushes every shot except Indirect ones. Long falls hurt and the water drowns. From round {SKIRMISH.sudden.round} the water rises after every turn.</>,
        <><b>Keys on a PC.</b> 1 to 9 pick a unit. Left and right walk it, all four arrows steer a flier, and M switches between walking and leaping. A goes through its weapons: left and right turn the aim, up and down change the power, and H holds fire. Deploying, left and right move a unit along the ground, and up and down take it to the next ledge. Shift makes smaller steps. U undoes, Enter plays the turn or ends deployment, F shows the whole field, + and − zoom.</>,
        <><b>Waiting.</b> After {DUEL_CLAIM_DAYS} days without a move from the other player, you may claim the win or call a draw.</>,
      ]}
    />
  );
}
