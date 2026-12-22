import { fileURLToPath } from 'node:url';
import { STREAM_KEYS } from '@dayflow/core';
import { describe, expect, it } from 'vitest';
import { certifyConnector } from '../certification.js';
import { FIXTURE_NAMES, loadFixtureJson, makeCtx, TEST_NOW_MS } from '../harness.test-util.js';
import { NEWS_DESK_MANIFEST } from './manifest.js';
import {
  MAX_ENTRIES_PER_GROUP,
  MAX_GROUPS,
  MAX_PUBLISHER_LEN,
  NEWS_DESKS,
  normalizeNewsDesk,
} from './normalize.js';

const FIXTURES = fileURLToPath(new URL('./__fixtures__', import.meta.url));

const ok = (): ReturnType<typeof normalizeNewsDesk> =>
  normalizeNewsDesk(loadFixtureJson(FIXTURES, 'ok'), makeCtx());

describe('news-desk — six-fixture failure matrix', () => {
  for (const name of FIXTURE_NAMES) {
    it(`does not throw on the ${name} fixture`, () => {
      const payload = loadFixtureJson(FIXTURES, name);
      expect(() => normalizeNewsDesk(payload, makeCtx())).not.toThrow();
      expect(Array.isArray(normalizeNewsDesk(payload, makeCtx()))).toBe(true);
    });
  }

  it('empty desk list and rate-limited (non-array) body yield zero signals', () => {
    expect(normalizeNewsDesk(loadFixtureJson(FIXTURES, 'empty'), makeCtx())).toHaveLength(0);
    expect(normalizeNewsDesk(loadFixtureJson(FIXTURES, 'rate-limited'), makeCtx())).toHaveLength(0);
  });

  it('non-array / non-object payloads of any primitive type yield zero signals', () => {
    for (const payload of [null, undefined, 0, 'text', true, {}]) {
      expect(normalizeNewsDesk(payload, makeCtx())).toEqual([]);
    }
  });

  it('malformed: drops unknown desks, non-https/missing urls, bad groups; keeps valid entries', () => {
    const signals = normalizeNewsDesk(loadFixtureJson(FIXTURES, 'malformed'), makeCtx());
    // Only the two https entries in the 'local' group survive; both have unusable dates.
    expect(signals).toHaveLength(2);
    for (const s of signals) {
      expect(s.dimensions).toEqual({ desk: 'local', publisher: 'Example Local' });
      expect(Date.parse(s.observedAt)).toBe(TEST_NOW_MS);
    }
  });
});

