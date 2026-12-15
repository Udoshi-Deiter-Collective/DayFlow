/**
 * Injected time and entropy ports.
 *
 * WH-014 / ENG-06: the engine must produce a byte-identical layout from an identical
 * signal history and profile. That is only possible if the clock and the random source
 * are arguments rather than ambient globals. tools/grit/no-ambient-clock.grit makes
 * reaching for Date.now() or Math.random() inside this package a lint error.
 */
export interface Clock {
  /** Milliseconds since the Unix epoch, UTC. */
  readonly now: () => number;
}

export interface Rng {
  /** Uniform in [0, 1). */
  readonly next: () => number;
}

export const fixedClock = (epochMs: number): Clock => ({ now: () => epochMs });

export const advanceBy = (clock: Clock, ms: number): number => clock.now() + ms;

export const seededRng = (seed: number): Rng => {
  let state = seed >>> 0;
  return {
    next: () => {
      // mulberry32 - deterministic, dependency-free, adequate for jitter and tie-breaks.
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
};

export const nextInt = (rng: Rng, exclusiveMax: number): number =>
  Math.floor(rng.next() * exclusiveMax);
