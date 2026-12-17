/**
 * ULID generation — monotonic, lexicographically sortable 26-char ids (zero-dep, ADR-0001).
 *
 * Structure (github.com/ulid/spec, public domain): a 48-bit millisecond timestamp encoded as 10
 * Crockford-base32 chars, followed by 80 bits of entropy as 16 chars. Time and entropy come ONLY
 * from the injected `Clock`/`Rng` ports — never the ambient clock or ambient entropy (DF-014 /
 * ENG-06: identical history + profile must produce a byte-identical layout, which is impossible if
 * ids read the ambient clock).
 *
 * Monotonic mode: when `clock.now()` equals the previous call's millisecond, the 80-bit entropy is
 * incremented rather than redrawn, so ids minted within the same ms still sort in creation order —
 * sorting ULIDs by string equals sorting by (time, then entropy).
 */

import type { Clock, Rng } from './clock.js';

const ENCODING = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32, 32 symbols
const TIME_LEN = 10; // 48 bits / 5 bits-per-char = 9.6 → 10 chars
const RANDOM_LEN = 16; // 80 bits / 5 = 16 chars
const MAX_TIME = 0xffff_ffff_ffff; // 2^48 - 1

const encodeTime = (epochMs: number): string => {
  let ms = Math.floor(epochMs);
  if (ms < 0 || ms > MAX_TIME) {
    throw new RangeError(`ULID time ${epochMs} out of the 48-bit range`);
  }
  const chars = new Array<string>(TIME_LEN);
  for (let i = TIME_LEN - 1; i >= 0; i--) {
    const mod = ms % 32;
    chars[i] = ENCODING[mod] as string;
    ms = (ms - mod) / 32;
  }
  return chars.join('');
};

/** Draw 16 fresh base32 symbols' worth of entropy (as symbol indices 0..31). */
const drawRandom = (rng: Rng): number[] => {
  const out = new Array<number>(RANDOM_LEN);
  for (let i = 0; i < RANDOM_LEN; i++) {
    // next() is uniform [0,1); scale to a symbol index 0..31.
    out[i] = Math.floor(rng.next() * 32) % 32;
  }
  return out;
};

/** Increment the base32 entropy array by one, with carry, for monotonic same-ms ids. */
const incrementRandom = (rand: number[]): number[] => {
  const out = [...rand];
  for (let i = RANDOM_LEN - 1; i >= 0; i--) {
    const v = out[i] as number;
    if (v < 31) {
      out[i] = v + 1;
      return out;
    }
    out[i] = 0; // carry into the next-more-significant symbol
  }
  // Overflow of the entire 80-bit space within one ms — astronomically unlikely; wrap to zero.
  return out;
};

const encodeRandom = (rand: readonly number[]): string =>
  rand.map((v) => ENCODING[v] as string).join('');

/**
 * Build a ULID factory bound to the given clock and entropy source. Each call returns the next
 * monotonic 26-char ULID.
 */
export const createUlidFactory = (clock: Clock, rng: Rng): (() => string) => {
  let lastMs = -1;
  let lastRandom: number[] = [];
  return (): string => {
    const now = clock.now();
    if (now === lastMs) {
      lastRandom = incrementRandom(lastRandom);
    } else {
      lastMs = now;
      lastRandom = drawRandom(rng);
    }
    return encodeTime(now) + encodeRandom(lastRandom);
  };
};
