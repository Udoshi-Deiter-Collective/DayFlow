import { fileURLToPath } from 'node:url';
import type { Signal } from '@widgethub/core';
import {
  createUlidFactory,
  DEFAULT_METRIC_DEFS,
  deriveMetricSamples,
  fixedClock,
  seededRng,
} from '@widgethub/core';
import { describe, expect, it } from 'vitest';
import { certifyConnector } from '../certification.js';
import { FIXTURE_NAMES, loadFixtureJson, makeCtx, TEST_NOW_MS } from '../harness.test-util.js';
import { OPEN_METEO_MANIFEST } from './manifest.js';
import { normalizeOpenMeteo } from './normalize.js';

const FIXTURES = fileURLToPath(new URL('./__fixtures__', import.meta.url));

describe('open-meteo — six-fixture failure matrix', () => {
  for (const name of FIXTURE_NAMES) {
    it(`does not throw on the ${name} fixture`, () => {
      const payload = loadFixtureJson(FIXTURES, name);
      expect(() => normalizeOpenMeteo(payload, makeCtx())).not.toThrow();
      expect(Array.isArray(normalizeOpenMeteo(payload, makeCtx()))).toBe(true);
    });
  }

  it('empty, malformed, and rate-limited fixtures yield zero signals', () => {
    for (const name of ['empty', 'malformed', 'rate-limited'] as const) {
      expect(normalizeOpenMeteo(loadFixtureJson(FIXTURES, name), makeCtx())).toHaveLength(0);
    }
  });
});

describe('open-meteo — forecast honesty (pitfall 4)', () => {
  const signals = (): Signal[] => normalizeOpenMeteo(loadFixtureJson(FIXTURES, 'ok'), makeCtx());

  it('current conditions are emitted with confidence 1 (closest to a measurement)', () => {
    const current = signals().filter((s) => s.dimensions['kind'] === 'current');
    expect(current.length).toBeGreaterThan(0);
    for (const s of current) {
      expect(s.confidence).toBe(1);
    }
  });

  it('future forecast rows carry confidence < 1 and a future observedAt', () => {
    const forecasts = signals().filter((s) => s.dimensions['kind'] === 'forecast');
    expect(forecasts.length).toBeGreaterThan(0);
    for (const s of forecasts) {
      expect(s.confidence).toBeLessThan(1);
      expect(Date.parse(s.observedAt)).toBeGreaterThanOrEqual(TEST_NOW_MS);
    }
  });

  it('past hourly rows are observations (confidence 1, observedAt in the past)', () => {
    const observations = signals().filter(
      (s) => s.dimensions['kind'] === 'observation' && s.streamKey === 'weather.temperature',
    );
    expect(observations.length).toBeGreaterThan(0);
    for (const s of observations) {
      expect(s.confidence).toBe(1);
      expect(Date.parse(s.observedAt)).toBeLessThan(TEST_NOW_MS);
    }
  });

  it('weather code becomes an enum signal', () => {
    const codes = signals().filter((s) => s.streamKey === 'weather.code');
    expect(codes.length).toBeGreaterThan(0);
    expect(codes[0]?.value.kind).toBe('enum');
  });

  it('late-arrival (all past) rows are all observations, never forecasts', () => {
    const late = normalizeOpenMeteo(loadFixtureJson(FIXTURES, 'late-arrival'), makeCtx());
    expect(late.length).toBeGreaterThan(0);
    expect(late.some((s) => s.dimensions['kind'] === 'forecast')).toBe(false);
  });

  it('skewed-clock (all far-future) rows preserve their future observedAt honestly', () => {
    const skewed = normalizeOpenMeteo(loadFixtureJson(FIXTURES, 'skewed-clock'), makeCtx());
    expect(skewed.length).toBeGreaterThan(0);
    for (const s of skewed) {
      expect(Date.parse(s.observedAt)).toBeGreaterThan(TEST_NOW_MS);
    }
  });
});

