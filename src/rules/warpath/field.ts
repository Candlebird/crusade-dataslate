import { rand, seedOf } from '../training/rng';
import { WARPATH } from './data';
import type { Enemy, Terrain, TerrainKind } from './types';

// The endless field: terrain laid a chunk at a time from the run's seed (the same chunk always looks the same), and a
// spatial hash over the enemies so targeting and crowding stay cheap with a thousand on the field.

const C = WARPATH.chunk;
/** The chunks of the field in play (one run's seed at a time), keyed by a number, and the last one asked for: a crowd
 *  stands in the same chunk or two, and asks for it thousands of times a step. */
const chunkCache = new Map<number, Terrain[]>();
let cacheSeed = NaN;
let lastX = NaN;
let lastY = NaN;
let lastChunk: Terrain[] = [];

/** The terrain in one chunk: 2–4 features of full OPR kinds, kept off the spawn point and far enough inside the chunk
 *  (7.6") that no feature reaches into the next, so a body only ever checks its own chunk. */
export function chunkTerrain(seed: number, cx: number, cy: number): Terrain[] {
  if (seed !== cacheSeed) {
    chunkCache.clear();
    cacheSeed = seed;
  } else if (cx === lastX && cy === lastY) return lastChunk;
  const key = cx * 0x2000000 + cy;
  lastX = cx;
  lastY = cy;
  const hit = chunkCache.get(key);
  if (hit) return (lastChunk = hit);
  const r = { rng: seedOf(`${seed}:${cx}:${cy}`) };
  const out: Terrain[] = [];
  const n = 2 + Math.floor(rand(r) * 3);
  for (let i = 0; i < n; i++) {
    const roll = rand(r);
    const kind: TerrainKind = roll < 0.3 ? 'block' : roll < 0.6 ? 'cover' : roll < 0.85 ? 'difficult' : 'dangerous';
    const x = (cx + 0.16 + rand(r) * 0.68) * C;
    const y = (cy + 0.16 + rand(r) * 0.68) * C;
    const rad = kind === 'block' ? 2 + rand(r) * 2.5 : 3 + rand(r) * 3.5;
    if (Math.hypot(x, y) < 12) continue;
    out.push({ kind, x, y, r: rad, icon: Math.floor(rand(r) * 4) });
  }
  if (chunkCache.size > 4000) chunkCache.clear();
  chunkCache.set(key, out);
  return (lastChunk = out);
}

/** Terrain within `pad` inches of a box. */
export function terrainNear(seed: number, x0: number, y0: number, x1: number, y1: number): Terrain[] {
  const out: Terrain[] = [];
  for (let cx = Math.floor(x0 / C); cx <= Math.floor(x1 / C); cx++)
    for (let cy = Math.floor(y0 / C); cy <= Math.floor(y1 / C); cy++) out.push(...chunkTerrain(seed, cx, cy));
  return out;
}

/** The terrain at a point (the first feature it stands in), if any. */
export function terrainAt(seed: number, x: number, y: number): Terrain | undefined {
  for (const t of chunkTerrain(seed, Math.floor(x / C), Math.floor(y / C))) {
    const dx = x - t.x;
    const dy = y - t.y;
    if (dx * dx + dy * dy < t.r * t.r) return t;
  }
  return undefined;
}

/** Is (x, y) in cover? */
export const inCover = (seed: number, x: number, y: number) => terrainAt(seed, x, y)?.kind === 'cover';

/** Squared distances are compared with this much to spare before the exact (slower) distance settles a close one. */
export const NEAR = 1 + 1e-9;

/** Push a body of radius `br` out of blocking terrain. */
export function unblock(seed: number, p: { x: number; y: number }, br: number): void {
  for (const t of chunkTerrain(seed, Math.floor(p.x / C), Math.floor(p.y / C))) {
    if (t.kind !== 'block') continue;
    const dx = p.x - t.x;
    const dy = p.y - t.y;
    const min = t.r + br;
    // Clear of it by a hair or more: no need for the exact distance.
    if (dx * dx + dy * dy > min * min * NEAR) continue;
    const d = Math.hypot(dx, dy);
    if (d < min) {
      const k = d > 1e-6 ? min / d : 1;
      p.x = t.x + (d > 1e-6 ? dx * k : min);
      p.y = t.y + (d > 1e-6 ? dy * k : 0);
    }
  }
}

