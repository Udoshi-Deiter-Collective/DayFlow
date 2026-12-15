/**
 * Curated day-0 default sources (D-06, D-13) — the CORS-verified set that gives a fresh profile real
 * data on open, before the user adds anything.
 *
 * CORS verified 2026-12-15 (PERISHABLE — re-verify before release, 02-RESEARCH CORS table). A feed
 * that stops sending `Access-Control-Allow-Origin` simply goes `stalled` (D-08); it is NEVER routed
 * through an intermediary server to recover it — that would convert zero-custody into brokering.
 *
 * The set:
 *   - Open-Meteo forecast for a default city (London) — keyless, `ACAO:*`, no ETag → budget cadence.
 *     The user replaces this via city search (geocodeCity, D-07); geolocation is opt-in.
 *   - nager.date public holidays for a default country (GB) — keyless, `ACAO:*`, supports 304 (D-13).
 *   - NASA RSS (`https://www.nasa.gov/feed/`) — `ACAO:*` + ETag + Last-Modified (conditional GET).
 *   - solar/lunar — LOCAL, zero network, always available (populates the board even fully offline).
 */

import {
  HOLIDAYS_MANIFEST,
  OPEN_METEO_MANIFEST,
  RSS_MANIFEST,
  SOLAR_LUNAR_MANIFEST,
} from '@widgethub/connectors';
import type { AddSourceSpec, Registry } from './registry.js';

/** A default-city coordinate so the Open-Meteo forecast source has a concrete endpoint on day 0. */
const DEFAULT_CITY = { name: 'London', latitude: 51.5074, longitude: -0.1278, country: 'GB' };
const DEFAULT_COUNTRY = 'GB';
const DEFAULT_YEAR = new Date().getUTCFullYear();

/** Compose the Open-Meteo forecast URL for a lat/lon (the connector then normalizes the payload). */
const openMeteoForecastUrl = (lat: number, lon: number): string =>
  `${OPEN_METEO_MANIFEST.defaultEndpoints[0]}?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&hourly=temperature_2m&timezone=UTC`;

/**
 * nager.date public-holidays URL for a year + country (D-13). The base endpoint is
 * `https://date.nager.at/api/v3/PublicHolidays` (from HOLIDAYS_MANIFEST.defaultEndpoints[0]) — the
 * only browser-CORS-readable public-holiday source verified 2026-12-15 (ACAO:* + 304; PERISHABLE).
 */
const holidaysUrl = (year: number, country: string): string =>
  `${HOLIDAYS_MANIFEST.defaultEndpoints[0]}/${year}/${country}`;

/**
 * The curated day-0 set as add specs. Each carries a stable `key` so {@link seedDefaultSources} is
 * idempotent — re-seeding finds the existing key and inserts nothing.
 */
export const DEFAULT_SOURCES: readonly (AddSourceSpec & { readonly key: string })[] = [
  {
    key: 'default:open-meteo:London',
    connector: OPEN_METEO_MANIFEST.connector,
    endpoint: openMeteoForecastUrl(DEFAULT_CITY.latitude, DEFAULT_CITY.longitude),
    cadenceSeconds: OPEN_METEO_MANIFEST.cadenceSeconds,
    conditionalRequests: OPEN_METEO_MANIFEST.conditionalRequests,
    userSupplied: false,
    config: { city: DEFAULT_CITY },
  },
  {
    key: 'default:holidays:GB',
    connector: HOLIDAYS_MANIFEST.connector,
    endpoint: holidaysUrl(DEFAULT_YEAR, DEFAULT_COUNTRY),
    cadenceSeconds: HOLIDAYS_MANIFEST.cadenceSeconds,
    conditionalRequests: HOLIDAYS_MANIFEST.conditionalRequests,
    userSupplied: false,
    config: { country: DEFAULT_COUNTRY, year: DEFAULT_YEAR },
  },
  {
    key: 'default:rss:nasa',
    connector: RSS_MANIFEST.connector,
    // NASA feed — www.nasa.gov/feed/ (verified ACAO:* + ETag + Last-Modified 2026-12-15, PERISHABLE).
    endpoint: 'https://www.nasa.gov/feed/',
    cadenceSeconds: RSS_MANIFEST.cadenceSeconds,
    conditionalRequests: RSS_MANIFEST.conditionalRequests,
    userSupplied: false,
  },
  {
    key: 'default:solar-lunar:local',
    connector: SOLAR_LUNAR_MANIFEST.connector,
    // Empty endpoint: solar/lunar is computed locally from core ephemeris — no network (D-06).
    endpoint: '',
    cadenceSeconds: SOLAR_LUNAR_MANIFEST.cadenceSeconds,
    conditionalRequests: SOLAR_LUNAR_MANIFEST.conditionalRequests,
    userSupplied: false,
    config: { local: true, latitude: DEFAULT_CITY.latitude, longitude: DEFAULT_CITY.longitude },
  },
];

/**
 * Seed the curated defaults into a profile, idempotently (D-06). A source is seeded only if no
 * existing source carries its stable `key` in config_json — so re-running on an already-seeded
 * profile adds nothing. Returns the ids actually inserted this call (empty on a re-seed).
 */
export const seedDefaultSources = async (registry: Registry): Promise<string[]> => {
  const existing = await registry.listSources();
  const seen = new Set(existing.map((s) => s.connector + ':' + s.endpoint));
  const inserted: string[] = [];
  for (const spec of DEFAULT_SOURCES) {
    const signature = spec.connector + ':' + spec.endpoint;
    if (seen.has(signature)) continue;
    const result = await registry.addSource({
      connector: spec.connector,
      endpoint: spec.endpoint,
      cadenceSeconds: spec.cadenceSeconds,
      conditionalRequests: spec.conditionalRequests,
      userSupplied: spec.userSupplied,
      ...(spec.config !== undefined ? { config: { ...spec.config, defaultKey: spec.key } } : {}),
    });
    if (result.ok) {
      inserted.push(result.id);
      seen.add(signature);
    }
  }
  return inserted;
};
