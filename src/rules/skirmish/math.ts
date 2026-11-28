// Arithmetic both players' devices agree on to the last bit. A match is stored as its inputs alone and replayed on each
// phone, so the sim uses only + - * / (exact in IEEE doubles on every JS engine) and these: no Math.sin, cos, sqrt,
// pow or hypot, which engines may round differently.

const PI = 3.141592653589793;

/** sin of an angle in degrees, by a Taylor series after folding into [-90°, 90°]. */
export function sinDeg(deg: number): number {
  let d = deg % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  if (d > 90) d = 180 - d;
  if (d < -90) d = -180 - d;
  const x = (d * PI) / 180;
  const x2 = x * x;
  // x - x³/3! + x⁵/5! - … to x²³: good to ~1e-16 on [-π/2, π/2].
  let term = x;
  let sum = x;
  for (let n = 1; n <= 11; n++) {
    term = (-term * x2) / ((2 * n) * (2 * n + 1));
    sum += term;
  }
  return sum;
}

export const cosDeg = (deg: number) => sinDeg(deg + 90);

/** Square root by Newton's method: the same answer everywhere. */
export function root(v: number): number {
  if (!(v > 0)) return 0;
  let g = v > 1 ? v / 2 : 1;
  for (let i = 0; i < 60; i++) {
    const n = (g + v / g) / 2;
    if (n === g) break;
    g = n;
  }
  return g;
}

/** mulberry32: a small seeded generator over 32-bit integers. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Two numbers into one seed. */
export const mix = (a: number, b: number) => (Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x27d4eb2f, 0xc2b2ae35)) >>> 0;

export const clamp = (n: number, lo: number, hi: number) => (n < lo ? lo : n > hi ? hi : n);
