import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { certifyConnector } from '../certification.js';
import { FIXTURE_NAMES, loadFixtureJson, makeCtx, TEST_NOW_MS } from '../harness.test-util.js';
import { HOLIDAYS_MANIFEST } from './manifest.js';
import { normalizeHolidays } from './normalize.js';

const FIXTURES = fileURLToPath(new URL('./__fixtures__', import.meta.url));

describe('holidays — six-fixture failure matrix', () => {
  for (const name of FIXTURE_NAMES) {
    it(`does not throw on the ${name} fixture`, () => {
      const payload = loadFixtureJson(FIXTURES, name);
      expect(() => normalizeHolidays(payload, makeCtx())).not.toThrow();
      expect(Array.isArray(normalizeHolidays(payload, makeCtx()))).toBe(true);
    });
  }

  it('empty array and rate-limited body yield zero signals', () => {
    expect(normalizeHolidays(loadFixtureJson(FIXTURES, 'empty'), makeCtx())).toHaveLength(0);
    expect(normalizeHolidays(loadFixtureJson(FIXTURES, 'rate-limited'), makeCtx())).toHaveLength(0);
  });

  it('malformed entries are skipped individually, never thrown on', () => {
    // Every entry in the malformed fixture is unusable (bad date / not an object) → zero signals.
    expect(normalizeHolidays(loadFixtureJson(FIXTURES, 'malformed'), makeCtx())).toHaveLength(0);
  });
});

describe('holidays — nager.date JSON → bool signals (D-13)', () => {
  const ok = (): ReturnType<typeof normalizeHolidays> =>
    normalizeHolidays(loadFixtureJson(FIXTURES, 'ok'), makeCtx());

  it('emits one bool signal per holiday', () => {
    const signals = ok();
    expect(signals).toHaveLength(3);
    for (const s of signals) {
      expect(s.streamKey).toBe('calendar.holiday');
      expect(s.value.kind).toBe('bool');
      if (s.value.kind === 'bool') {
        expect(s.value.v).toBe(true);
      }
    }
  });

  it('observedAt is the holiday date at 00:00 UTC', () => {
    const [christmas] = ok();
    expect(christmas?.observedAt).toBe(new Date(Date.UTC(2026, 11, 25, 0, 0, 0)).toISOString());
  });

  it('carries country and name dimensions', () => {
    const [christmas] = ok();
    expect(christmas?.dimensions['country']).toBe('US');
    expect(christmas?.dimensions['name']).toBe('Christmas Day');
  });

  it('upstream_id is a stable content hash across two runs (idempotent)', () => {
    const a = ok();
    const b = normalizeHolidays(loadFixtureJson(FIXTURES, 'ok'), makeCtx());
    expect(a.map((s) => s.provenance.upstreamId)).toEqual(b.map((s) => s.provenance.upstreamId));
  });

  it('late-arrival (2024) and skewed-clock (2031) dates are preserved honestly', () => {
    const late = normalizeHolidays(loadFixtureJson(FIXTURES, 'late-arrival'), makeCtx());
    expect(late).toHaveLength(1);
    expect(Date.parse(late[0]?.observedAt ?? '')).toBeLessThan(TEST_NOW_MS);

    const skewed = normalizeHolidays(loadFixtureJson(FIXTURES, 'skewed-clock'), makeCtx());
    expect(skewed).toHaveLength(1);
    expect(Date.parse(skewed[0]?.observedAt ?? '')).toBeGreaterThan(TEST_NOW_MS);
  });
});

describe('holidays — certification', () => {
  it('default endpoint is nager.date', () => {
    expect(HOLIDAYS_MANIFEST.defaultEndpoints[0]).toContain('nager.at');
  });

  it('self-certifies: certifyConnector(manifest).failed is empty', () => {
    expect(certifyConnector(HOLIDAYS_MANIFEST).failed).toEqual([]);
  });
});
