/**
 * Test-only harness shared by every connector's six-fixture matrix.
 *
 * Builds a deterministic `NormalizeCtx` from `@widgethub/core`'s injected ports (fixed clock,
 * monotonic ULID, the real `contentHash`) so idempotency assertions are meaningful, and loads the
 * recorded JSON fixtures from a connector's `__fixtures__/` directory. The `.test-util.ts` suffix
 * keeps it out of both the production build (tsconfig excludes it) and the vitest run (its include
 * is `*.test.ts`, which this does not match) — it is imported only from `*.test.ts` files.
 */

import { readFileSync } from 'node:fs';
import { contentHash, createUlidFactory, fixedClock, seededRng } from '@widgethub/core';
import type { NormalizeCtx } from './types.js';

/** The six fixtures every connector ships, in a stable order for `forEach`-ing the matrix. */
export const FIXTURE_NAMES = [
  'ok',
  'empty',
  'malformed',
  'rate-limited',
  'late-arrival',
  'skewed-clock',
] as const;

export type FixtureName = (typeof FIXTURE_NAMES)[number];

/** Read a fixture as its raw string (the bytes the host fetched — what the normalizer parses). */
export const loadFixtureText = (dir: string, name: FixtureName): string =>
  readFileSync(`${dir}/${name}.json`, 'utf8');

/** Read and JSON-parse a fixture (for connectors whose payload is an already-parsed object). */
export const loadFixtureJson = (dir: string, name: FixtureName): unknown =>
  JSON.parse(loadFixtureText(dir, name));

/** A fixed test "now": 2026-12-15T12:00:00Z. Forecast/observation classification keys off this. */
export const TEST_NOW_MS = Date.UTC(2026, 11, 15, 12, 0, 0);

/**
 * A deterministic `NormalizeCtx`. The ULID factory is monotonic from the fixed clock; `contentHash`
 * is core's real hash so a second normalization of the same payload produces the same upstream id.
 */
export const makeCtx = (overrides: Partial<NormalizeCtx> = {}): NormalizeCtx => {
  const ulid = createUlidFactory(fixedClock(TEST_NOW_MS), seededRng(1));
  return {
    sourceId: 'src_test',
    ulid,
    nowMs: TEST_NOW_MS,
    fallbackObservedAtMs: TEST_NOW_MS,
    contentHash,
    ...overrides,
  };
};
