import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { certifyConnector } from '../certification.js';
import { FIXTURE_NAMES, loadFixtureJson, makeCtx, TEST_NOW_MS } from '../harness.test-util.js';
import { RSS_MANIFEST } from './manifest.js';
import { normalizeRss } from './normalize.js';

const FIXTURES = fileURLToPath(new URL('./__fixtures__', import.meta.url));

describe('rss — six-fixture failure matrix', () => {
  for (const name of FIXTURE_NAMES) {
    it(`does not throw on the ${name} fixture`, () => {
      const payload = loadFixtureJson(FIXTURES, name);
      expect(() => normalizeRss(payload, makeCtx())).not.toThrow();
      expect(Array.isArray(normalizeRss(payload, makeCtx()))).toBe(true);
    });
  }

  it('empty feed and rate-limited body yield zero signals', () => {
    expect(normalizeRss(loadFixtureJson(FIXTURES, 'empty'), makeCtx())).toHaveLength(0);
    expect(normalizeRss(loadFixtureJson(FIXTURES, 'rate-limited'), makeCtx())).toHaveLength(0);
  });
});

describe('rss — RSS 2.0 parsing + observedAt honesty', () => {
  const ok = (): ReturnType<typeof normalizeRss> =>
    normalizeRss(loadFixtureJson(FIXTURES, 'ok'), makeCtx());

  it('emits one text signal per item', () => {
    const signals = ok();
    expect(signals).toHaveLength(3);
    for (const s of signals) {
      expect(s.streamKey).toBe('feed.items');
      expect(s.value.kind).toBe('text');
    }
  });

  it('observedAt is the item pubDate (true publish time), not fetch time', () => {
    const [first] = ok();
    // Mon, 14 Dec 2026 10:00:00 GMT
    expect(first?.observedAt).toBe(new Date(Date.UTC(2026, 11, 14, 10, 0, 0)).toISOString());
  });

  it('an item with a guid uses it as the stable upstream_id', () => {
    const [first] = ok();
    expect(first?.provenance.upstreamId).toBe('nasa-artemis-20261214');
  });

  it('an item WITHOUT a guid falls back to a deterministic content hash (idempotent)', () => {
    const a = ok();
    const b = normalizeRss(loadFixtureJson(FIXTURES, 'ok'), makeCtx());
    const lastA = a[a.length - 1];
    const lastB = b[b.length - 1];
    // No guid on the third item → content-hash id; stable across two runs.
    expect(lastA?.provenance.upstreamId).toBe(lastB?.provenance.upstreamId);
    expect(lastA?.provenance.upstreamId).not.toBe('');
    expect(lastA?.provenance.upstreamId).not.toMatch(/^nasa-/);
  });
});

describe('rss — DoS mitigation (T-02-12: entity expansion disabled)', () => {
  it('a billion-laughs entity payload does not explode the item count', () => {
    // processEntities:false means &lol3; is never expanded; the parser does not blow up and the
    // item count stays bounded (a crafted entity table cannot multiply the output).
    const signals = normalizeRss(loadFixtureJson(FIXTURES, 'malformed'), makeCtx());
    expect(signals.length).toBeLessThanOrEqual(2);
    for (const s of signals) {
      if (s.value.kind === 'text') {
        // The literal entity reference is NOT expanded into 1000 "lol"s.
        expect(s.value.v.length).toBeLessThan(100);
      }
    }
  });
});

describe('rss — Atom + JSON-Feed + clock skew', () => {
  it('parses Atom entries (late-arrival fixture) with their published time', () => {
    const signals = normalizeRss(loadFixtureJson(FIXTURES, 'late-arrival'), makeCtx());
    expect(signals).toHaveLength(2);
    for (const s of signals) {
      expect(Date.parse(s.observedAt)).toBeLessThan(TEST_NOW_MS);
    }
  });

  it('parses a JSON Feed (skewed-clock fixture) and preserves the future observedAt honestly', () => {
    const signals = normalizeRss(loadFixtureJson(FIXTURES, 'skewed-clock'), makeCtx());
    expect(signals).toHaveLength(1);
    expect(Date.parse(signals[0]?.observedAt ?? '')).toBeGreaterThan(TEST_NOW_MS);
    expect(signals[0]?.provenance.upstreamId).toBe('future-1');
  });
});

describe('rss — certification', () => {
  it('declares conditionalRequests true (feeds support ETag/Last-Modified)', () => {
    expect(RSS_MANIFEST.conditionalRequests).toBe(true);
  });

  it('self-certifies: certifyConnector(manifest).failed is empty', () => {
    expect(certifyConnector(RSS_MANIFEST).failed).toEqual([]);
  });
});
