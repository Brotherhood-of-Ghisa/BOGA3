// A seeded pseudo-random generator (mulberry32): the same seed gives the same
// numbers on every machine, so a printed seed replays a run exactly.

export type Random = {
  /** A float in [0, 1). */
  next: () => number;
  /** An integer in [0, n). */
  int: (n: number) => number;
  /** One item of a non-empty list. */
  pick: <T>(items: readonly T[]) => T;
};

const MAX_SEED = 0xffffffff;

/** A seed is an integer in [0, 2^32): what the suite prints and accepts. */
export const parseSeed = (value: string): number => {
  const seed = Number(value);
  if (!/^[0-9]+$/.test(value.trim()) || !Number.isSafeInteger(seed) || seed > MAX_SEED) {
    throw new Error(`a seed is an integer from 0 to ${MAX_SEED}, got "${value}"`);
  }
  return seed;
};

export const createRandom = (seed: number): Random => {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number): number => {
    if (!Number.isInteger(n) || n < 1) throw new Error(`int() needs a positive integer bound, got ${n}`);
    return Math.floor(next() * n);
  };
  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) throw new Error('pick() needs a non-empty list');
    return items[int(items.length)];
  };
  return { next, int, pick };
};
