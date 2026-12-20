/**
 * Typed, payload-validated DB-worker ops for the v4 board repo and the v3 tuning repo (BOARD-05,
 * TUNE-03). The worker's `default:` branch delegates every {@link BOARD_OP_TYPES} message here; this
 * module holds ALL the logic so it is unit-testable against `node:sqlite` (db-worker.ts needs OPFS
 * and is excluded from vitest).
 *
 * Trust boundary (T-05-08-01): a `postMessage` payload is `unknown` until a per-op guard narrows it.
 * Guards check types, string-length caps, op/kind/stream allowlists and serialized JSON size, and
 * throw `TypeError('invalid <op> payload')` BEFORE any write. Every op calls a parameterized
 * `@dayflow/store` repo function — no raw SQL crosses this surface, so the source-sql guard stays
 * the only raw-SQL path and is not widened (T-05-08-02). Reads are scoped where the schema has a
 * scope column and every list read is capped at {@link MAX_READ_ROWS} (T-05-08-05); the v3 tuning
 * tables are device-global by design (single active profile) and carry no scope column.
 */

import type { TuningLedgerEntry, TuningProfile } from '@dayflow/core';
import { STREAM_KEYS } from '@dayflow/core';
import {
  appendBoardAction,
  appendInteractionEvent,
  appendLedgerEntry,
  BOARD_ACTION_OPS,
  BOARD_REASON_MAX_CHARS,
  type BoardActionEntry,
  type Db,
  firstLaunchAt,
  type MutedTopic,
  publisherMix,
  readActiveMutedTopics,
  readBoardActions,
  readInteractionEvents,
  readKv,
  readLedger,
  readTuningProfile,
  type StoredInteractionEvent,
  topicVolume,
  upsertMutedTopic,
  upsertTuningProfile,
  writeKv,
} from '@dayflow/store';

export const BOARD_OP_TYPES = [
  'board-append',
  'board-read',
  'interaction-append',
  'interaction-read',
  'kv-read',
  'kv-write',
  'topic-volume',
  'publisher-mix',
  'first-launch',
  'tuning-read',
  'tuning-write',
  'tuning-ledger-append',
  'tuning-ledger-read',
  'mute-upsert',
  'mutes-active',
] as const;
export type BoardOpType = (typeof BOARD_OP_TYPES)[number];

const OP_TYPE_SET: ReadonlySet<string> = new Set(BOARD_OP_TYPES);
export const isBoardOpType = (t: string): t is BoardOpType => OP_TYPE_SET.has(t);

/** Every list read returns at most this many rows. */
export const MAX_READ_ROWS = 500;
const MAX_ID_LEN = 128;
const MAX_ISO_LEN = 64;
const MAX_KV_VALUE_LEN = 4096;
const MAX_JSON_BYTES = 8 * 1024;
const MAX_PROFILE_JSON_BYTES = 16 * 1024;
const MAX_DIFFS = 64;
const MAX_EVIDENCE_LEN = 1024;
const KV_KEY = /^[a-z0-9:._-]{1,64}$/;

/** The only streams the aggregate reads may scan — they exist for story volume, nothing else. */
const AGGREGATE_STREAMS: ReadonlySet<string> = new Set<string>([STREAM_KEYS.feedStory]);

