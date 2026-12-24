import type { LogDice, LogLine } from './state';

// The battle in plain words: how the dice behind a log line added up, and what the last activation came to.

const isDefense = (d: LogDice) => d.label.endsWith(' Defense');
const isHit = (d: LogDice) => d.label.endsWith(' to hit');
const total = (ds: LogDice[], f: (d: LogDice) => number) => ds.reduce((s, d) => s + f(d), 0);

/** "12 shots, 6 hit, 3 got through"; "rolled 2, needed 4+" for Morale. Nothing when the dice add nothing to the line. */
export function explain(l: LogLine): string {
  const dice = l.dice ?? [];
  if (l.kind === 'morale') {
    const d = dice[0];
    if (!d?.need || !d.rolls.length) return '';
    const again = dice.find((x) => x.label === 'Fearless');
    return `rolled ${d.rolls[0]}, needed ${d.need}+${again ? `; Fearless rolled ${again.rolls[0]}, needed 4+` : ''}`;
  }
  if (!['shoot', 'melee', 'ability', 'spell'].includes(l.kind)) return '';
  const hit = dice.filter(isHit), def = dice.filter(isDefense);
  const bits: string[] = [];
  if (hit.length) {
    const n = total(hit, (d) => d.rolls.length), ok = total(hit, (d) => d.ok);
    bits.push(`${n} ${l.kind === 'shoot' ? 'shot' : 'blow'}${n === 1 ? '' : 's'}, ${ok || 'none'} hit`);
  } else if (def.length) {
    const n = total(def, (d) => d.rolls.length);
    bits.push(`${n} hit${n === 1 ? '' : 's'}`);
  }
  if (def.length) {
    const rolled = total(def, (d) => d.rolls.length), held = total(def, (d) => Math.max(0, d.ok));
    // Blast and the like turn one hit into several.
    if (hit.length && rolled > total(hit, (d) => d.ok)) bits.push(`${rolled} hits in all`);
    bits.push(rolled - held > 0 ? `${rolled - held} got through` : 'all saved');
  }
  const ignored = total(dice.filter((d) => /ignores wounds$|shield$/.test(d.label)), (d) => d.ok);
  if (ignored) bits.push(`${ignored} ignored`);
  return bits.join(', ');
}

/** The lines that tell what an activation came to: its blows, spells, Morale and markers, or else its move. */
export function tellingLines(lines: LogLine[]): LogLine[] {
  const told = lines.filter((l) => l.kind !== 'deploy' && l.kind !== 'info' && l.kind !== 'round');
  const big = told.filter((l) => l.kind !== 'move');
  return big.length ? big : told.slice(-1);
}
