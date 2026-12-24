import { SORTIE } from './downtimeData';
import {
  active, barrageOf, boonCover, bossOf, drawsFire, chargeReach, distOf, echoAbility, echoBest, echoShots, expect, fieldOf, frontOf, fury, gunReach, hpOf, impactGuns, intentOf, listText, maxOf, moreAttacks,
  retarget, slotOf, SLOTS, sourceOf, squadByKey, standing, strikeMul,
  type SortieBlow, type SortieCombat, type SortieFx, type SortieIntentKind, type SortieModel, type SortieRun, type SortieSkill, type SortieSquad,
} from './sortie';

// A Sortie fight in words, for the player: what each Echo is about to do, what an order would do, what just happened, and
// why the fight was won or lost. It reads the fight and rolls nothing. Everything said here is worked out from the same
// odds the dice use (forecasts) or was written down as it happened (SortieCombat.facts, fx and meter).

const s1 = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

type Gun = SortieSquad['models'][number]['guns'][number];

/**
 * Wounds an attack that averages `n` does on average to a target that can take only `room`. (Not just the smaller of the
 * two: near the limit the lucky rolls are cut short and the unlucky ones aren't.) The normal curve, closely enough.
 */
export function capped(n: number, room: number): number {
  if (n <= 0 || room <= 0) return 0;
  const sd = Math.sqrt(1.5 * n);
  const z = (n - room) / sd;
  const under = 1 / (1 + Math.exp(-1.702 * z));
  const over = (n - room) * under + sd * 0.3989 * Math.exp((-z * z) / 2);
  return Math.max(0, Math.min(n, room, n - over));
}

/** About how many wounds an attack would do: never more than the target has left, nor than an Echo may deal in a turn. */
function about(run: SortieRun, att: SortieSquad, def: SortieSquad, guns: Gun[], melee: boolean, dist: number): number {
  const c = run.combat!;
  // The target as it stands: Deadly is wasted on models nearly dead, shaken models save worse, and boons save better.
  const up = active(def);
  const mean = (of: (m: SortieModel) => number) => up.reduce((x, m) => x + of(m), 0) / Math.max(1, up.length);
  const left = mean((m) => m.hp);
  const now: SortieSquad = {
    // (Its fallen models and full wounds stay in the count: Finish Them asks if it is at half strength.)
    ...def, models: def.models.map((m) => ({ ...m, max: Math.max(m.max, left) })),
    defense: def.defense + mean((m) => (m.shaken ? 1 : 0) - (def.echo ? 0 : boonCover(run, def, m, melee))),
  };
  // (`expect` counts the party's melee cut already.)
  const mul = fury(c, att) * (att.echo ? 1 : strikeMul(run, att, { melee, guns, dist }) / (melee ? SORTIE.meleeCut : 1));
  // Extra attacks from boons are added after every multiplier, so take the multipliers off them first.
  const each = Math.max(0.01, att.atkBonus * mul * (melee && !att.echo ? SORTIE.meleeCut : 1));
  const all = guns.map((g) => ({ ...g, deadly: Math.min(g.deadly, left), attacks: g.attacks + moreAttacks(run, att, g, melee) / each }));
  const n = expect(run, att, all, now, dist, melee) * mul;
  const cap = att.echo ? Math.max(1, Math.floor(maxOf(def) * SORTIE.burstCap)) : Infinity;
  return capped(n, Math.min(cap, hpOf(def) + def.shield));
}
/** The models that would act: shaken ones only steady themselves. */
export const steady = (s: SortieSquad) => active(s).filter((m) => !m.shaken);
const bladesOf = (ms: SortieModel[]) => ms.flatMap((m) => m.guns.filter((g) => g.melee));
const blades = (s: SortieSquad) => steady(s).flatMap((m) => m.guns.filter((g) => g.melee));

export interface Foresight { kind: SortieIntentKind; /** What it means to do, and to whom. */ text: string; /** About how many wounds it would do. */ dmg?: number; /** The party unit it means, or most likely means. */ at?: string }

/** What an Echo squad would do if its turn came now. */
export function foresee(run: SortieRun, e: SortieSquad): Foresight {
  const c = run.combat!;
  const kind = intentOf(run, e);
  const front = frontOf(c);
  if (kind === 'waiting') return { kind, text: 'Waiting in ambush' };
  if (kind === 'shaken') return { kind, text: e.status.stun !== undefined && e.status.stun >= c.round ? 'Stunned: loses its turn' : 'Shaken: steadies itself' };
  if (kind === 'advance') return { kind, text: 'Moves closer' };
  if (kind === 'ability') {
    const ab = echoAbility(run, e)!;
    const src = sourceOf(e, ab);
    const does = ab === 'heal' ? 'mends itself' : ab === 'shield' ? 'raises a shield'
      : ab === 'field' ? `${fieldOf(e) === 'slow' ? 'slows' : 'dazes'} one of your units` : `${barrageOf(e).hits} hits on one of your units`;
    // One model sees to it; the others attack as well.
    const b = echoBest(run, e, steady(e).slice(1));
    if (!b || !front) return { kind, text: `${src}: ${does}` };
    if (b.melee) return { kind, text: `${src}: ${does}, and the rest fight the Front`, dmg: about(run, e, front, bladesOf(steady(e).slice(1)), true, 1), at: front.key };
    const rest = volleyOf(run, e, steady(e).slice(1));
    return { kind, text: `${src}: ${does}, and the rest shoot`, dmg: rest.dmg };
  }
  if ((kind === 'melee' || kind === 'charge') && front) {
    const guns = kind === 'charge' ? [...impactGuns(e), ...blades(e)] : blades(e);
    return { kind, text: `${kind === 'charge' ? 'Charges' : 'Fights'} the Front`, dmg: about(run, e, front, guns, true, 1), at: front.key };
  }
  const { list, dmg } = volleyOf(run, e, steady(e));
  if (!list.length) return { kind, text: 'Shoots' };
  return {
    kind, at: list[0].t.key, dmg,
    text: list.length === 1 ? `Shoots the ${SLOTS[slotOf(list[0].t)]}` : `Shoots, most likely the ${SLOTS[slotOf(list[0].t)]}`,
  };
}

