/**
 * RSS / Atom / JSON-Feed normalizer → Signal[] (CONN-01, CONN-02).
 *
 * Pure `payload → Signal[]`. The host hands the already-fetched feed bytes; the normalizer parses
 * them with `fast-xml-parser`. ENTITY EXPANSION IS DISABLED (`processEntities: false`) — the
 * billion-laughs / XML-entity-expansion DoS mitigation (T-02-12, SECURITY.md). A hard item cap
 * (`MAX_ITEMS`) is a second line of defence beyond the host's 2 MB / 15 s response cap.
 *
 * Each item → a `text` signal (the title) whose `observedAt` is the item's true publish time
 * (RSS `pubDate`, Atom `updated`/`published`, JSON-Feed `date_published`), falling back to
 * `ctx.fallbackObservedAtMs` only when the item carries no date. `upstreamId` is the item's stable
 * guid/id when present, else a deterministic content hash over [title, link, date] (CONN-02).
 * Malformed XML, an empty feed, or a rate-limited (`{ error }`) body all yield `[]` — never a throw.
 */

import type { Signal } from '@widgethub/core';
import { STREAM_KEYS } from '@widgethub/core';
import { XMLParser } from 'fast-xml-parser';
import { buildSignal, parseIsoMs } from '../signal-builder.js';
import type { NormalizeCtx, Normalizer } from '../types.js';
import { RSS_MANIFEST } from './manifest.js';

const CONNECTOR = RSS_MANIFEST.connector;
const VERSION = RSS_MANIFEST.connectorVersion;

/** Defence-in-depth: never emit more than this many items from a single feed (DoS cap). */
const MAX_ITEMS = 500;
/** Titles longer than this are truncated and flagged (`truncated: true`). */
const TITLE_CAP = 512;

/**
 * The parser, constructed ONCE with entity expansion disabled. `processEntities: false` is the
 * billion-laughs mitigation: `&lol;`-style entity references are left as literal text, never
 * expanded, so a crafted entity table cannot explode memory (T-02-12).
 */
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  processEntities: false,
  // A feed is shallow; we never need to parse CDATA as markup.
  trimValues: true,
});

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/** Coerce fast-xml-parser's "one-or-many" shape into an array. */
const asArray = (x: unknown): unknown[] => (Array.isArray(x) ? x : x === undefined ? [] : [x]);

/** Extract plain text from a value that may be a string or a `{ '#text': string }` node. */
const textOf = (x: unknown): string => {
  if (typeof x === 'string') return x;
  if (typeof x === 'number' || typeof x === 'boolean') return String(x);
  if (isRecord(x)) {
    const t = x['#text'];
    if (typeof t === 'string') return t;
  }
  return '';
};

/** Atom `<link href="...">` or RSS `<link>text</link>` → href string. */
const linkOf = (x: unknown): string => {
  if (typeof x === 'string') return x;
  if (isRecord(x)) {
    const href = x['@_href'];
    if (typeof href === 'string') return href;
    return textOf(x);
  }
  if (Array.isArray(x)) {
    for (const entry of x) {
      const href = linkOf(entry);
      if (href) return href;
    }
  }
  return '';
};

/** Resolve the raw feed string from either a bare string payload or a `{ body }` envelope. */
const bodyOf = (payload: unknown): string | null => {
  if (typeof payload === 'string') return payload;
  if (isRecord(payload)) {
    if (payload['error'] === true) return null;
    const body = payload['body'];
    if (typeof body === 'string') return body;
  }
  return null;
};

interface FeedItem {
  readonly title: string;
  readonly link: string;
  readonly dateMs: number | null;
  readonly stableId: string | null;
}

export const normalizeRss: Normalizer = (payload: unknown, ctx: NormalizeCtx): Signal[] => {
  const body = bodyOf(payload);
  if (body === null || body.trim().length === 0) {
    return [];
  }

  const items = parseFeed(body);
  const out: Signal[] = [];
  for (const item of items.slice(0, MAX_ITEMS)) {
    const observedAtMs = item.dateMs ?? ctx.fallbackObservedAtMs;
    const title = item.title.length > TITLE_CAP ? item.title.slice(0, TITLE_CAP) : item.title;
    const truncated = item.title.length > TITLE_CAP;
    const upstreamId =
      item.stableId ??
      ctx.contentHash(['feed.item', item.title, item.link, String(item.dateMs ?? '')]);
    out.push(
      buildSignal(
        {
          streamKey: STREAM_KEYS.feedItems,
          observedAtMs,
          value: { kind: 'text', v: title, truncated },
          unit: null,
          dimensions: { feed: ctx.sourceId },
          upstreamId,
          confidence: 1,
          ttlSeconds: RSS_MANIFEST.ttlSeconds,
          connector: CONNECTOR,
          connectorVersion: VERSION,
        },
        ctx,
      ),
    );
  }
  return out;
};

/** Parse a feed body (JSON-Feed, RSS 2.0, or Atom) into normalized items. Never throws. */
const parseFeed = (body: string): FeedItem[] => {
  const trimmed = body.trimStart();
  if (trimmed.startsWith('{')) {
    return parseJsonFeed(trimmed);
  }
  return parseXmlFeed(body);
};

const parseJsonFeed = (body: string): FeedItem[] => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return [];
  }
  if (!isRecord(parsed) || !Array.isArray(parsed['items'])) {
    return [];
  }
  return parsed['items'].filter(isRecord).map((it) => ({
    title: textOf(it['title']),
    link: typeof it['url'] === 'string' ? it['url'] : '',
    dateMs: parseIsoMs(it['date_published']),
    stableId: typeof it['id'] === 'string' ? it['id'] : null,
  }));
};

const parseXmlFeed = (body: string): FeedItem[] => {
  let doc: unknown;
  try {
    doc = parser.parse(body);
  } catch {
    return [];
  }
  if (!isRecord(doc)) {
    return [];
  }

  // RSS 2.0: rss > channel > item[]
  const rss = doc['rss'];
  if (isRecord(rss)) {
    const channel = rss['channel'];
    if (isRecord(channel)) {
      return asArray(channel['item'])
        .filter(isRecord)
        .map((it) => ({
          title: textOf(it['title']),
          link: linkOf(it['link']),
          dateMs: parseIsoMs(textOf(it['pubDate'])) ?? parseDateMaybe(it['pubDate']),
          stableId: textOf(it['guid']) || null,
        }));
    }
  }

  // Atom: feed > entry[]
  const feed = doc['feed'];
  if (isRecord(feed)) {
    return asArray(feed['entry'])
      .filter(isRecord)
      .map((it) => ({
        title: textOf(it['title']),
        link: linkOf(it['link']),
        dateMs: parseIsoMs(textOf(it['updated'])) ?? parseIsoMs(textOf(it['published'])),
        stableId: textOf(it['id']) || null,
      }));
  }

  return [];
};

/** RSS `pubDate` is RFC-822 (`Tue, 15 Dec 2026 10:00:00 GMT`), which `Date.parse` handles. */
const parseDateMaybe = (value: unknown): number | null => {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
};
