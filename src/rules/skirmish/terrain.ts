import { SKIRMISH } from './data';
import { clamp, rng, sinDeg } from './math';

// The ground: one byte a pixel, 1 for earth. All of it can be blown away; under it is water.

export interface Ground {
  w: number;
  h: number;
  solid: Uint8Array;
}

export function solidAt(g: Ground, x: number, y: number): boolean {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  if (xi < 0 || xi >= g.w || yi < 0 || yi >= g.h) return false;
  return g.solid[yi * g.w + xi] === 1;
}

/** Top of the ground in column x at or below `from`, or the field's height if there is none. */
export function surfaceY(g: Ground, x: number, from = 0): number {
  const xi = Math.floor(x);
  if (xi < 0 || xi >= g.w) return g.h;
  for (let y = Math.max(0, Math.floor(from)); y < g.h; y++) if (g.solid[y * g.w + xi]) return y;
  return g.h;
}

/** Blow a round hole; returns the box it touched, for redrawing. */
export function carve(g: Ground, cx: number, cy: number, r: number): [number, number, number, number] {
  const x0 = Math.max(0, Math.floor(cx - r));
  const x1 = Math.min(g.w - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r));
  const y1 = Math.min(g.h - 1, Math.ceil(cy + r));
  const r2 = r * r;
  for (let y = y0; y <= y1; y++) {
    const dy = y + 0.5 - cy;
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      if (dx * dx + dy * dy <= r2) g.solid[y * g.w + x] = 0;
    }
  }
  return [x0, y0, x1, y1];
}

function fillEllipse(g: Ground, cx: number, cy: number, rx: number, ry: number, v: 0 | 1) {
  for (let y = Math.max(0, Math.floor(cy - ry)); y <= Math.min(g.h - 1, Math.ceil(cy + ry)); y++) {
    const dy = (y + 0.5 - cy) / ry;
    for (let x = Math.max(0, Math.floor(cx - rx)); x <= Math.min(g.w - 1, Math.ceil(cx + rx)); x++) {
      const dx = (x + 0.5 - cx) / rx;
      if (dx * dx + dy * dy <= 1) g.solid[y * g.w + x] = v;
    }
  }
}

/** The kinds of field the second generator makes. */
export const FIELDS = ['Hills', 'Canyon', 'Mesas', 'Islands', 'Spires'] as const;
export type FieldKind = (typeof FIELDS)[number];

/** Which kind of field a seed gives (style 2 only). */
export const fieldKind = (seed: number): FieldKind => FIELDS[Math.floor(rng(seed ^ 0x2f6b1d3)() * FIELDS.length)];

/**
 * A field from a seed. Style 1 is the first generator, kept so games begun on it replay the same; style 2 picks a kind
 * of field (see FIELDS) and builds it mirrored, so neither side starts on better ground.
 */
export function makeGround(seed: number, style: 1 | 2 = 1): Ground {
  return style === 2 ? ruggedGround(seed) : classicGround(seed);
}

function fillCircle(g: Ground, cx: number, cy: number, rad: number, v: 0 | 1) {
  fillEllipse(g, cx, cy, rad, rad, v);
}

/** Fill a column from `top` down to the bottom. */
function column(g: Ground, x: number, top: number) {
  for (let y = Math.max(0, Math.floor(top)); y < g.h; y++) g.solid[y * g.w + x] = 1;
}

