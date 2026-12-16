/**
 * Solar/lunar connector manifest — the always-available day-0 source.
 *
 * ZERO network: sunrise, sunset, daylight length, and moon phase are computed locally from pure
 * astronomy in `@widgethub/core` (NOAA/Meeus). `defaultEndpoints` is empty by design — when every
 * network feed is CORS-blocked, this source still populates the board (DATA_SOURCES.md Tier A row,
 * "No network — computed locally").
 */

import { STREAM_KEYS } from '@widgethub/core';
import type { ConnectorManifest } from '../types.js';

export const SOLAR_LUNAR_MANIFEST: ConnectorManifest = {
  connector: 'solar-lunar',
  connectorVersion: '1',
  streams: [STREAM_KEYS.skyDaylight, STREAM_KEYS.skyDaylightSeconds, STREAM_KEYS.skyMoonPhase],
  // One computation per day is ample; the host schedules it, there is nothing to poll.
  cadenceSeconds: 86_400,
  rateBudget: {},
  conditionalRequests: false,
  retentionClass: 'low-cadence',
  upstreamIdStrategy: 'content-hash',
  license: 'Local ephemeris calculation',
  attribution: null,
  ttlSeconds: null,
  defaultEndpoints: [],
} as const;
