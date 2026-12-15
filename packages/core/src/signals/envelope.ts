/**
 * The Signal envelope — the single integration contract every connector emits (PRD §6.3).
 *
 * Reproduced verbatim from PRD §6.3. This is the one shape that crosses every boundary: a
 * connector normalizer returns `Signal[]`, the store persists them append-only, and the engine
 * derives everything downstream from them. `observedAt` (when the fact was true) and `ingestedAt`
 * (when we learned it) are deliberately separate — baselines read `observedAt`, the "what's new"
 * ribbon reads `ingestedAt`, and a late-arriving fact must not become a phantom anomaly (SIG-03).
 *
 * exactOptionalPropertyTypes is on (tsconfig.base.json): optional members use a bare `?:` and are
 * present-or-absent, NEVER `| undefined`.
 */

/**
 * A unit string. ISO-4217 currency codes, 'count' | 'step' | 'ms' | 'kcal' and the like are all
 * strings; we keep this a branded alias rather than enumerating an open, provider-defined set.
 */
export type Unit = string;

/**
 * Retention class used downstream for per-class GC (SIG-05). `text` is the stricter-retention class
 * (7-day default) for high-cardinality content; `derived` rows are rebuildable caches.
 */
export type DataClass = 'high-cadence' | 'low-cadence' | 'text' | 'derived';

export interface Signal<T = SignalValue> {
  id: string; // ULID — monotonic, sortable
  sourceId: string; // FK → Source
  streamKey: string; // e.g. "calendar.events"
  observedAt: string; // ISO 8601 with offset — when the fact was true
  ingestedAt: string; // ISO 8601 — when we learned it
  value: T;
  unit: Unit | null; // 'count' | 'step' | 'ms' | 'kcal' | ISO-4217 | …
  dimensions: Record<string, string>; // low-cardinality tags: account, category, calendar
  provenance: {
    connector: string; // 'google-calendar'
    connectorVersion: string;
    fetchedVia: 'device' | 'relay' | 'webhook' | 'manual' | 'derived';
    upstreamId?: string; // for idempotent upsert — present-or-absent, not `| undefined`
  };
  confidence: number; // 0..1 — estimates/forecasts are < 1
  ttlSeconds: number | null; // retention hint; null = keep per policy
  schemaVersion: number;
}

export type SignalValue =
  | { kind: 'scalar'; n: number }
  | { kind: 'money'; minor: number; currency: string } // integer minor units, never float
  | { kind: 'duration'; ms: number }
  | { kind: 'enum'; v: string; domain: string[] }
  | { kind: 'bool'; v: boolean }
  | { kind: 'interval'; startsAt: string; endsAt: string }
  | { kind: 'geo'; lat: number; lon: number; accuracyM?: number }
  | { kind: 'text'; v: string; truncated: boolean }
  | { kind: 'ref'; uri: string; title: string; mime?: string };

/** The nine SignalValue discriminants, as a readonly tuple for guards to range over. */
export const SIGNAL_VALUE_KINDS = [
  'scalar',
  'money',
  'duration',
  'enum',
  'bool',
  'interval',
  'geo',
  'text',
  'ref',
] as const;

export type SignalValueKind = (typeof SIGNAL_VALUE_KINDS)[number];
