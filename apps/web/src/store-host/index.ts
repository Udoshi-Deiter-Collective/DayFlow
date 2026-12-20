/**
 * The store-host surface — the one place the browser app assembles the keyless-data pipeline.
 *
 * This is the ONLY layer allowed to touch the network (transport.ts) and OPFS (db-worker.ts).
 * `core`, `store`, and `connectors` stay pure; the host wires them: the DB worker owns the
 * opfs-sahpool SQLite store (single writer), the transport fetches with conditional requests +
 * caps, the circuit breaker + scheduler drive cadence polling with refresh-on-open backfill, the
 * registry persists sources (D-05), the default set seeds day-0 data (D-06/D-13), and the ingest
 * glue runs the pure normalizers and inserts idempotently (SIG-02).
 *
 * `createStoreHost` is the single assembly point where the scheduler is constructed with the
 * concrete `IngestFn` (`makeIngestFn`) — dependency injection in one place, so the scheduler never
 * forward-references the ingest glue.
 */

import type { Clock, Rng } from '@dayflow/core';
import { createCircuitBreaker } from './circuit-breaker.js';
import { createDbClient, type DbClient } from './db-client.js';
import { resolveSourceEndpoint } from './default-sources.js';
import { makeIngestFn } from './ingest.js';
import { createRegistry, type Registry } from './registry.js';
import { createScheduler, type Scheduler } from './scheduler.js';
import { fetchConditional } from './transport.js';

// Re-export the host surface for the inspector (02-05) and the app.
// handleBoardOp is deliberately NOT re-exported: it runs only inside the DB worker.
export { BOARD_OP_TYPES, type BoardOpType, MAX_READ_ROWS } from './board-ops.js';
export { type CircuitBreaker, createCircuitBreaker } from './circuit-breaker.js';
export { createDbClient, type DbClient } from './db-client.js';
export {
  defaultSourceSpecs,
  resolveSourceEndpoint,
  seedDefaultSources,
} from './default-sources.js';
export {
  buildWeatherSource,
  type GeoCandidate,
  geocodeCity,
  ingestPayload,
  makeIngestFn,
  RSS_SOURCE_DESKS,
  useMyLocation,
} from './ingest.js';
export { type LocaleTarget, syncLocaleSources } from './locale-sync.js';
export { ingestNewsGroups, NEWS_DESK_SOURCE_ID, type NewsIngestDeps } from './news-ingest.js';
export {
  type AddSourceResult,
  type AddSourceSpec,
  createRegistry,
  type Registry,
  type RetargetResult,
} from './registry.js';
export {
  createScheduler,
  type IngestFn,
  type PollOutcome,
  type Scheduler,
  type SourceRow,
} from './scheduler.js';
export { type FetchResult, fetchConditional } from './transport.js';
export { type UrlGuardResult, validateSourceUrl } from './url-guard.js';

/** The assembled host — the objects the app/inspector interact with. */
export interface StoreHost {
  readonly dbClient: DbClient;
  readonly registry: Registry;
  readonly scheduler: Scheduler;
}

/**
 * Assemble the store host. The scheduler is constructed HERE with `ingest: makeIngestFn(...)`, so
 * the DI wiring (the only forward reference from scheduler → ingest) lives in this one place. The
 * clock/entropy are injected: the app supplies a real `Clock`/`Rng`; a replay harness supplies a
 * fixed clock and seeded Rng for determinism.
 */
export const createStoreHost = (deps: {
  clock: Clock;
  rng: Rng;
  dbClient?: DbClient;
}): StoreHost => {
  const dbClient = deps.dbClient ?? createDbClient();
  const registry = createRegistry({ db: dbClient, clock: deps.clock, rng: deps.rng });
  const breaker = createCircuitBreaker({ rng: deps.rng });
  const scheduler = createScheduler({
    breaker,
    transport: fetchConditional,
    clock: deps.clock,
    registry,
    ingest: makeIngestFn(dbClient, { clock: deps.clock, rng: deps.rng }),
    // Year-scoped endpoints (holidays) resolve against the injected clock at poll time (WR-11).
    resolveEndpoint: resolveSourceEndpoint,
  });
  return { dbClient, registry, scheduler };
};