/** Where some of an Echo squad's models would shoot, likeliest first: each picks a unit in reach, the Front most often. */
function volleyOf(run: SortieRun, e: SortieSquad, ms: SortieModel[]) {
  const by = new Map<SortieSquad, { odds: number; dmg: number }>();
  for (const m of ms) {
    const reached = echoShots(run, e, m);
    const drawn = reached.filter((x) => drawsFire(run, x.t));
    const shots = drawn.length ? drawn : reached;
    const all = shots.reduce((n, x) => n + (SORTIE.aim[slotOf(x.t)] ?? 1), 0);
    for (const x of shots) {
      const p = (SORTIE.aim[slotOf(x.t)] ?? 1) / all;
      const b = by.get(x.t) ?? { odds: 0, dmg: 0 };
      by.set(x.t, { odds: b.odds + p, dmg: b.dmg + p * about(run, e, x.t, x.guns, false, distOf(e) + slotOf(x.t)) });
    }
  }
  const list = [...by].map(([t, x]) => ({ t, ...x })).sort((x, y) => y.odds - x.odds);
  return { list, dmg: list.reduce((n, x) => n + x.dmg, 0) };
}

/** About how many wounds an order would do to a target (null for one that does none). */
export function outlook(run: SortieRun, me: SortieSquad, sk: SortieSkill, key: string): number | null {
  const c = run.combat!;
  const t = squadByKey(c, key);
  if (!t || !standing(t) || !steady(me).length) return null;
  if (sk.kind === 'charge') {
    if (distOf(t) > chargeReach(run, me)) return null;
    // (As a unit that has charged this round: Jump Packs at Legendary and Onslaught give it +1 to hit.)
    return about(run, { ...me, chargedAt: c.round }, t, [...impactGuns(me), ...blades(me)], true, 1);
  }
  if (sk.kind !== 'weapon') return null;
  if (sk.melee) return about(run, me, t, blades(me), true, 1);
  const guns = steady(me).flatMap((m) => m.guns.filter((g) => !g.melee && retarget(run, key, gunReach(run, me, g)) === t));
  return guns.length ? about(run, me, t, guns, false, distOf(t) + slotOf(me)) : null;
}

const nameOf = (c: SortieCombat, key?: string) => (key ? squadByKey(c, key)?.name : undefined);

/** One blow in words: "Fang Swarms hit Battle Brothers: 3 wounds, 1 model down". */
export function blowText(c: SortieCombat, f: SortieFx): string {
  const to = nameOf(c, f.to) ?? 'its target';
  const from = nameOf(c, f.from) ?? 'Someone';
  if (f.mended) return f.from === f.to ? `${to}: ${s1(f.mended, 'wound')} mended` : `${from} on ${to}: ${s1(f.mended, 'wound')} mended`;
  const echo = !!squadByKey(c, f.to)?.echo;
  const after = [
    f.dmg ? s1(f.dmg, 'wound') : f.hits ? 'all saved' : 'missed',
    f.gone ? 'destroyed' : f.down ? `${s1(f.down, echo ? 'Echo' : 'model', echo ? 'Echoes' : 'models')} down` : '',
    f.routed ? 'broken and fleeing' : f.shaken ? 'shaken' : '',
  ].filter(Boolean).join(', ');
  return f.sure ? `${f.why} on ${to}: ${after}` : `${from}${f.why ? ` (${f.why})` : ''} on ${to}: ${after}`;
}

/** What the latest turn did: its blows in words, or, if it struck no one, its last line in the log. */
export function lastTurn(run: SortieRun): { key: string; echo: boolean; lines: string[]; fx: SortieFx[] } | null {
  const c = run.combat;
  const s = c?.last && squadByKey(c, c.last.key);
  if (!c?.last || !s) return null;
  const fx = (c.fx ?? []).filter((f) => f.n > c.last!.fx);
  const said = c.log.slice(c.last.log).filter((l) => !l.text.startsWith('▸') && !l.text.startsWith('—'));
  return { key: s.key, echo: !!s.echo, fx, lines: fx.length ? fx.map((f) => blowText(c, f)) : said.length ? [said[0].text] : [] };
}

