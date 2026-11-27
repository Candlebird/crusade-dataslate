import { it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import type { AppState, CatalogBook, Force } from '../../model/types';
import { botInput, botPick, heroesOf, newRun, step } from './sim';
import { choose } from './levels';
import { bossesOf } from './bank';
import { WARPATH } from './data';
import { heroMaxHp } from './mods';

// WARPATH_TUNE: JSON deep-merged into the tuning, e.g. {"hero":{"iframes":0.3}}.
const merge = (a: any, b: any) => { for (const k in b) typeof b[k] === 'object' && b[k] ? merge(a[k], b[k]) : (a[k] = b[k]); };
if (process.env.WARPATH_TUNE) merge(WARPATH, JSON.parse(process.env.WARPATH_TUNE));

// Scratch probe (not committed): one live force (WARPATH_FORCE index) from WARPATH_LIVE, bot-played to WARPATH_MAX s.
const file = process.env.WARPATH_LIVE ?? '';
const SEEDS = (process.env.WARPATH_SEEDS ?? 'a,b').split(',');
const MAX = Number(process.env.WARPATH_MAX ?? 1920);
const FI = Number(process.env.WARPATH_FORCE ?? 0);

it.skipIf(!existsSync(file))('live force', () => {
  const s = JSON.parse(readFileSync(file, 'utf8')) as AppState;
  const books = s.books as CatalogBook[];
  const forces = (s.forces as Force[]).filter((f) => f.units.length && heroesOf(f).length);
  const f = forces[FI];
  if (!f) return;
  const themes = process.env.WARPATH_THEMES === 'echo' ? [books.find((b) => /echo/i.test(b.name))!] : [books.find((b) => /echo/i.test(b.name)), books.find((b) => /armada/i.test(b.name))].filter(Boolean) as CatalogBook[];
  const rows: string[] = [];
  for (const theme of themes) {
    for (const mode of (process.env.WARPATH_MODES === 'all' ? ['normal', 'hard'] : ['normal']) as ('normal' | 'hard')[]) {
      for (const seed of mode === 'hard' ? SEEDS.slice(0, 1) : SEEDS) {
        const r = newRun({ force: f, heroId: heroesOf(f)[0].id, books, campaign: s.campaign, mode, date: '2026-11-04', seed, theme });
        r.auto = true;
        if (process.env.WARPATH_META) { r.meta = JSON.parse(process.env.WARPATH_META); r.maxHp = r.hp = heroMaxHp(r); r.queued += r.meta!.orders ? 2 : 0; }
        let lowHp = 1;
        const hpAt: string[] = [];
        let next = 300;
        while (r.phase !== 'over' && r.t < MAX) {
          if (r.phase === 'card') { choose(r, botPick(r)); continue; }
          step(r, botInput(r));
          lowHp = Math.min(lowHp, r.hp / r.maxHp);
          if (r.t >= next) { hpAt.push(`${Math.round(lowHp * 100)}`); next += 300; lowHp = 1; }
        }
        rows.push(`${f.name.slice(0, 22).padEnd(22)} ${theme.name.slice(0, 12).padEnd(12)} ${mode.padEnd(6)} ${seed} fell=${r.phase === 'over' ? (r.t / 60).toFixed(1) + 'm' : '-'.padEnd(5)} b${bossesOf(r)} L${r.lordKills} lv${r.level} sq${r.squads.length} k${r.kills} en${r.enemies.length} lowHp/5m ${hpAt.join(',')}`);
      }
    }
  }
  console.log('ROWS\n' + rows.join('\n'));
}, 3_600_000);