function ruggedGround(seed: number): Ground {
  const { w, h, water } = SKIRMISH;
  const r = rng(seed ^ 0x6d2b79f5);
  const kind = fieldKind(seed);
  const g: Ground = { w, h, solid: new Uint8Array(w * h) };
  const half = Math.ceil(w / 2);
  // The left half is built, then mirrored onto the right.
  const waves = [0, 1, 2].map((i) => ({ amp: [70, 34, 12][i] * (0.6 + r() * 0.7), f: [0.14, 0.33, 0.9][i] * (0.8 + r() * 0.5), p: r() * 360 }));
  const wave = (x: number) => waves.reduce((t, v) => t + v.amp * sinDeg(x * v.f + v.p), 0);
  const mid = h * (kind === 'Islands' ? 0.66 : 0.56);
  // Mesas: flat steps with cliffs between them.
  const steps: { to: number; top: number }[] = [];
  if (kind === 'Mesas') {
    let x = 0;
    while (x < half) {
      const wide = 90 + r() * 140;
      steps.push({ to: x + wide, top: h * (0.34 + r() * 0.3) });
      x += wide;
    }
  }
  // Islands: gaps of open water between stretches of land.
  const gaps: [number, number][] = [];
  if (kind === 'Islands') {
    const n = 1 + Math.floor(r() * 2);
    for (let i = 0; i < n; i++) {
      const c = half * (0.42 + (i / n) * 0.5 + r() * 0.08);
      gaps.push([c - 22 - r() * 20, c + 22 + r() * 20]);
    }
  }
  const tops: number[] = [];
  for (let x = 0; x < half; x++) {
    let top = mid + wave(x);
    if (kind === 'Hills') top = top * 0.6 + (Math.round(top / 36) * 36) * 0.4 - 10;
    if (kind === 'Mesas') {
      const st = steps.find((q) => x < q.to) ?? steps[steps.length - 1];
      top = st.top + wave(x) * 0.12;
    }
    if (kind === 'Islands' && gaps.some(([l, rr]) => x > l && x < rr)) top = water + 30;
    // Canyon: a deep cut at the middle, down to the water.
    if (kind === 'Canyon') {
      const c = (half - x) / 95;
      if (c < 1) top += (1 - c * c) * (water + 30 - top);
      top -= 30;
    }
    // The edges fall away into the water.
    const edge = x / 70;
    if (edge < 1) top += (1 - edge) * (water - top + 30);
    tops.push(clamp(top, h * 0.2, water + 40));
  }
  for (let x = 0; x < half; x++) column(g, x, tops[x]);
  const surf = (x: number) => tops[clamp(Math.floor(x), 0, half - 1)];

  // Spires: tall narrow rocks.
  if (kind === 'Spires') {
    const n = 2 + Math.floor(r() * 2);
    for (let i = 0; i < n; i++) {
      const x = half * (0.3 + r() * 0.62);
      const tall = 120 + r() * 140;
      const wide = 14 + r() * 12;
      const base = surf(x);
      for (let y = Math.max(0, Math.floor(base - tall)); y < base + 4 && y < h; y++) {
        const k = (y - (base - tall)) / tall;
        const hw = wide * (0.45 + k * 0.7);
        for (let xx = Math.floor(x - hw); xx <= x + hw; xx++) if (xx >= 0 && xx < half) g.solid[y * w + xx] = 1;
      }
      fillCircle(g, x, base - tall, wide * 0.5, 1);
    }
  }
  // Canyon: a natural bridge across the cut, more often than not, or a stepping stone.
  if (kind === 'Canyon') {
    const y = Math.min(surf(half - 110), surf(half - 140)) + 10 + r() * 30;
    if (r() < 0.65) {
      for (let x = half - 120; x < half; x++) {
        const sag = 10 * sinDeg(((x - (half - 120)) / 240) * 180);
        for (let yy = Math.floor(y + sag); yy < y + sag + 9; yy++) g.solid[yy * w + x] = 1;
      }
    } else {
      fillEllipse(g, half - 70, y + 20, 26, 9, 1);
    }
  }
  // Floating outcrops: cover, and high ground for whoever gets up there.
  const isles = (kind === 'Islands' ? 3 : 1) + Math.floor(r() * 2);
  for (let i = 0; i < isles; i++) {
    const x = half * (0.2 + r() * 0.75);
    const y = Math.max(40, Math.min(surf(x) - 90, h * (0.14 + r() * 0.24)));
    fillEllipse(g, x, y, 30 + r() * 50, 9 + r() * 10, 1);
    // A ragged underside.
    for (let k = 0; k < 3; k++) fillCircle(g, x + (r() - 0.5) * 50, y + 6 + r() * 6, 5 + r() * 7, 1);
  }
  // Overhangs: a ledge sticking out from a slope, hollowed beneath.
  const ledges = Math.floor(r() * 3);
  for (let i = 0; i < ledges; i++) {
    const x = half * (0.15 + r() * 0.75);
    const y = surf(x);
    const lw = 40 + r() * 30;
    const side = r() < 0.5 ? -1 : 1;
    const hw = 26 + r() * 16;
    if (y > water - 60) continue;
    fillEllipse(g, x, y - 6, lw, 9, 1);
    fillEllipse(g, x + side * 18, y + 18, hw, 14, 0);
  }
  // Tunnels and caves in the hills.
  const caves = 1 + Math.floor(r() * 3);
  for (let i = 0; i < caves; i++) {
    const x = half * (0.15 + r() * 0.75);
    const y = surf(x) + 40 + r() * 70;
    const rx = 34 + r() * 50;
    const ry = 12 + r() * 10;
    if (y < water - 40) fillEllipse(g, x, y, rx, ry, 0);
  }
  // Boulders on the ground: cover to hide behind or blow apart.
  const rocks = 2 + Math.floor(r() * 4);
  for (let i = 0; i < rocks; i++) {
    const x = half * (0.1 + r() * 0.85);
    const y = surf(x);
    const rad = 9 + r() * 14;
    if (y > water - 40) continue;
    fillCircle(g, x, y - rad * 0.6, rad, 1);
  }
  // A crown at the very middle, a high point between the sides, on some fields.
  if (kind !== 'Canyon' && kind !== 'Islands' && r() < 0.5) {
    const y = surf(half - 1);
    fillEllipse(g, half, y - 10, 60 + r() * 40, 34 + r() * 30, 1);
  }
  // Mirror: the right half is the left one turned round.
  for (let y = 0; y < h; y++) for (let x = half; x < w; x++) g.solid[y * w + x] = g.solid[y * w + (w - 1 - x)];
  return g;
}

