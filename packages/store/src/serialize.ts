/**
 * The serialization boundary: `Signal` <-> a SQLite row. This is where Pitfall 3 (byte-identical
 * rebuild) is won or lost — `dimensions`, `provenance`, and the JSON-backed value kinds are written
 * through `canonicalJson` (keys sorted recursively) so a drop-and-rebuild is byte-for-byte stable
 * regardless of insertion order.
 *
 * Type mapping (PRD §14.1):
 *   - scalar.n / duration.ms          -> value_num  (REAL)
 *   - money.minor (+ money.currency)  -> value_minor (INTEGER) + value_ccy  (NEVER REAL — §6.3)
 *   - text.v                          -> value_text
 *   - enum / interval / geo / ref     -> value_json (canonicalJson)
 *   - bool.v                          -> value_json (canonicalJson; a 1-field object)
 *   - observedAt / ingestedAt (ISO)   -> observed_at / ingested_at (epoch-ms INTEGER, UTC)
 *   - provenance.upstreamId           -> upstream_id (the idempotency key; absent -> NULL)
 *   - ttlSeconds                      -> ttl_seconds (v2, WR-10; expires_at stays the DERIVED GC
 *                                        stamp — persisting the input keeps D-11 round-trip fidelity)
 */

import { canonicalJson, type Signal, type SignalValue } from '@widgethub/core';
import type { Row, SqlParam } from './db.js';

/** A fully-bound row ready for the insert statement, in schema column order. */
export interface SignalRow {
  readonly id: string;
  readonly source_id: string;
  readonly stream_key: string;
  readonly observed_at: number;
  readonly ingested_at: number;
  readonly value_kind: string;
  readonly value_num: number | null;
  readonly value_minor: number | null;
  readonly value_ccy: string | null;
  readonly value_text: string | null;
  readonly value_json: string | null;
  readonly unit: string | null;
  readonly dimensions: string;
  readonly confidence: number;
  readonly provenance: string;
  readonly upstream_id: string | null;
  readonly expires_at: number | null;
  readonly schema_version: number;
  readonly ttl_seconds: number | null;
}

/** Parse an ISO-8601 instant to epoch-ms, rejecting unparseable strings loudly. */
const isoToEpochMs = (iso: string): number => {
  const ms = new Date(iso).getTime();
  if (!Number.isFinite(ms)) {
    throw new RangeError(`unparseable timestamp: ${iso}`);
  }
  return ms;
};

/** Format epoch-ms back to a stable ISO-8601 UTC instant (round-trips `isoToEpochMs`). */
const epochMsToIso = (ms: number): string => new Date(ms).toISOString();

/** Decompose a SignalValue into its column slots. Exactly one typed column is populated per kind. */
interface ValueColumns {
  readonly value_num: number | null;
  readonly value_minor: number | null;
  readonly value_ccy: string | null;
  readonly value_text: string | null;
  readonly value_json: string | null;
}

const EMPTY_COLUMNS: ValueColumns = {
  value_num: null,
  value_minor: null,
  value_ccy: null,
  value_text: null,
  value_json: null,
};

/** Project a SignalValue onto the typed value columns. Money integrity is enforced here. */
const valueToColumns = (value: SignalValue): ValueColumns => {
  switch (value.kind) {
    case 'scalar':
      return { ...EMPTY_COLUMNS, value_num: value.n };
    case 'duration':
      return { ...EMPTY_COLUMNS, value_num: value.ms };
    case 'money':
      if (!Number.isInteger(value.minor)) {
        // Floating-point currency is a defect class we do not have (§6.3).
        throw new RangeError(`money.minor must be an integer, got ${value.minor}`);
      }
      return { ...EMPTY_COLUMNS, value_minor: value.minor, value_ccy: value.currency };
    case 'text':
      // value_text carries the content (so a metric can extract a numeric feature of it); value_json
      // carries the full kind so `truncated` round-trips with full envelope fidelity (D-11).
      return { ...EMPTY_COLUMNS, value_text: value.v, value_json: canonicalJson(value) };
    case 'bool':
    case 'enum':
    case 'interval':
    case 'geo':
    case 'ref':
      // canonicalJson sorts keys so the serialized form is deterministic (Pitfall 3).
      return { ...EMPTY_COLUMNS, value_json: canonicalJson(value) };
    default:
      return assertNever(value);
  }
};

