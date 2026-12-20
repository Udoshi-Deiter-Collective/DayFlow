/**
 * Typed read/write over the v4 board control-surface tables (BOARD-05 / BOARD-06, D-17, DF-047),
 * plus the aggregate reads the engine needs over `signal` and `source`.
 *
 * Every statement is PARAMETERIZED — values only ever reach SQL as bound parameters (T-05-03-01).
 * `board_action_ledger` is APPEND-ONLY: `appendBoardAction` is INSERT-only and there is deliberately
 * no UPDATE/DELETE path, so a revert is a NEW row carrying `reverted_by_entry_id` (T-05-03-02).
 * Every ledger/interaction/kv read filters by `scope` (account id or 'guest') so one user's history
 * never surfaces in another session (T-05-03-03). The aggregate queries return counts and publisher
 * names only — no headline text is read or retained.
 */

import type { Db, Row } from '../db.js';

/** Every op the board ledger accepts: the user actions, their inverses, and engine reflows. */
export const BOARD_ACTION_OPS = [
  'pin',
  'unpin',
  'mute',
  'unmute',
  'snooze',
  'unsnooze',
  'shelve',
  'unshelve',
  'private',
  'unprivate',
  'keep-still',
  'release-still',
  'reflow',
  'restore-layout',
  'revert',
] as const;
export type BoardActionOp = (typeof BOARD_ACTION_OPS)[number];

/** Who caused a ledger entry: the user directly, or the engine (reflow). */
export type BoardActor = 'user' | 'system';

/** The longest plain-language reason the ledger stores (mirrors the tuning ledger, D-17). */
export const BOARD_REASON_MAX_CHARS = 140;

/** One append-only board ledger row. `before`/`after` are the JSON-serializable widget states. */
export interface BoardActionEntry {
  readonly id: string;
  readonly createdAt: string;
  readonly actor: BoardActor;
  readonly reason: string;
  readonly widgetId: string;
  readonly op: BoardActionOp;
  readonly before: unknown;
  readonly after: unknown;
  readonly scope: string;
  readonly revertedByEntryId?: string;
}

const OP_SET: ReadonlySet<string> = new Set(BOARD_ACTION_OPS);

const isBoardActionOp = (op: string): op is BoardActionOp => OP_SET.has(op);

const APPEND_BOARD_ACTION_SQL = `
INSERT INTO board_action_ledger (
  id, created_at, actor, reason, widget_id, op, before_json, after_json, scope, reverted_by_entry_id
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

/**
 * Append a board ledger entry. INSERT-ONLY (append-only audit). Throws `RangeError` — before any
 * write — when the reason exceeds 140 characters, the op is not a `BoardActionOp`, or the actor is
 * neither 'user' nor 'system'.
 */
export const appendBoardAction = (db: Db, e: BoardActionEntry): void => {
  if (e.reason.length > BOARD_REASON_MAX_CHARS) {
    // String concatenation, not template literals: this file carries no template placeholders, so SQL
    // interpolation can be ruled out by grep (T-05-03-01).
    throw new RangeError(
      'board ledger reason is ' +
        String(e.reason.length) +
        ' chars; max ' +
        String(BOARD_REASON_MAX_CHARS),
    );
  }
  if (!isBoardActionOp(e.op)) {
    throw new RangeError('unknown board action op: ' + String(e.op));
  }
  if (e.actor !== 'user' && e.actor !== 'system') {
    throw new RangeError('unknown board action actor: ' + String(e.actor));
  }
  db.prepare(APPEND_BOARD_ACTION_SQL).run(
    e.id,
    e.createdAt,
    e.actor,
    e.reason,
    e.widgetId,
    e.op,
    JSON.stringify(e.before ?? null),
    JSON.stringify(e.after ?? null),
    e.scope,
    e.revertedByEntryId ?? null,
  );
};

const rowToBoardAction = (row: Row): BoardActionEntry => {
  const reverted = row['reverted_by_entry_id'];
  return {
    id: String(row['id']),
    createdAt: String(row['created_at']),
    actor: String(row['actor']) as BoardActor,
    reason: String(row['reason']),
    widgetId: String(row['widget_id']),
    op: String(row['op']) as BoardActionOp,
    before: JSON.parse(String(row['before_json'])) as unknown,
    after: JSON.parse(String(row['after_json'])) as unknown,
    scope: String(row['scope']),
    // Present-or-absent (exactOptionalPropertyTypes), built by conditional spread.
    ...(reverted === null || reverted === undefined ? {} : { revertedByEntryId: String(reverted) }),
  };
};

/** Read the newest `limit` ledger entries for `scope`, newest-first (ties broken by id desc). */
export const readBoardActions = (
  db: Db,
  scope: string,
  limit: number,
): readonly BoardActionEntry[] =>
  db
    .prepare(
      `SELECT * FROM board_action_ledger WHERE scope = ?
         ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .all(scope, limit)
    .map(rowToBoardAction);

