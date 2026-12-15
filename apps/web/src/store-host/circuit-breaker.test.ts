import { seededRng } from '@widgethub/core';
import { describe, expect, it } from 'vitest';
import { createCircuitBreaker } from './circuit-breaker.js';

describe('circuit-breaker createCircuitBreaker (backoff + deterministic jitter, D-10/T-02-20)', () => {
  it('stays closed until maxFailures consecutive failures', () => {
    const breaker = createCircuitBreaker({ rng: seededRng(1), baseMs: 1000, maxFailures: 3 });
    expect(breaker.shouldAttempt('s1', 0)).toBe(true);
    breaker.recordFailure('s1', 0);
    expect(breaker.shouldAttempt('s1', 0)).toBe(true);
    breaker.recordFailure('s1', 0);
    expect(breaker.shouldAttempt('s1', 0)).toBe(true);
    const outcome = breaker.recordFailure('s1', 0);
    expect(outcome.open).toBe(true);
    expect(breaker.shouldAttempt('s1', 0)).toBe(false);
  });

  it('half-opens once the backoff interval elapses', () => {
    const breaker = createCircuitBreaker({ rng: seededRng(1), baseMs: 1000, maxFailures: 1 });
    const outcome = breaker.recordFailure('s1', 1000);
    expect(breaker.shouldAttempt('s1', 1000)).toBe(false);
    // At openUntilMs the breaker half-opens (one trial allowed).
    expect(breaker.shouldAttempt('s1', outcome.openUntilMs)).toBe(true);
  });

  it('backoff grows exponentially with consecutive failures', () => {
    const breaker = createCircuitBreaker({ rng: seededRng(7), baseMs: 1000, maxFailures: 1 });
    const first = breaker.recordFailure('s1', 0);
    const second = breaker.recordFailure('s1', 0);
    const third = breaker.recordFailure('s1', 0);
    // base*2^0=1000, base*2^1=2000, base*2^2=4000 (plus jitter < base each). Each window strictly
    // exceeds the previous because the deterministic base doubling dominates the bounded jitter.
    expect(second.openUntilMs).toBeGreaterThan(first.openUntilMs);
    expect(third.openUntilMs).toBeGreaterThan(second.openUntilMs);
  });

  it('is deterministic for a fixed seed (same jitter schedule)', () => {
    const run = (): number[] => {
      const breaker = createCircuitBreaker({ rng: seededRng(42), baseMs: 1000, maxFailures: 1 });
      return [
        breaker.recordFailure('s1', 0).openUntilMs,
        breaker.recordFailure('s1', 0).openUntilMs,
        breaker.recordFailure('s1', 0).openUntilMs,
      ];
    };
    expect(run()).toEqual(run());
  });

  it('closes on success and resets the failure count', () => {
    const breaker = createCircuitBreaker({ rng: seededRng(1), baseMs: 1000, maxFailures: 2 });
    breaker.recordFailure('s1', 0);
    const opened = breaker.recordFailure('s1', 0);
    expect(opened.open).toBe(true);
    breaker.recordSuccess('s1');
    expect(breaker.shouldAttempt('s1', 0)).toBe(true);
    // A single post-success failure must not immediately re-open (counter was reset).
    const after = breaker.recordFailure('s1', 0);
    expect(after.failures).toBe(1);
    expect(after.open).toBe(false);
  });

  it('tracks per-source state independently', () => {
    const breaker = createCircuitBreaker({ rng: seededRng(1), baseMs: 1000, maxFailures: 1 });
    breaker.recordFailure('s1', 0);
    expect(breaker.shouldAttempt('s1', 0)).toBe(false);
    expect(breaker.shouldAttempt('s2', 0)).toBe(true);
  });
});
