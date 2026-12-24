import { describe, expect, it } from 'vitest';
import { newForce } from '../model/factory';
import { DEFAULT_SETTINGS, type Campaign, type Force, type Sector } from '../model/types';
import { emptyNexus, emptyNexusPick, type NexusPick } from './nexus';
import { BUILDINGS, NEXUS_ROUNDS, type GreatWorkId } from './nexusData';
import { attackTargets } from './orders';
import { claimable } from './movement';
import { defaultCounts, defaultMap, generateMap, rng } from './hexmap';
import { bankCap, build, buildBlock, factionBanked, productionSites } from './production';
import { claimableRounds, endRound, resolveRoundIncome, roundIncomeItems } from './rounds';
import { research, researchBlock } from './tech';
import { beginBlock, beginWork, payStage, stageBlock, workSites } from './greatWorkDeeds';
import { worksOf } from './greatWorks';
import { fieldCap } from './fieldCap';
import { forceTotals } from './engine';

// What players have left to spend over a campaign, played by the real round code: three factions with a sensible build
// order, how much they play aside. Great Works (nexusData.ts) are priced against it. Run it with and without them, and it
// prints the piles. Off-table income is a guess (PLAYERS), as are the fights: half are won and take a sector.

interface Player { games: number; rp: number; us: number; name: string }
const PLAYERS: Player[] = [
  { name: 'quiet (0-1 table battles a round)', games: 0.5, rp: 0, us: 0 },
  { name: 'usual (1 battle, some off-table play)', games: 1, rp: 1, us: 2 },
  { name: 'keen (2 battles, lots off-table)', games: 2, rp: 2, us: 4 },
];
const ROUNDS = 10;
const WANT = ['depot', 'barracks', 'refinery', 'logistics', 'observatory', 'walls', 'watchtower', 'tradeHub', 'training', 'medicae', 'beacon', 'echoWard', 'foundry', 'strategium', 'armoury', 'warpGate', 'listeningPost', 'mercHall', 'militia', 'spire'];

const WORK_ORDER: GreatWorkId[] = ['deepArray', 'starRoad', 'craneFleet', 'musterField', 'expeditionDock'];