/** One locally stored interaction (feeds core `updateAffinity`, the F term). */
export interface StoredInteractionEvent {
  readonly id: string;
  readonly widgetId: string;
  readonly kind: string;
  readonly atMs: number;
  readonly dwellMs: number;
  readonly scope: string;
}

/** Append an interaction event. Local-only; never synced this milestone. */
export const appendInteractionEvent = (db: Db, e: StoredInteractionEvent): void => {
  db.prepare(
    `INSERT INTO interaction_event (id, widget_id, kind, at_ms, dwell_ms, scope)
       VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(e.id, e.widgetId, e.kind, e.atMs, e.dwellMs, e.scope);
};

/** Read `scope`'s interaction events with `at_ms >= sinceMs`, ascending by time (ties by id). */
export const readInteractionEvents = (
  db: Db,
  scope: string,
  sinceMs: number,
): readonly StoredInteractionEvent[] =>
  db
    .prepare(
      `SELECT id, widget_id, kind, at_ms, dwell_ms, scope FROM interaction_event
         WHERE scope = ? AND at_ms >= ?
         ORDER BY at_ms ASC, id ASC`,
    )
    .all(scope, sinceMs)
    .map((row) => ({
      id: String(row['id']),
      widgetId: String(row['widget_id']),
      kind: String(row['kind']),
      atMs: Number(row['at_ms']),
      dwellMs: Number(row['dwell_ms']),
      scope: String(row['scope']),
    }));

/** Read a scoped flag, or null when absent. */
export const readKv = (db: Db, scope: string, key: string): string | null => {
  const row = db.prepare(`SELECT value FROM app_kv WHERE scope = ? AND key = ?`).get(scope, key);
  return row ? String(row['value']) : null;
};

/** Upsert a scoped flag; `(scope, key)` is the identity. */
export const writeKv = (
  db: Db,
  scope: string,
  key: string,
  value: string,
  updatedAtIso: string,
): void => {
  db.prepare(
    `INSERT INTO app_kv (scope, key, value, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (scope, key) DO UPDATE SET
         value = excluded.value,
         updated_at = excluded.updated_at`,
  ).run(scope, key, value, updatedAtIso);
};

/** Hourly story count for one desk. `hour` is `floor(observed_at / 3_600_000)` (epoch hours, UTC). */
export interface TopicVolumeRow {
  readonly desk: string;
  readonly hour: number;
  readonly n: number;
  readonly lastIngestedAt: number;
}

const TOPIC_VOLUME_SQL = `
SELECT json_extract(dimensions, '$.desk') AS desk,
       CAST(observed_at / 3600000 AS INTEGER) AS hour,
       COUNT(*) AS n,
       MAX(ingested_at) AS last_ingested
  FROM signal
 WHERE stream_key = ? AND observed_at >= ? AND json_extract(dimensions, '$.desk') IS NOT NULL
 GROUP BY desk, hour
 ORDER BY desk, hour`;

/** Hourly per-desk story counts for `streamKey` observed at or after `fromMs`. One query. */
export const topicVolume = (db: Db, streamKey: string, fromMs: number): readonly TopicVolumeRow[] =>
  db
    .prepare(TOPIC_VOLUME_SQL)
    .all(streamKey, fromMs)
    .map((row) => ({
      desk: String(row['desk']),
      hour: Number(row['hour']),
      n: Number(row['n']),
      lastIngestedAt: Number(row['last_ingested']),
    }));

/** One publisher's story count within a desk. */
export interface PublisherMixRow {
  readonly publisher: string;
  readonly n: number;
}

const PUBLISHER_MIX_SQL = `
SELECT json_extract(dimensions, '$.publisher') AS publisher,
       COUNT(*) AS n
  FROM signal
 WHERE stream_key = ? AND observed_at >= ?
   AND json_extract(dimensions, '$.desk') = ?
   AND json_extract(dimensions, '$.publisher') IS NOT NULL
 GROUP BY publisher
 ORDER BY n DESC, publisher ASC`;

/** Publisher mix for one desk since `fromMs`, by count desc then publisher asc. One query. */
export const publisherMix = (
  db: Db,
  streamKey: string,
  desk: string,
  fromMs: number,
): readonly PublisherMixRow[] =>
  db
    .prepare(PUBLISHER_MIX_SQL)
    .all(streamKey, fromMs, desk)
    .map((row) => ({ publisher: String(row['publisher']), n: Number(row['n']) }));

/** The earliest `source.created_at` (epoch ms) — the user's first launch — or null if none. */
export const firstLaunchAt = (db: Db): number | null => {
  const row = db.prepare(`SELECT MIN(created_at) AS first FROM source`).get();
  const first = row?.['first'];
  return first === null || first === undefined ? null : Number(first);
};
