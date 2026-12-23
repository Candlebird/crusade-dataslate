import { GameIntro } from '../GameIntro';
import { DUEL_CLAIM_DAYS } from '../../rules/skirmish/data';
import { BASTION, SENDS } from '../../rules/versus/bastion';
import type { VersusMode } from '../../rules/versus/game';
import { MUSTER } from '../../rules/versus/muster';

/** How many units each side brings. */
export const ROSTER = 8;

/** What a mode is and how it's played, for its lobby. */
export function ModeIntro({ mode, open }: { mode: VersusMode; open?: boolean }) {
  const shared = [
    <>Each round both players give orders, whenever suits them. Once both are in, the round plays out by itself and you can watch it.</>,
    <>Bring up to {ROSTER} of your units. Points don't matter here: each unit's price is what it costs to build, and each copy costs more than the last. Every unit fights as its class, the same classes as in Warpath and Training.</>,
    <><b>Waiting.</b> After {DUEL_CLAIM_DAYS} days without a move from the other player, you may claim the win or call a draw.</>,
  ];
  if (mode === 'bastion') {
    return (
      <GameIntro
        open={open}
        what={<>Hold your lane against the same waves as the other player. Clear yours faster to take their ground: run out and you lose, and after wave {BASTION.waves} whoever holds more wins.</>}
        how={[
          ...shared,
          <><b>Ground.</b> You each start with {BASTION.ground}, and what one loses the other takes. The lane that finishes its wave sooner takes ground, more the bigger the gap. Whatever gets through your lane gives ground up: a whole wave is worth {BASTION.stake.wave} ({BASTION.stake.boss} with a warbeast), and every wave is worth more than the last.</>,
          <><b>Waves.</b> You see each one before it comes, and what beats it: armoured brutes want AP, swarms want Blast, the warbeast every {BASTION.cardsEvery}th wave wants Deadly.</>,
          <><b>Gold.</b> Between waves, put your units on your grid, level up what you have and build a mix. Whoever is behind gets extra gold. Defenders are back at their posts for the next wave.</>,
          <><b>Cards.</b> After every warbeast wave, pick one of three that makes one of your units better.</>,
          <><b>Raiders</b> ({SENDS.map((s) => s.name).join(', ')}) go into the other lane's next wave to slow it and break through. They cost gold, more as the waves grow, but raise your income for good.</>,
        ]}
      />
    );
  }
  return (
    <GameIntro
      open={open}
      what={<>Build posts that send out your units, push the battle line up the lane, bring down the enemy's three towers and then their castle.</>}
      how={[
        ...shared,
        <><b>Towers.</b> Each side has {MUSTER.towers.length}, and they fall in order: {MUSTER.towers.map((t) => `${t.name} (${t.hp} walls)`).join(', ')}. The nearer the castle, the harder they hit, and all of them hit harder every round. A tower that falls is gone for good and pays whoever destroyed it: {MUSTER.towers.map((t) => t.gold).join(', ')} gold. Between rounds you can pay to repair your front tower, for more each time.</>,
        <><b>Castles</b> have no guns, and can't be hurt until all three towers are down. Bring its walls down and you win.</>,
        <><b>Posts.</b> Each sends out one of your units {MUSTER.roundTime / MUSTER.every} times a round: first at the line, formed up as your yard is laid out (front plots in front), then as reserves from your front tower. A few militia march with every wave. Units walk through buildings, so nothing you build can block the way.</>,
        <><b>Immobile units</b> don't march. Build them in your yard, or on the two plots beside a tower that still stands. They fire at units only, and can be attacked once they are at the front or their tower is gone.</>,
        <><b>The line</b> moves up to {MUSTER.line.step}" a round towards whoever came out of the clash with less, but never past a standing tower. The further it is pushed into your half, the harder your army fights ({Math.round(MUSTER.line.home * 100)}% an inch), so lost ground can be won back.</>,
        <><b>Melee units</b> charge in, firing whatever guns they have on the way. Melee classes (Charger, Reaver, Phantom, Bulwark) have {Math.round((MUSTER.melee - 1) * 100)}% more wounds. Artillery hits towers and castles twice as hard.</>,
        <><b>Gold.</b> Every building adds {Math.round(MUSTER.perPost * 100)}% of what you've spent on it (levels too) to your income each round, and kills pay too. A treasury adds more, but each one costs more than the last.</>,
        <><b>Cards.</b> Every {MUSTER.cardsEvery} rounds, pick one of three that makes one of your units better.</>,
        <><b>The end.</b> From round {MUSTER.fury.from}, every hit lands harder. After round {MUSTER.rounds}, whoever has more towers standing wins, then more walls, then more kills.</>,
      ]}
    />
  );
}
