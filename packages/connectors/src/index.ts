/**
 * @widgethub/connectors — pure normalizers, one directory per connector.
 *
 * A connector is a pure function `provider payload → Signal[]` and nothing else. Transport (fetch,
 * ETag/If-Modified-Since, backoff, circuit breaker) lives in the host, which is what lets the same
 * connector run device-side or relay-side unchanged (CONTRIBUTING §3). The `connectors-no-transport`
 * dependency-cruiser rule fires the moment this package exists.
 *
 * This is the package entry point. The Open-Meteo, ICS (ical.js), RSS/Atom (fast-xml-parser), and
 * solar/lunar normalizers plus their fixture matrices land in subsequent Phase-2 plans. Re-exporting
 * the core envelope type here establishes the boundary dependency on core and gives the exports map
 * a buildable target.
 */

export type { Signal, SignalValue } from '@widgethub/core';
