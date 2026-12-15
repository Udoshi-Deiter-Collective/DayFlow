import { describe, expect, it } from 'vitest';
import { moonPhase, sunTimes } from './ephemeris.js';

// London, Greenwich: 51.4779°N, 0.0015°W (Royal Observatory).
const LONDON_LAT = 51.4779;
const LONDON_LON = -0.0015;

// Summer solstice 2026-06-21. NOAA/Meeus reference for London (UTC, not BST):
//   sunrise ≈ 03:43 UTC, sunset ≈ 20:22 UTC. We assert within ±8 minutes.
const SOLSTICE_2026 = Date.UTC(2026, 5, 21, 12, 0, 0);
const MIN = 60_000;

const utcHhMm = (epochMs: number): string => {
  const d = new Date(epochMs);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
};

describe('sunTimes — NOAA/Meeus, zero network', () => {
  it('computes London summer-solstice sunrise within a few minutes of the NOAA reference', () => {
    const { sunriseEpochMs } = sunTimes(SOLSTICE_2026, LONDON_LAT, LONDON_LON);
    const expected = Date.UTC(2026, 5, 21, 3, 43, 0);
    expect(Math.abs(sunriseEpochMs - expected)).toBeLessThanOrEqual(8 * MIN);
  });

  it('computes London summer-solstice sunset within a few minutes of the NOAA reference', () => {
    const { sunsetEpochMs } = sunTimes(SOLSTICE_2026, LONDON_LAT, LONDON_LON);
    const expected = Date.UTC(2026, 5, 21, 20, 22, 0);
    expect(Math.abs(sunsetEpochMs - expected)).toBeLessThanOrEqual(8 * MIN);
  });

  it('places sunrise before sunset, both on the queried day (long solstice day)', () => {
    const { sunriseEpochMs, sunsetEpochMs } = sunTimes(SOLSTICE_2026, LONDON_LAT, LONDON_LON);
    expect(sunriseEpochMs).toBeLessThan(sunsetEpochMs);
    const dayLengthHours = (sunsetEpochMs - sunriseEpochMs) / (60 * MIN);
    // London solstice day is ~16h40m.
    expect(dayLengthHours).toBeGreaterThan(16);
    expect(dayLengthHours).toBeLessThan(17);
  });

  it('is deterministic — identical input yields identical output (no network, no clock read)', () => {
    const a = sunTimes(SOLSTICE_2026, LONDON_LAT, LONDON_LON);
    const b = sunTimes(SOLSTICE_2026, LONDON_LAT, LONDON_LON);
    expect(a).toEqual(b);
    // Debug readability if the reference ever drifts.
    expect(utcHhMm(a.sunriseEpochMs)).toMatch(/^\d\d:\d\d$/);
  });
});

describe('moonPhase — 0..1 (0 = new, 0.5 = full)', () => {
  it('returns a value in [0, 1)', () => {
    const p = moonPhase(SOLSTICE_2026);
    expect(p).toBeGreaterThanOrEqual(0);
    expect(p).toBeLessThan(1);
  });

  it('is near full (~0.5) at a known full moon (2026-06-29 ~ full)', () => {
    const fullMoon = Date.UTC(2026, 5, 29, 18, 0, 0);
    const p = moonPhase(fullMoon);
    expect(Math.abs(p - 0.5)).toBeLessThan(0.08);
  });

  it('is near new (~0 or ~1) at a known new moon (2026-06-15 ~ new)', () => {
    const newMoon = Date.UTC(2026, 5, 15, 2, 0, 0);
    const p = moonPhase(newMoon);
    const distToNew = Math.min(p, 1 - p);
    expect(distToNew).toBeLessThan(0.08);
  });

  it('is deterministic', () => {
    expect(moonPhase(SOLSTICE_2026)).toBe(moonPhase(SOLSTICE_2026));
  });
});