// Mirrors `InteractionKind` in packages/core/src/tuning/affinity.ts. core exports the type only, not
// a runtime list; keep the two in sync when a kind is added.
const INTERACTION_KINDS: ReadonlySet<string> = new Set([
  'dwell',
  'expand',
  'deeplink',
  'save',
  'hero_up',
  'dismiss',
  'snooze',
  'hero_down',
]);
const BOARD_OPS: ReadonlySet<string> = new Set(BOARD_ACTION_OPS);
// Runtime mirrors of the core tuning unions (packages/core/src/tuning/types.ts).
const TUNING_ACTORS: ReadonlySet<string> = new Set([
  'user',
  'preset',
  'chronotype_schedule',
  'doorway_trigger',
  'deterministic_calibrator',
  'ai_proposal_accepted',
  'ai_auto_guarded',
]);
const DISCLOSURE_LEVELS: ReadonlySet<string> = new Set(['L0', 'L1', 'L2', 'L3']);
const PRESET_IDS: ReadonlySet<string> = new Set([
  'orient',
  'focus',
  'markets',
  'culture',
  'essential',
  'custom',
]);
const CHRONOTYPES: ReadonlySet<string> = new Set(['early', 'midday', 'late', 'manual']);
const AI_AUTONOMY: ReadonlySet<string> = new Set(['off', 'suggest', 'auto_guarded']);
const OFFSET_KEYS = ['wD', 'wH', 'wA', 'wV', 'wF', 'wN', 'wQ'] as const;

// --- primitive guards ----------------------------------------------------------------------------

type Rec = Record<string, unknown>;

const isRecord = (x: unknown): x is Rec => typeof x === 'object' && x !== null && !Array.isArray(x);
const isStr = (x: unknown, max: number): x is string =>
  typeof x === 'string' && x.length > 0 && x.length <= max;
const isOptStr = (x: unknown, max: number): boolean => x === undefined || isStr(x, max);
const isFiniteNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isNonNegNum = (x: unknown): x is number => isFiniteNum(x) && x >= 0;
const fitsJson = (x: unknown, maxBytes: number): boolean => {
  try {
    const s = JSON.stringify(x ?? null);
    return typeof s === 'string' && s.length <= maxBytes;
  } catch {
    // Cycles or BigInt: not a JSON-serializable state.
    return false;
  }
};

const invalid = (type: BoardOpType): TypeError => new TypeError('invalid ' + type + ' payload');

/** Narrow the payload to a record or throw the op's TypeError. */
const recordOf = (type: BoardOpType, payload: unknown): Rec => {
  if (!isRecord(payload)) throw invalid(type);
  return payload;
};

/** A positive integer limit, clamped to {@link MAX_READ_ROWS}. */
const limitOf = (type: BoardOpType, raw: unknown): number => {
  if (!isFiniteNum(raw) || raw < 1) throw invalid(type);
  return Math.min(Math.floor(raw), MAX_READ_ROWS);
};

// --- per-op validators ---------------------------------------------------------------------------

const boardEntryOf = (payload: unknown): BoardActionEntry => {
  const p = recordOf('board-append', payload);
  const ok =
    isStr(p['id'], MAX_ID_LEN) &&
    isStr(p['createdAt'], MAX_ISO_LEN) &&
    (p['actor'] === 'user' || p['actor'] === 'system') &&
    typeof p['reason'] === 'string' &&
    p['reason'].length <= BOARD_REASON_MAX_CHARS &&
    isStr(p['widgetId'], MAX_ID_LEN) &&
    typeof p['op'] === 'string' &&
    BOARD_OPS.has(p['op']) &&
    isStr(p['scope'], MAX_ID_LEN) &&
    isOptStr(p['revertedByEntryId'], MAX_ID_LEN) &&
    fitsJson(p['before'], MAX_JSON_BYTES) &&
    fitsJson(p['after'], MAX_JSON_BYTES);
  if (!ok) throw invalid('board-append');
  return p as unknown as BoardActionEntry;
};

const interactionOf = (payload: unknown): StoredInteractionEvent => {
  const p = recordOf('interaction-append', payload);
  const ok =
    isStr(p['id'], MAX_ID_LEN) &&
    isStr(p['widgetId'], MAX_ID_LEN) &&
    typeof p['kind'] === 'string' &&
    INTERACTION_KINDS.has(p['kind']) &&
    isNonNegNum(p['atMs']) &&
    isNonNegNum(p['dwellMs']) &&
    isStr(p['scope'], MAX_ID_LEN);
  if (!ok) throw invalid('interaction-append');
  return {
    id: p['id'] as string,
    widgetId: p['widgetId'] as string,
    kind: p['kind'] as string,
    atMs: p['atMs'] as number,
    dwellMs: p['dwellMs'] as number,
    scope: p['scope'] as string,
  };
};

