/**
 * Store test fixtures: a `node:sqlite`-backed DB migrated to v1, a `source` row to satisfy the FK,
 * and a deterministic `makeSignal` factory (fixed clock + seeded RNG via the core ULID factory) so
 * tests are reproducible and ids sort in creation order.
 */

import {
  createUlidFactory,
  fixedClock,
  type Signal,
  type SignalValue,
  seededRng,
} from '@widgethub/core';
import { type Db, openNodeDb } from '../db.js';
import { MIGRATIONS } from '../migrations/list.js';
import { migrate } from '../migrations/run.js';

/** A fixed clock + seeded RNG bound ULID factory — deterministic ids across a test run. */
const ulid = createUlidFactory(fixedClock(Date.UTC(2026, 11, 15, 12, 0, 0)), seededRng(1));

/** The source id every fixture signal references (created by `openStore`). */
export const FIXTURE_SOURCE_ID = 'src-fixture';

/** An ISO-8601 UTC instant for a given epoch-ms — mirrors the envelope's string timestamps. */
export const isoAt = (epochMs: number): string => new Date(epochMs).toISOString();

/**
 * Open a fresh in-file DB migrated to the latest version with foreign keys on and the fixture
 * source inserted. In-file (not `:memory:`) so migration-rollback tests can reload the backup
 * image. Async because `migrate` awaits the async `importDb` port on rollback (WR-05).
 */
export const openStore = async (path?: string): Promise<Db> => {
  const db = path ? openNodeDb(path) : openNodeDb();
  db.exec('PRAGMA foreign_keys = ON');
  await migrate(db, MIGRATIONS);
  db.prepare(
    `INSERT INTO source (id, connector, config_json, status, created_at)
       VALUES (?, ?, '{}', 'active', ?)`,
  ).run(FIXTURE_SOURCE_ID, 'test', Date.UTC(2026, 11, 15, 0, 0, 0));
  return db;
};

/** Overridable fields for a fixture signal. */
export interface SignalOverrides {
  readonly sourceId?: string;
  readonly streamKey?: string;
  readonly observedAt?: string;
  readonly ingestedAt?: string;
  readonly value?: SignalValue;
  readonly unit?: string | null;
  readonly dimensions?: Record<string, string>;
  readonly confidence?: number;
  readonly ttlSeconds?: number | null;
  readonly upstreamId?: string;
  readonly connector?: string;
}

/**
 * Build a valid Signal with sensible defaults. `upstreamId`, when provided, lands in
 * `provenance.upstreamId` (the idempotency key); omit it for the NULL-upstream path.
 */
export const makeSignal = (overrides: SignalOverrides = {}): Signal => {
  const base = Date.UTC(2026, 11, 15, 12, 0, 0);
  const provenance: Signal['provenance'] = {
    connector: overrides.connector ?? 'test',
    connectorVersion: '1',
    fetchedVia: 'device',
    ...(overrides.upstreamId !== undefined ? { upstreamId: overrides.upstreamId } : {}),
  };
  return {
    id: ulid(),
    sourceId: overrides.sourceId ?? FIXTURE_SOURCE_ID,
    streamKey: overrides.streamKey ?? 'weather.temperature',
    observedAt: overrides.observedAt ?? isoAt(base),
    ingestedAt: overrides.ingestedAt ?? isoAt(base),
    value: overrides.value ?? { kind: 'scalar', n: 20 },
    unit: overrides.unit ?? null,
    dimensions: overrides.dimensions ?? {},
    provenance,
    confidence: overrides.confidence ?? 1,
    ttlSeconds: overrides.ttlSeconds ?? null,
    schemaVersion: 1,
  };
};
