/**
 * Ingest glue — wires the pure connectors (02-03) to the idempotent store (02-02).
 *
 * The host already fetched the bytes (transport.ts). `ingestPayload` builds a {@link NormalizeCtx}
 * (a real ULID factory from the injected clock+entropy, `nowMs = clock.now()`, the core content
 * hash), selects the connector's normalizer by `source.connector`, runs it (PURE — no network), and
 * `dbClient.insert`s the resulting `Signal[]`. Idempotency is the store's job (SIG-02 partial unique
 * index): re-polling or refresh-on-open re-ingesting the same payload inserts zero new rows.
 *
 * NO normalizer touches the network — that is the structural purity boundary the connectors package
 * holds. This file only orchestrates: fetched payload → parse (for JSON connectors) → normalize →
 * insert.
 *
 * Open-Meteo city search (D-07) also lives here because it IS a host fetch (allowed only in the
 * host). `geocodeCity` hits the keyless geocoding endpoint; `useMyLocation` is strictly opt-in,
 * invoked only on explicit user action, never on load — the coordinates are used locally to build a
 * weather source and are transmitted only to Open-Meteo's forecast endpoint (PRIVACY.md local-first).
 */

import {
  type NormalizeCtx,
  type Normalizer,
  normalizeHolidays,
  normalizeIcs,
  normalizeOpenMeteo,
  normalizeRss,
  normalizeSolarLunar,
  storyMarkersFromFeedItems,
} from '@dayflow/connectors';
import type { Clock, Rng, Signal } from '@dayflow/core';
import { contentHash, createUlidFactory } from '@dayflow/core';
import type { DbClient } from './db-client.js';
import type { AddSourceSpec } from './registry.js';
import type { IngestFn, SourceRow } from './scheduler.js';
import type { FetchResult } from './transport.js';

/** Connector id → its pure normalizer. The dispatch map the host selects from by `source.connector`. */
const NORMALIZERS: Record<string, Normalizer> = {
  'open-meteo': normalizeOpenMeteo,
  rss: normalizeRss,
  holidays: normalizeHolidays,
  ics: normalizeIcs,
  'solar-lunar': normalizeSolarLunar,
};

/**
 * RSS sources (by their curated `config.defaultKey`) whose items ALSO count toward a desk's story
 * volume. Each item is mirrored as a text-free `feed.story` marker (fetchedVia 'derived') so the
 * desk's volume survives the 7-day text GC for the 28-day baseline — the device-direct proof behind
 * the Space & science sample Watch (D-31). User-added feeds carry no defaultKey and get no markers.
 */
export const RSS_SOURCE_DESKS: Readonly<Record<string, string>> = { 'default:rss:nasa': 'space' };

/** The desk an rss source's items feed, or undefined when it has none. */
const rssDeskOf = (source: SourceRow): string | undefined => {
  const key = source.config?.['defaultKey'];
  return typeof key === 'string' && Object.hasOwn(RSS_SOURCE_DESKS, key)
    ? RSS_SOURCE_DESKS[key]
    : undefined;
};

/** The minimum of a DbClient `ingestPayload` needs — kept narrow so tests pass a tiny fake. */
export type IngestDbClient = Pick<DbClient, 'insert'>;

/**
 * Normalize a fetched payload for a source and insert the resulting signals (idempotent, SIG-02).
 * The payload is whatever the transport returned as the body; JSON connectors are parsed here, feed
 * connectors (rss/ics) receive the raw string wrapped as the normalizer expects.
 */
export const ingestPayload = async (
  dbClient: IngestDbClient,
  source: SourceRow,
  payload: unknown,
  deps: { clock: Clock; rng: Rng },
): Promise<{ inserted: number }> => {
  const normalizer = NORMALIZERS[source.connector];
  if (normalizer === undefined) return { inserted: 0 };

  const ulid = createUlidFactory(deps.clock, deps.rng);
  const nowMs = deps.clock.now();
  const ctx: NormalizeCtx = {
    sourceId: source.id,
    ulid,
    nowMs,
    fallbackObservedAtMs: nowMs,
    contentHash,
  };

  // solar-lunar is LOCAL (no network): its input is computed from the source's config (lat/lon) and
  // the current date, NOT a fetched body. The scheduler hands this connector a null body (D-06).
  const input =
    source.connector === 'solar-lunar'
      ? buildSolarLunarInput(source, nowMs)
      : parsePayload(source.connector, payload);

  const normalized: Signal[] = normalizer(input, ctx);
  const desk = source.connector === 'rss' ? rssDeskOf(source) : undefined;
  // Items and their markers go to the store in ONE insert per poll.
  const signals =
    desk === undefined
      ? normalized
      : [...normalized, ...storyMarkersFromFeedItems(normalized, desk, ctx)];
  if (signals.length === 0) return { inserted: 0 };
  const { inserted } = await dbClient.insert(signals);
  return { inserted };
};

/**
 * Build the solar-lunar normalizer input from the source config (D-06). solar-lunar is LOCAL: its
 * input is `{ dateMs, lat, lon }` computed on-device — the lat/lon come from the source's config_json
 * (the chosen city, London by default), the date is the current clock. No network, no fetched body.
 * A source config missing coords falls back to London so the day-0 source always produces data.
 */
