/**
 * RSS / Atom / JSON-Feed connector manifest — Tier A, keyless, device-direct.
 *
 * Default feed is NASA (`www.nasa.gov/feed/`, ACAO:* with ETag + Last-Modified, verified 2026-12-15
 * — PERISHABLE). Unlike Open-Meteo, feeds DO support conditional requests, so `conditionalRequests`
 * is `true` and the host SHOULD send If-None-Match / If-Modified-Since (DATA_SOURCES "Conditional
 * GET mandatory"). Idempotency uses the item guid/id when present, content-hash fallback otherwise.
 */

import { STREAM_KEYS } from '@widgethub/core';
import type { ConnectorManifest } from '../types.js';

export const RSS_MANIFEST: ConnectorManifest = {
  connector: 'rss',
  connectorVersion: '1',
  streams: [STREAM_KEYS.feedItems],
  cadenceSeconds: 3600,
  // Polite polling; the real ceiling is per-publisher, so declare a conservative hourly budget.
  rateBudget: { perDay: 24 },
  conditionalRequests: true,
  retentionClass: 'text',
  // Stable guid/id when the feed provides one; content-hash fallback when it does not.
  upstreamIdStrategy: 'stable',
  license: 'Per-publisher',
  attribution: null,
  ttlSeconds: null,
  defaultEndpoints: ['https://www.nasa.gov/feed/'],
} as const;
