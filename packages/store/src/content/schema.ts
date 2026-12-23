/**
 * Content database v1 (tasks). This is a SEPARATE database from the
 * signal store, with its own version counter, so a signal-store failure or restore cannot touch
 * what the user wrote.
 *
 * `content_update` holds the Yjs updates and is the source of truth. `task` is a projection of it
 * for list queries and can be rebuilt. `applied_op` makes retried writes idempotent.
 */
export const CONTENT_V1_SQL = `
CREATE TABLE content_update (
  scope TEXT NOT NULL, doc_id TEXT NOT NULL, seq INTEGER NOT NULL, data BLOB NOT NULL,
  PRIMARY KEY (scope, doc_id, seq)
);
CREATE TABLE task (
  scope TEXT NOT NULL, id TEXT NOT NULL,
  due_date TEXT, due_time TEXT, done_at INTEGER, deleted_at INTEGER,
  rank REAL NOT NULL, record_json TEXT NOT NULL,
  PRIMARY KEY (scope, id)
);
CREATE INDEX idx_task_open ON task(scope, deleted_at, done_at, due_date);
CREATE TABLE reminder_claim (
  scope TEXT NOT NULL, task_id TEXT NOT NULL, fire_at INTEGER NOT NULL,
  PRIMARY KEY (scope, task_id, fire_at)
);
CREATE TABLE applied_op (
  op_id TEXT PRIMARY KEY, result_json TEXT NOT NULL, applied_at INTEGER NOT NULL
);
CREATE TABLE content_meta (
  scope TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (scope, key)
);`;

/**
 * v2: notebook pages. `n` is an explicit key because `VACUUM INTO` may renumber implicit rowids, which
 * would detach the search rows.
 */
export const CONTENT_V2_SQL = `
CREATE TABLE page (
  n INTEGER PRIMARY KEY, scope TEXT NOT NULL, id TEXT NOT NULL,
  deleted_at INTEGER, record_json TEXT NOT NULL, UNIQUE (scope, id)
);
CREATE TABLE page_link (
  scope TEXT NOT NULL, from_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('page', 'task')), to_id TEXT NOT NULL,
  PRIMARY KEY (scope, from_id, kind, to_id)
);
CREATE INDEX idx_page_link_to ON page_link(scope, kind, to_id);
CREATE VIRTUAL TABLE page_fts USING fts5(
  title, tags, body, tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3'
);`;

/**
 * v3: files on notebook pages. The bytes are files outside the database, named by `id`. Which pages
 * use a file is read from the pages themselves, so nothing here can go stale and cause a deletion.
 */
export const CONTENT_V3_SQL = `
CREATE TABLE attachment (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL,
  name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX idx_attachment_scope ON attachment(scope, created_at);`;

/**
 * v4: encrypted sync. A scope with a `sync_state` row is synced, and `sync_outbox` holds what the relay
 * has not confirmed. A trigger fills it, because a tab from before sync can still own the database and
 * would not know to. `muted` is set while writing something the relay already has. `n` never repeats, so
 * confirming a batch cannot drop a later change.
 */
export const CONTENT_V4_SQL = `
CREATE TABLE sync_state (
  scope TEXT PRIMARY KEY, vault_id TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0, muted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE sync_outbox (
  n INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, doc_id TEXT NOT NULL, data BLOB NOT NULL
);
CREATE INDEX idx_sync_outbox ON sync_outbox(scope, n);
CREATE TRIGGER sync_queue AFTER INSERT ON content_update
  WHEN EXISTS (SELECT 1 FROM sync_state WHERE scope = NEW.scope AND muted = 0)
BEGIN
  INSERT INTO sync_outbox (scope, doc_id, data) VALUES (NEW.scope, NEW.doc_id, NEW.data);
END;`;
