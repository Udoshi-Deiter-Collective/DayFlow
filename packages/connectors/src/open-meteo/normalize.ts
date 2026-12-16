/**
 * Open-Meteo normalizer — forecast + air-quality → Signal[] (CONN-01, CONN-02).
 *
 * Pure `payload → Signal[]`: the host already fetched the JSON and hands us the parsed object. No
 * fetch, no network. Three payload shapes are recognized by their fields (Open-Meteo returns no
 * type discriminator, so we sniff):
 *   - forecast:   { current?, current_units?, hourly?, hourly_units? } with temperature + weather code
 *   - air-quality:{ current?: { pm2_5, pm10, ... } }
 *   - geocoding:  { results: [{ name, latitude, longitude, ... }] }  → NOT signals (feeds host D-07)
 *
 * Honesty rules (pitfall 4): CURRENT conditions are the closest thing to a measurement → confidence
 * 1; FUTURE hourly rows are forecasts → confidence < 1 and a future `observedAt` (the validity
 * time), so a forecast can never masquerade as a measurement and corrupt a baseline. `observedAt`
 * is always the validity timestamp, never fetch time. A rate-limited / error body (`{ error: true,
 * reason }`) or anything unrecognized yields `[]` — never a throw (failure matrix).
 */

import type { Signal } from '@widgethub/core';
import { STREAM_KEYS } from '@widgethub/core';
import { buildSignal, isFiniteNumber } from '../signal-builder.js';
import type { NormalizeCtx, Normalizer } from '../types.js';
import { OPEN_METEO_MANIFEST } from './manifest.js';

const CONNECTOR = OPEN_METEO_MANIFEST.connector;
const VERSION = OPEN_METEO_MANIFEST.connectorVersion;

/** Confidence assigned to a future forecast row — strictly < 1 so it is never a measurement. */
const FORECAST_CONFIDENCE = 0.7;

/** WMO weather-code domain (abbreviated to the codes we surface as an enum). */
const WEATHER_CODE_DOMAIN = [
  'clear',
  'cloudy',
  'fog',
  'drizzle',
  'rain',
  'snow',
  'showers',
  'thunderstorm',
  'unknown',
] as const;

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/**
 * Parse an Open-Meteo timestamp to epoch ms. Open-Meteo returns bare `YYYY-MM-DDTHH:mm` strings
 * WITHOUT an offset, in the timezone the request asked for; `utc_offset_seconds` in the payload
 * gives that offset. `Date.parse` of an offset-less datetime is LOCAL-TIME per ECMAScript, which
 * would make the connector non-deterministic across machines (determinism constraint) and
 * mis-classify forecast vs observation. So we interpret the wall-clock fields against the payload's
 * declared offset explicitly. A value that already carries `Z`/an offset is parsed as-is.
 */
const parseOpenMeteoMs = (value: unknown, utcOffsetSeconds: number): number | null => {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return null;
  }
  // If it already has an explicit offset or Z, trust it.
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(value)) {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : ms;
  }
  // Bare `YYYY-MM-DDTHH:mm(:ss)?` — interpret the wall-clock fields at the declared offset.
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!m) {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : ms;
  }
  const [, y, mo, d, h, mi, s] = m;
  const utcMs = Date.UTC(
    Number(y),
    Number(mo) - 1,
    Number(d),
    Number(h),
    Number(mi),
    Number(s ?? 0),
  );
  // Wall clock = UTC + offset ⇒ instant = wall-clock-as-UTC − offset.
  return utcMs - utcOffsetSeconds * 1000;
};

/** Map a WMO weather interpretation code to a coarse enum label. */
const weatherCodeLabel = (code: number): string => {
  if (code === 0) return 'clear';
  if (code <= 3) return 'cloudy';
  if (code <= 48) return 'fog';
  if (code <= 57) return 'drizzle';
  if (code <= 67) return 'rain';
  if (code <= 77) return 'snow';
  if (code <= 82) return 'showers';
  if (code <= 99) return 'thunderstorm';
  return 'unknown';
};

export const normalizeOpenMeteo: Normalizer = (payload: unknown, ctx: NormalizeCtx): Signal[] => {
  if (!isRecord(payload)) {
    return [];
  }
  // A 429/4xx/5xx body the host passes through — handled, not thrown.
  if (payload['error'] === true || typeof payload['reason'] === 'string') {
    return [];
  }

  const signals: Signal[] = [];
  const latitude = isFiniteNumber(payload['latitude']) ? payload['latitude'] : undefined;
  const longitude = isFiniteNumber(payload['longitude']) ? payload['longitude'] : undefined;
  const utcOffsetSeconds = isFiniteNumber(payload['utc_offset_seconds'])
    ? payload['utc_offset_seconds']
    : 0;
  const geoDims: Record<string, string> = {};
  if (latitude !== undefined) geoDims['lat'] = String(latitude);
  if (longitude !== undefined) geoDims['lon'] = String(longitude);

  pushCurrent(payload, ctx, geoDims, utcOffsetSeconds, signals);
  pushHourly(payload, ctx, geoDims, utcOffsetSeconds, signals);
  // Geocoding `results` intentionally produce no signals: they feed city search in the host (D-07).
  return signals;
};

