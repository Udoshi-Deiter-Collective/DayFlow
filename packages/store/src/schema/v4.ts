/**
 * Schema v4 — the board control-surface tables (BOARD-05 / BOARD-06, D-17, DF-047).
 *
 * All three tables are ADDITIVE and forward-only; v4 touches nothing in v1–v3. The
 * `board_action_ledger` is APPEND-ONLY (the repo has no UPDATE/DELETE path) and holds the indefinite
 * layout/action history DF-047 requires — the workspace's 20-entry localStorage ledger cannot. A
 * revert is recorded as a NEW row whose `reverted_by_entry_id` points at the entry it reverses, so
 * audit integrity holds by construction. Ledger timestamps are ISO-8601 TEXT (they travel as strings
 * end-to-end, like the v3 tuning ledger); `interaction_event.at_ms` is epoch-ms INTEGER because the
 * core affinity (F term) math consumes numeric instants and range-scans them.
 *
 * Every row carries a `scope` (account id or 'guest') and every repo read filters by it, so one
 * user's history never surfaces in another's session. No headline text is stored anywhere here.
 *
 * `app_kv` is a small scoped key-value table for one-shot flags (e.g. the first-reflow notice,
 * BOARD-09) that do not justify their own table.
 *
 * The runner's pre-migration backup/rollback (SIG-04) applies to v4 for free: a forced-failure test
 * proves a byte-identical restore of the v3 image via `sameImage()`.
 */
export const V4_SQL = `
-- Append-only board action ledger. reverted_by_entry_id is a NEW row's back-reference; never UPDATE.
CREATE TABLE board_action_ledger (
  id                   TEXT PRIMARY KEY,     -- ULID
  created_at           TEXT NOT NULL,        -- ISO 8601
  actor                TEXT NOT NULL,        -- 'user' | 'system'
  reason               TEXT NOT NULL,        -- <= 140 chars, plain language
  widget_id            TEXT NOT NULL,
  op                   TEXT NOT NULL,        -- BoardActionOp
  before_json          TEXT NOT NULL,        -- JSON
  after_json           TEXT NOT NULL,        -- JSON
  scope                TEXT NOT NULL,        -- account id or 'guest'
  reverted_by_entry_id TEXT                  -- set on the NEW row that reverses an entry
);
CREATE INDEX idx_board_ledger_scope_created ON board_action_ledger(scope, created_at);

-- Local interaction log feeding core updateAffinity (F term). Never synced this milestone.
CREATE TABLE interaction_event (
  id        TEXT PRIMARY KEY,                -- ULID
  widget_id TEXT NOT NULL,
  kind      TEXT NOT NULL,
  at_ms     INTEGER NOT NULL,                -- epoch ms
  dwell_ms  INTEGER NOT NULL DEFAULT 0,
  scope     TEXT NOT NULL                    -- account id or 'guest'
);
CREATE INDEX idx_interaction_scope_at ON interaction_event(scope, at_ms);

-- Scoped key-value flags (first-reflow notice, BOARD-09). (scope, key) is the identity.
CREATE TABLE app_kv (
  scope      TEXT NOT NULL,
  key        TEXT NOT NULL,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL,                  -- ISO 8601
  PRIMARY KEY (scope, key)
);
`;
