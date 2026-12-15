/**
 * Schema v1 — the literal PRD §14.1 DDL.
 *
 * `signal` is append-only and the ONLY source of truth. `metric_sample` and `baseline` are
 * rebuildable CACHES (never patched — a corrupted cache is recovered by drop+rebuild, SIG-01/§14.1).
 * `source` is the connector-registration table (D-05). Timestamps are epoch-ms INTEGER columns
 * (UTC); money is `value_minor INTEGER` + `value_ccy`, NEVER a REAL — floating-point currency is a
 * defect class (§6.3). The partial unique index `signal_upstream_uq` is what makes re-fetching a
 * provider window idempotent (SIG-02); the two windowed indexes split analytics (`observed_at`) from
 * the diff ribbon (`ingested_at`), the schema-level enforcement of time-honesty (SIG-03).
 */

/**
 * The v1 DDL, applied as one script by migration v1. The `signal` table reproduces PRD §14.1
 * verbatim (column order, the partial unique index, and the three secondary indexes). `source` is
 * created BEFORE `signal` because `signal.source_id` has a FK onto it.
 */
export const V1_SQL = `
-- Sources: connector registrations (D-05). cadence_seconds + rate_budget drive the host scheduler.
CREATE TABLE source (
  id             TEXT PRIMARY KEY,
  connector      TEXT NOT NULL,
  config_json    TEXT NOT NULL DEFAULT '{}',
  cadence_seconds INTEGER,
  rate_budget    INTEGER,
  status         TEXT NOT NULL DEFAULT 'active',
  etag           TEXT,
  last_modified  TEXT,
  created_at     INTEGER NOT NULL
);

-- Signals: append-only, the only source of truth.
CREATE TABLE signal (
  id            TEXT PRIMARY KEY,          -- ULID
  source_id     TEXT NOT NULL REFERENCES source(id) ON DELETE CASCADE,
  stream_key    TEXT NOT NULL,
  observed_at   INTEGER NOT NULL,          -- epoch ms, UTC
  ingested_at   INTEGER NOT NULL,
  value_kind    TEXT NOT NULL,
  value_num     REAL,                      -- scalar / duration ms
  value_minor   INTEGER,                   -- money, integer minor units
  value_ccy     TEXT,
  value_text    TEXT,
  value_json    TEXT,                      -- interval / geo / ref / enum domain
  unit          TEXT,
  dimensions    TEXT NOT NULL DEFAULT '{}',-- JSON, low-cardinality only
  confidence    REAL NOT NULL DEFAULT 1.0,
  provenance    TEXT NOT NULL,             -- JSON
  upstream_id   TEXT,
  expires_at    INTEGER,
  schema_version INTEGER NOT NULL
);
CREATE UNIQUE INDEX signal_upstream_uq ON signal(source_id, stream_key, upstream_id)
  WHERE upstream_id IS NOT NULL;           -- idempotent upsert on re-fetch
CREATE INDEX signal_window_ix  ON signal(stream_key, observed_at DESC);
CREATE INDEX signal_arrival_ix ON signal(ingested_at DESC);   -- diff ribbon
CREATE INDEX signal_expiry_ix  ON signal(expires_at) WHERE expires_at IS NOT NULL;

-- metric_sample: materialized derivations, REBUILDABLE from signal (cache, not truth).
CREATE TABLE metric_sample (
  metric      TEXT NOT NULL,
  observed_at INTEGER NOT NULL,            -- epoch ms, UTC — the true event time
  value       REAL NOT NULL,
  signal_id   TEXT NOT NULL
);
CREATE INDEX metric_sample_ix ON metric_sample(metric, observed_at);

-- baseline: per metric x cycle segment, REBUILDABLE from signal (cache, not truth).
CREATE TABLE baseline (
  metric      TEXT NOT NULL,
  segment     TEXT NOT NULL,
  median      REAL NOT NULL,
  mad         REAL NOT NULL,
  p25         REAL NOT NULL,
  p75         REAL NOT NULL,
  n           INTEGER NOT NULL,
  provisional INTEGER NOT NULL,            -- 0/1
  computed_at INTEGER NOT NULL,            -- epoch ms, stamped from the injected clock
  PRIMARY KEY (metric, segment)
);
`;

/**
 * The DDL that (re)creates ONLY the derived caches, used by the rebuild path (SIG-01) and by
 * corruption recovery (SIG-05): drop these two tables and re-run this script, then re-derive.
 * Kept separate from `V1_SQL` so a rebuild never touches `signal` or `source`.
 */
export const DERIVED_SQL = `
CREATE TABLE metric_sample (
  metric      TEXT NOT NULL,
  observed_at INTEGER NOT NULL,
  value       REAL NOT NULL,
  signal_id   TEXT NOT NULL
);
CREATE INDEX metric_sample_ix ON metric_sample(metric, observed_at);

CREATE TABLE baseline (
  metric      TEXT NOT NULL,
  segment     TEXT NOT NULL,
  median      REAL NOT NULL,
  mad         REAL NOT NULL,
  p25         REAL NOT NULL,
  p75         REAL NOT NULL,
  n           INTEGER NOT NULL,
  provisional INTEGER NOT NULL,
  computed_at INTEGER NOT NULL,
  PRIMARY KEY (metric, segment)
);
`;