const DEFAULT_LAT = 51.5074;
const DEFAULT_LON = -0.1278;
/** UTC midnight of the day containing `ms`. */
const startOfUtcDay = (ms: number): number => Math.floor(ms / 86_400_000) * 86_400_000;
const buildSolarLunarInput = (
  source: SourceRow,
  nowMs: number,
): { dateMs: number; lat: number; lon: number } => {
  const config = source.config ?? {};
  const lat = typeof config['latitude'] === 'number' ? config['latitude'] : DEFAULT_LAT;
  const lon = typeof config['longitude'] === 'number' ? config['longitude'] : DEFAULT_LON;
  // `dateMs` is UTC midnight of TODAY, not the current millisecond, so the connector's upstreamId
  // (which hashes dateMs) is stable across re-polls within a day — re-fetching solar/lunar the same
  // day inserts ZERO new rows (SIG-02 idempotency). A new day yields a new, honest signal.
  return { dateMs: startOfUtcDay(nowMs), lat, lon };
};

/**
 * Prepare the raw body for a connector. JSON connectors (open-meteo, holidays) parse the string to
 * an object; feed connectors (rss, ics) take the raw text wrapped in the `{ body }` envelope the
 * normalizers consume; solar-lunar's input is computed from config, not a fetched body.
 */
const parsePayload = (connector: string, payload: unknown): unknown => {
  if (connector === 'rss' || connector === 'ics') {
    return typeof payload === 'string' ? { body: payload } : payload;
  }
  if (connector === 'open-meteo' || connector === 'holidays') {
    if (typeof payload !== 'string') return payload;
    try {
      return JSON.parse(payload);
    } catch {
      return {};
    }
  }
  return payload;
};

/**
 * Build the concrete {@link IngestFn} the scheduler is CONSTRUCTED with (dependency injection). A
 * thin adapter closing over the dbClient + clock + rng; the scheduler calls it on an `ok` fetch and
 * never imports `ingestPayload` directly.
 */
export const makeIngestFn = (
  dbClient: IngestDbClient,
  deps: { clock: Clock; rng: Rng },
): IngestFn => {
  return (source, body) => ingestPayload(dbClient, source, body, deps);
};

/** A city-search candidate returned by the Open-Meteo geocoding API (D-07). */
export interface GeoCandidate {
  readonly name: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly country: string | null;
  readonly admin1: string | null;
}

const OPEN_METEO_GEOCODE = 'https://geocoding-api.open-meteo.com/v1/search';

/**
 * Open-Meteo keyless city search (D-07). Returns candidate cities for a query so the user picks one;
 * the chosen candidate builds a weather source via {@link buildWeatherSource}. No coordinates are
 * needed for this call — it is a name search, so nothing about the user's location leaves the device.
 */
export const geocodeCity = async (
  query: string,
  deps: { fetchFn?: typeof fetch } = {},
): Promise<GeoCandidate[]> => {
  const doFetch = deps.fetchFn ?? fetch;
  const url = `${OPEN_METEO_GEOCODE}?name=${encodeURIComponent(query)}&count=10&language=en&format=json`;
  let response: Response;
  try {
    response = await doFetch(url);
  } catch {
    return [];
  }
  if (!response.ok) return [];
  // A 200 with a non-JSON body (captive portal, proxy error page) honours the same "returns []"
  // failure contract as a failed fetch — it must never escape as a rejection (WR-08).
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    return [];
  }
  if (typeof data !== 'object' || data === null) return [];
  const results = (data as { results?: unknown }).results;
  if (!Array.isArray(results)) return [];
  const candidates: GeoCandidate[] = [];
  for (const raw of results) {
    if (typeof raw !== 'object' || raw === null) continue;
    const r = raw as Record<string, unknown>;
    if (typeof r['name'] !== 'string') continue;
    if (typeof r['latitude'] !== 'number' || typeof r['longitude'] !== 'number') continue;
    candidates.push({
      name: r['name'],
      latitude: r['latitude'],
      longitude: r['longitude'],
      country: typeof r['country'] === 'string' ? r['country'] : null,
      admin1: typeof r['admin1'] === 'string' ? r['admin1'] : null,
    });
  }
  return candidates;
};

/** Build an Open-Meteo forecast source spec from a chosen geocoding candidate (D-07). */
export const buildWeatherSource = (candidate: GeoCandidate): AddSourceSpec => ({
  connector: 'open-meteo',
  endpoint: `https://api.open-meteo.com/v1/forecast?latitude=${candidate.latitude}&longitude=${candidate.longitude}&current=temperature_2m,weather_code&hourly=temperature_2m&timezone=UTC`,
  cadenceSeconds: 1800,
  // Open-Meteo sends no ETag — dedup is content-hash, cadence is budget-driven (pitfall 5).
  conditionalRequests: false,
  userSupplied: false,
  config: {
    city: { name: candidate.name, latitude: candidate.latitude, longitude: candidate.longitude },
  },
});

/**
 * Resolve the browser's geolocation — STRICTLY opt-in (D-07). This is invoked only inside an
 * explicit user action (a "use my location" button), NEVER at module load or on app open, so there
 * is no permission prompt the user did not ask for. The coordinates are returned to the caller to
 * build a weather source locally; they are transmitted only to Open-Meteo's forecast endpoint and
 * never anywhere else (PRIVACY.md local-first).
 */
export const useMyLocation = async (): Promise<{ latitude: number; longitude: number } | null> => {
  if (typeof navigator === 'undefined' || navigator.geolocation === undefined) return null;
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: false, timeout: 10_000 },
    );
  });
};

/** Re-exported for the scheduler's union completeness (callers that switch on a FetchResult). */
export type { FetchResult };
