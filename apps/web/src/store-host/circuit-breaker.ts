/**
 * Per-source circuit breaker with exponential backoff + injected-entropy jitter (D-10, T-02-20).
 *
 * A flapping source (a feed that 500s, rate-limits, or CORS-blocks every poll) must not hammer a
 * free public API — that would get the whole integration banned (DATA_SOURCES "rate limits as a
 * courtesy"). After `maxFailures` consecutive failures the breaker OPENS for a backoff interval and
 * `shouldAttempt` returns false until that interval elapses; the next poll after it elapses is a
 * HALF-OPEN trial (one attempt allowed); a success CLOSES the breaker and resets the failure count.
 *
 * DETERMINISM: the jitter is drawn from an injected {@link Rng} (`nextInt`), never `Math.random()`,
 * so a seeded Rng makes the backoff schedule reproducible in tests and on replay — the same
 * discipline `core` holds (WH-014).
 */

import { nextInt, type Rng } from '@widgethub/core';

/** Construction options for the breaker. */
export interface CircuitBreakerOpts {
  /** Injected entropy for jitter — seededRng(...) in tests for a deterministic schedule. */
  readonly rng: Rng;
  /** Base backoff in ms; the interval is `baseMs * 2^attempt + jitter` (default 30 000). */
  readonly baseMs?: number;
  /** Consecutive failures before the breaker opens (default 3). */
  readonly maxFailures?: number;
  /** Cap on the doubling exponent so backoff saturates instead of overflowing (default 6 → 64×). */
  readonly attemptCap?: number;
}

/** What `recordFailure` reports back so the scheduler can log the open window. */
export interface FailureOutcome {
  /** Epoch-ms until which the breaker is open (no attempts). */
  readonly openUntilMs: number;
  /** Consecutive failure count after recording this one. */
  readonly failures: number;
  /** Whether this failure tripped the breaker open. */
  readonly open: boolean;
}

/** The breaker surface the scheduler depends on. */
export interface CircuitBreaker {
  /** True if a poll is allowed now (closed, or half-open after the backoff elapsed). */
  shouldAttempt(sourceId: string, nowMs: number): boolean;
  /** Record a successful poll — closes the breaker and resets the failure count. */
  recordSuccess(sourceId: string): void;
  /** Record a failed poll — may open the breaker; returns the open window + counters. */
  recordFailure(sourceId: string, nowMs: number): FailureOutcome;
}

interface SourceState {
  failures: number;
  openUntilMs: number;
}

const DEFAULT_BASE_MS = 30_000;
const DEFAULT_MAX_FAILURES = 3;
const DEFAULT_ATTEMPT_CAP = 6;

/**
 * Create a per-source circuit breaker. State is an in-memory map keyed by source id; it is session
 * state, not persisted — a fresh session starts every breaker closed (D-10: no background sync, the
 * session is the lifetime).
 */
export const createCircuitBreaker = (opts: CircuitBreakerOpts): CircuitBreaker => {
  const baseMs = opts.baseMs ?? DEFAULT_BASE_MS;
  const maxFailures = opts.maxFailures ?? DEFAULT_MAX_FAILURES;
  const attemptCap = opts.attemptCap ?? DEFAULT_ATTEMPT_CAP;
  const states = new Map<string, SourceState>();

  const stateFor = (sourceId: string): SourceState => {
    const existing = states.get(sourceId);
    if (existing !== undefined) return existing;
    const fresh: SourceState = { failures: 0, openUntilMs: 0 };
    states.set(sourceId, fresh);
    return fresh;
  };

  return {
    shouldAttempt(sourceId: string, nowMs: number): boolean {
      const state = stateFor(sourceId);
      // Open until the backoff elapses; once nowMs crosses openUntilMs this is a half-open trial.
      return nowMs >= state.openUntilMs;
    },

    recordSuccess(sourceId: string): void {
      const state = stateFor(sourceId);
      state.failures = 0;
      state.openUntilMs = 0;
    },

    recordFailure(sourceId: string, nowMs: number): FailureOutcome {
      const state = stateFor(sourceId);
      state.failures += 1;
      const open = state.failures >= maxFailures;
      if (open) {
        // attempt counts the failures PAST the threshold so the first trip is 2^0 = 1×.
        const attempt = Math.min(state.failures - maxFailures, attemptCap);
        const backoff = baseMs * 2 ** attempt + nextInt(opts.rng, baseMs);
        state.openUntilMs = nowMs + backoff;
      }
      return { openUntilMs: state.openUntilMs, failures: state.failures, open };
    },
  };
};
