/**
 * Content database v1 (tasks now, notebook pages later). This is a SEPARATE database from the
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
