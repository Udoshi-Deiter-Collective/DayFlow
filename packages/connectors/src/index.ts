/**
 * @dayflow/connectors — pure normalizers, one directory per connector.
 *
 * A connector is a pure function `provider payload → Signal[]` and nothing else. Transport (fetch,
 * ETag/If-Modified-Since, backoff, circuit breaker) lives in the host, which is what lets the same
 * connector run device-side or relay-side unchanged (CONTRIBUTING §3). The `connectors-no-transport`
 * dependency-cruiser rule catches node HTTP builtins; the `fetch` global is kept out structurally by
 * the `Normalizer<P>` signature (`payload → Signal[]`), not by a depcruise rule (02-RESEARCH).
 *
 * This is the package entry point. It re-exports the connector contract, the certification harness,
 * and every Phase-2 keyless connector's manifest + normalizer.
 */

export type { Signal, SignalValue } from '@dayflow/core';
export type { CertificationResult } from './certification.js';
// The contract every connector implements, and the certification checklist encoded as an artifact.
export {
  CERTIFICATION_ITEMS,
  certifyConnector,
  MANIFEST_CHECKABLE_ITEMS,
} from './certification.js';
// nager.date public holidays — the day-0 holiday default (D-13).
export { HOLIDAYS_MANIFEST, normalizeHolidays } from './holidays/index.js';
// ICS / iCalendar — ical.js, bounded 90-day RRULE expansion; user-supplied URLs only (D-13).
export { ICS_MANIFEST, normalizeIcs } from './ics/index.js';
export type { NewsDesk } from './news-desk/index.js';
// News desk — server-aggregated `/alpha/news` stories as scalar `feed.story` markers (relay, D-31),
// plus RSS items → derived `feed.story` markers so story volume outlives the 7-day text retention.
export {
  NEWS_DESK_MANIFEST,
  NEWS_DESKS,
  normalizeNewsDesk,
  storyMarkersFromFeedItems,
} from './news-desk/index.js';
// Open-Meteo — weather + air quality (geocoding feeds the host's city search).
export { normalizeOpenMeteo, OPEN_METEO_MANIFEST } from './open-meteo/index.js';
// RSS / Atom / JSON-Feed — fast-xml-parser, entity expansion disabled (DoS mitigation).
export { normalizeRss, RSS_MANIFEST } from './rss/index.js';
export type { SolarLunarInput } from './solar-lunar/index.js';
// Solar/lunar — local ephemeris, zero network, the always-available day-0 source.
export { normalizeSolarLunar, SOLAR_LUNAR_MANIFEST } from './solar-lunar/index.js';
export type {
  ConnectorManifest,
  NormalizeCtx,
  Normalizer,
  RateBudget,
  UpstreamIdStrategy,
} from './types.js';