const kvKeyOf = (type: BoardOpType, p: Rec): { scope: string; key: string } => {
  const { scope, key } = p;
  if (!isStr(scope, MAX_ID_LEN) || typeof key !== 'string' || !KV_KEY.test(key)) {
    throw invalid(type);
  }
  return { scope, key };
};

const aggregateOf = (type: BoardOpType, p: Rec): { streamKey: string; fromMs: number } => {
  const { streamKey, fromMs } = p;
  if (typeof streamKey !== 'string' || !AGGREGATE_STREAMS.has(streamKey) || !isFiniteNum(fromMs)) {
    throw invalid(type);
  }
  return { streamKey, fromMs };
};

const isOffsets = (x: unknown): boolean =>
  isRecord(x) && OFFSET_KEYS.every((k) => isFiniteNum(x[k]));

const profileOf = (payload: unknown): TuningProfile => {
  const p = recordOf('tuning-write', payload);
  const ok =
    p['schemaVersion'] === 1 &&
    isStr(p['profileId'], MAX_ID_LEN) &&
    typeof p['disclosureLevel'] === 'string' &&
    DISCLOSURE_LEVELS.has(p['disclosureLevel']) &&
    typeof p['activePreset'] === 'string' &&
    PRESET_IDS.has(p['activePreset']) &&
    isOffsets(p['salienceOffsets']) &&
    isRecord(p['intake']) &&
    isRecord(p['attention']) &&
    typeof p['chronotype'] === 'string' &&
    CHRONOTYPES.has(p['chronotype']) &&
    Array.isArray(p['schedule']) &&
    p['schedule'].every(isRecord) &&
    typeof p['aiAutonomy'] === 'string' &&
    AI_AUTONOMY.has(p['aiAutonomy']) &&
    Array.isArray(p['lockedKnobs']) &&
    p['lockedKnobs'].every((k) => isStr(k, MAX_ID_LEN)) &&
    isStr(p['updatedAt'], MAX_ISO_LEN) &&
    fitsJson(p, MAX_PROFILE_JSON_BYTES);
  if (!ok) throw invalid('tuning-write');
  return p as unknown as TuningProfile;
};

const isDiff = (x: unknown): boolean => isRecord(x) && isStr(x['path'], MAX_ID_LEN);

const ledgerEntryOf = (payload: unknown): TuningLedgerEntry => {
  const p = recordOf('tuning-ledger-append', payload);
  const ok =
    isStr(p['id'], MAX_ID_LEN) &&
    isStr(p['createdAt'], MAX_ISO_LEN) &&
    typeof p['actor'] === 'string' &&
    TUNING_ACTORS.has(p['actor']) &&
    typeof p['reason'] === 'string' &&
    p['reason'].length <= BOARD_REASON_MAX_CHARS &&
    isOptStr(p['evidenceSummary'], MAX_EVIDENCE_LEN) &&
    isOptStr(p['proposalId'], MAX_ID_LEN) &&
    isOptStr(p['revertedByEntryId'], MAX_ID_LEN) &&
    Array.isArray(p['diffs']) &&
    p['diffs'].length <= MAX_DIFFS &&
    p['diffs'].every(isDiff) &&
    fitsJson(p['diffs'], MAX_JSON_BYTES);
  if (!ok) throw invalid('tuning-ledger-append');
  return p as unknown as TuningLedgerEntry;
};

