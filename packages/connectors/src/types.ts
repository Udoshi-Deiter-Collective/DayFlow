/**
 * The connector contract — the hard purity boundary (CONN-01, WH-060).
 *
 * A connector is a pure function `payload → Signal[]` and NOTHING else. The payload is bytes the
 * host already fetched (02-04 owns fetch, ETag/If-Modified-Since, backoff, circuit breaker, SSRF
 * scheme allowlist, size/timeout caps). A normalizer MUST NOT call `fetch`, open a socket, read a
 * file, or reach the network. The `connectors-no-transport` dependency-cruiser rule catches node
 * HTTP builtins (http/https/net/tls/…) but NOT the `fetch` global — so purity is enforced here
 * STRUCTURALLY by the `Normalizer<P>` signature and by the acceptance greps in the plan, not by a
 * single automatic gate (02-RESEARCH anti-pattern: "Putting fetch in connectors").
 *
 * This is what lets the same connector run device-side or relay-side unchanged: the transport
 * differs, the normalizer does not.
 */

import type { DataClass, Signal } from '@widgethub/core';

/**
 * Everything the host injects when it runs a normalizer. The clock and entropy are ports (never
 * ambient `Date.now()`/`Math.random()`), so a normalizer is deterministic and byte-identical on
 * replay — the same requirement `core` holds (WH-014). `fallbackObservedAtMs` is used only when a
 * payload item genuinely carries no timestamp of its own; `observedAt` otherwise always comes from
 * the fact itself (CONN-02: observedAt is fact-true-time, never fetch time).
 */
export interface NormalizeCtx {
  /** FK → Source; stamped onto every emitted Signal's `sourceId`. */
  readonly sourceId: string;
  /** Monotonic ULID factory from the host's `createUlidFactory(clock, rng)`. */
  readonly ulid: () => string;
  /** Injected `clock.now()` in epoch ms — the `ingestedAt` stamp ("when we learned it"). */
  readonly nowMs: number;
  /** Used for `observedAt` only when a payload item has no timestamp of its own. */
  readonly fallbackObservedAtMs: number;
  /** Deterministic content hash (core's FNV-1a) — the idempotency fallback for feeds without a stable id. */
  readonly contentHash: (parts: readonly string[]) => string;
}

/** How a connector derives its idempotent upsert key (CONN-02). */
export type UpstreamIdStrategy = 'stable' | 'content-hash';

/** Declared rate budget — the real ceiling, not the enforcement floor (DATA_SOURCES "courtesy"). */
export interface RateBudget {
  readonly perDay?: number;
  readonly perMinute?: number;
}

/**
 * The certification facts a connector declares about itself. `certifyConnector` asserts the
 * device-applicable checklist items (DATA_SOURCES.md lines 93-108) are satisfiable from this
 * manifest, so CONN-02's checklist becomes an assertable artifact rather than a prose gate.
 */
export interface ConnectorManifest {
  /** Stable connector id, e.g. 'open-meteo'. Stamped onto `provenance.connector`. */
  readonly connector: string;
  /** Monotonic connector version string, e.g. '1'. Stamped onto `provenance.connectorVersion`. */
  readonly connectorVersion: string;
  /** Stream keys this connector can emit, e.g. ['weather.temperature', 'weather.code']. */
  readonly streams: readonly string[];
  /** Polling cadence in seconds — budget-driven for feeds with no ETag (pitfall 5). */
  readonly cadenceSeconds: number;
  /** The real rate ceiling, declared so the host's scheduler stays within it. */
  readonly rateBudget: RateBudget;
  /** Whether the upstream supports ETag/If-Modified-Since (Open-Meteo: false — pitfall 5). */
  readonly conditionalRequests: boolean;
  /** Retention class for emitted signals (SIG-05 per-class GC). */
  readonly retentionClass: DataClass;
  /** How idempotent upsert keys are derived (CONN-02). */
  readonly upstreamIdStrategy: UpstreamIdStrategy;
  /** License recorded in DATA_SOURCES.md, e.g. 'CC-BY 4.0'. */
  readonly license: string;
  /** Attribution string to render in the widget detail view, or null when none is required. */
  readonly attribution: string | null;
  /** Storage-term TTL hint in seconds, or null when the provider imposes no storage term. */
  readonly ttlSeconds: number | null;
  /** CORS-verified default endpoints (perishable — re-measured per release). Empty = no network. */
  readonly defaultEndpoints: readonly string[];
}

/**
 * The normalizer contract. Takes an ALREADY-FETCHED payload plus the injected context and returns
 * the signals it represents. Pure: no `fetch`, no sockets, no files, no network. This signature IS
 * the purity boundary — see the module docstring.
 */
export type Normalizer<P = unknown> = (payload: P, ctx: NormalizeCtx) => Signal[];
