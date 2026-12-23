/**
 * @dayflow/store — SQLite schema, migrations, queries, and retention/GC.
 *
 * `signal` is the only source of truth; `metric_sample` and `baseline` are rebuildable caches
 * (a rebuild is byte-identical, SIG-01). The store depends on @dayflow/core for the Signal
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
export type { Signal, SignalValue } from '@dayflow/core';
// content/attachments — files on notebook pages (the bytes live outside the database).
export {
  type AttachmentRow,
  adoptAttachments,
  deleteAttachments,
  hasAttachment,
  insertAttachment,
  listAttachmentsUntil,
  listDocumentsByPrefix,
  readAttachments,
} from './content/attachments.js';
export { CONTENT_MIGRATIONS } from './content/migrations.js';
// content/pages — notebook page projections: details, links and full-text search.
export {
  clearScopePages,
  listPageRecords,
  type PageHit,
  type PageLink,
  type PageLinkKind,
  type PageProjection,
  pagesLinkingTo,
  searchPages,
  upsertPageRecord,
  writePageBody,
} from './content/pages.js';
// content/repo — the content database (tasks, notes): Yjs update log, task projection, reminder
// claims, idempotency records and scoped flags. All parameterized statements.
export {
  adoptReminderClaims,
  appendContentUpdate,
  claimReminder,
  clearScopeContent,
  clearScopeDocuments,
  compactContentUpdates,
  listTaskRecords,
  pruneContentLog,
  readAppliedOp,
  readContentMeta,
  readContentUpdates,
  type TaskProjection,
  upsertTaskRecord,
  writeAppliedOp,
  writeContentMeta,
} from './content/repo.js';
// content/sync — which scopes sync, and the changes the relay has not confirmed yet.
export {
  clearQueue,
  FILE_ROW,
  lastQueued,
  listScopeDocuments,
  type QueuedChange,
  queueChange,
  readDeletedFiles,
  readQueue,
  readSyncState,
  type SyncState,
  startSyncState,
  stopSyncState,
  withoutQueue,
  writeSyncPosition,
} from './content/sync.js';
export type { Db, Row, SqlParam, Stmt } from './db.js';
export type { Migration } from './migrations/list.js';
export { MIGRATIONS } from './migrations/list.js';
export { MigrationError, migrate } from './migrations/run.js';
// repo/board — the v4 board control-surface surface (BOARD-05/06): append-only scoped action ledger,
// interaction events (affinity F term), scoped kv flags, and the hourly topic-volume / publisher-mix
// / first-launch aggregates. All parameterized statements (SQL-injection guard).
export {
  appendBoardAction,
  appendInteractionEvent,
  BOARD_ACTION_OPS,
  BOARD_REASON_MAX_CHARS,
  type BoardActionEntry,
  type BoardActionOp,
  type BoardActor,
  firstLaunchAt,
  type PublisherMixRow,
  publisherMix,
  readBoardActions,
  readInteractionEvents,
  readKv,
  type StoredInteractionEvent,
  type TopicVolumeRow,
  topicVolume,
  writeKv,
} from './repo/board.js';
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
