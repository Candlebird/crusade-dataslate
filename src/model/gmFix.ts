/**
 * The GM fixing another player's force. A switch (off after every reload) lets the GM change one force; who owns it
 * never changes, and what was changed is written in that force's own log, in one line for each time it is switched on.
 */
import { useSyncExternalStore } from 'react';
import type { Force, RpEntry, Unit } from './types';
import { supplyLimit } from '../rules/detachments';

/** Forces the switch is on for: the force as it was, and the log line written so far. */
const fixing = new Map<string, { was: Force; line: string }>();
const listeners = new Set<() => void>();
const TOUCHED_KEY = 'crusade-dataslate:gm-fixes';

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const onGmFix = subscribe;

/** Is the GM fixing this force at the moment? */
export const gmFixing = (forceId: string): boolean => fixing.has(forceId);

/** Switch it on (with the force as it is now) or off. */
export function setGmFixing(force: Force, on: boolean, id: () => string = () => crypto.randomUUID()): void {
  if (on === fixing.has(force.id)) return;
  if (on) fixing.set(force.id, { was: structuredClone(force), line: id() });
  else fixing.delete(force.id);
  listeners.forEach((l) => l());
}

export const useGmFixing = (forceId: string): boolean => useSyncExternalStore(subscribe, () => fixing.has(forceId));

/** Forces with a fix that may not have reached the campaign yet: they stay writable until it has. */
function readTouched(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(TOUCHED_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
let touched: Set<string> | undefined;
const fixes = () => (touched ??= new Set(readTouched()));
function keepTouched() {
  try {
    localStorage.setItem(TOUCHED_KEY, JSON.stringify([...fixes()]));
  } catch {
    // It still counts until this page is closed.
  }
}

/** May the GM's device send changes to this force: being fixed, or a fix still on its way? */
export const gmMayWrite = (forceId: string): boolean => fixing.has(forceId) || fixes().has(forceId);
export const unsentFixes = (): string[] => [...fixes()].filter((id) => !fixing.has(id));
/** The fixes to this force are in the campaign. */
export function fixArrived(forceId: string): void {
  if (fixes().delete(forceId)) keepTouched();
}

/** The sync brought in the player's own changes: what the GM does from here on goes in a new line. */
export function fixGoesOn(force: Force, id: () => string = () => crypto.randomUUID()): void {
  if (fixing.has(force.id)) fixing.set(force.id, { was: structuredClone(force), line: id() });
}

const GM_LINE = 'GM fix: ';
const PARTS = 6;

const num = (name: string, a: number, b: number) => (a === b ? [] : [`${name} ${a} to ${b}`]);
const text = (name: string, a: string | undefined, b: string | undefined) => ((a ?? '') === (b ?? '') ? [] : [b ? `${name} to ${b}` : `${name} removed`]);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const names = (l: { name: string }[] | undefined) => (l ?? []).map((x) => x.name);

/** "gained X", "lost Y" for a list of named things. */
function listed(a: string[], b: string[]): string[] {
  const minus = (x: string[], y: string[]) => {
    const left = [...y];
    return x.filter((v) => {
      const i = left.indexOf(v);
      if (i >= 0) left.splice(i, 1);
      return i < 0;
    });
  };
  return [...minus(b, a).map((n) => `gained ${n}`), ...minus(a, b).map((n) => `lost ${n}`)];
}

/** The rest is only named, not spelled out. */
const NAMED: [keyof Force | keyof Unit, string][] = [
  ['description', 'description'], ['notes', 'notes'], ['image', 'picture'], ['emblem', 'emblem'], ['portrait', 'emblem'], ['armyLink', 'army link'],
  ['lists', 'army lists'], ['battleLog', 'battle log'], ['relicVault', 'relic vault'], ['nexus', 'war record'], ['feats', 'feats'],
  ['weapons', 'weapons'], ['rules', 'rules'], ['category', 'category'], ['size', 'size'], ['quirks', 'habits'], ['title', 'title'],
];
const named = <T extends object>(a: T, b: T) => NAMED.filter(([k]) => !same(a[k as keyof T], b[k as keyof T])).map(([, name]) => name);

const unitName = (u: Unit) => u.name || u.unitType;

function unitFix(a: Unit, b: Unit): string[] {
  const out = [
    ...text('renamed', a.name, b.name),
    ...num('XP', a.xp, b.xp), ...num('kills', a.kills, b.kills), ...num('battles', a.battles, b.battles), ...num('points', a.points, b.points),
    ...(a.status === b.status ? [] : [b.status]),
    ...listed(names(a.upgrades), names(b.upgrades)), ...listed(names(a.scars), names(b.scars)), ...listed(names(a.relics), names(b.relics)),
    ...named(a, b),
  ];
  return out.length || same(a, b) ? out : ['details'];
}

/** What changed between two copies of a force, in short plain phrases. */
export function whatChanged(was: Force, now: Force): string[] {
  const out: string[] = [];
  const rp = (f: Force) => f.ledger.reduce((n, e) => n + e.rp, 0);
  out.push(...num('RP', rp(was), rp(now)), ...num('Supply limit', supplyLimit(was), supplyLimit(now)), ...num('Umbra Shards', was.umbraShards, now.umbraShards));
  out.push(...num('battles', was.battles, now.battles), ...num('wins', was.wins, now.wins));
  out.push(...text('name', was.name, now.name), ...text('faction', was.faction, now.faction), ...text('player', was.player, now.player));
  for (const u of now.units) {
    const old = was.units.find((x) => x.id === u.id);
    if (!old) out.push(`added ${unitName(u)}`);
    else {
      const d = unitFix(old, u);
      if (d.length) out.push(`${unitName(old)}: ${d.join(', ')}`);
    }
  }
  for (const u of was.units) if (!now.units.some((x) => x.id === u.id)) out.push(`removed ${unitName(u)}`);
  out.push(...named(was, now));
  if (!out.length && !same({ ...was, updatedAt: '' }, { ...now, updatedAt: '' })) out.push('details');
  return out;
}

/** The force changed while it is being fixed: stamp it and bring its log line up to date. */
export function noteGmFix(f: Force, date: string, at: string): void {
  const fix = fixing.get(f.id);
  if (!fix) return;
  const rest = f.ledger.filter((e) => e.id !== fix.line);
  const changed = whatChanged(fix.was, { ...f, ledger: rest });
  const label = GM_LINE + (changed.length > PARTS ? `${changed.slice(0, PARTS).join('; ')}; and ${changed.length - PARTS} more` : changed.join('; '));
  const entry: RpEntry = { id: fix.line, date, label, rp: 0, supply: 0 };
  f.ledger = changed.length ? [...rest, entry] : rest;
  f.updatedAt = at;
  fixes().add(f.id);
  keepTouched();
}