describe('news-desk — feed.story signal shape', () => {
  it('emits one scalar n=1 feed.story signal per unique story', () => {
    const signals = ok();
    expect(signals).toHaveLength(5);
    for (const s of signals) {
      expect(s.streamKey).toBe(STREAM_KEYS.feedStory);
      expect(s.streamKey).toBe('feed.story');
      expect(s.value).toEqual({ kind: 'scalar', n: 1 });
      expect(s.unit).toBe('count');
      expect(s.confidence).toBe(1);
      expect(s.ttlSeconds).toBeNull();
      expect(s.sourceId).toBe('src_test');
      expect(s.provenance.connector).toBe('news-desk');
      expect(s.provenance.connectorVersion).toBe('1');
    }
  });

  it('carries only {desk, publisher} dimensions', () => {
    const signals = ok();
    expect(signals.map((s) => s.dimensions)).toEqual([
      { desk: 'world', publisher: 'Example Wire' },
      { desk: 'world', publisher: 'Example Wire' },
      { desk: 'world', publisher: 'Example Wire' },
      { desk: 'tech', publisher: 'Example Tech Desk' },
      { desk: 'tech', publisher: 'Example Tech Desk' },
    ]);
  });

  it('labels provenance fetchedVia "relay" (server-aggregated, D-31) — never "device"', () => {
    for (const s of ok()) {
      expect(s.provenance.fetchedVia).toBe('relay');
    }
  });

  it('persists no headline text: no title, excerpt, image or url anywhere in the signal', () => {
    const serialized = ok().map((s) => JSON.stringify(s));
    for (const json of serialized) {
      expect(json).not.toMatch(/Story [A-E]/);
      expect(json).not.toMatch(/Excerpt for story/);
      expect(json).not.toMatch(/\/img\//);
      expect(json).not.toMatch(/https?:\/\//);
      expect(json).not.toMatch(/title|excerpt|image/);
    }
  });

  it('truncates the publisher dimension to MAX_PUBLISHER_LEN', () => {
    const payload = [
      {
        topic: 'world',
        source: 'P'.repeat(500),
        beat: 'Global',
        entries: [{ title: 'Story', url: 'https://example.org/p', date: TEST_NOW_MS }],
      },
    ];
    const [signal] = normalizeNewsDesk(payload, makeCtx());
    expect(signal?.dimensions['publisher']).toHaveLength(MAX_PUBLISHER_LEN);
    expect(MAX_PUBLISHER_LEN).toBe(80);
  });

  it('accepts every declared desk and nothing else', () => {
    expect(NEWS_DESKS).toEqual([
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
    ]);
    const payload = [...NEWS_DESKS, 'sports', 'WORLD', ''].map((topic, i) => ({
      topic,
      source: 'Pub',
      beat: 'Beat',
      entries: [{ title: 'Story', url: `https://example.org/${i}`, date: TEST_NOW_MS }],
    }));
    const desks = normalizeNewsDesk(payload, makeCtx()).map((s) => s.dimensions['desk']);
    expect(desks).toEqual([...NEWS_DESKS]);
  });

  it('accepts HTTPS urls case-insensitively in the scheme', () => {
    const payload = [
      {
        topic: 'tech',
        source: 'Pub',
        beat: 'Beat',
        entries: [{ title: 'Story', url: 'HTTPS://EXAMPLE.ORG/A', date: TEST_NOW_MS }],
      },
    ];
    expect(normalizeNewsDesk(payload, makeCtx())).toHaveLength(1);
  });
});

describe('news-desk — observedAt honesty', () => {
  it('observedAt is the entry date when numeric', () => {
    const [first] = ok();
    expect(first?.observedAt).toBe(new Date(Date.UTC(2026, 11, 14, 10, 0, 0)).toISOString());
  });

  it('observedAt falls back to ctx.fallbackObservedAtMs when the date is null', () => {
    const third = ok()[2];
    expect(third?.observedAt).toBe(new Date(TEST_NOW_MS).toISOString());
    const fallback = Date.UTC(2026, 11, 10, 0, 0, 0);
    const again = normalizeNewsDesk(
      loadFixtureJson(FIXTURES, 'ok'),
      makeCtx({ fallbackObservedAtMs: fallback }),
    )[2];
    expect(again?.observedAt).toBe(new Date(fallback).toISOString());
  });

  it('ingestedAt is ctx.nowMs, independent of observedAt', () => {
    for (const s of ok()) {
      expect(s.ingestedAt).toBe(new Date(TEST_NOW_MS).toISOString());
    }
  });

  it('skewed-clock: a future-dated story keeps its future observedAt honestly', () => {
    const signals = normalizeNewsDesk(loadFixtureJson(FIXTURES, 'skewed-clock'), makeCtx());
    expect(signals).toHaveLength(1);
    expect(Date.parse(signals[0]?.observedAt ?? '')).toBeGreaterThan(TEST_NOW_MS);
    expect(signals[0]?.dimensions).toEqual({ desk: 'fintech', publisher: 'Example Markets' });
  });

  it('late-arrival: old stories keep their original publish dates', () => {
    const signals = normalizeNewsDesk(loadFixtureJson(FIXTURES, 'late-arrival'), makeCtx());
    expect(signals).toHaveLength(2);
    expect(signals.map((s) => s.observedAt)).toEqual([
      new Date(Date.UTC(2026, 11, 1, 6, 0, 0)).toISOString(),
      new Date(Date.UTC(2026, 10, 28, 6, 0, 0)).toISOString(),
    ]);
    for (const s of signals) {
      expect(Date.parse(s.observedAt)).toBeLessThan(TEST_NOW_MS);
    }
  });
});

describe('news-desk — idempotency', () => {
  it('normalizing the same payload twice yields identical upstreamIds', () => {
    const a = ok().map((s) => s.provenance.upstreamId);
    const b = normalizeNewsDesk(loadFixtureJson(FIXTURES, 'ok'), makeCtx()).map(
      (s) => s.provenance.upstreamId,
    );
    expect(a).toEqual(b);
    expect(new Set(a).size).toBe(a.length);
    for (const id of a) {
      expect(id).not.toBe('');
    }
  });

  it('upstreamId is the content hash of [news-desk, desk, url] — title/date edits do not fork it', () => {
    const base = {
      topic: 'world',
      source: 'Pub',
      beat: 'Beat',
      entries: [{ title: 'Original', url: 'https://example.org/same', date: TEST_NOW_MS }],
    };
    const edited = {
      ...base,
      entries: [{ title: 'Edited', url: 'https://example.org/same', date: TEST_NOW_MS - 1000 }],
    };
    const [a] = normalizeNewsDesk([base], makeCtx());
    const [b] = normalizeNewsDesk([edited], makeCtx());
    expect(a?.provenance.upstreamId).toBe(b?.provenance.upstreamId);
    expect(a?.provenance.upstreamId).toBe(
      makeCtx().contentHash(['news-desk', 'world', 'https://example.org/same']),
    );
  });

  it('deduplicates the same story within one payload', () => {
    const entry = { title: 'Dup', url: 'https://example.org/dup', date: TEST_NOW_MS };
    const payload = [
      { topic: 'world', source: 'Pub A', beat: 'Beat', entries: [entry, entry] },
      { topic: 'world', source: 'Pub B', beat: 'Beat', entries: [entry] },
    ];
    expect(normalizeNewsDesk(payload, makeCtx())).toHaveLength(1);
  });

  it('the same url on two different desks is two stories (desk is part of the identity)', () => {
    const entry = { title: 'Cross', url: 'https://example.org/cross', date: TEST_NOW_MS };
    const payload = [
      { topic: 'world', source: 'Pub', beat: 'Beat', entries: [entry] },
      { topic: 'tech', source: 'Pub', beat: 'Beat', entries: [entry] },
    ];
    expect(normalizeNewsDesk(payload, makeCtx())).toHaveLength(2);
  });
});

describe('news-desk — DoS bounds (T-05-04-02)', () => {
  it(`caps groups at ${MAX_GROUPS} and entries per group at ${MAX_ENTRIES_PER_GROUP}`, () => {
    const payload = Array.from({ length: 80 }, (_, g) => ({
      topic: NEWS_DESKS[g % NEWS_DESKS.length],
      source: `Pub ${g}`,
      beat: 'Beat',
      entries: Array.from({ length: 200 }, (_, e) => ({
        title: `Story ${g}-${e}`,
        url: `https://example.org/${g}/${e}`,
        date: TEST_NOW_MS,
      })),
    }));
    const signals = normalizeNewsDesk(payload, makeCtx());
    expect(MAX_GROUPS).toBe(64);
    expect(MAX_ENTRIES_PER_GROUP).toBe(60);
    expect(signals).toHaveLength(MAX_GROUPS * MAX_ENTRIES_PER_GROUP);
  });
});

describe('news-desk — certification', () => {
  it('declares the feed.story stream, low-cadence retention and content-hash ids', () => {
    expect(NEWS_DESK_MANIFEST.connector).toBe('news-desk');
    expect(NEWS_DESK_MANIFEST.streams).toEqual([STREAM_KEYS.feedStory]);
    expect(NEWS_DESK_MANIFEST.retentionClass).toBe('low-cadence');
    expect(NEWS_DESK_MANIFEST.upstreamIdStrategy).toBe('content-hash');
    expect(NEWS_DESK_MANIFEST.defaultEndpoints).toEqual(['/alpha/news']);
  });

  it('self-certifies: certifyConnector(manifest).failed is empty', () => {
    expect(certifyConnector(NEWS_DESK_MANIFEST).failed).toEqual([]);
  });
});