export type ReportIcon = 'hit' | 'hurt' | 'most' | 'lost' | 'fled' | 'safe' | 'left';
export interface ReportLine { icon: ReportIcon; head: string; text: string; tone: 'good' | 'bad' | 'info' }
export interface FightReport { title: string; how: string; won: boolean; lines: ReportLine[] }

/** Why a finished fight went as it did, from what was written down while it was fought. */
export function fightReport(run: SortieRun): FightReport | null {
  const c = run.combat;
  if (!c?.over) return null;
  const facts = c.facts ?? {};
  const won = c.over === 'won';
  const lines: ReportLine[] = [];
  const blow = (b: SortieBlow) => `${nameOf(c, b.by)}${b.why ? ` (${b.why})` : ''} on ${nameOf(c, b.to)}: ${s1(b.dmg, 'wound')} in round ${b.round}.`;
  const rows = (xs: SortieSquad[]) => xs.map((s) => ({ s, n: c.meter?.[s.key]?.dealt ?? 0 })).filter((x) => x.n).sort((a, b) => b.n - a.n);
  const mine = rows(c.party);
  const foes = rows(c.enemies);
  const taken = c.party.reduce((n, p) => n + (c.meter?.[p.key]?.taken ?? 0), 0);

  if (facts.best?.mine) lines.push({ icon: 'hit', head: 'Your biggest hit', text: blow(facts.best.mine), tone: 'good' });
  if (mine.length) {
    const all = mine.reduce((n, x) => n + x.n, 0);
    lines.push({ icon: 'most', head: 'Most damage', text: `${mine[0].s.name}, ${mine[0].n} of the party’s ${s1(all, 'wound')}.`, tone: 'good' });
  }
  if (facts.best?.foe) lines.push({ icon: 'hurt', head: 'Worst hit taken', text: blow(facts.best.foe), tone: 'bad' });
  if (foes.length && (!won || foes[0].n * 2 >= taken)) lines.push({ icon: 'hurt', head: 'Most dangerous', text: `${foes[0].s.name} dealt ${foes[0].n} of the ${s1(taken, 'wound')} you took.`, tone: 'bad' });

  // Who was lost, and to what. (A unit that came in already wiped out has nothing written down, and isn't this fight's loss.)
  let whole = true;
  for (const p of c.party) {
    const fell = (facts.fallen ?? []).filter((f) => f.key === p.key).sort((a, b) => b.n - a.n);
    // One that got back up after falling isn't lost.
    const down = Math.min(fell.reduce((n, f) => n + f.n, 0), p.models.filter((m) => m.hp <= 0).length);
    const out = standing(p) ? undefined : facts.out?.filter((o) => o.key === p.key).pop();
    if (!down && !out) continue;
    whole = false;
    const by = [...new Set(fell.map((f) => nameOf(c, f.by) ?? f.why).filter((x): x is string => !!x))];
    const to = by.length ? ` to ${listText(by)}` : '';
    if (out) {
      const who = nameOf(c, out.by) ?? out.why;
      lines.push(out.how === 'rout'
        ? { icon: 'fled', head: `${p.name} fled`, text: `Failed a morale test in round ${out.round}${who ? ` against ${who}` : ''}${down ? `, after losing ${s1(down, 'model')}${to}` : ''}.`, tone: 'bad' }
        : { icon: 'lost', head: `${p.name} lost`, text: `${p.models.length > 1 ? 'Wiped out' : 'Fell'} in round ${out.round}${who ? `, the last blow from ${who}` : ''}.`, tone: 'bad' });
    } else lines.push({ icon: 'lost', head: p.name, text: `Lost ${down} of ${s1(p.models.length, 'model')}${to}.`, tone: 'bad' });
  }
  if (whole && won && c.facts) lines.push({ icon: 'safe', head: 'No losses', text: 'Not one model fell.', tone: 'good' });

  const fled = (facts.out ?? []).filter((o) => o.how === 'rout' && squadByKey(c, o.key)?.echo);
  if (fled.length) lines.push({ icon: 'fled', head: 'Echoes that broke', text: `${listText(fled.map((o) => `${nameOf(c, o.key)} (round ${o.round})`))}.`, tone: 'good' });
  if (!won) {
    const left = c.enemies.filter((e) => standing(e));
    if (left.length) lines.push({ icon: 'left', head: 'Still standing', text: `${listText(left.map((e) => `${e.key === c.lord ? bossOf(run).name : e.name} (${hpOf(e)} of ${s1(maxOf(e), 'wound')}${e.arrives ? ', not yet arrived' : ''})`))}.`, tone: 'info' });
  }
  const rounds = `in ${s1(c.round, 'round')}`;
  return {
    won, lines,
    title: won ? 'Fight won' : 'Fight lost',
    how: won ? `The Echoes are gone, ${rounds}: ${c.kills} destroyed${fled.length ? `, ${s1(fled.length, 'squad')} fled` : ''}.` : c.over === 'broke' ? `The last of the party broke and fled, ${rounds}.` : `The whole party was wiped out, ${rounds}.`,
  };
}

