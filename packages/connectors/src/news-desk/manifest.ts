/**
 * News-desk connector manifest — the `/alpha/news` desk payload as scalar story markers.
 *
 * The desk payload is SERVER-AGGREGATED: `apps/web/alpha-news.ts` fetches the per-desk publisher
 * feeds and serves them from a 10-minute cache. The device never talks to those publishers for this
 * stream, so every emitted signal is labelled `fetchedVia: 'relay'` (D-31) — the M0 device-direct
 * proof rests on the device-direct sources (e.g. the NASA RSS feed), never on this connector.
 *
 * Each unique story becomes one scalar `feed.story` marker (n = 1, unit `count`) carrying only the
 * low-cardinality `{desk, publisher}` dimensions. NO headline text, excerpt, image or URL is
 * persisted: text signals expire after 7 days, but story VOLUME must survive for the 28-day
 * baseline, so the marker is a scalar and classes as `low-cadence` (400-day retention).
 */

import { STREAM_KEYS } from '@dayflow/core';
import type { ConnectorManifest } from '../types.js';

export const NEWS_DESK_MANIFEST: ConnectorManifest = {
  connector: 'news-desk',
  connectorVersion: '1',
  streams: [STREAM_KEYS.feedStory],
  // Matches the aggregator's 10-minute cache; polling faster only re-reads the same snapshot.
  cadenceSeconds: 600,
  rateBudget: { perDay: 144 },
  conditionalRequests: false,
  retentionClass: 'low-cadence',
  // The desk payload has no stable item id; identity is a content hash of [desk, url].
  upstreamIdStrategy: 'content-hash',
  license: 'Per-publisher',
  attribution: null,
  ttlSeconds: null,
  defaultEndpoints: ['/alpha/news'],
} as const;
