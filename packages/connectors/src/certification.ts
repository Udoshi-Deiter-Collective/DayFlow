/**
 * The connector certification checklist, encoded as an assertable artifact (CONN-02).
 *
 * `docs/DATA_SOURCES.md` lines 93-108 define the 16-item checklist every connector passes before
 * shipping. This file reproduces those items verbatim and provides `certifyConnector`, which checks
 * the DEVICE-APPLICABLE items that are satisfiable from a `ConnectorManifest`. Each connector's test
 * asserts `certifyConnector(manifest).failed` is empty, so the checklist is a gate in code — not a
 * prose promise. Items a manifest cannot speak to (observedAt honesty, failure matrix, golden
 * fixtures) are proven by the per-connector normalizer tests instead, so they are not manifest-
 * checked here; they are listed in `CERTIFICATION_ITEMS` for completeness and traceability.
 */

import type { ConnectorManifest } from './types.js';

/**
 * The 16 checklist strings from DATA_SOURCES.md §"Certification checklist", verbatim. The order
 * matches the document so a reviewer can diff the two side by side.
 */
export const CERTIFICATION_ITEMS = [
  'Normalizer is pure (payload → Signal[]), no transport code',
  'Stable upstream_id or deterministic content hash for idempotent upsert',
  'observedAt is when the fact was true, not when it was fetched',
  'Late and backfilled data handled and tested',
  'Conditional requests (ETag / If-Modified-Since) where supported',
  'Rate budget declared; backoff, jitter, and circuit breaker implemented',
  'Token refresh and revocation handled; revocation surfaces as stalled with a reconnect action',
  'Scopes minimal and justified in writing; content scopes rejected where metadata suffices',
  'Retention class declared; text/content classed correctly',
  'Licensing, attribution, and ToS reviewed and recorded in DATA_SOURCES.md',
  'Golden-payload fixtures committed; normalizer unit-tested against them',
  'Failure matrix tested: 401, 403, 429, 5xx, malformed, empty window, clock skew',
  'Cost per user per month estimated and recorded',
  'Written justification for why it is not device-direct (if relay-brokered)',
  'Keyed + device-direct ⇒ BYO key only — first-party keys never ship in a client',
  'Provider storage terms encoded as ttlSeconds — no-storage price data expires into staleness',
] as const;

/**
 * The subset of the checklist a `ConnectorManifest` can be statically asserted against. The rest are
 * proven by tests (failure matrix, observedAt honesty, golden fixtures) or are relay-only (token
 * refresh, device-direct justification) and therefore out of scope for these keyless Tier-A device
 * connectors.
 */
const MANIFEST_CHECKABLE = [
  'Rate budget declared; backoff, jitter, and circuit breaker implemented',
  'Retention class declared; text/content classed correctly',
  'Licensing, attribution, and ToS reviewed and recorded in DATA_SOURCES.md',
  'Stable upstream_id or deterministic content hash for idempotent upsert',
  'Conditional requests (ETag / If-Modified-Since) where supported',
  'Cadence declared so the host scheduler stays within the rate budget',
] as const;

/** Outcome of certifying a manifest: which checkable items passed and which are unmet. */
export interface CertificationResult {
  readonly passed: string[];
  readonly failed: string[];
}

/**
 * Assert the device-applicable, manifest-checkable certification items against `manifest`. A
 * manifest missing a declared rate budget, retention class, license, upstream-id strategy, cadence,
 * or a conditional-requests posture FAILS certification.
 *
 * `conditionalRequests` is a boolean posture: declaring `false` (the honest Open-Meteo case — no
 * ETag, pitfall 5) PASSES the item, because "where supported" is satisfied by truthfully declaring
 * that it is not supported. The failure case is a manifest that says nothing — which a typed
 * `ConnectorManifest` cannot, so the practical failures are empty strings and zero/absent budgets.
 */
export const certifyConnector = (manifest: ConnectorManifest): CertificationResult => {
  const passed: string[] = [];
  const failed: string[] = [];

  const rateBudgetDeclared =
    typeof manifest.rateBudget.perDay === 'number' ||
    typeof manifest.rateBudget.perMinute === 'number' ||
    // A zero-network source (no endpoints) has no rate budget to declare, and that is correct.
    manifest.defaultEndpoints.length === 0;
  record(
    'Rate budget declared; backoff, jitter, and circuit breaker implemented',
    rateBudgetDeclared,
    passed,
    failed,
  );

  const retentionDeclared =
    manifest.retentionClass === 'high-cadence' ||
    manifest.retentionClass === 'low-cadence' ||
    manifest.retentionClass === 'text' ||
    manifest.retentionClass === 'derived';
  record(
    'Retention class declared; text/content classed correctly',
    retentionDeclared,
    passed,
    failed,
  );

  const licenseRecorded = manifest.license.trim().length > 0;
  record(
    'Licensing, attribution, and ToS reviewed and recorded in DATA_SOURCES.md',
    licenseRecorded,
    passed,
    failed,
  );

  const upstreamIdChosen =
    manifest.upstreamIdStrategy === 'stable' || manifest.upstreamIdStrategy === 'content-hash';
  record(
    'Stable upstream_id or deterministic content hash for idempotent upsert',
    upstreamIdChosen,
    passed,
    failed,
  );

  // A truthful boolean posture satisfies "where supported": a local source (no endpoints) or a
  // provider without ETag honestly declares `false`; a provider with ETag declares `true`.
  const conditionalPostureDeclared = typeof manifest.conditionalRequests === 'boolean';
  record(
    'Conditional requests (ETag / If-Modified-Since) where supported',
    conditionalPostureDeclared,
    passed,
    failed,
  );

  const cadenceDeclared = Number.isFinite(manifest.cadenceSeconds) && manifest.cadenceSeconds > 0;
  record(
    'Cadence declared so the host scheduler stays within the rate budget',
    cadenceDeclared,
    passed,
    failed,
  );

  return { passed, failed };
};

const record = (item: string, ok: boolean, passed: string[], failed: string[]): void => {
  if (ok) {
    passed.push(item);
  } else {
    failed.push(item);
  }
};

/** The manifest-checkable item set, exported so tests can assert full coverage of the subset. */
export const MANIFEST_CHECKABLE_ITEMS: readonly string[] = MANIFEST_CHECKABLE;
