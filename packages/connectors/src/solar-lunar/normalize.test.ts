import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { certifyConnector } from '../certification.js';
import { FIXTURE_NAMES, loadFixtureJson, makeCtx } from '../harness.test-util.js';
import { SOLAR_LUNAR_MANIFEST } from './manifest.js';
import { normalizeSolarLunar } from './normalize.js';

const FIXTURES = fileURLToPath(new URL('./__fixtures__', import.meta.url));

describe('solar-lunar — six-fixture failure matrix', () => {
  for (const name of FIXTURE_NAMES) {
    it(`does not throw on the ${name} fixture`, () => {
      const payload = loadFixtureJson(FIXTURES, name);
      expect(() => normalizeSolarLunar(payload, makeCtx())).not.toThrow();
      expect(Array.isArray(normalizeSolarLunar(payload, makeCtx()))).toBe(true);
    });
  }

  it('empty, malformed, and rate-limited fixtures yield zero signals', () => {
    for (const name of ['empty', 'malformed', 'rate-limited'] as const) {
      expect(normalizeSolarLunar(loadFixtureJson(FIXTURES, name), makeCtx())).toHaveLength(0);
    }
  });
});

describe('solar-lunar — zero-network local ephemeris', () => {
  it('ok fixture emits daylight interval, daylight duration, and moon-phase enum', () => {
    const signals = normalizeSolarLunar(loadFixtureJson(FIXTURES, 'ok'), makeCtx());
    const streams = signals.map((s) => s.streamKey).sort();
    expect(streams).toEqual(['sky.daylight', 'sky.daylightSeconds', 'sky.moonPhase']);

    const daylight = signals.find((s) => s.streamKey === 'sky.daylight');
    expect(daylight?.value.kind).toBe('interval');
    if (daylight?.value.kind === 'interval') {
      expect(Date.parse(daylight.value.startsAt)).toBeLessThan(Date.parse(daylight.value.endsAt));
    }

    const seconds = signals.find((s) => s.streamKey === 'sky.daylightSeconds');
    expect(seconds?.value.kind).toBe('duration');
    if (seconds?.value.kind === 'duration') {
      expect(seconds.value.ms).toBeGreaterThan(0);
    }

    const moon = signals.find((s) => s.streamKey === 'sky.moonPhase');
    expect(moon?.value.kind).toBe('enum');
    if (moon?.value.kind === 'enum') {
      expect(moon.value.domain).toContain(moon.value.v);
    }
  });

  it('observedAt is the queried date, not fetch time', () => {
    const dateMs = (loadFixtureJson(FIXTURES, 'ok') as { dateMs: number }).dateMs;
    const signals = normalizeSolarLunar(loadFixtureJson(FIXTURES, 'ok'), makeCtx());
    for (const s of signals) {
      expect(Date.parse(s.observedAt)).toBe(dateMs);
    }
  });

  it('late-arrival (2020) and skewed-clock (2031) dates both compute without error', () => {
    for (const name of ['late-arrival', 'skewed-clock'] as const) {
      const signals = normalizeSolarLunar(loadFixtureJson(FIXTURES, name), makeCtx());
      expect(signals).toHaveLength(3);
    }
  });
});

describe('solar-lunar — idempotency + certification', () => {
  it('produces a stable upstream_id across two runs on the same payload', () => {
    const payload = loadFixtureJson(FIXTURES, 'ok');
    const a = normalizeSolarLunar(payload, makeCtx());
    const b = normalizeSolarLunar(payload, makeCtx());
    expect(a.map((s) => s.provenance.upstreamId)).toEqual(b.map((s) => s.provenance.upstreamId));
  });

  it('is a day-0 source with no network endpoints', () => {
    expect(SOLAR_LUNAR_MANIFEST.defaultEndpoints).toEqual([]);
  });

  it('self-certifies: certifyConnector(manifest).failed is empty', () => {
    expect(certifyConnector(SOLAR_LUNAR_MANIFEST).failed).toEqual([]);
  });
});
