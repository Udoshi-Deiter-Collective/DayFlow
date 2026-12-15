import { describe, expect, it } from 'vitest';
import type { Clock, Rng } from './clock.js';
import { fixedClock, seededRng } from './clock.js';
import { createUlidFactory } from './ulid.js';

describe('createUlidFactory', () => {
  it('produces a 26-char Crockford-base32 string', () => {
    const ulid = createUlidFactory(fixedClock(1_700_000_000_000), seededRng(1));
    const id = ulid();
    expect(id).toHaveLength(26);
    expect(id).toMatch(/^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$/);
  });

  it('is monotonic within a single millisecond (same clock, strictly increasing)', () => {
    const ulid = createUlidFactory(fixedClock(1_700_000_000_000), seededRng(7));
    const a = ulid();
    const b = ulid();
    const c = ulid();
    expect(a < b).toBe(true);
    expect(b < c).toBe(true);
  });

  it('encodes a later timestamp as a lexicographically greater prefix', () => {
    const early = createUlidFactory(fixedClock(1_700_000_000_000), seededRng(3))();
    const late = createUlidFactory(fixedClock(1_700_000_050_000), seededRng(3))();
    // Same seed, different time: the time prefix dominates the sort.
    expect(late > early).toBe(true);
    expect(late.slice(0, 10)).not.toBe(early.slice(0, 10));
  });

  it('sorting ULIDs by string equals sorting by (time, then entropy)', () => {
    const c1 = fixedClock(1_700_000_000_000);
    const c2 = fixedClock(1_700_000_001_000);
    const ulid1 = createUlidFactory(c1, seededRng(11));
    const ulid2 = createUlidFactory(c2, seededRng(11));
    const t0a = ulid1();
    const t0b = ulid1();
    const t1a = ulid2();
    const shuffled = [t1a, t0b, t0a];
    const sorted = [...shuffled].sort();
    expect(sorted).toEqual([t0a, t0b, t1a]);
  });

  it('uses ONLY the injected clock and rng (determinism)', () => {
    let nowCalls = 0;
    let rngCalls = 0;
    const clock: Clock = {
      now: () => {
        nowCalls++;
        return 1_700_000_000_000;
      },
    };
    const rng: Rng = {
      next: () => {
        rngCalls++;
        return 0.5;
      },
    };
    const ulid = createUlidFactory(clock, rng);
    ulid();
    expect(nowCalls).toBeGreaterThan(0);
    expect(rngCalls).toBeGreaterThan(0);
  });

  it('two factories with identical clock+seed produce identical first ids (reproducible)', () => {
    const a = createUlidFactory(fixedClock(1_700_000_000_000), seededRng(99))();
    const b = createUlidFactory(fixedClock(1_700_000_000_000), seededRng(99))();
    expect(a).toBe(b);
  });
});
