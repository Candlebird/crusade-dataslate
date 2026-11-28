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

/** A field from a seed: rolling hills, a few floating outcrops and caves. Both halves get the same kind of ground. */
export function makeGround(seed: number): Ground {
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