/** Does a line from a to b pass through blocking terrain (for shots without Indirect)? */
export function blocked(seed: number, ax: number, ay: number, bx: number, by: number): boolean {
  const ts = terrainNear(seed, Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by));
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  for (const t of ts) {
    if (t.kind !== 'block') continue;
    const k = Math.max(0, Math.min(1, ((t.x - ax) * dx + (t.y - ay) * dy) / len2));
    if ((ax + dx * k - t.x) ** 2 + (ay + dy * k - t.y) ** 2 < (t.r * 0.8) ** 2) return true;
  }
  return false;
}

/** The ones that stay: the same list when none goes (most steps), so nothing is copied for nothing. */
export const keep = <T,>(xs: T[], ok: (x: T) => boolean): T[] => (xs.every(ok) ? xs : xs.filter(ok));

/** Buckets in the grid's table (a power of two). */
const BUCKETS = 4096;

/** A spatial hash over the enemies, rebuilt each step: linked lists in typed arrays. Two cells may share a bucket, so each
 *  body keeps its cell too. */
export class Grid {
  readonly cell: number;
  private heads = new Int32Array(BUCKETS);
  private next = new Int32Array(1024);
  private cellX = new Int32Array(1024);
  private cellY = new Int32Array(1024);
  private list: Enemy[] = [];

  constructor(cell = 4) {
    this.cell = cell;
    this.heads.fill(-1);
  }

  private bucket(cx: number, cy: number) {
    return (Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663)) & (BUCKETS - 1);
  }

  build(enemies: Enemy[]): void {
    this.heads.fill(-1);
    this.list = enemies;
    if (this.next.length < enemies.length) {
      this.next = new Int32Array(enemies.length * 2);
      this.cellX = new Int32Array(enemies.length * 2);
      this.cellY = new Int32Array(enemies.length * 2);
    }
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (e.hp <= 0 || e.emerge) continue;
      const cx = Math.floor(e.x / this.cell);
      const cy = Math.floor(e.y / this.cell);
      const b = this.bucket(cx, cy);
      this.cellX[i] = cx;
      this.cellY[i] = cy;
      this.next[i] = this.heads[b];
      this.heads[b] = i;
    }
  }

  /** Call `f` for each live enemy within `r` of (x, y); stop early if it returns true. */
  near(x: number, y: number, r: number, f: (e: Enemy, d2: number) => boolean | void): void {
    const c = this.cell;
    const r2 = r * r;
    const { heads, next, cellX, cellY, list } = this;
    const x1 = Math.floor((x + r) / c);
    const y0 = Math.floor((y - r) / c);
    const y1 = Math.floor((y + r) / c);
    for (let cx = Math.floor((x - r) / c); cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        for (let i = heads[this.bucket(cx, cy)]; i >= 0; i = next[i]) {
          if (cellX[i] !== cx || cellY[i] !== cy) continue;
          const e = list[i];
          if (e.hp <= 0) continue;
          const dx = e.x - x;
          const dy = e.y - y;
          const d2 = dx * dx + dy * dy;
          if (d2 <= r2 && f(e, d2)) return;
        }
      }
    }
  }

  /** Push `e` apart from the bodies it overlaps (the first `most` near it, to keep it cheap). */
  jostle(e: Enemy, most: number): void {
    const c = this.cell;
    const { x, y, size: r } = e;
    const r2 = r * r;
    const { heads, next, cellX, cellY, list } = this;
    const x1 = Math.floor((x + r) / c);
    const y0 = Math.floor((y - r) / c);
    const y1 = Math.floor((y + r) / c);
    let n = 0;
    for (let cx = Math.floor((x - r) / c); cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        for (let i = heads[this.bucket(cx, cy)]; i >= 0; i = next[i]) {
          if (cellX[i] !== cx || cellY[i] !== cy) continue;
          const o = list[i];
          if (o === e || o.hp <= 0) continue;
          const dx = o.x - x;
          const dy = o.y - y;
          const d2 = dx * dx + dy * dy;
          if (d2 > r2 || d2 < 1e-6) continue;
          const dd = Math.sqrt(d2);
          const min = (r + o.size) / 2;
          if (dd < min) {
            const push = ((min - dd) / dd) * 0.25;
            e.x += (e.x - o.x) * push;
            e.y += (e.y - o.y) * push;
          }
          if (++n >= most) return;
        }
      }
    }
  }

  /** The nearest live enemy within `r`, or the one with the most wounds (a sniper's pick). */
  pick(x: number, y: number, r: number, toughest = false, ok?: (e: Enemy) => boolean): Enemy | undefined {
    let best: Enemy | undefined;
    let score = Infinity;
    this.near(x, y, r, (e, d2) => {
      if (ok && !ok(e)) return;
      const s = toughest ? -e.hp : d2;
      if (s < score) { score = s; best = e; }
    });
    return best;
  }
}