/** Reconstruct a SignalValue from a row's typed columns, inverting `valueToColumns`. */
const columnsToValue = (row: Row): SignalValue => {
  const kind = String(row['value_kind']);
  switch (kind) {
    case 'scalar':
      return { kind: 'scalar', n: Number(row['value_num']) };
    case 'duration':
      return { kind: 'duration', ms: Number(row['value_num']) };
    case 'money':
      return {
        kind: 'money',
        minor: Number(row['value_minor']),
        currency: String(row['value_ccy']),
      };
    case 'text':
      // text stores the full kind in value_json (and the content in value_text for queryability);
      // read value_json back so `truncated` round-trips.
      return JSON.parse(String(row['value_json'])) as SignalValue;
    case 'bool':
    case 'enum':
    case 'interval':
    case 'geo':
    case 'ref':
      return JSON.parse(String(row['value_json'])) as SignalValue;
    default:
      throw new RangeError(`unknown value_kind: ${kind}`);
  }
};

/**
 * Serialize a Signal to a row. `dimensions` and `provenance` go through `canonicalJson` so a rebuild
 * is byte-identical; timestamps convert ISO -> epoch-ms; `expires_at` is NOT set here (the insert
 * layer stamps it from ttlSeconds/retention class so GC is an index scan, SIG-05).
 */
export const signalToRow = (s: Signal): SignalRow => {
  const columns = valueToColumns(s.value);
  return {
    id: s.id,
    source_id: s.sourceId,
    stream_key: s.streamKey,
    observed_at: isoToEpochMs(s.observedAt),
    ingested_at: isoToEpochMs(s.ingestedAt),
    value_kind: s.value.kind,
    value_num: columns.value_num,
    value_minor: columns.value_minor,
    value_ccy: columns.value_ccy,
    value_text: columns.value_text,
    value_json: columns.value_json,
    unit: s.unit,
    dimensions: canonicalJson(s.dimensions),
    confidence: s.confidence,
    provenance: canonicalJson(s.provenance),
    upstream_id: s.provenance.upstreamId ?? null,
    expires_at: null,
    schema_version: s.schemaVersion,
    ttl_seconds: s.ttlSeconds,
  };
};

/** Reconstruct a Signal from a stored row, inverting `signalToRow`. */
export const rowToSignal = (row: Row): Signal => {
  const provenance = JSON.parse(String(row['provenance'])) as Signal['provenance'];
  const dimensions = JSON.parse(String(row['dimensions'])) as Record<string, string>;
  const unit = row['unit'];
  const ttl = row['ttl_seconds'];
  return {
    id: String(row['id']),
    sourceId: String(row['source_id']),
    streamKey: String(row['stream_key']),
    observedAt: epochMsToIso(Number(row['observed_at'])),
    ingestedAt: epochMsToIso(Number(row['ingested_at'])),
    value: columnsToValue(row),
    unit: unit === null ? null : String(unit),
    dimensions,
    provenance,
    confidence: Number(row['confidence']),
    // Persisted since v2 (WR-10); pre-v2 rows read back NULL — no explicit provider TTL.
    ttlSeconds: ttl === null || ttl === undefined ? null : Number(ttl),
    schemaVersion: Number(row['schema_version']),
  };
};

/** The schema column order for `signal`, reused by the insert statement's VALUES list. */
export const SIGNAL_COLUMNS: readonly (keyof SignalRow)[] = [
  'id',
  'source_id',
  'stream_key',
  'observed_at',
  'ingested_at',
  'value_kind',
  'value_num',
  'value_minor',
  'value_ccy',
  'value_text',
  'value_json',
  'unit',
  'dimensions',
  'confidence',
  'provenance',
  'upstream_id',
  'expires_at',
  'schema_version',
  // Appended by the v2 ALTER TABLE, so it sits last in the physical column order (WR-10).
  'ttl_seconds',
] as const;

/** Flatten a SignalRow into positional params in `SIGNAL_COLUMNS` order for a bound INSERT. */
export const rowToParams = (row: SignalRow): SqlParam[] =>
  SIGNAL_COLUMNS.map((col) => row[col] as SqlParam);

const assertNever = (x: never): never => {
  throw new Error(`unhandled SignalValue kind: ${JSON.stringify(x)}`);
};
