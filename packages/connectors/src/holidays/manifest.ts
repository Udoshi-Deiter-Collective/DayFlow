/**
 * nager.date public-holidays connector manifest — Tier A, keyless, device-direct (D-13).
 *
 * D-13: nager.date JSON is the day-0 holiday default because NO public-holiday ICS endpoint is
 * browser-CORS-readable (verified 2026-12-15, PERISHABLE). The ICS connector ships separately for
 * user-supplied calendar URLs, not as the holiday default. nager.date is `ACAO:*` and supports
 * `If-Modified-Since` → 304, so `conditionalRequests` is `true`.
 */

import { STREAM_KEYS } from '@widgethub/core';
import type { ConnectorManifest } from '../types.js';

export const HOLIDAYS_MANIFEST: ConnectorManifest = {
  connector: 'holidays',
  connectorVersion: '1',
  streams: [STREAM_KEYS.calendarHoliday],
  // Holidays change once a year; a daily poll is already generous.
  cadenceSeconds: 86_400,
  rateBudget: { perDay: 2 },
  conditionalRequests: true,
  retentionClass: 'low-cadence',
  upstreamIdStrategy: 'content-hash',
  license: 'nager.date (public)',
  attribution: 'Holiday data by nager.date',
  ttlSeconds: null,
  defaultEndpoints: ['https://date.nager.at/api/v3/PublicHolidays'],
} as const;
