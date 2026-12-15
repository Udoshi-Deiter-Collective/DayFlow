import { describe, expect, it } from 'vitest';
import type { Clock, Rng } from './clock.js';
import { advanceBy, fixedClock, nextInt, seededRng } from './clock.js';

describe('Clock port', () => {
  it('advanceBy returns clock.now() + ms for an injected stub clock', () => {
    const stub: Clock = { now: () => 1_000 };
    expect(advanceBy(stub, 250)).toBe(1_250);
  });

  it('fixedClock returns the same epoch on every call (determinism)', () => {
    const clock = fixedClock(1_700_000_000_000);
    expect(clock.now()).toBe(1_700_000_000_000);
    expect(clock.now()).toBe(1_700_000_000_000);
    expect(clock.now()).toBe(1_700_000_000_000);
  });
});

describe('Rng port', () => {
  it('seededRng(42) reproduces the identical first five values (reproducible entropy)', () => {
    const a = seededRng(42);
    const b = seededRng(42);
    const first = [a.next(), a.next(), a.next(), a.next(), a.next()];
    const second = [b.next(), b.next(), b.next(), b.next(), b.next()];
    expect(first).toEqual(second);
    // Guard against a degenerate all-zero or constant sequence masquerading as "reproducible".
    expect(new Set(first).size).toBeGreaterThan(1);
  });

  it('nextInt uses the injected rng: a stub returning 0.5 and max 10 yields 5', () => {
    const stub: Rng = { next: () => 0.5 };
    expect(nextInt(stub, 10)).toBe(5);
  });
});

describe('runtime purity', () => {
  it('the DOM is absent from the core runtime environment', () => {
    expect(typeof (globalThis as Record<string, unknown>)['document']).toBe('undefined');
  });
});
