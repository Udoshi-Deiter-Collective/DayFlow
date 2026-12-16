/**
 * Open-Meteo connector manifest (weather, air quality, geocoding) — Tier A, keyless, device-direct.
 *
 * CORS-verified default endpoints (02-RESEARCH CORS table, 2026-12-15 — PERISHABLE, re-measure per
 * release): all three are `ACAO: *` and send NO ETag. Because there is no stable entity to validate
 * against (forecasts regenerate every 1-6h), `conditionalRequests` is `false` and cadence is
 * BUDGET-driven, not 304-driven (pitfall 5). Idempotency comes from the content-hash upstream id.
 */

import { STREAM_KEYS } from '@widgethub/core';
import type { ConnectorManifest } from '../types.js';

export const OPEN_METEO_MANIFEST: ConnectorManifest = {
  connector: 'open-meteo',
  connectorVersion: '1',
  streams: [
    STREAM_KEYS.weatherTemperature,
    STREAM_KEYS.weatherCode,
    STREAM_KEYS.airPm25,
    STREAM_KEYS.airPm10,
  ],
  // Budget-driven: poll every 30 min. Well inside the 10k/day ceiling for a handful of locations.
  cadenceSeconds: 1800,
  rateBudget: { perDay: 10_000 },
  // No ETag / Last-Modified on any Open-Meteo endpoint (pitfall 5) — dedup is via content hash.
  conditionalRequests: false,
  retentionClass: 'high-cadence',
  upstreamIdStrategy: 'content-hash',
  license: 'CC-BY 4.0',
  // Rendered in the widget detail view, not only a legal page (DATA_SOURCES.md Tier A row).
  attribution: 'Weather data by Open-Meteo.org',
  ttlSeconds: null,
  defaultEndpoints: [
    'https://api.open-meteo.com/v1/forecast',
    'https://air-quality-api.open-meteo.com/v1/air-quality',
    'https://geocoding-api.open-meteo.com/v1/search',
  ],
} as const;
