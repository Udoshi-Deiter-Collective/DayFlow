/**
 * Solar/lunar normalizer — local ephemeris → Signal[] (CONN-01; the always-available day-0 source).
 *
 * ZERO network. The "payload" is not a fetched body but the location+date the host wants computed:
 * `{ dateMs, lat, lon }`. The connector calls core's `sunTimes` / `moonPhase` (pure NOAA/Meeus) and
 * emits:
 *   - sky.daylight       — an interval signal (sunrise → sunset)
 *   - sky.daylightSeconds — a duration signal (length of the daylight window)
 *   - sky.moonPhase      — an enum signal (the coarse phase name) carrying the 0..1 fraction as a dim
 *
 * `observedAt` is the queried date. There is no transport to fail, but a malformed/empty payload
 * (missing or non-finite lat/lon/date) yields `[]` rather than throwing (failure matrix parity with
 * the networked connectors). Polar day/night is handled by core's clamp (sunrise/sunset defined,
 * never NaN); a resulting non-positive daylight length is still emitted honestly.
 */

import type { Signal } from '@widgethub/core';
import { moonPhase, STREAM_KEYS, sunTimes } from '@widgethub/core';
import { buildSignal, isFiniteNumber } from '../signal-builder.js';
import type { NormalizeCtx, Normalizer } from '../types.js';
import { SOLAR_LUNAR_MANIFEST } from './manifest.js';

const CONNECTOR = SOLAR_LUNAR_MANIFEST.connector;
const VERSION = SOLAR_LUNAR_MANIFEST.connectorVersion;

/** The payload shape the host hands this local-only connector. */
export interface SolarLunarInput {
  readonly dateMs: number;
  readonly lat: number;
  readonly lon: number;
}

/** The eight coarse moon-phase names, as an enum domain. Index = floor(fraction * 8) % 8. */
const MOON_PHASE_DOMAIN = [
  'new',
  'waxing-crescent',
  'first-quarter',
  'waxing-gibbous',
  'full',
  'waning-gibbous',
  'last-quarter',
  'waning-crescent',
] as const;

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

const moonPhaseLabel = (fraction: number): string => {
  const idx = Math.floor(fraction * MOON_PHASE_DOMAIN.length) % MOON_PHASE_DOMAIN.length;
  return MOON_PHASE_DOMAIN[idx] ?? 'new';
};

export const normalizeSolarLunar: Normalizer = (payload: unknown, ctx: NormalizeCtx): Signal[] => {
  if (!isRecord(payload)) {
    return [];
  }
  const { dateMs, lat, lon } = payload as Partial<SolarLunarInput>;
  if (!isFiniteNumber(dateMs) || !isFiniteNumber(lat) || !isFiniteNumber(lon)) {
    return [];
  }

  const { sunriseEpochMs, sunsetEpochMs } = sunTimes(dateMs, lat, lon);
  const daylightMs = sunsetEpochMs - sunriseEpochMs;
  const phaseFraction = moonPhase(dateMs);
  const latStr = String(lat);
  const lonStr = String(lon);
  const dims: Record<string, string> = { lat: latStr, lon: lonStr };

  return [
    buildSignal(
      {
        streamKey: STREAM_KEYS.skyDaylight,
        observedAtMs: dateMs,
        value: {
          kind: 'interval',
          startsAt: new Date(sunriseEpochMs).toISOString(),
          endsAt: new Date(sunsetEpochMs).toISOString(),
        },
        unit: null,
        dimensions: dims,
        upstreamId: ctx.contentHash([STREAM_KEYS.skyDaylight, String(dateMs), latStr, lonStr]),
        confidence: 1,
        ttlSeconds: SOLAR_LUNAR_MANIFEST.ttlSeconds,
        connector: CONNECTOR,
        connectorVersion: VERSION,
      },
      ctx,
    ),
    buildSignal(
      {
        streamKey: STREAM_KEYS.skyDaylightSeconds,
        observedAtMs: dateMs,
        value: { kind: 'duration', ms: daylightMs },
        unit: 'ms',
        dimensions: dims,
        upstreamId: ctx.contentHash([
          STREAM_KEYS.skyDaylightSeconds,
          String(dateMs),
          latStr,
          lonStr,
        ]),
        confidence: 1,
        ttlSeconds: SOLAR_LUNAR_MANIFEST.ttlSeconds,
        connector: CONNECTOR,
        connectorVersion: VERSION,
      },
      ctx,
    ),
    buildSignal(
      {
        streamKey: STREAM_KEYS.skyMoonPhase,
        observedAtMs: dateMs,
        value: { kind: 'enum', v: moonPhaseLabel(phaseFraction), domain: [...MOON_PHASE_DOMAIN] },
        unit: null,
        dimensions: { ...dims, fraction: phaseFraction.toFixed(4) },
        upstreamId: ctx.contentHash([STREAM_KEYS.skyMoonPhase, String(dateMs)]),
        confidence: 1,
        ttlSeconds: SOLAR_LUNAR_MANIFEST.ttlSeconds,
        connector: CONNECTOR,
        connectorVersion: VERSION,
      },
      ctx,
    ),
  ];
};
