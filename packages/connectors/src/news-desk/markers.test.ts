import { fileURLToPath } from 'node:url';
import type { Signal } from '@dayflow/core';
import { STREAM_KEYS } from '@dayflow/core';
import { describe, expect, it } from 'vitest';
import { loadFixtureJson, makeCtx, TEST_NOW_MS } from '../harness.test-util.js';
import { normalizeRss } from '../rss/normalize.js';
import { buildSignal } from '../signal-builder.js';
import { storyMarkersFromFeedItems } from './markers.js';

const RSS_FIXTURES = fileURLToPath(new URL('../rss/__fixtures__', import.meta.url));

const feedItem = (
  title: string,
  observedAtMs: number,
  upstreamId: string,
  dimensions: Record<string, string>,
): Signal =>
  buildSignal(
    {
      streamKey: STREAM_KEYS.feedItems,
      observedAtMs,
      value: { kind: 'text', v: title, truncated: false },
      unit: null,
      dimensions,
      upstreamId,
      confidence: 1,
      ttlSeconds: null,
      connector: 'rss',
      connectorVersion: '1',
    },
    makeCtx(),
  );

const notAFeedItem = (): Signal =>
  buildSignal(
    {
      streamKey: STREAM_KEYS.weatherTemperature,
      observedAtMs: TEST_NOW_MS,
      value: { kind: 'scalar', n: 4.5 },
      unit: '°C',
      dimensions: {},
      upstreamId: 'temp-1',
      confidence: 1,
      ttlSeconds: null,
      connector: 'open-meteo',
      connectorVersion: '1',
    },
    makeCtx(),
  );

const T1 = Date.UTC(2026, 11, 14, 10, 0, 0);
const T2 = Date.UTC(2026, 11, 13, 8, 30, 0);
const T3 = Date.UTC(2026, 11, 12, 6, 15, 0);

const items = (): Signal[] => [
  feedItem('Headline One', T1, 'guid-1', { feed: 'NASA' }),
  notAFeedItem(),
  feedItem('Headline Two', T2, 'guid-2', { feed: 'NASA' }),
  feedItem('Headline Three', T3, 'guid-3', {}),
];

describe('storyMarkersFromFeedItems — marker shape', () => {
  it('derives one feed.story marker per feed.items signal, ignoring other streams', () => {
    const markers = storyMarkersFromFeedItems(items(), 'space', makeCtx());
    expect(markers).toHaveLength(3);
    for (const m of markers) {
      expect(m.streamKey).toBe(STREAM_KEYS.feedStory);
      expect(m.value).toEqual({ kind: 'scalar', n: 1 });
      expect(m.unit).toBe('count');
      expect(m.provenance.fetchedVia).toBe('derived');
      expect(m.provenance.connector).toBe('news-desk-marker');
      expect(m.provenance.connectorVersion).toBe('1');
      expect(m.ttlSeconds).toBeNull();
    }
  });

  it('dims are {desk, publisher}; publisher is the item feed dimension or "rss"', () => {
    const markers = storyMarkersFromFeedItems(items(), 'space', makeCtx());
    expect(markers.map((m) => m.dimensions)).toEqual([
      { desk: 'space', publisher: 'NASA' },
      { desk: 'space', publisher: 'NASA' },
      { desk: 'space', publisher: 'rss' },
    ]);
  });

  it('publisher is capped at 80 characters', () => {
    const long = feedItem('Headline', T1, 'guid-long', { feed: 'F'.repeat(300) });
    const [marker] = storyMarkersFromFeedItems([long], 'space', makeCtx());
    expect(marker?.dimensions['publisher']).toHaveLength(80);
  });

  it("observedAt equals the item's observedAt (publish time, not derivation time)", () => {
    const markers = storyMarkersFromFeedItems(items(), 'space', makeCtx());
    expect(markers.map((m) => m.observedAt)).toEqual(
      [T1, T2, T3].map((t) => new Date(t).toISOString()),
    );
  });

  it('carries no text value and no title', () => {
    const markers = storyMarkersFromFeedItems(items(), 'space', makeCtx());
    for (const m of markers) {
      expect(m.value.kind).not.toBe('text');
      expect(JSON.stringify(m)).not.toMatch(/Headline/);
    }
  });

  it('works on real normalizeRss output (NASA ok fixture)', () => {
    const rss = normalizeRss(loadFixtureJson(RSS_FIXTURES, 'ok'), makeCtx());
    const markers = storyMarkersFromFeedItems(rss, 'space', makeCtx());
    expect(markers).toHaveLength(rss.length);
    expect(markers.map((m) => m.observedAt)).toEqual(rss.map((s) => s.observedAt));
    for (const m of markers) {
      expect(m.dimensions).toEqual({ desk: 'space', publisher: 'src_test' });
    }
  });
});

describe('storyMarkersFromFeedItems — idempotency', () => {
  it('deriving twice from the same items yields the same upstreamIds', () => {
    const a = storyMarkersFromFeedItems(items(), 'space', makeCtx()).map(
      (m) => m.provenance.upstreamId,
    );
    const b = storyMarkersFromFeedItems(items(), 'space', makeCtx()).map(
      (m) => m.provenance.upstreamId,
    );
    expect(a).toEqual(b);
    expect(new Set(a).size).toBe(3);
    expect(a[0]).toBe(makeCtx().contentHash(['marker', 'guid-1']));
  });

  it("falls back to the item's id when it has no upstreamId", () => {
    const base = feedItem('Headline', T1, 'unused', { feed: 'NASA' });
    const { upstreamId: _omitted, ...provenance } = base.provenance;
    const noUpstream: Signal = { ...base, provenance };
    const [marker] = storyMarkersFromFeedItems([noUpstream], 'space', makeCtx());
    expect(marker?.provenance.upstreamId).toBe(makeCtx().contentHash(['marker', base.id]));
  });
});

describe('storyMarkersFromFeedItems — guards', () => {
  it('rejects a desk that is not a short lowercase slug (low-cardinality guard)', () => {
    for (const desk of ['', 'Space', '1space', 'space desk', 'x'.repeat(25), 'space/../x']) {
      expect(storyMarkersFromFeedItems(items(), desk, makeCtx())).toEqual([]);
    }
    expect(storyMarkersFromFeedItems(items(), 'x'.repeat(24), makeCtx())).toHaveLength(3);
    expect(storyMarkersFromFeedItems(items(), 'space-news2', makeCtx())).toHaveLength(3);
  });

  it('skips an item whose observedAt is unparseable instead of throwing', () => {
    const base = feedItem('Headline', T1, 'guid-bad', { feed: 'NASA' });
    const broken: Signal = { ...base, observedAt: 'not-a-date' };
    expect(() => storyMarkersFromFeedItems([broken], 'space', makeCtx())).not.toThrow();
    expect(storyMarkersFromFeedItems([broken], 'space', makeCtx())).toEqual([]);
  });

  it('returns [] for no items', () => {
    expect(storyMarkersFromFeedItems([], 'space', makeCtx())).toEqual([]);
  });
});