/** CURRENT conditions → confidence 1 (closest to a measurement); temperature + weather code + air. */
const pushCurrent = (
  payload: Record<string, unknown>,
  ctx: NormalizeCtx,
  geoDims: Record<string, string>,
  utcOffsetSeconds: number,
  out: Signal[],
): void => {
  const current = payload['current'];
  if (!isRecord(current)) {
    return;
  }
  const observedAtMs =
    parseOpenMeteoMs(current['time'], utcOffsetSeconds) ?? ctx.fallbackObservedAtMs;

  if (isFiniteNumber(current['temperature_2m'])) {
    out.push(
      buildSignal(
        {
          streamKey: STREAM_KEYS.weatherTemperature,
          observedAtMs,
          value: { kind: 'scalar', n: current['temperature_2m'] },
          unit: 'celsius',
          dimensions: { ...geoDims, kind: 'current' },
          upstreamId: ctx.contentHash([
            STREAM_KEYS.weatherTemperature,
            'current',
            String(observedAtMs),
          ]),
          confidence: 1,
          ttlSeconds: OPEN_METEO_MANIFEST.ttlSeconds,
          connector: CONNECTOR,
          connectorVersion: VERSION,
        },
        ctx,
      ),
    );
  }

  if (isFiniteNumber(current['weather_code'])) {
    const label = weatherCodeLabel(current['weather_code']);
    out.push(
      buildSignal(
        {
          streamKey: STREAM_KEYS.weatherCode,
          observedAtMs,
          value: { kind: 'enum', v: label, domain: [...WEATHER_CODE_DOMAIN] },
          unit: null,
          dimensions: { ...geoDims, kind: 'current' },
          upstreamId: ctx.contentHash([STREAM_KEYS.weatherCode, 'current', String(observedAtMs)]),
          confidence: 1,
          ttlSeconds: OPEN_METEO_MANIFEST.ttlSeconds,
          connector: CONNECTOR,
          connectorVersion: VERSION,
        },
        ctx,
      ),
    );
  }

  for (const [field, stream, unit] of [
    ['pm2_5', STREAM_KEYS.airPm25, 'µg/m³'],
    ['pm10', STREAM_KEYS.airPm10, 'µg/m³'],
  ] as const) {
    if (isFiniteNumber(current[field])) {
      out.push(
        buildSignal(
          {
            streamKey: stream,
            observedAtMs,
            value: { kind: 'scalar', n: current[field] },
            unit,
            dimensions: { ...geoDims, kind: 'current' },
            upstreamId: ctx.contentHash([stream, 'current', String(observedAtMs)]),
            confidence: 1,
            ttlSeconds: OPEN_METEO_MANIFEST.ttlSeconds,
            connector: CONNECTOR,
            connectorVersion: VERSION,
          },
          ctx,
        ),
      );
    }
  }
};

/**
 * Hourly temperatures → one signal per hour. Rows whose validity time is at/after `ctx.nowMs` are
 * FORECASTS (confidence < 1, future observedAt); past rows are treated as observations (confidence
 * 1). `observedAt` is always the hour's validity timestamp.
 */
const pushHourly = (
  payload: Record<string, unknown>,
  ctx: NormalizeCtx,
  geoDims: Record<string, string>,
  utcOffsetSeconds: number,
  out: Signal[],
): void => {
  const hourly = payload['hourly'];
  if (!isRecord(hourly)) {
    return;
  }
  const times = hourly['time'];
  const temps = hourly['temperature_2m'];
  if (!Array.isArray(times) || !Array.isArray(temps)) {
    return;
  }
  const n = Math.min(times.length, temps.length);
  for (let i = 0; i < n; i++) {
    const temp = temps[i];
    if (!isFiniteNumber(temp)) {
      continue;
    }
    const observedAtMs = parseOpenMeteoMs(times[i], utcOffsetSeconds) ?? ctx.fallbackObservedAtMs;
    const isForecast = observedAtMs >= ctx.nowMs;
    const phase = isForecast ? 'forecast' : 'observation';
    out.push(
      buildSignal(
        {
          streamKey: STREAM_KEYS.weatherTemperature,
          observedAtMs,
          value: { kind: 'scalar', n: temp },
          unit: 'celsius',
          dimensions: { ...geoDims, kind: phase },
          // The upstream id encodes the PHASE and the location, not just the validity hour (WR-02):
          // with hour-only keying, the store's first-write-wins ON CONFLICT made the EARLIEST
          // forecast the permanent record for every hour — the eventual observation (and every
          // improved near-term forecast) was silently dropped, so baselines were built from the
          // least-accurate forecast ever fetched. Keying by phase lets the observation land beside
          // the forecast; derivation then prefers the max-confidence signal per (source, stream,
          // observedAt) (`deriveMetricSamples`), so the observation supersedes the forecast.
          // lat/lon in the key also keeps two locations polled under one source from colliding.
          upstreamId: ctx.contentHash([
            STREAM_KEYS.weatherTemperature,
            'hourly',
            phase,
            String(observedAtMs),
            geoDims['lat'] ?? '',
            geoDims['lon'] ?? '',
          ]),
          confidence: isForecast ? FORECAST_CONFIDENCE : 1,
          ttlSeconds: OPEN_METEO_MANIFEST.ttlSeconds,
          connector: CONNECTOR,
          connectorVersion: VERSION,
        },
        ctx,
      ),
    );
  }
};
