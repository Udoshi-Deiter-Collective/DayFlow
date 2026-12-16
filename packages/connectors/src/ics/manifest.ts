/**
 * ICS / iCalendar connector manifest — Tier A, keyless, device-direct.
 *
 * D-13: `defaultEndpoints` is EMPTY by design. There is no CORS-clean public ICS endpoint (verified
 * 2026-12-15, perishable) — the nager.date holidays connector is the day-0 holiday default instead.
 * This connector serves USER-SUPPLIED calendar URLs only (the host validates the https scheme and
 * handles the CORS-blocked / stalled case per D-08). ETag is honored where the publisher sends it,
 * so `conditionalRequests` is `true`.
 */

import { STREAM_KEYS } from '@widgethub/core';
import type { ConnectorManifest } from '../types.js';

export const ICS_MANIFEST: ConnectorManifest = {
  connector: 'ics',
  connectorVersion: '1',
  streams: [STREAM_KEYS.calendarEvents],
  cadenceSeconds: 3600,
  rateBudget: { perDay: 24 },
  conditionalRequests: true,
  retentionClass: 'low-cadence',
  // Event UID (+ recurrence-id for expanded occurrences) is a stable idempotency key.
  upstreamIdStrategy: 'stable',
  license: 'Per-publisher',
  attribution: null,
  ttlSeconds: null,
  // D-13: user-supplied URLs only — no CORS-clean public ICS default exists.
  defaultEndpoints: [],
} as const;
