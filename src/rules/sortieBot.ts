import { readFileSync } from 'node:fs';
import type { CatalogBook, Unit } from '../model/types';
import { normalizeBook } from '../armyforge/book';
import type { SortieLength } from './downtimeData';
import { partyProblem } from './tasks';
import { autoStep, createRun, sizeUp, type SortieFightKind } from './sortie';
import { SORTIE_BOSSES } from './sortieStory';

// Test-only: plays Sortie runs on autopilot for the evenness probe (sortieEven.balance.test.ts), on sortiePool's worker
// threads. Never imported by the app.

/** One party sized up once (with its own dice), then sent on `runs` runs. */
export interface SortieJob { force: string; units: Unit[]; party: number; salt: number; runs: number; seed: number; length: SortieLength; tier?: number }
export interface SortieFightOut { row: number; kind: SortieFightKind; won: boolean; /** Share of the party's wounds left, before and after. */ from: number; to: number; rounds: number }
export interface SortieRunOut { won: boolean; fights: SortieFightOut[]; boons: string[]; end: string }
export interface SortieOut { force: string; party: number; salt: number; scale: Record<SortieFightKind, number>; ms: number; runs: SortieRunOut[] }

let book: CatalogBook | undefined;
const echoes = () => (book ??= normalizeBook(JSON.parse(readFileSync('armies/void-echoes.gf.json', 'utf8'))));

export function playSortieJob(j: SortieJob): SortieOut {
  const b = echoes();
  const boss = SORTIE_BOSSES[(j.party + j.salt * 5) % SORTIE_BOSSES.length].id;
  const t0 = performance.now();
  const scale = { fight: sizeUp(j.units, b, 'fight', undefined, j.salt), elite: sizeUp(j.units, b, 'elite', undefined, j.salt), boss: sizeUp(j.units, b, 'boss', boss, j.salt) };
  const ms = performance.now() - t0;
  const runs: SortieRunOut[] = [];
  for (let i = 0; i < j.runs; i++) {
    const run = createRun(j.units, j.seed + i * 7919 + j.party * 104729 + j.salt * 1299709, 'free', j.length, { tier: j.tier });
    run.boss = boss;
    run.scale = { ...scale };
    const left = () => {
      const ms2 = run.party.flatMap((m) => m.models);
      return ms2.reduce((n, m) => n + Math.max(0, m.hp), 0) / ms2.reduce((n, m) => n + m.max, 0);
    };
    const fights: SortieFightOut[] = [];
    let from = 1;
    let end = '';
    for (let k = 0; k < 40000 && !run.over; k++) {
      const was = run.combat;
      const hp = left();
      autoStep(run, b);
      if (run.combat && run.combat !== was) from = hp;
      const c = run.combat;
      if (c?.over && was === c) {
        fights.push({ row: run.row, kind: c.kind, won: c.over === 'won', from, to: left(), rounds: c.round });
        if (c.over !== 'won') end = `${c.over}:${c.kind}`;
      }
    }
    runs.push({ won: run.bossDown, fights, boons: run.boons.map((x) => `${x}:${run.boonTier?.[x] ?? ''}`), end });
  }
  return { force: j.force, party: j.party, salt: j.salt, scale, ms, runs };
}

/** A seeded party of three the force could send. */
export function sortiePartyOf(units: Unit[], seed: number): Unit[] | undefined {
  let x = seed >>> 0;
  const r = () => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) / 4294967296);
  const pool = units.filter((u) => u.status === 'active');
  if (pool.length < 3) return undefined;
  for (let tries = 0; tries < 50; tries++) {
    const left = [...pool];
    const pick = Array.from({ length: 3 }, () => left.splice(Math.floor(r() * left.length), 1)[0]);
    if (!partyProblem(pick)) return pick;
  }
  return undefined;
}