describe('open-meteo — idempotency + certification', () => {
  it('produces a stable upstream_id across two runs on the same payload', () => {
    const payload = loadFixtureJson(FIXTURES, 'ok');
    const a = normalizeOpenMeteo(payload, makeCtx());
    const b = normalizeOpenMeteo(payload, makeCtx());
    expect(a.map((s) => s.provenance.upstreamId)).toEqual(b.map((s) => s.provenance.upstreamId));
  });

  it('the same hour keyed as forecast vs observation gets DIFFERENT upstream ids (WR-02)', () => {
    // The same hourly row normalized before its validity hour (forecast) and after it
    // (observation) must NOT collide on upstream_id: with hour-only keying the store's
    // first-write-wins conflict rule made the earliest forecast the permanent record and the
    // eventual observation was silently dropped.
    const payload = loadFixtureJson(FIXTURES, 'ok');
    const hourMs = Date.UTC(2026, 11, 15, 13, 0, 0); // an hourly row in the ok fixture
    const asForecast = normalizeOpenMeteo(payload, makeCtx({ nowMs: hourMs - 3_600_000 }));
    const asObservation = normalizeOpenMeteo(payload, makeCtx({ nowMs: hourMs + 3_600_000 }));
    const idOf = (signals: typeof asForecast, kind: string): string | undefined =>
      signals.find(
        (s) => Date.parse(s.observedAt) === hourMs && s.dimensions['kind'] === kind,
      )?.provenance.upstreamId;
    const forecastId = idOf(asForecast, 'forecast');
    const observationId = idOf(asObservation, 'observation');
    expect(forecastId).toBeTruthy();
    expect(observationId).toBeTruthy();
    expect(forecastId).not.toBe(observationId);
  });

  it('the observation supersedes the stored forecast in derivation (max confidence wins)', () => {
    const payload = loadFixtureJson(FIXTURES, 'ok');
    const hourMs = Date.UTC(2026, 11, 15, 13, 0, 0);
    const forecastRun = normalizeOpenMeteo(payload, makeCtx({ nowMs: hourMs - 3_600_000 }));
    // A later poll mints fresh signal ids (real ingestion never reuses a ULID stream), so the
    // observation twin gets a distinct id from the stored forecast row.
    const observationRun = normalizeOpenMeteo(
      payload,
      makeCtx({
        nowMs: hourMs + 3_600_000,
        ulid: createUlidFactory(fixedClock(TEST_NOW_MS + 60_000), seededRng(99)),
      }),
    );
    const atHour = [...forecastRun, ...observationRun].filter(
      (s) => Date.parse(s.observedAt) === hourMs && s.streamKey === 'weather.temperature',
    );
    expect(atHour.length).toBe(2); // the forecast row + its later observation twin
    const samples = deriveMetricSamples(atHour, DEFAULT_METRIC_DEFS);
    const temp = samples.filter((s) => s.metric === 'weather.temp');
    expect(temp).toHaveLength(1); // the confidence-1 observation, never the 0.7 forecast
    const winner = atHour.find((s) => s.id === temp[0]?.signalId);
    expect(winner?.dimensions['kind']).toBe('observation');
  });

  it("assigns a fresh ULID id even when the upstream_id is stable (id != upstream_id's role)", () => {
    const [first] = normalizeOpenMeteo(loadFixtureJson(FIXTURES, 'ok'), makeCtx());
    expect(first?.id).toBeTruthy();
    expect(first?.provenance.connector).toBe('open-meteo');
  });

  it('self-certifies: certifyConnector(manifest).failed is empty', () => {
    expect(certifyConnector(OPEN_METEO_MANIFEST).failed).toEqual([]);
  });

  it('declares conditionalRequests false (no ETag — pitfall 5)', () => {
    expect(OPEN_METEO_MANIFEST.conditionalRequests).toBe(false);
  });
});
