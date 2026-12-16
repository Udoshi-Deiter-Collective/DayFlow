/**
 * Stream-key wiring integration test (WR-01). The Phase-2 review found the connectors' emitted
 * stream keys and `DEFAULT_METRIC_DEFS`' declared stream keys had silently drifted apart, so 4 of 6
 * default metrics never derived a sample from real connector data — and every store test fabricated
 * its own signals, so nothing caught it. This test closes that seam: each REAL normalizer's `ok`
 * fixture output is run through core's `deriveMetricSamples(…, DEFAULT_METRIC_DEFS)` and every
 * declared default metric must produce at least one sample. A future key rename on either side
 * fails here, not silently at runtime.
 */

import { fileURLToPath } from 'node:url';
import { DEFAULT_METRIC_DEFS, deriveMetricSamples, type Signal } from '@widgethub/core';
import { describe, expect, it } from 'vitest';
import { loadFixtureJson, makeCtx } from './harness.test-util.js';
import { normalizeHolidays } from './holidays/normalize.js';
import { normalizeOpenMeteo } from './open-meteo/normalize.js';
import { normalizeRss } from './rss/normalize.js';
import { normalizeSolarLunar } from './solar-lunar/normalize.js';

const fixturesOf = (connector: string): string =>
  fileURLToPath(new URL(`./${connector}/__fixtures__`, import.meta.url));

/** Every keyless connector's `ok` fixture, normalized by the REAL normalizers (no fabrication). */
const allOkSignals = (): Signal[] => [
  ...normalizeOpenMeteo(loadFixtureJson(fixturesOf('open-meteo'), 'ok'), makeCtx()),
  ...normalizeRss(loadFixtureJson(fixturesOf('rss'), 'ok'), makeCtx()),
  ...normalizeHolidays(loadFixtureJson(fixturesOf('holidays'), 'ok'), makeCtx()),
  ...normalizeSolarLunar(loadFixtureJson(fixturesOf('solar-lunar'), 'ok'), makeCtx()),
];

describe('connector output → DEFAULT_METRIC_DEFS wiring (WR-01)', () => {
  it('every default metric derives at least one sample from real connector ok fixtures', () => {
    const signals = allOkSignals();
    expect(signals.length).toBeGreaterThan(0);

    const samples = deriveMetricSamples(signals, DEFAULT_METRIC_DEFS);
    const derivedMetrics = new Set(samples.map((s) => s.metric));
    for (const def of DEFAULT_METRIC_DEFS) {
      expect(derivedMetrics.has(def.metric), `metric '${def.metric}' derived no samples`).toBe(
        true,
      );
    }
  });

  it('every def streamKey is actually emitted by some connector ok fixture', () => {
    const emitted = new Set(allOkSignals().map((s) => s.streamKey));
    for (const def of DEFAULT_METRIC_DEFS) {
      expect(emitted.has(def.streamKey), `streamKey '${def.streamKey}' never emitted`).toBe(true);
    }
  });
});
