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
      what={<>Build posts that send out your units, push the battle line back and bring down the enemy castle. After round {MUSTER.rounds}, the castle with more of its walls left wins.</>}
      how={[
        ...shared,
        <><b>Posts.</b> Each sends out one of your units twice a round: first at the line, formed up as your yard is laid out (front plots in front), then again from the post as reserves. Immobile units go up as towers instead.</>,
        <><b>The line</b> moves up to {MUSTER.line.step}" towards whoever came out of the clash with less, and what is left of the winner raids the castle. Then both armies stand down. The further it is pushed into your half, the harder your army fights ({Math.round(MUSTER.line.home * 100)}% an inch) and the nearer your castle's guns are, so lost ground can be won back.</>,
        <><b>Gold.</b> Every post and tower adds {Math.round(MUSTER.perPost * 100)}% of what you've spent on it (levels too) to your income each round, and kills pay too. A treasury adds more, but each one costs more than the last.</>,
        <><b>Cards.</b> Every {MUSTER.cardsEvery} rounds, pick one of three that makes one of your units better.</>,
        <><b>Castles.</b> Only towers and the castle can be attacked. The castle's guns hit harder every round, and Artillery hits towers and castles twice as hard. Melee classes (Charger, Reaver, Phantom, Bulwark) have {Math.round((MUSTER.melee - 1) * 100)}% more wounds.</>,
        <>From round {MUSTER.fury.from}, every hit lands harder. If the walls are level at the end, whoever has won more in kills wins.</>,
      ]}
    />
  );
}