function play(seed: string, works: boolean) {
  const rand = rng(seed);
  const c: Campaign = {
    id: 'c', name: 'T', updatedAt: '', sectors: [], log: [], round: 1, roundStarted: '2026-01-05',
    factions: PLAYERS.map((p, i) => ({ id: 'F' + i, name: p.name, player: '', color: '#fff' })),
  };
  c.sectors = c.factions.map((f) => ({ id: 'h' + f.id, name: 'Home ' + f.id, type: 'home', benefit: 'largeShardMine', owner: f.id, notes: '' }) as Sector);
  const m = defaultMap(3);
  generateMap(c, { cols: m.cols, rows: m.rows, seed, counts: defaultCounts(3), startingSectors: 3, replace: false });
  const forces: Force[] = PLAYERS.map((_, i) => ({ ...newForce(), startingSupply: 1000, umbraShards: 0, nexus: emptyNexus('F' + i) }));
  let n = 0;
  const id = () => 'x' + n++;
  const rows = PLAYERS.map(() => [] as { mat: number; full: number; us: number; rp: number; res: number; supply: number; over: number; earn: number; usEarn: number; held: number; stands: number; bank: number }[]);
  const points = PLAYERS.map(() => 1000);
  for (let r = 1; r <= ROUNDS; r++) {
    PLAYERS.forEach((p, i) => {
      const f = forces[i], fid = 'F' + i, fac = c.factions[i];
      const usBefore = f.umbraShards;
      // Income.
      const rounds = claimableRounds(c, f.nexus!, forces);
      if (rounds.length) {
        const items = rounds.flatMap((s) => roundIncomeItems(c, fid, s));
        const picks: Record<string, NexusPick> = {};
        for (const it of items) picks[it.key] = { ...emptyNexusPick(), roll: 1 + Math.floor(rand() * (it.kind === 'anomaly' ? 10 : 6)), choice: 'Hero' };
        resolveRoundIncome(f, c, rounds, items, picks, '', id);
      }
      f.nexus!.claimedRound = r - 1;
      // The week's battles: a battle's RP and match bonus, half of them won and a sector taken.
      const games = Math.floor(p.games) + (rand() < p.games % 1 ? 1 : 0);
      let supply = 0;
      for (let g = 0; g < games; g++) {
        f.umbraShards += g < NEXUS_ROUNDS.matchBonusMax ? NEXUS_ROUNDS.matchBonusUs : 0;
        f.ledger.push({ id: id(), date: '', label: '', rp: 1, supply: 0 });
        if (rand() < 0.5) {
          const worth = (s: Sector) => (s.type === 'planet' ? 0 : s.type === 'research' || s.type === 'anomaly' ? 1 : 2);
          const t = attackTargets(c, fid).filter((s) => s.type !== 'home' && s.type !== 'voidspawn').sort((a, b) => worth(a) - worth(b))[0];
          if (t) { t.owner = fid; delete t.bank; delete t.construction; delete t.guardian; }
        }
      }
      f.ledger.push({ id: id(), date: '', label: '', rp: p.rp, supply: 0 });
      f.umbraShards += p.us;
      // A step into open space.
      const free = attackTargets(c, fid).find(claimable);
      if (free && rand() < 0.7) free.owner = fid;
      const usEarn = f.umbraShards - usBefore;
      // Spending: Supply first with half its RP, then buildings and the units its Supply has room for.
      const cap = fieldCap(c);
      let rp = forceTotals(f, DEFAULT_SETTINGS).rp;
      while (rp > 0 && forceTotals(f, DEFAULT_SETTINGS).supplyLimit < cap) { f.ledger.push({ id: id(), date: '', label: '', rp: -1, supply: DEFAULT_SETTINGS.supplyPerRp }); rp--; }
      const limit = forceTotals(f, DEFAULT_SETTINGS).supplyLimit;
      if (limit > cap) { f.ledger.push({ id: id(), date: '', label: '', rp: 0, supply: cap - limit }); supply = limit - cap; fac.bank = (fac.bank ?? 0) + supply; }
      for (const w of WANT) { const b = BUILDINGS.find((x) => x.id === w)!; if (b.tier > 1 && !researchBlock(fac, w)) research(c, fid, w); }
      for (const s of c.sectors.filter((x) => x.owner === fid))
        for (const w of WANT) if (!buildBlock(s, w, f, c)) { build(c, s, w, f, '', id); break; }
      for (const s of productionSites(c, fid)) {
        // A unit costs 60 to 300 points: whole ones only, at one world.
        let left = Math.min(limit, cap) - points[i];
        while (left >= 100 && (s.bank ?? 0) >= 100) { s.bank! -= 100; points[i] += 100; left -= 100; }
      }
      if (works) {
        const next = worksOf(c, fid).find((w) => !stageBlock(c, fid, w.def.id, f));
        const begin = WORK_ORDER.find((w) => !beginBlock(c, fid, w, f));
        if (next) payStage(c, fid, next.def.id, f, '', id);
        else if (begin) beginWork(c, fid, begin, workSites(c, fid)[0].id, f, '', id);
      }
      rows[i].push({ stands: worksOf(c, fid).filter((w) => w.status === 'stands').length, bank: fac.bank ?? 0, mat: factionBanked(c, fid), full: productionSites(c, fid).reduce((t, s) => t + bankCap(s, c), 0), us: f.umbraShards, rp: forceTotals(f, DEFAULT_SETTINGS).rp, res: fac.research ?? 0,
        supply: Math.min(limit, cap), over: supply, earn: 0, usEarn, held: c.sectors.filter((s) => s.owner === fid).length });
    });
    const end = endRound(c, rand, '2026-01-05');
    PLAYERS.forEach((_, i) => { rows[i][r - 1].earn = end.production.filter((x) => x.sector.owner === 'F' + i).reduce((t, x) => t + x.gained, 0); });
  }
  return { rows, points };
}

describe('what players have left to spend', () => {
  it('piles up without Great Works, and much less with them', () => {
    const [plain, spent] = [false, true].map((works) => Array.from({ length: 40 }, (_, i) => play('eco' + i, works)));
    PLAYERS.forEach((p, i) => {
      const avg = (runs: typeof plain, r: number, k: keyof (typeof plain)[0]['rows'][0][0]) => Math.round(runs.reduce((t, x) => t + x.rows[i][r][k], 0) / runs.length * 10) / 10;
      console.log(p.name);
      for (const r of [2, 3, 4, 5, 7, 9]) {
        const was = `materials ${avg(plain, r, 'mat')} of ${avg(plain, r, 'full')} (+${avg(plain, r, 'earn')}), faction Supply ${avg(plain, r, 'bank')}, shards ${avg(plain, r, 'us')} (+${avg(plain, r, 'usEarn')}), rp ${avg(plain, r, 'rp')}, research ${avg(plain, r, 'res')}`;
        console.log(`  round ${r + 1}: ${was} | with Works: materials ${avg(spent, r, 'mat')}, faction Supply ${avg(spent, r, 'bank')}, shards ${avg(spent, r, 'us')}, ${avg(spent, r, 'stands')} standing, ${avg(spent, r, 'held')} held`);
      }
      // A quiet player affords them too, from round 6 to 9 on; nobody has them all half way through.
      expect(avg(spent, 9, 'stands')).toBeGreaterThanOrEqual(0.75);
      expect(avg(spent, 5, 'stands')).toBeLessThan(3);
      expect(avg(spent, 9, 'mat')).toBeLessThan(avg(plain, 9, 'mat'));
      expect(avg(spent, 9, 'us')).toBeLessThan(avg(plain, 9, 'us') * 0.75);
    });
  });
});