/** The first generator: rolling hills, a few floating outcrops and caves. */
function classicGround(seed: number): Ground {
  const { w, h, water } = SKIRMISH;
  const r = rng(seed);
  const g: Ground = { w, h, solid: new Uint8Array(w * h) };
  const waves = [0, 1, 2, 3].map((i) => ({ amp: [90, 50, 26, 10][i] * (0.6 + r() * 0.6), f: [0.11, 0.27, 0.6, 1.4][i] * (0.8 + r() * 0.4), p: r() * 360 }));
  const mid = h * 0.56;
  for (let x = 0; x < w; x++) {
    let top = mid;
    for (const v of waves) top += v.amp * sinDeg(x * v.f + v.p);
    // A dip at the very middle more often than not, so the two sides look across open ground.
    const c = (x - w / 2) / (w * 0.12);
    top += 40 / (1 + c * c);
    // The edges fall away into the water.
    const edge = Math.min(x, w - 1 - x) / 70;
    if (edge < 1) top += (1 - edge) * (water - top + 30);
    top = clamp(top, h * 0.22, water + 40);
    for (let y = Math.floor(top); y < h; y++) g.solid[y * w + x] = 1;
  }
  // Floating outcrops: cover for whoever stands behind or on them.
  const isles = 3 + Math.floor(r() * 3);
  for (let i = 0; i < isles; i++) {
    const x = w * (0.12 + r() * 0.76);
    const y = h * (0.18 + r() * 0.22);
    fillEllipse(g, x, y, 40 + r() * 70, 12 + r() * 14, 1);
  }
  // Caves under the hills.
  const caves = 2 + Math.floor(r() * 3);
  for (let i = 0; i < caves; i++) {
    const x = w * (0.15 + r() * 0.7);
    const y = surfaceY(g, x) + 50 + r() * 60;
    if (y < water - 40) fillEllipse(g, x, y, 30 + r() * 40, 14 + r() * 12, 0);
  }
  return g;
}
