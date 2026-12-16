/**
 * @widgethub/store — SQLite schema, migrations, queries, and retention/GC.
 *
 * `signal` is the only source of truth; `metric_sample` and `baseline` are rebuildable caches
 * (a rebuild is byte-identical, SIG-01). The store depends on @widgethub/core for the Signal
 * envelope and derivation math; it never imports an app, and all transport (fetch/OPFS worker)
 * lives in the host, not here.
 *
 * The `Db` port, the schema DDL, migrations (backup + rollback, SIG-04), idempotent insert
 * (SIG-02), serialization, and — in later tasks — queries, rebuild, and retention/GC are exported
 * here. `openNodeDb` is DELIBERATELY NOT re-exported: it statically imports `node:sqlite`, so it is
 * imported directly from `./db.js` by tests (and by any Node host), keeping the public surface
 * browser-safe.
 */

// Core envelope types re-exported for the store's boundary dependency on core.
export type { Signal, SignalValue } from '@widgethub/core';
export type { Db, Row, SqlParam, Stmt } from './db.js';
export type { Migration } from './migrations/list.js';
export { MIGRATIONS } from './migrations/list.js';
export { MigrationError, migrate } from './migrations/run.js';
export { exportSignalHistory, type SignalHistoryExport } from './repo/export.js';
export { insertSignals } from './repo/insert.js';
export { signalsByObservedWindow, signalsSinceIngested } from './repo/query.js';
export { rebuildDerived, rebuildDigest } from './repo/rebuild.js';
export {
  classFor,
  expiresAtFor,
  RETENTION_DAYS,
  type RetentionResult,
  type RollupResult,
  rollupHighCadence,
  runRetention,
} from './repo/retention.js';
// repo/tuning — the v3 user-tuning read/write surface (TUNE-01): profile upsert/read, append-only
// ledger, and expires_at-honoring muted topics. All parameterized statements (SQL-injection guard).
export {
  appendLedgerEntry,
  type MutedTopic,
  readActiveMutedTopics,
  readLedger,
  readTuningProfile,
  upsertMutedTopic,
  upsertTuningProfile,
} from './repo/tuning.js';
export { DERIVED_SQL, V1_SQL } from './schema/v1.js';
export {
  rowToParams,
  rowToSignal,
  SIGNAL_COLUMNS,
  type SignalRow,
  signalToRow,
} from './serialize.js';