const muteOf = (payload: unknown): MutedTopic => {
  const p = recordOf('mute-upsert', payload);
  const ok =
    isStr(p['topic'], MAX_ID_LEN) &&
    isStr(p['scope'], MAX_ID_LEN) &&
    isStr(p['createdAt'], MAX_ISO_LEN) &&
    (p['expiresAt'] === null || isStr(p['expiresAt'], MAX_ISO_LEN));
  if (!ok) throw invalid('mute-upsert');
  return {
    topic: p['topic'] as string,
    scope: p['scope'] as string,
    createdAt: p['createdAt'] as string,
    expiresAt: p['expiresAt'] as string | null,
  };
};

const WRITE_OK = { ok: true } as const;

// --- dispatch ------------------------------------------------------------------------------------

/**
 * Run one validated board/tuning op against the store. Pure over `(db, type, payload)`; throws a
 * `TypeError` for any payload its guard rejects, before touching the DB.
 */
export const handleBoardOp = (db: Db, type: BoardOpType, payload: unknown): unknown => {
  switch (type) {
    case 'board-append':
      appendBoardAction(db, boardEntryOf(payload));
      return WRITE_OK;
    case 'board-read': {
      const p = recordOf(type, payload);
      if (!isStr(p['scope'], MAX_ID_LEN)) throw invalid(type);
      return readBoardActions(db, p['scope'], limitOf(type, p['limit']));
    }
    case 'interaction-append':
      appendInteractionEvent(db, interactionOf(payload));
      return WRITE_OK;
    case 'interaction-read': {
      const p = recordOf(type, payload);
      if (!isStr(p['scope'], MAX_ID_LEN) || !isFiniteNum(p['sinceMs'])) throw invalid(type);
      // The repo returns ascending; keep the NEWEST rows (the affinity window), still ascending.
      return readInteractionEvents(db, p['scope'], p['sinceMs']).slice(-MAX_READ_ROWS);
    }
    case 'kv-read': {
      const { scope, key } = kvKeyOf(type, recordOf(type, payload));
      return readKv(db, scope, key);
    }
    case 'kv-write': {
      const p = recordOf(type, payload);
      const { scope, key } = kvKeyOf(type, p);
      const { value, updatedAtIso } = p;
      if (typeof value !== 'string' || value.length > MAX_KV_VALUE_LEN) throw invalid(type);
      if (!isStr(updatedAtIso, MAX_ISO_LEN)) throw invalid(type);
      writeKv(db, scope, key, value, updatedAtIso);
      return WRITE_OK;
    }
    case 'topic-volume': {
      const { streamKey, fromMs } = aggregateOf(type, recordOf(type, payload));
      return topicVolume(db, streamKey, fromMs);
    }
    case 'publisher-mix': {
      const p = recordOf(type, payload);
      const { streamKey, fromMs } = aggregateOf(type, p);
      if (!isStr(p['desk'], MAX_ID_LEN)) throw invalid(type);
      return publisherMix(db, streamKey, p['desk'], fromMs).slice(0, MAX_READ_ROWS);
    }
    case 'first-launch':
      return firstLaunchAt(db);
    case 'tuning-read': {
      const p = recordOf(type, payload);
      if (!isStr(p['profileId'], MAX_ID_LEN)) throw invalid(type);
      return readTuningProfile(db, p['profileId']);
    }
    case 'tuning-write':
      upsertTuningProfile(db, profileOf(payload));
      return WRITE_OK;
    case 'tuning-ledger-append':
      appendLedgerEntry(db, ledgerEntryOf(payload));
      return WRITE_OK;
    case 'tuning-ledger-read':
      return readLedger(db, limitOf(type, recordOf(type, payload)['limit']));
    case 'mute-upsert':
      upsertMutedTopic(db, muteOf(payload));
      return WRITE_OK;
    case 'mutes-active': {
      const p = recordOf(type, payload);
      if (!isStr(p['nowIso'], MAX_ISO_LEN)) throw invalid(type);
      return readActiveMutedTopics(db, p['nowIso']).slice(0, MAX_READ_ROWS);
    }
    default: {
      const unreachable: never = type;
      throw new TypeError('unknown board op: ' + String(unreachable));
    }
  }
};
