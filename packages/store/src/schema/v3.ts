/**
 * Schema v3 — the six additive user-tuning tables (TUNE-01 / plan §9, D-10).
 *
 * All six tables are ADDITIVE and forward-only; v3 touches nothing in v1/v2. The `tuning_ledger` is
 * APPEND-ONLY (the repo has no UPDATE path) with a `reverted_by_entry_id` self-reference, so a
 * rollback is recorded as a NEW row that points at the entry it reverses — audit integrity by
 * construction (T-04-10). JSON-shaped values (`salience_offsets`, `intake`, `attention`, `diffs`,
 * recipe `definition`) are stored as TEXT holding the core types' serialized form; money, if it ever
 * appears here, would be integer minor units (none does). Timestamps are ISO-8601 TEXT to match the
 * core TuningProfile/TuningLedgerEntry string fields (the signal store uses epoch-ms INTEGER; tuning
 * carries ISO strings end-to-end, so persisting them verbatim avoids a lossy conversion).
 *
 * The runner's pre-migration backup/rollback (SIG-04) applies to v3 for free: a forced-failure test
 * proves a byte-identical restore via `sameImage()`.
 */
export const V3_SQL = `
-- The single active tuning profile (D-10). JSON columns hold the serialized core sub-objects.
CREATE TABLE tuning_profile (
  profile_id        TEXT PRIMARY KEY,
  schema_version    INTEGER NOT NULL,
  disclosure_level  TEXT NOT NULL,
  active_preset     TEXT NOT NULL,
  salience_offsets  TEXT NOT NULL,          -- JSON SalienceWeightOffsets
  intake            TEXT NOT NULL,          -- JSON IntakeTuning
  attention         TEXT NOT NULL,          -- JSON AttentionTuning
  chronotype        TEXT NOT NULL,
  schedule          TEXT NOT NULL,          -- JSON ChronotypeWindow[]
  ai_autonomy       TEXT NOT NULL,
  locked_knobs      TEXT NOT NULL,          -- JSON LockableKnobKey[]
  updated_at        TEXT NOT NULL           -- ISO 8601
);

-- Append-only audit ledger. reverted_by_entry_id is a NEW row's back-reference; never UPDATE a row.
CREATE TABLE tuning_ledger (
  id                   TEXT PRIMARY KEY,     -- ULID
  created_at           TEXT NOT NULL,        -- ISO 8601
  actor                TEXT NOT NULL,
  reason               TEXT NOT NULL,        -- <= 140 chars
  evidence_summary     TEXT,
  proposal_id          TEXT,
  diffs                TEXT NOT NULL,        -- JSON TuningChangeDiff[]
  reverted_by_entry_id TEXT
);
CREATE INDEX idx_ledger_created ON tuning_ledger(created_at);

-- Proposals awaiting user confirmation (deterministic calibrator / AI). Consumed by 04-05.
CREATE TABLE tuning_proposal (
  id          TEXT PRIMARY KEY,
  created_at  TEXT NOT NULL,                 -- ISO 8601
  kind        TEXT NOT NULL,
  target_knob TEXT NOT NULL,
  payload     TEXT NOT NULL,                 -- JSON
  evidence    TEXT,
  status      TEXT NOT NULL                  -- pending / accepted / dismissed
);
CREATE INDEX idx_proposal_status ON tuning_proposal(status);

-- Per-topic mutes. expires_at NULL = indefinite; (topic, scope) is the identity.
CREATE TABLE muted_topic (
  topic      TEXT NOT NULL,
  scope      TEXT NOT NULL,
  created_at TEXT NOT NULL,                  -- ISO 8601
  expires_at TEXT,                           -- ISO 8601 or NULL (indefinite)
  PRIMARY KEY (topic, scope)
);
CREATE INDEX idx_muted_expires ON muted_topic(expires_at);

-- Cross-domain recipes (declarative CrossDomainRecipe JSON). Evaluated by 04-05.
CREATE TABLE action_recipe (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  enabled    INTEGER NOT NULL,               -- 0/1
  definition TEXT NOT NULL                   -- JSON CrossDomainRecipe
);

-- Attention-budget sessions (local, dwell accounting). budget_min NULL = no cap.
CREATE TABLE attention_session (
  id         TEXT PRIMARY KEY,
  started_at TEXT NOT NULL,                  -- ISO 8601
  ended_at   TEXT,
  budget_min INTEGER,
  dwell_ms   INTEGER NOT NULL DEFAULT 0
);
`;
