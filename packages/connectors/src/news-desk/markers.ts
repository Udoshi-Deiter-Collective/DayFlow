/**
 * Story markers derived from device-direct RSS items (BOARD-03, D-28).
 *
 * `feed.items` signals are `text` (the headline) and expire with the 7-day text class, but story
 * VOLUME feeds a 28-day baseline and rebuilds derive from `signal` alone. So each RSS item is
 * mirrored as a scalar `feed.story` marker (n = 1, unit `count`, `{desk, publisher}` dims, no text)
 * that classes `low-cadence` and outlives the headline it counts.
 *
 * Pure: `observedAt` is re-read from the item's own ISO string (a parse, not a clock read), the
 * marker id comes from `ctx.ulid()`, and the upstream id is a content hash over the item's own
 * identity, so re-deriving from the same items is an idempotent upsert. Provenance is `'derived'` —
 * the marker is computed from another signal, not fetched (D-31 honesty).
 */

import type { Signal } from '@dayflow/core';
import { STREAM_KEYS } from '@dayflow/core';
import { buildSignal } from '../signal-builder.js';
import type { NormalizeCtx } from '../types.js';
import { MAX_PUBLISHER_LEN } from './normalize.js';

const MARKER_CONNECTOR = 'news-desk-marker';
const MARKER_VERSION = '1';
/** Desk names are caller-chosen; a short lowercase slug keeps the `desk` dimension low-cardinality. */
const DESK_SLUG = /^[a-z][a-z0-9-]{0,23}$/;

const markerFor = (item: Signal, desk: string, ctx: NormalizeCtx): Signal[] => {
  const observedAtMs = Date.parse(item.observedAt);
  if (Number.isNaN(observedAtMs)) return [];
  return [
    buildSignal(
      {
        streamKey: STREAM_KEYS.feedStory,
        observedAtMs,
        value: { kind: 'scalar', n: 1 },
        unit: 'count',
        dimensions: {
          desk,
          publisher: (item.dimensions['feed'] ?? 'rss').slice(0, MAX_PUBLISHER_LEN),
        },
        upstreamId: ctx.contentHash(['marker', item.provenance.upstreamId ?? item.id]),
        confidence: 1,
        ttlSeconds: null,
        connector: MARKER_CONNECTOR,
        connectorVersion: MARKER_VERSION,
        fetchedVia: 'derived',
      },
      ctx,
    ),
  ];
};

export const storyMarkersFromFeedItems = (
  items: readonly Signal[],
  desk: string,
  ctx: NormalizeCtx,
): Signal[] => {
  if (!DESK_SLUG.test(desk)) return [];
  return items
    .filter((item) => item.streamKey === STREAM_KEYS.feedItems)
    .flatMap((item) => markerFor(item, desk, ctx));
};
