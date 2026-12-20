/**
 * Shared, pure helper for assembling a `Signal` envelope from the parts a normalizer computes.
 *
 * Every normalizer stamps the same host-injected fields (`id`, `sourceId`, `ingestedAt`) the same
 * way; centralizing that keeps the per-connector code about the DATA, not the envelope ceremony,
 * and guarantees the envelope is assembled identically across connectors. Pure — no clock, no
 * network; `ctx.ulid()` and `ctx.nowMs` are the injected ports.
 */

import type { Signal, SignalValue } from '@dayflow/core';
import type { NormalizeCtx } from './types.js';

/** ISO-8601-with-offset string for an epoch-ms instant (always UTC `Z` — deterministic). */
export const isoUtc = (epochMs: number): string => new Date(epochMs).toISOString();

/** The caller-supplied parts of a signal; the host-injected parts are filled from `ctx`. */
export interface SignalParts {
  readonly streamKey: string;
  readonly observedAtMs: number;
  readonly value: SignalValue;
  readonly unit: string | null;
  readonly dimensions: Record<string, string>;
  readonly upstreamId: string;
  readonly confidence: number;
  readonly ttlSeconds: number | null;
  readonly connector: string;
  readonly connectorVersion: string;
  /**
   * Transport provenance override. Omitted ⇒ `'device'` (the keyless device-direct connectors).
   * Server-aggregated payloads declare `'relay'` and signals computed from other signals declare
   * `'derived'`, so provenance never over-claims device-direct (D-31).
   */
  readonly fetchedVia?: 'device' | 'relay' | 'derived';
}

/**
 * Build a fully-formed `Signal`. `ingestedAt` is `ctx.nowMs` (when we learned it); `observedAt` is
 * the caller's fact-true-time (when it was true). `fetchedVia` defaults to `'device'` (the
 * device-direct keyless connectors); `parts.fetchedVia` overrides it for relay-aggregated payloads
 * and derived markers.
 */
export const buildSignal = (parts: SignalParts, ctx: NormalizeCtx): Signal => ({
  id: ctx.ulid(),
  sourceId: ctx.sourceId,
  streamKey: parts.streamKey,
  observedAt: isoUtc(parts.observedAtMs),
  ingestedAt: isoUtc(ctx.nowMs),
  value: parts.value,
  unit: parts.unit,
  dimensions: parts.dimensions,
  provenance: {
    connector: parts.connector,
    connectorVersion: parts.connectorVersion,
    fetchedVia: parts.fetchedVia ?? 'device',
    upstreamId: parts.upstreamId,
  },
  confidence: parts.confidence,
  ttlSeconds: parts.ttlSeconds,
  schemaVersion: 1,
});

/** Parse an ISO-8601 string to epoch ms, returning null when it is absent or unparseable. */
export const parseIsoMs = (value: unknown): number | null => {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
};

/** True when `value` is a finite number. Narrows `unknown` payload fields safely. */
export const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
