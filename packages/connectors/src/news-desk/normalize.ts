/**
 * News-desk normalizer: `/alpha/news` desk payload → `feed.story` scalar markers (BOARD-03, D-28).
 *
 * Pure `payload → Signal[]`. The payload is the aggregator's `LiveFeedGroup[]` body, already parsed
 * by the host; it is untrusted third-party content, so it is validated structurally from `unknown`
 * (T-05-04-01): the desk must be on the `NEWS_DESKS` allowlist, the publisher a non-empty string,
 * and the story URL `https://`. Anything else is dropped — a malformed or rate-limited body yields
 * `[]`, never a throw.
 *
 * One signal per unique story: scalar `n = 1`, unit `count`, dimensions `{desk, publisher}`. The
 * headline, excerpt, image and URL are deliberately NOT persisted (T-05-04-03); the URL only feeds
 * the content-hash identity `[news-desk, desk, url]`, so re-ingesting the 10-minute snapshot is an
 * idempotent upsert and a headline edit does not fork the story. Provenance is `'relay'` because the
 * desks are server-aggregated (D-31).
 */

import type { Signal } from '@dayflow/core';
import { STREAM_KEYS } from '@dayflow/core';
import { buildSignal } from '../signal-builder.js';
import type { NormalizeCtx, Normalizer } from '../types.js';
import { NEWS_DESK_MANIFEST } from './manifest.js';

/** The desk topics the aggregator serves — the allowlist that keeps `desk` low-cardinality. */
export const NEWS_DESKS = [
  'local',
  'world',
  'culture',
  'fintech',
  'social',
  'tech',
  'music',
  'ethereum',
  'markets',
  'creators',
  'space',
  'solana',
] as const;
export type NewsDesk = (typeof NEWS_DESKS)[number];

/** DoS bounds (T-05-04-02): bounded cap across all live desks and publishers. */
export const MAX_GROUPS = 64;
export const MAX_ENTRIES_PER_GROUP = 60;
export const MAX_PUBLISHER_LEN = 80;
/** URLs longer than this are dropped rather than hashed (browsers cap well below this anyway). */
const MAX_URL_LEN = 2048;
/** ECMAScript Date range: a finite epoch outside ±8.64e15 ms makes `toISOString()` throw. */
const MAX_EPOCH_MS = 8.64e15;

const HTTPS_URL = /^https:\/\//i;
const DESK_SET: ReadonlySet<string> = new Set<string>(NEWS_DESKS);

const CONNECTOR = NEWS_DESK_MANIFEST.connector;
const VERSION = NEWS_DESK_MANIFEST.connectorVersion;

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

const isNewsDesk = (x: unknown): x is NewsDesk => typeof x === 'string' && DESK_SET.has(x);

/** A publish time is usable only when it is a finite epoch-ms inside the representable Date range. */
const usableDateMs = (x: unknown): number | null =>
  typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= MAX_EPOCH_MS ? x : null;

const storyUrl = (entry: unknown): string | null => {
  if (!isRecord(entry)) return null;
  const url = entry['url'];
  return typeof url === 'string' && url.length <= MAX_URL_LEN && HTTPS_URL.test(url) ? url : null;
};

interface DeskGroup {
  readonly desk: NewsDesk;
  readonly publisher: string;
  readonly entries: readonly unknown[];
}

const deskGroupOf = (group: unknown): DeskGroup | null => {
  if (!isRecord(group)) return null;
  const { topic, source, entries } = group;
  if (!isNewsDesk(topic) || typeof source !== 'string' || !Array.isArray(entries)) return null;
  const publisher = source.trim().slice(0, MAX_PUBLISHER_LEN);
  if (publisher.length === 0) return null;
  return { desk: topic, publisher, entries: entries.slice(0, MAX_ENTRIES_PER_GROUP) };
};

const storySignals = (group: DeskGroup, ctx: NormalizeCtx, seen: Set<string>): Signal[] =>
  group.entries.flatMap((entry) => {
    const url = storyUrl(entry);
    if (url === null) return [];
    const upstreamId = ctx.contentHash(['news-desk', group.desk, url]);
    if (seen.has(upstreamId)) return [];
    seen.add(upstreamId);
    const dateMs = isRecord(entry) ? usableDateMs(entry['date']) : null;
    return [
      buildSignal(
        {
          streamKey: STREAM_KEYS.feedStory,
          observedAtMs: dateMs ?? ctx.fallbackObservedAtMs,
          value: { kind: 'scalar', n: 1 },
          unit: 'count',
          dimensions: { desk: group.desk, publisher: group.publisher },
          upstreamId,
          confidence: 1,
          ttlSeconds: null,
          connector: CONNECTOR,
          connectorVersion: VERSION,
          fetchedVia: 'relay',
        },
        ctx,
      ),
    ];
  });

export const normalizeNewsDesk: Normalizer<unknown> = (payload, ctx) => {
  if (!Array.isArray(payload)) return [];
  // Dedup set is local to one call: same story across two desks' groups collapses only when the
  // desk matches too, because desk is part of the identity hash.
  const seen = new Set<string>();
  return payload
    .slice(0, MAX_GROUPS)
    .map(deskGroupOf)
    .flatMap((group) => (group === null ? [] : storySignals(group, ctx, seen)));
};
